/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — READ-ONLY HISAB SHARING SERVICE
 *
 * Security & Architecture Guarantees:
 * - Strictly separates shared read-only snapshots (`/shared_hisab/{shareId}`) from
 *   private user records (`/users/{uid}/{module}/{recordId}`).
 * - Uses cryptographically secure Share IDs (never sequential, never 4 chars).
 * - Always verifies viewer access live against Firestore server (`getDocFromServer`) so
 *   revoked or expired IDs stop working immediately and never return updated data.
 * - Never allows viewers to edit, delete, or list other shares.
 * - Keeps owner share indices & viewer bookmarks strictly isolated per active UID.
 * - Supports offline-first owner queueing (`Share Pending` -> auto-sync -> `Shared Successfully`).
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, checkFirestoreDatabaseAvailability, getCachedFirestoreAvailability } from './config';
import { isDatabaseNotFoundError } from './databaseStatus';
import { authManager } from '../utils/authManager';
import { getActiveUserSlipIdentity } from '../utils/userIdentityHelper';
import {
  generateAndroidSecureShareId,
  saveAndroidOwnerShareJson,
  getAndroidOwnerSharesJson,
  updateAndroidOwnerShareStatus,
  deleteAndroidOwnerShare,
  isAndroidNetworkConnected,
} from '../utils/androidBridge';
import {
  OwnerShareRecord,
  SharedHisabAccessLog,
  SharedHisabDocument,
  SharedHisabLookupOutcome,
  SharedHisabStatus,
  ShareRecordDraft,
  ViewerSavedShareBookmark,
} from '../types/sharedHisab';
import {
  buildSanitizedSharedDocument,
  evaluateEffectiveShareStatus,
  generateCryptographicShareId,
  isValidShareIdFormat,
  normalizeShareIdInput,
} from '../utils/sharedHisabEngine';

const OWNER_SHARES_KEY = 'shared_hisab_owner_records_v1';
const VIEWER_BOOKMARKS_KEY = 'shared_hisab_viewer_bookmarks_v1';

export interface SharedHisabTransport {
  isOnline: () => boolean;
  getAuthenticatedUid: () => string | null;
  getAuthenticatedDisplayName: () => string;
  createShareDoc: (shareDoc: SharedHisabDocument) => Promise<void>;
  updateShareSnapshot: (shareDoc: SharedHisabDocument) => Promise<void>;
  updateShareStatus: (shareId: string, status: SharedHisabStatus) => Promise<void>;
  updateShareExpiry: (shareId: string, expiresAtMs: number | null) => Promise<void>;
  deleteShareDoc: (shareId: string) => Promise<void>;
  getShareDocFromServer: (shareId: string) => Promise<SharedHisabDocument | null>;
  listOwnerShareDocs: (ownerUid: string) => Promise<SharedHisabDocument[]>;
  appendAccessLog: (log: {
    id: string;
    shareId: string;
    ownerUid: string;
    viewerUid: string;
    viewerLabel: string;
    clientTimestamp: number;
  }) => Promise<void>;
  listAccessLogs: (shareId: string, ownerUid: string) => Promise<SharedHisabAccessLog[]>;
}

function getOwnerScopedStorageKey(baseKey: string, explicitUid?: string): string {
  const uid = explicitUid || authManager.getCurrentUser()?.uid;
  if (uid) {
    if (uid.startsWith('guest_') || uid.startsWith('gst_')) {
      return `ghaule_gst_${uid.replace(/^gst_/, '')}_${baseKey}`;
    }
    return `ghaule_u_${uid}_${baseKey}`;
  }
  return `${authManager.getActiveStoragePrefix()}${baseKey}`;
}

function timestampToMs(value: unknown, fallback = 0): number {
  if (!value) return fallback;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof (value as any)?.toMillis === 'function') return (value as any).toMillis();
  if (typeof (value as any)?.seconds === 'number') return (value as any).seconds * 1000;
  return fallback;
}

function mapFirestoreDocToSharedHisab(data: Record<string, any>, fallbackShareId: string): SharedHisabDocument {
  return {
    shareId: String(data.shareId || fallbackShareId),
    ownerUid: String(data.ownerUid || ''),
    ownerName: String(data.ownerName || 'GAULE User'),
    ownerShopName: data.ownerShopName ? String(data.ownerShopName) : undefined,
    originalRecordId: String(data.originalRecordId || ''),
    moduleType: data.moduleType || 'other_hisab',
    status: data.status === 'disabled' || data.status === 'revoked' ? data.status : 'active',
    readOnly: true,
    currency: data.currency === 'INR' ? 'INR' : 'NPR',
    recordTitle: String(data.recordTitle || 'Shared Hisab'),
    customerName: data.customerName ? String(data.customerName) : undefined,
    periodLabel: data.periodLabel ? String(data.periodLabel) : undefined,
    summary: data.summary || { totalAmount: 0, paidAmount: 0, balanceAmount: 0, entryCount: 0 },
    entries: Array.isArray(data.entries) ? data.entries : [],
    notes: data.notes ? String(data.notes) : undefined,
    version: Number(data.version || 1),
    createdAtMs: timestampToMs(data.createdAt, Date.now()),
    updatedAtMs: timestampToMs(data.updatedAt, Date.now()),
    expiresAtMs: data.expiresAt ? timestampToMs(data.expiresAt, 0) || null : null,
    lastSyncedAt: typeof data.lastSyncedAt === 'number' ? data.lastSyncedAt : undefined,
  };
}

function toFirestoreCreatePayload(docData: SharedHisabDocument): Record<string, any> {
  const payload: Record<string, any> = {
    shareId: docData.shareId,
    ownerUid: docData.ownerUid,
    ownerName: docData.ownerName,
    originalRecordId: docData.originalRecordId,
    moduleType: docData.moduleType,
    status: 'active',
    readOnly: true,
    currency: docData.currency,
    recordTitle: docData.recordTitle,
    summary: docData.summary,
    entries: docData.entries,
    version: docData.version,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    expiresAt: docData.expiresAtMs ? Timestamp.fromMillis(docData.expiresAtMs) : null,
    lastSyncedAt: Date.now(),
  };
  if (docData.ownerShopName) payload.ownerShopName = docData.ownerShopName;
  if (docData.customerName) payload.customerName = docData.customerName;
  if (docData.periodLabel) payload.periodLabel = docData.periodLabel;
  if (docData.notes) payload.notes = docData.notes;
  return payload;
}

function toFirestoreSnapshotUpdatePayload(docData: SharedHisabDocument): Record<string, any> {
  const payload: Record<string, any> = {
    ownerName: docData.ownerName,
    recordTitle: docData.recordTitle,
    currency: docData.currency,
    summary: docData.summary,
    entries: docData.entries,
    version: docData.version,
    lastSyncedAt: Date.now(),
    updatedAt: serverTimestamp(),
  };
  if (docData.ownerShopName !== undefined) payload.ownerShopName = docData.ownerShopName || '';
  if (docData.customerName !== undefined) payload.customerName = docData.customerName || '';
  if (docData.periodLabel !== undefined) payload.periodLabel = docData.periodLabel || '';
  if (docData.notes !== undefined) payload.notes = docData.notes || '';
  return payload;
}

function getSharedHisabApiBase(): string {
  const configured =
    typeof import.meta !== 'undefined'
      ? String((import.meta as any).env?.VITE_SHARED_HISAB_API_BASE || '').trim().replace(/\/+$/, '')
      : '';
  if (configured) return `${configured}/api/v1/shared-hisab`;
  if (typeof window !== 'undefined' && window.location.hostname === 'appassets.androidplatform.net') {
    return '';
  }
  return '/api/v1/shared-hisab';
}

async function getFreshFirebaseIdToken(): Promise<string> {
  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await (auth as any).authStateReady();
    }
  } catch {
    // Ignore authStateReady fallback
  }
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.isAnonymous) {
    throw Object.assign(
      new Error('Please sign in with your Google Account to use Shared Hisab.'),
      { code: 'auth-required' }
    );
  }
  return fbUser.getIdToken();
}

async function resolveCloudBackendMode(): Promise<'firestore' | 'backend_api'> {
  const availability = await checkFirestoreDatabaseAvailability();
  if (availability.firestoreAvailable) {
    return 'firestore';
  }
  const apiBase = getSharedHisabApiBase();
  if (apiBase) {
    return 'backend_api';
  }
  throw Object.assign(
    new Error(
      'Shared cloud records are temporarily unavailable. Please try again in a moment.'
    ),
    { code: 'database-not-found' }
  );
}

async function callSharedHisabBackend<T = any>(
  subPath: string,
  init: { method?: string; body?: any; extraHeaders?: Record<string, string> } = {}
): Promise<T> {
  const apiBase = getSharedHisabApiBase();
  if (!apiBase) {
    throw Object.assign(new Error('Cloud sharing server is unavailable.'), { code: 'unavailable' });
  }
  const idToken = await getFreshFirebaseIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    ...(init.extraHeaders || {}),
  };
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let resp: globalThis.Response;
  try {
    resp = await fetch(`${apiBase}${subPath}`, {
      method: init.method || 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw Object.assign(new Error('Unable to reach server. Please check your internet connection.'), {
      code: 'unavailable',
    });
  }

  let json: any = null;
  try {
    json = await resp.json();
  } catch {
    json = null;
  }

  if (!resp.ok) {
    const serverCode = String(json?.code || '').toLowerCase();
    const serverMessage = String(json?.message || `Server error (${resp.status})`);
    if (resp.status === 401 || serverCode === 'auth_required') {
      throw Object.assign(new Error(serverMessage), { code: 'auth-required' });
    }
    if (serverCode === 'revoked') {
      throw Object.assign(new Error(serverMessage), { code: 'share-revoked' });
    }
    if (serverCode === 'expired') {
      throw Object.assign(new Error(serverMessage), { code: 'share-expired' });
    }
    if (resp.status === 404 || serverCode === 'not_found') {
      throw Object.assign(new Error(serverMessage), { code: 'not-found' });
    }
    if (resp.status === 403 || serverCode === 'permission_denied' || serverCode === 'access_denied') {
      throw Object.assign(new Error(serverMessage), { code: 'permission-denied' });
    }
    throw Object.assign(new Error(serverMessage), { code: serverCode || 'unavailable' });
  }

  return json as T;
}

function createDefaultFirestoreTransport(): SharedHisabTransport {
  return {
    isOnline: () => {
      const nativeOnline = isAndroidNetworkConnected();
      if (nativeOnline !== null) return nativeOnline;
      if (typeof navigator !== 'undefined') return navigator.onLine !== false;
      return true;
    },
    getAuthenticatedUid: () => {
      const liveUser = auth.currentUser;
      if (liveUser && !liveUser.isAnonymous && liveUser.uid) return liveUser.uid;
      const appUser = authManager.getCurrentUser();
      if (appUser && !appUser.isGuest && appUser.uid && !appUser.uid.startsWith('guest_')) {
        return appUser.uid;
      }
      return null;
    },
    getAuthenticatedDisplayName: () => {
      const slip = getActiveUserSlipIdentity();
      if (slip.name) return slip.name;
      const appUser = authManager.getCurrentUser();
      if (appUser?.name) return appUser.name;
      if (auth.currentUser?.displayName) return auth.currentUser.displayName;
      return 'GAULE User';
    },
    createShareDoc: async (shareDoc) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        await setDoc(doc(db, 'shared_hisab', shareDoc.shareId), toFirestoreCreatePayload(shareDoc));
        return;
      }
      await callSharedHisabBackend('/', { method: 'POST', body: shareDoc });
    },
    updateShareSnapshot: async (shareDoc) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        await updateDoc(doc(db, 'shared_hisab', shareDoc.shareId), toFirestoreSnapshotUpdatePayload(shareDoc));
        return;
      }
      await callSharedHisabBackend(`/${encodeURIComponent(shareDoc.shareId)}`, {
        method: 'PATCH',
        body: shareDoc,
      });
    },
    updateShareStatus: async (shareId, status) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        await updateDoc(doc(db, 'shared_hisab', shareId), { status, updatedAt: serverTimestamp() });
        return;
      }
      await callSharedHisabBackend(`/${encodeURIComponent(shareId)}`, {
        method: 'PATCH',
        body: { status },
      });
    },
    updateShareExpiry: async (shareId, expiresAtMs) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        await updateDoc(doc(db, 'shared_hisab', shareId), {
          expiresAt: expiresAtMs ? Timestamp.fromMillis(expiresAtMs) : null,
          updatedAt: serverTimestamp(),
        });
        return;
      }
      await callSharedHisabBackend(`/${encodeURIComponent(shareId)}`, {
        method: 'PATCH',
        body: { expiresAtMs },
      });
    },
    deleteShareDoc: async (shareId) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        await deleteDoc(doc(db, 'shared_hisab', shareId));
        return;
      }
      await callSharedHisabBackend(`/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
    },
    getShareDocFromServer: async (shareId) => {
      const mode = await resolveCloudBackendMode();
      const viewerLabel = (
        getActiveUserSlipIdentity().name ||
        authManager.getCurrentUser()?.name ||
        auth.currentUser?.displayName ||
        'GAULE Viewer'
      ).slice(0, 80);

      if (mode === 'firestore') {
        const snap = await getDocFromServer(doc(db, 'shared_hisab', shareId));
        if (!snap.exists()) return null;
        return mapFirestoreDocToSharedHisab(snap.data() as Record<string, any>, shareId);
      }
      try {
        const data = await callSharedHisabBackend<{ ok: boolean; record?: SharedHisabDocument }>(
          `/lookup/${encodeURIComponent(shareId)}`,
          {
            method: 'GET',
            extraHeaders: { 'X-Gaule-Viewer-Label': viewerLabel },
          }
        );
        if (!data?.record) return null;
        return mapFirestoreDocToSharedHisab(data.record, shareId);
      } catch (err: any) {
        if (err?.code === 'not-found') return null;
        throw err;
      }
    },
    listOwnerShareDocs: async (ownerUid) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        try {
          const q = query(
            collection(db, 'shared_hisab'),
            where('ownerUid', '==', ownerUid),
            orderBy('updatedAt', 'desc'),
            limit(50)
          );
          const snap = await getDocs(q);
          return snap.docs.map((d) => mapFirestoreDocToSharedHisab(d.data() as Record<string, any>, d.id));
        } catch {
          return [];
        }
      }
      try {
        const data = await callSharedHisabBackend<{ ok: boolean; records?: SharedHisabDocument[] }>('/mine');
        return Array.isArray(data?.records)
          ? data.records.map((r) => mapFirestoreDocToSharedHisab(r, r.shareId))
          : [];
      } catch {
        return [];
      }
    },
    appendAccessLog: async (log) => {
      const cached = getCachedFirestoreAvailability();
      if (cached && !cached.firestoreAvailable) return;
      try {
        await setDoc(doc(db, 'shared_hisab', log.shareId, 'access_logs', log.id), {
          ...log,
          accessedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking audit log
      }
    },
    listAccessLogs: async (shareId, ownerUid) => {
      const mode = await resolveCloudBackendMode();
      if (mode === 'firestore') {
        try {
          const q = query(
            collection(db, 'shared_hisab', shareId, 'access_logs'),
            where('ownerUid', '==', ownerUid),
            orderBy('accessedAt', 'desc'),
            limit(50)
          );
          const snap = await getDocs(q);
          return snap.docs.map((d) => {
            const raw = d.data() as Record<string, any>;
            return {
              id: String(raw.id || d.id),
              shareId: String(raw.shareId || shareId),
              ownerUid: String(raw.ownerUid || ownerUid),
              viewerUid: String(raw.viewerUid || ''),
              viewerLabel: String(raw.viewerLabel || 'GAULE Viewer'),
              accessedAtMs: timestampToMs(raw.accessedAt, Number(raw.clientTimestamp || 0)),
            };
          });
        } catch {
          return [];
        }
      }
      try {
        const data = await callSharedHisabBackend<{ ok: boolean; logs?: SharedHisabAccessLog[] }>(
          `/${encodeURIComponent(shareId)}/logs`
        );
        return Array.isArray(data?.logs) ? data.logs : [];
      } catch {
        return [];
      }
    },
  };
}

class SharedHisabService {
  private transport: SharedHisabTransport = createDefaultFirestoreTransport();
  private listeners = new Set<() => void>();
  private onlineListenerBound = false;

  constructor() {
    this.bindOnlineAutoSync();
  }

  public setTransportForTesting(transport: SharedHisabTransport | null): void {
    this.transport = transport || createDefaultFirestoreTransport();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  }

  private bindOnlineAutoSync(): void {
    if (this.onlineListenerBound || typeof window === 'undefined') return;
    this.onlineListenerBound = true;
    window.addEventListener('online', () => {
      void this.syncPendingOwnerShares();
    });
  }

  private getActiveLocalOwnerUid(): string {
    const authUid = this.transport.getAuthenticatedUid();
    if (authUid) return authUid;
    const appUser = authManager.getCurrentUser();
    return appUser?.uid || 'guest_local';
  }

  private readLocalOwnerShares(ownerUid: string): OwnerShareRecord[] {
    const byId = new Map<string, OwnerShareRecord>();

    // 1. Read from native Android Room DB if inside APK
    const androidRaw = getAndroidOwnerSharesJson(ownerUid);
    if (androidRaw) {
      try {
        const parsed = JSON.parse(androidRaw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.shareId && item.ownerUid === ownerUid) {
              byId.set(item.shareId, item);
            }
          }
        }
      } catch {}
    }

    // 2. Merge from browser/WebView UID-scoped localStorage
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem(getOwnerScopedStorageKey(OWNER_SHARES_KEY, ownerUid));
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.shareId && item.ownerUid === ownerUid) {
              const existing = byId.get(item.shareId);
              if (!existing || (item.updatedAtMs || 0) >= (existing.updatedAtMs || 0)) {
                byId.set(item.shareId, item);
              }
            }
          }
        }
      } catch {}
    }

    return Array.from(byId.values()).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  }

  private writeLocalOwnerShares(ownerUid: string, shares: OwnerShareRecord[]): void {
    const filtered = shares.filter((s) => s.ownerUid === ownerUid);
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(getOwnerScopedStorageKey(OWNER_SHARES_KEY, ownerUid), JSON.stringify(filtered));
      } catch {}
    }
    for (const share of filtered) {
      saveAndroidOwnerShareJson(ownerUid, JSON.stringify(share));
    }
    this.notify();
  }

  public getLocalOwnerShares(): OwnerShareRecord[] {
    const uid = this.getActiveLocalOwnerUid();
    return this.readLocalOwnerShares(uid);
  }

  public findExistingShareForRecord(
    originalRecordId: string,
    moduleType: ShareRecordDraft['moduleType']
  ): OwnerShareRecord | null {
    const shares = this.getLocalOwnerShares();
    return (
      shares.find(
        (s) =>
          s.originalRecordId === originalRecordId &&
          s.moduleType === moduleType &&
          s.status !== 'revoked'
      ) || null
    );
  }

  public getViewerBookmarks(): ViewerSavedShareBookmark[] {
    if (typeof localStorage === 'undefined') return [];
    const uid = this.getActiveLocalOwnerUid();
    try {
      const raw = localStorage.getItem(getOwnerScopedStorageKey(VIEWER_BOOKMARKS_KEY, uid));
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((b) => b && isValidShareIdFormat(String(b.shareId || '')))
        .sort((a, b) => {
          const favDiff = Number(Boolean(b.isFavourite)) - Number(Boolean(a.isFavourite));
          if (favDiff !== 0) return favDiff;
          return (b.lastViewedAtMs || 0) - (a.lastViewedAtMs || 0);
        });
    } catch {
      return [];
    }
  }

  public getViewerFavourites(): ViewerSavedShareBookmark[] {
    return this.getViewerBookmarks().filter((b) => b.isFavourite === true);
  }

  public isViewerFavourite(shareId: string): boolean {
    const normalized = normalizeShareIdInput(shareId);
    if (!normalized) return false;
    return this.getViewerBookmarks().some((b) => b.shareId === normalized && b.isFavourite === true);
  }

  private async syncFavouriteBookmarkToCloud(bookmark: ViewerSavedShareBookmark): Promise<void> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid || !this.transport.isOnline()) return;
    const cached = getCachedFirestoreAvailability();
    if (cached && !cached.firestoreAvailable) return;
    try {
      const now = Date.now();
      await setDoc(doc(db, 'users', ownerUid, 'savedSharedHisab', bookmark.shareId), {
        id: bookmark.shareId,
        ownerUid,
        module: 'savedSharedHisab',
        action: bookmark.isFavourite ? 'upsert' : 'delete',
        deleted: !bookmark.isFavourite,
        version: 1,
        updatedAt: serverTimestamp(),
        syncedAt: now,
        data: {
          shareId: bookmark.shareId,
          moduleType: bookmark.moduleType,
          recordTitle: bookmark.recordTitle,
          ownerName: bookmark.ownerName,
          ownerShopName: bookmark.ownerShopName || '',
          expiresAtMs: bookmark.expiresAtMs ?? null,
          lastViewedAtMs: bookmark.lastViewedAtMs,
          lastKnownStatus: bookmark.lastKnownStatus,
          isFavourite: Boolean(bookmark.isFavourite),
        },
      });
    } catch (err) {
      // Non-blocking bookmark sync (local favourite always remains saved)
      console.warn('[SharedHisab] Favourite cloud sync notice:', err);
    }
  }

  public async loadViewerFavouritesFromCloud(): Promise<ViewerSavedShareBookmark[]> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid || !this.transport.isOnline()) return this.getViewerBookmarks();
    const cached = getCachedFirestoreAvailability();
    if (cached && !cached.firestoreAvailable) return this.getViewerBookmarks();
    try {
      const snap = await getDocs(
        query(collection(db, 'users', ownerUid, 'savedSharedHisab'), limit(50))
      );
      const localMap = new Map<string, ViewerSavedShareBookmark>();
      for (const bm of this.getViewerBookmarks()) {
        localMap.set(bm.shareId, bm);
      }
      for (const d of snap.docs) {
        const raw = d.data() as Record<string, any>;
        const payload = raw?.data;
        if (!payload || !isValidShareIdFormat(String(payload.shareId || d.id))) continue;
        const sid = String(payload.shareId || d.id);
        const existing = localMap.get(sid);
        if (raw.deleted === true) {
          if (existing) localMap.set(sid, { ...existing, isFavourite: false });
          continue;
        }
        localMap.set(sid, {
          shareId: sid,
          moduleType: payload.moduleType || existing?.moduleType || 'milk_hisab',
          recordTitle: String(payload.recordTitle || existing?.recordTitle || 'Shared Hisab'),
          ownerName: String(payload.ownerName || existing?.ownerName || 'GAULE User'),
          ownerShopName: payload.ownerShopName || existing?.ownerShopName || undefined,
          expiresAtMs: payload.expiresAtMs ?? existing?.expiresAtMs ?? null,
          lastViewedAtMs: Number(payload.lastViewedAtMs || existing?.lastViewedAtMs || Date.now()),
          lastKnownStatus: payload.lastKnownStatus || existing?.lastKnownStatus || 'active',
          isFavourite: Boolean(payload.isFavourite ?? true),
        });
      }
      const merged = Array.from(localMap.values()).slice(0, 50);
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(getOwnerScopedStorageKey(VIEWER_BOOKMARKS_KEY, ownerUid), JSON.stringify(merged));
        } catch {}
      }
      this.notify();
      return merged;
    } catch {
      return this.getViewerBookmarks();
    }
  }

  public toggleViewerFavourite(
    shareId: string,
    meta?: Partial<Omit<ViewerSavedShareBookmark, 'shareId'>>
  ): boolean {
    const normalized = normalizeShareIdInput(shareId);
    if (!isValidShareIdFormat(normalized)) return false;
    const existing = this.getViewerBookmarks().find((b) => b.shareId === normalized);
    const nextFav = !existing?.isFavourite;
    const updated: ViewerSavedShareBookmark = {
      shareId: normalized,
      moduleType: meta?.moduleType || existing?.moduleType || 'milk_hisab',
      recordTitle: meta?.recordTitle || existing?.recordTitle || normalized,
      ownerName: meta?.ownerName || existing?.ownerName || 'GAULE User',
      ownerShopName: meta?.ownerShopName ?? existing?.ownerShopName,
      expiresAtMs: meta?.expiresAtMs ?? existing?.expiresAtMs ?? null,
      lastViewedAtMs: Date.now(),
      lastKnownStatus: meta?.lastKnownStatus || existing?.lastKnownStatus || 'active',
      isFavourite: nextFav,
    };
    this.saveViewerBookmark(updated);
    void this.syncFavouriteBookmarkToCloud(updated);
    return nextFav;
  }

  private saveViewerBookmark(bookmark: ViewerSavedShareBookmark): void {
    if (typeof localStorage === 'undefined') return;
    const uid = this.getActiveLocalOwnerUid();
    const existing = this.getViewerBookmarks().find((b) => b.shareId === bookmark.shareId);
    const merged: ViewerSavedShareBookmark = {
      ...bookmark,
      isFavourite: bookmark.isFavourite !== undefined ? bookmark.isFavourite : existing?.isFavourite ?? false,
    };
    const current = this.getViewerBookmarks().filter((b) => b.shareId !== bookmark.shareId);
    const next = [merged, ...current].slice(0, 50);
    try {
      localStorage.setItem(getOwnerScopedStorageKey(VIEWER_BOOKMARKS_KEY, uid), JSON.stringify(next));
    } catch {}
    this.notify();
  }

  public removeViewerBookmark(shareId: string): void {
    if (typeof localStorage === 'undefined') return;
    const uid = this.getActiveLocalOwnerUid();
    const normalized = normalizeShareIdInput(shareId);
    const existing = this.getViewerBookmarks().find((b) => b.shareId === normalized);
    const next = this.getViewerBookmarks().filter((b) => b.shareId !== normalized);
    try {
      localStorage.setItem(getOwnerScopedStorageKey(VIEWER_BOOKMARKS_KEY, uid), JSON.stringify(next));
    } catch {}
    if (existing?.isFavourite) {
      void this.syncFavouriteBookmarkToCloud({ ...existing, isFavourite: false });
    }
    this.notify();
  }

  private generateUniqueShareId(moduleType: ShareRecordDraft['moduleType']): string {
    const prefix =
      moduleType === 'milk_hisab'
        ? 'MLK'
        : moduleType === 'dairy_hisab'
        ? 'DRY'
        : moduleType === 'customer_hisab'
        ? 'KHT'
        : moduleType === 'shop_hisab'
        ? 'SHP'
        : moduleType === 'byaj_hisab'
        ? 'BYJ'
        : 'HSB';

    const nativeId = generateAndroidSecureShareId(prefix);
    if (nativeId && isValidShareIdFormat(nativeId)) {
      return nativeId;
    }
    return generateCryptographicShareId(moduleType);
  }

  /**
   * Owner action: Generates a cryptographically secure Share ID (or updates an active share's snapshot)
   * and publishes it to Firestore if online, or queues it locally as `share_pending` if offline.
   */
  public async createOrUpdateShare(
    draft: ShareRecordDraft,
    options?: {
      expiresAtMs?: number | null;
      existingShareId?: string;
      preferredShareId?: string;
    }
  ): Promise<OwnerShareRecord> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid) {
      throw new Error('Please sign in with your Google Account to generate a Share ID.');
    }

    const ownerName = this.transport.getAuthenticatedDisplayName();
    const existingList = this.readLocalOwnerShares(ownerUid);
    const existing = options?.existingShareId
      ? existingList.find((s) => s.shareId === normalizeShareIdInput(options.existingShareId || ''))
      : undefined;

    if (existing && existing.status === 'revoked') {
      throw new Error('This Share ID has been revoked. Generate a new Share ID instead.');
    }

    const normalizedPreferred = options?.preferredShareId
      ? normalizeShareIdInput(options.preferredShareId)
      : '';
    const shareId = existing
      ? existing.shareId
      : normalizedPreferred && isValidShareIdFormat(normalizedPreferred)
      ? normalizedPreferred
      : this.generateUniqueShareId(draft.moduleType);
    const now = Date.now();
    const sanitized = buildSanitizedSharedDocument({
      shareId,
      ownerUid,
      ownerName,
      draft,
      expiresAtMs: options?.expiresAtMs !== undefined ? options.expiresAtMs : existing?.expiresAtMs ?? null,
      nowMs: now,
      version: existing ? existing.version + 1 : 1,
      status: existing ? existing.status : 'active',
    });

    const isUpdate = Boolean(existing && existing.syncState === 'shared_successfully');
    const localPending: OwnerShareRecord = {
      ...sanitized,
      createdAtMs: existing?.createdAtMs ?? now,
      syncState: 'share_pending',
      pendingAction: isUpdate ? 'update_snapshot' : 'create',
      viewCount: existing?.viewCount ?? 0,
      lastViewedAtMs: existing?.lastViewedAtMs ?? null,
    };

    const nextList = [localPending, ...existingList.filter((s) => s.shareId !== shareId)];
    this.writeLocalOwnerShares(ownerUid, nextList);

    if (!this.transport.isOnline()) {
      return localPending;
    }

    try {
      if (isUpdate) {
        await this.transport.updateShareSnapshot(sanitized);
        if (
          options?.expiresAtMs !== undefined &&
          options.expiresAtMs !== (existing?.expiresAtMs ?? null)
        ) {
          await this.transport.updateShareExpiry(shareId, options.expiresAtMs);
        }
      } else {
        await this.transport.createShareDoc(sanitized);
      }

      const syncedRecord: OwnerShareRecord = {
        ...localPending,
        syncState: 'shared_successfully',
        pendingAction: null,
        lastSyncedAt: Date.now(),
      };
      this.writeLocalOwnerShares(ownerUid, [
        syncedRecord,
        ...existingList.filter((s) => s.shareId !== shareId),
      ]);
      return syncedRecord;
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth-required') {
        throw new Error('Please sign in with your Google Account to continue.');
      }
      if (code === 'permission-denied') {
        throw new Error('Unable to access shared record. Please verify you are signed in with your Google Account.');
      }
      if (code === 'database-not-found' || isDatabaseNotFoundError(err)) {
        throw new Error(
          'Shared cloud records are temporarily unavailable. Please try again in a moment.'
        );
      }
      // Network/transient failure -> keep as Share Pending so owner doesn't lose work offline
      return localPending;
    }
  }

  /**
   * Owner action: Enable or disable sharing for an active/disabled Share ID.
   */
  public async setShareEnabled(shareId: string, enabled: boolean): Promise<OwnerShareRecord> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid) {
      throw new Error('Sign in required to manage shared records.');
    }

    const normalized = normalizeShareIdInput(shareId);
    const list = this.readLocalOwnerShares(ownerUid);
    const target = list.find((s) => s.shareId === normalized);
    if (!target) {
      throw new Error('Shared record not found in your account.');
    }
    if (target.status === 'revoked') {
      throw new Error('Revoked Share IDs cannot be re-enabled. Generate a new Share ID.');
    }

    const nextStatus: SharedHisabStatus = enabled ? 'active' : 'disabled';
    const updatedLocal: OwnerShareRecord = {
      ...target,
      status: nextStatus,
      updatedAtMs: Date.now(),
      syncState: 'share_pending',
      pendingAction: target.pendingAction === 'create' ? 'create' : 'toggle_status',
    };

    this.writeLocalOwnerShares(ownerUid, [
      updatedLocal,
      ...list.filter((s) => s.shareId !== normalized),
    ]);
    updateAndroidOwnerShareStatus(ownerUid, normalized, nextStatus, updatedLocal.updatedAtMs);

    if (!this.transport.isOnline()) {
      return updatedLocal;
    }

    try {
      if (target.pendingAction === 'create') {
        await this.transport.createShareDoc({ ...updatedLocal, status: 'active' });
        if (nextStatus !== 'active') {
          await this.transport.updateShareStatus(normalized, nextStatus);
        }
      } else {
        await this.transport.updateShareStatus(normalized, nextStatus);
      }
      const synced: OwnerShareRecord = {
        ...updatedLocal,
        syncState: 'shared_successfully',
        pendingAction: null,
        lastSyncedAt: Date.now(),
      };
      this.writeLocalOwnerShares(ownerUid, [synced, ...list.filter((s) => s.shareId !== normalized)]);
      return synced;
    } catch {
      return updatedLocal;
    }
  }

  /**
   * Owner action: Set, update, or clear optional expiration date.
   */
  public async updateShareExpiration(shareId: string, expiresAtMs: number | null): Promise<OwnerShareRecord> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid) {
      throw new Error('Sign in required to update expiration.');
    }
    if (expiresAtMs !== null && expiresAtMs <= Date.now()) {
      throw new Error('Expiration date must be in the future.');
    }

    const normalized = normalizeShareIdInput(shareId);
    const list = this.readLocalOwnerShares(ownerUid);
    const target = list.find((s) => s.shareId === normalized);
    if (!target) throw new Error('Shared record not found.');
    if (target.status === 'revoked') {
      throw new Error('Revoked Share IDs cannot be modified.');
    }

    const updatedLocal: OwnerShareRecord = {
      ...target,
      expiresAtMs,
      updatedAtMs: Date.now(),
      syncState: 'share_pending',
      pendingAction: target.pendingAction === 'create' ? 'create' : 'update_expiry',
    };
    this.writeLocalOwnerShares(ownerUid, [
      updatedLocal,
      ...list.filter((s) => s.shareId !== normalized),
    ]);

    if (!this.transport.isOnline()) return updatedLocal;

    try {
      await this.transport.updateShareExpiry(normalized, expiresAtMs);
      const synced: OwnerShareRecord = {
        ...updatedLocal,
        syncState: 'shared_successfully',
        pendingAction: null,
        lastSyncedAt: Date.now(),
      };
      this.writeLocalOwnerShares(ownerUid, [synced, ...list.filter((s) => s.shareId !== normalized)]);
      return synced;
    } catch {
      return updatedLocal;
    }
  }

  /**
   * Owner action: Permanently revokes a Share ID immediately.
   * Revoked IDs stop working immediately and cannot be resurrected.
   */
  public async revokeShare(shareId: string): Promise<OwnerShareRecord> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid) {
      throw new Error('Sign in required to revoke sharing.');
    }

    const normalized = normalizeShareIdInput(shareId);
    const list = this.readLocalOwnerShares(ownerUid);
    const target = list.find((s) => s.shareId === normalized);
    if (!target) throw new Error('Shared record not found.');

    const updatedLocal: OwnerShareRecord = {
      ...target,
      status: 'revoked',
      updatedAtMs: Date.now(),
      syncState: 'share_pending',
      pendingAction: 'revoke',
    };

    this.writeLocalOwnerShares(ownerUid, [
      updatedLocal,
      ...list.filter((s) => s.shareId !== normalized),
    ]);
    updateAndroidOwnerShareStatus(ownerUid, normalized, 'revoked', updatedLocal.updatedAtMs);

    if (!this.transport.isOnline()) {
      return updatedLocal;
    }

    try {
      await this.transport.updateShareStatus(normalized, 'revoked');
      const synced: OwnerShareRecord = {
        ...updatedLocal,
        syncState: 'shared_successfully',
        pendingAction: null,
        lastSyncedAt: Date.now(),
      };
      this.writeLocalOwnerShares(ownerUid, [synced, ...list.filter((s) => s.shareId !== normalized)]);
      return synced;
    } catch {
      return updatedLocal;
    }
  }

  /**
   * Owner action: Deletes a revoked/unused share record completely.
   */
  public async deleteOwnerShareRecord(shareId: string): Promise<void> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid) return;
    const normalized = normalizeShareIdInput(shareId);
    const list = this.readLocalOwnerShares(ownerUid).filter((s) => s.shareId !== normalized);
    this.writeLocalOwnerShares(ownerUid, list);
    deleteAndroidOwnerShare(ownerUid, normalized);
    if (this.transport.isOnline()) {
      try {
        await this.transport.deleteShareDoc(normalized);
      } catch {}
    }
  }

  /**
   * Flushes all `share_pending` operations for the signed-in owner when internet is available.
   */
  public async syncPendingOwnerShares(): Promise<{ synced: number; remaining: number }> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid || !this.transport.isOnline()) {
      const pending = ownerUid
        ? this.readLocalOwnerShares(ownerUid).filter((s) => s.syncState === 'share_pending').length
        : 0;
      return { synced: 0, remaining: pending };
    }

    const list = this.readLocalOwnerShares(ownerUid);
    let syncedCount = 0;
    const updatedList: OwnerShareRecord[] = [];

    for (const share of list) {
      if (share.syncState !== 'share_pending') {
        updatedList.push(share);
        continue;
      }

      try {
        if (share.pendingAction === 'create') {
          await this.transport.createShareDoc({ ...share, status: 'active' });
          if (share.status !== 'active') {
            await this.transport.updateShareStatus(share.shareId, share.status);
          }
        } else if (share.pendingAction === 'revoke') {
          await this.transport.updateShareStatus(share.shareId, 'revoked');
        } else if (share.pendingAction === 'toggle_status') {
          await this.transport.updateShareStatus(share.shareId, share.status);
        } else if (share.pendingAction === 'update_expiry') {
          await this.transport.updateShareExpiry(share.shareId, share.expiresAtMs);
        } else {
          await this.transport.updateShareSnapshot(share);
        }

        updatedList.push({
          ...share,
          syncState: 'shared_successfully',
          pendingAction: null,
          lastSyncedAt: Date.now(),
        });
        syncedCount += 1;
      } catch {
        updatedList.push(share);
      }
    }

    this.writeLocalOwnerShares(ownerUid, updatedList);
    const remaining = updatedList.filter((s) => s.syncState === 'share_pending').length;
    return { synced: syncedCount, remaining };
  }

  /**
   * Refreshes the signed-in owner's shared records from Firestore and merges with local pending shares.
   */
  public async refreshOwnerSharesFromCloud(): Promise<OwnerShareRecord[]> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid) return [];

    await this.syncPendingOwnerShares();
    const localList = this.readLocalOwnerShares(ownerUid);
    if (!this.transport.isOnline()) return localList;

    try {
      const remoteDocs = await this.transport.listOwnerShareDocs(ownerUid);
      const byId = new Map<string, OwnerShareRecord>();
      for (const local of localList) {
        byId.set(local.shareId, local);
      }
      for (const remote of remoteDocs) {
        if (remote.ownerUid !== ownerUid) continue;
        const existing = byId.get(remote.shareId);
        if (existing && existing.syncState === 'share_pending') continue;
        byId.set(remote.shareId, {
          ...remote,
          syncState: 'shared_successfully',
          pendingAction: null,
          viewCount: existing?.viewCount ?? 0,
          lastViewedAtMs: existing?.lastViewedAtMs ?? null,
        });
      }
      const merged = Array.from(byId.values()).sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
      this.writeLocalOwnerShares(ownerUid, merged);
      return merged;
    } catch {
      return localList;
    }
  }

  /**
   * Owner action: Fetches basic sharing activity (viewer labels & timestamps) for a specific Share ID.
   */
  public async getShareActivityLogs(shareId: string): Promise<SharedHisabAccessLog[]> {
    const ownerUid = this.transport.getAuthenticatedUid();
    if (!ownerUid || !this.transport.isOnline()) return [];
    const normalized = normalizeShareIdInput(shareId);
    if (!isValidShareIdFormat(normalized)) return [];

    try {
      const logs = await this.transport.listAccessLogs(normalized, ownerUid);
      // Update cached view count on owner's share record
      const list = this.readLocalOwnerShares(ownerUid);
      const idx = list.findIndex((s) => s.shareId === normalized);
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          viewCount: logs.length,
          lastViewedAtMs: logs[0]?.accessedAtMs ?? list[idx].lastViewedAtMs ?? null,
        };
        this.writeLocalOwnerShares(ownerUid, list);
      }
      return logs;
    } catch {
      return [];
    }
  }

  /**
   * Viewer action: Searches for a Shared Hisab strictly by its cryptographic Share ID.
   * Always validates live against Firestore server (never serves stale revoked/expired caches).
   */
  public async lookupSharedHisabById(rawShareId: string): Promise<SharedHisabLookupOutcome> {
    const shareId = normalizeShareIdInput(rawShareId);
    if (!isValidShareIdFormat(shareId)) {
      return {
        ok: false,
        status: 'invalid_id',
        message: 'Invalid Share ID format. Example: MLK-58A5-K9X2-7P4M',
      };
    }

    if (!this.transport.isOnline()) {
      return {
        ok: false,
        status: 'offline',
        message: 'Internet connection is required to verify and view a Shared Hisab.',
      };
    }

    const viewerUid = this.transport.getAuthenticatedUid();
    if (!viewerUid) {
      return {
        ok: false,
        status: 'auth_required',
        message: 'Please sign in with your GAULE account to view Shared Hisab records.',
      };
    }

    const existingBookmark = this.getViewerBookmarks().find((b) => b.shareId === shareId);

    try {
      const record = await this.transport.getShareDocFromServer(shareId);
      if (!record) {
        if (existingBookmark) {
          this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'revoked' });
        }
        return {
          ok: false,
          status: 'access_denied',
          message: 'Access Denied. Share ID not found, revoked, or expired.',
        };
      }

      const isOwnerViewing = record.ownerUid === viewerUid;
      const effectiveStatus = evaluateEffectiveShareStatus(record, Date.now());

      if (!isOwnerViewing) {
        if (effectiveStatus === 'revoked') {
          if (existingBookmark) {
            this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'revoked' });
          }
          return {
            ok: false,
            status: 'revoked',
            message: 'This Share ID has been revoked by the owner.',
          };
        }
        if (effectiveStatus === 'expired') {
          if (existingBookmark) {
            this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'expired' });
          }
          return {
            ok: false,
            status: 'expired',
            message: 'This Share ID has expired and is no longer accessible.',
          };
        }
        if (effectiveStatus === 'disabled') {
          if (existingBookmark) {
            this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'access_denied' });
          }
          return {
            ok: false,
            status: 'access_denied',
            message: 'Sharing is currently disabled by the owner.',
          };
        }

        // Record immutable basic activity event for owner audit
        const logId = `view_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const viewerLabel = this.transport.getAuthenticatedDisplayName().slice(0, 80) || 'GAULE Viewer';
        void this.transport
          .appendAccessLog({
            id: logId,
            shareId: record.shareId,
            ownerUid: record.ownerUid,
            viewerUid,
            viewerLabel,
            clientTimestamp: Date.now(),
          })
          .catch(() => {
            // Non-blocking audit log
          });

        // Save lightweight pointer bookmark (zero cached transaction data so revoked data can never be re-read!)
        this.saveViewerBookmark({
          shareId: record.shareId,
          moduleType: record.moduleType,
          recordTitle: record.recordTitle,
          ownerName: record.ownerName,
          ownerShopName: record.ownerShopName,
          expiresAtMs: record.expiresAtMs,
          lastViewedAtMs: Date.now(),
          lastKnownStatus: 'active',
        });
      }

      // Deep-freeze returned record so viewer UI can never mutate it accidentally
      return {
        ok: true,
        status: 'shared_successfully',
        record: Object.freeze({
          ...record,
          readOnly: true,
          summary: Object.freeze({ ...record.summary }),
          entries: Object.freeze(record.entries.map((e) => Object.freeze({ ...e }))) as any,
        }),
        isOwnerViewing,
      };
    } catch (err: any) {
      const code = String(err?.code || '').toLowerCase();
      const msg = String(err?.message || '').toLowerCase();
      if (code === 'auth-required') {
        return {
          ok: false,
          status: 'auth_required',
          message: 'Please sign in with your Google Account to view shared records.',
        };
      }
      if (code === 'share-revoked') {
        if (existingBookmark) {
          this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'revoked' });
        }
        return {
          ok: false,
          status: 'revoked',
          message: err?.message || 'This Share ID has been revoked by the owner.',
        };
      }
      if (code === 'share-expired') {
        if (existingBookmark) {
          this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'expired' });
        }
        return {
          ok: false,
          status: 'expired',
          message: err?.message || 'This Share ID has expired and is no longer accessible.',
        };
      }
      if (code === 'database-not-found' || isDatabaseNotFoundError(err)) {
        return {
          ok: false,
          status: 'offline',
          message:
            'Shared cloud records are temporarily unavailable. Please try again in a moment.',
        };
      }
      if (code === 'unavailable' || msg.includes('offline') || msg.includes('network')) {
        return {
          ok: false,
          status: 'offline',
          message: 'Unable to reach sharing server. Please check your internet connection.',
        };
      }

      // Firestore Security Rules return `permission-denied` when revoked, disabled, expired, or non-existent.
      // If viewer had previously opened this share and its known expiry passed, surface `expired`; otherwise `revoked` or `access_denied`.
      if (existingBookmark) {
        if (existingBookmark.expiresAtMs && Date.now() >= existingBookmark.expiresAtMs) {
          this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'expired' });
          return {
            ok: false,
            status: 'expired',
            message: 'This Share ID has expired. Access is denied.',
          };
        }
        this.saveViewerBookmark({ ...existingBookmark, lastKnownStatus: 'revoked' });
        return {
          ok: false,
          status: 'revoked',
          message: 'Access Revoked or Disabled by the owner. You can no longer fetch this record.',
        };
      }

      return {
        ok: false,
        status: 'access_denied',
        message: 'Access Denied. Share ID is invalid, expired, disabled, or revoked.',
      };
    }
  }
}

export const sharedHisabService = new SharedHisabService();
