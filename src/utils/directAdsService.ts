/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Direct Advertisement Firestore & Storage Service
 * Strictly separate from Google AdMob (`/app_config/admob`).
 *
 * Security & Integrity Guarantees:
 * - Zero fake statistics or fake save success: errors surface honestly.
 * - Direct Ad images/videos upload directly to Firebase Storage (`/direct_ads/...`).
 * - Only verified Super Admin can approve, reject, publish, edit, toggle, or delete campaigns.
 * - Impressions & clicks use atomic Firestore `increment(1)` with per-session impression deduplication.
 * - Offline cache keeps published direct ads resilient without crashing calculators.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
} from 'firebase/storage';
import {
  auth,
  db,
  isFirestoreNetworkDisabled,
  markFirestoreDatabaseUnavailable,
  storage,
} from '../firebase/config';
import { isDatabaseNotFoundError } from '../firebase/databaseStatus';
import { adminRoleManager } from './adminRoleManager';
import { securityLogManager } from './securityLogManager';
import {
  DirectAdCampaign,
  DirectAdCurrency,
  DirectAdFormat,
  DirectAdMediaType,
  DirectAdPlacement,
  DirectAdRequest,
  DirectAdServiceResult,
} from '../types/directAds';
import {
  generateTrackingCode,
  sanitizeDirectAdHttpsUrl,
  toIsoDateLocal,
  validateDirectAdMediaFile,
  validateDirectAdRequestInput,
} from './directAdsEngine';

const REQUESTS_COL = 'direct_ad_requests';
const CAMPAIGNS_COL = 'direct_ad_campaigns';
const CAMPAIGNS_CACHE_KEY = 'ghaule_direct_ad_campaigns_cache_v1';

type CampaignsListener = (campaigns: DirectAdCampaign[]) => void;

function isOnline(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    if ((window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) return false;
  } catch {
    // ignore bridge check failure
  }
  return true;
}

function safeFileName(originalName: string): string {
  const base = String(originalName || 'creative')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
  return `${Date.now()}_${base}`;
}

function buildId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

class DirectAdsService {
  private cachedCampaigns: DirectAdCampaign[] = [];
  private listeners: Set<CampaignsListener> = new Set();
  private unsubCampaigns: (() => void) | null = null;
  private recordedSessionImpressions: Set<string> = new Set();

  constructor() {
    this.restoreCampaignCache();
  }

  private restoreCampaignCache() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(CAMPAIGNS_CACHE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.cachedCampaigns = parsed;
      }
    } catch {
      this.cachedCampaigns = [];
    }
  }

  private persistCampaignCache() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(CAMPAIGNS_CACHE_KEY, JSON.stringify(this.cachedCampaigns));
    } catch {
      // ignore quota error
    }
  }

  private emitCampaigns() {
    const snap = [...this.cachedCampaigns];
    this.listeners.forEach((fn) => fn(snap));
  }

  public getCachedCampaigns(): DirectAdCampaign[] {
    return [...this.cachedCampaigns];
  }

  private onlineHookRegistered = false;

  public startCloudSync(): void {
    this.ensureCampaignsListener();
  }

  public subscribeCampaigns(listener: CampaignsListener): () => void {
    this.listeners.add(listener);
    listener([...this.cachedCampaigns]);
    this.ensureCampaignsListener();
    return () => {
      this.listeners.delete(listener);
    };
  }

  private listenerInitTimer: ReturnType<typeof setTimeout> | null = null;

  private ensureCampaignsListener() {
    if (
      typeof window === 'undefined' ||
      this.unsubCampaigns ||
      this.listenerInitTimer ||
      (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
      isFirestoreNetworkDisabled()
    ) {
      return;
    }
    if (!isOnline()) {
      if (!this.onlineHookRegistered) {
        this.onlineHookRegistered = true;
        const onOnline = () => {
          this.onlineHookRegistered = false;
          window.removeEventListener('online', onOnline);
          this.ensureCampaignsListener();
        };
        window.addEventListener('online', onOnline, { once: true });
      }
      return;
    }

    const startListener = () => {
      this.listenerInitTimer = null;
      if (this.unsubCampaigns || !isOnline() || isFirestoreNetworkDisabled()) {
        return;
      }
      try {
        this.unsubCampaigns = onSnapshot(
          collection(db, CAMPAIGNS_COL),
          (snapshot) => {
            const list: DirectAdCampaign[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data() as DirectAdCampaign;
              if (data && data.id) list.push(data);
            });
            this.cachedCampaigns = list.sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt);
            this.persistCampaignCache();
            this.emitCampaigns();
          },
          (err: any) => {
            const code = String(err?.code || '');
            if (code === 'not-found' || isDatabaseNotFoundError(err)) {
              if (this.unsubCampaigns) {
                this.unsubCampaigns();
                this.unsubCampaigns = null;
              }
              void markFirestoreDatabaseUnavailable(err);
            }
          }
        );
      } catch {
        // Safe no-op
      }
    };

    // Defer off first-paint so calculators & APK cold start render instantaneously
    this.listenerInitTimer = setTimeout(startListener, 1200);
  }

  /**
   * Uploads an image or video creative to Firebase Storage with progress callback.
   */
  public async uploadMediaFile(
    file: File,
    scopePath: string,
    onProgress?: (percent: number) => void
  ): Promise<DirectAdServiceResult<{ url: string; path: string; mediaType: DirectAdMediaType }>> {
    const check = validateDirectAdMediaFile({ type: file.type, size: file.size });
    if (!check.valid || !check.mediaType) {
      return { success: false, error: check.error || 'Unsupported media file.' };
    }
    if (!isOnline()) {
      return { success: false, error: 'Media upload ke liye internet connection zaroori hai.' };
    }

    const fullPath = `${scopePath}/${safeFileName(file.name)}`;
    try {
      const targetRef = storageRef(storage, fullPath);
      const url = await new Promise<string>((resolve, reject) => {
        const task = uploadBytesResumable(targetRef, file, {
          contentType: file.type,
          cacheControl: 'public,max-age=3600',
        });
        task.on(
          'state_changed',
          (snap) => {
            if (onProgress && snap.totalBytes > 0) {
              onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            }
          },
          (err) => reject(err),
          async () => {
            try {
              const dl = await getDownloadURL(task.snapshot.ref);
              resolve(dl);
            } catch (e) {
              reject(e);
            }
          }
        );
      });

      return {
        success: true,
        data: { url, path: fullPath, mediaType: check.mediaType },
      };
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg =
        code.includes('unauthorized') || code.includes('permission')
          ? 'Firebase Storage upload permission denied. Ensure you are signed in and storage.rules are deployed.'
          : err?.message || 'Media upload failed.';
      return { success: false, error: msg };
    }
  }

  /**
   * Advertiser submits a Direct Ad Request (requires signed-in Firebase Google account).
   */
  public async submitAdRequest(input: {
    businessName: string;
    contactNumber: string;
    email: string;
    adTitle: string;
    adDetails: string;
    targetUrl?: string;
    format: DirectAdFormat;
    placement: DirectAdPlacement;
    requestedStartDate: string;
    requestedEndDate: string;
    budgetAmount: number;
    currency: DirectAdCurrency;
    mediaFile?: File | null;
    onUploadProgress?: (pct: number) => void;
  }): Promise<DirectAdServiceResult<DirectAdRequest>> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || firebaseUser.isAnonymous) {
      return {
        success: false,
        error: 'Advertisement request bhejne ke liye pehle Google Account se Sign In karein.',
      };
    }
    if (!isOnline()) {
      return { success: false, error: 'Internet offline hai — request submit karne ke liye online rahein.' };
    }

    const validation = validateDirectAdRequestInput(input);
    if (!validation.valid) {
      return { success: false, error: Object.values(validation.errors)[0] };
    }

    const requestId = buildId('adreq');
    let mediaType: DirectAdMediaType = 'none';
    let mediaUrl = '';
    let mediaStoragePath = '';

    if (input.mediaFile) {
      const up = await this.uploadMediaFile(
        input.mediaFile,
        `direct_ads/requests/${firebaseUser.uid}/${requestId}`,
        input.onUploadProgress
      );
      if (!up.success || !up.data) {
        return { success: false, error: up.error || 'Image/Video upload failed.' };
      }
      mediaType = up.data.mediaType;
      mediaUrl = up.data.url;
      mediaStoragePath = up.data.path;
    }

    const now = Date.now();
    const record: DirectAdRequest = {
      id: requestId,
      trackingCode: generateTrackingCode(),
      ownerUid: firebaseUser.uid,
      businessName: input.businessName.trim(),
      contactNumber: input.contactNumber.trim(),
      email: input.email.trim().toLowerCase(),
      adTitle: input.adTitle.trim(),
      adDetails: input.adDetails.trim(),
      targetUrl: sanitizeDirectAdHttpsUrl(input.targetUrl || ''),
      format: input.format,
      placement: input.placement,
      mediaType,
      mediaUrl,
      mediaStoragePath,
      requestedStartDate: input.requestedStartDate,
      requestedEndDate: input.requestedEndDate,
      budgetAmount: Math.max(0, Number(input.budgetAmount) || 0),
      currency: input.currency,
      status: 'pending',
      adminNote: '',
      publishedCampaignId: '',
      createdAt: now,
      updatedAt: now,
    };

    try {
      await setDoc(doc(db, REQUESTS_COL, requestId), record);
      return { success: true, data: record };
    } catch (err: any) {
      const code = String(err?.code || '');
      return {
        success: false,
        error:
          code === 'permission-denied'
            ? 'Firestore permission denied while submitting request.'
            : err?.message || 'Failed to submit advertisement request.',
      };
    }
  }

  /**
   * Advertiser views ONLY their own submitted advertisement requests & live status.
   */
  public async fetchMyRequests(): Promise<DirectAdServiceResult<DirectAdRequest[]>> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || firebaseUser.isAnonymous) {
      return { success: false, error: 'Apne request status dekhne ke liye Google Sign In karein.' };
    }
    if (!isOnline()) {
      return { success: false, error: 'Offline mode — status refresh karne ke liye internet connect karein.' };
    }
    try {
      const q = query(
        collection(db, REQUESTS_COL),
        where('ownerUid', '==', firebaseUser.uid)
      );
      const snap = await getDocs(q);
      const rows: DirectAdRequest[] = [];
      snap.forEach((d) => rows.push(d.data() as DirectAdRequest));
      rows.sort((a, b) => b.createdAt - a.createdAt);
      return { success: true, data: rows };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Could not load your advertisement requests.',
      };
    }
  }

  /**
   * Super Admin loads all advertiser requests.
   */
  public async fetchAllRequestsForAdmin(): Promise<DirectAdServiceResult<DirectAdRequest[]>> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Admin access required.' };
    }
    if (!isOnline()) {
      return { success: false, error: 'Offline mode — cloud requests load karne ke liye online rahein.' };
    }
    try {
      const snap = await getDocs(collection(db, REQUESTS_COL));
      const rows: DirectAdRequest[] = [];
      snap.forEach((d) => rows.push(d.data() as DirectAdRequest));
      rows.sort((a, b) => b.createdAt - a.createdAt);
      return { success: true, data: rows };
    } catch (err: any) {
      return {
        success: false,
        error:
          err?.code === 'permission-denied'
            ? 'Permission denied. Ensure you are signed in with the verified Admin Google account (gaulecalculator@gmail.com) and firestore.rules are deployed.'
            : err?.message || 'Failed to load ad requests.',
      };
    }
  }

  /**
   * Super Admin refreshes all campaigns directly from Firestore.
   */
  public async fetchAllCampaigns(): Promise<DirectAdServiceResult<DirectAdCampaign[]>> {
    if (!isOnline()) {
      return { success: true, data: this.getCachedCampaigns() };
    }
    try {
      const snap = await getDocs(collection(db, CAMPAIGNS_COL));
      const rows: DirectAdCampaign[] = [];
      snap.forEach((d) => rows.push(d.data() as DirectAdCampaign));
      rows.sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt);
      this.cachedCampaigns = rows;
      this.persistCampaignCache();
      this.emitCampaigns();
      return { success: true, data: rows };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to load direct campaigns.' };
    }
  }

  /**
   * Super Admin approves or rejects an advertiser request.
   */
  public async reviewRequest(
    requestId: string,
    decision: 'approved' | 'rejected',
    adminNote: string
  ): Promise<DirectAdServiceResult> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Only verified Admin can approve/reject requests.' };
    }
    try {
      await updateDoc(doc(db, REQUESTS_COL, requestId), {
        status: decision,
        adminNote: String(adminNote || '').trim().slice(0, 500),
        updatedAt: Date.now(),
      });
      void securityLogManager.recordEvent(
        'CONFIG_UPDATED',
        `Direct Ad request ${requestId} marked ${decision}`,
        adminRoleManager.getActiveSession()?.email,
        adminRoleManager.getActiveSession()?.uid,
        'web'
      );
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to update request status.' };
    }
  }

  /**
   * Super Admin publishes an approved request directly as a live Direct Ad Campaign.
   */
  public async publishRequestAsCampaign(
    request: DirectAdRequest,
    overrides?: {
      startDate?: string;
      endDate?: string;
      agreedAmount?: number;
      placement?: DirectAdPlacement;
      priority?: number;
      adminNote?: string;
    }
  ): Promise<DirectAdServiceResult<DirectAdCampaign>> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Only verified Admin can publish direct advertisements.' };
    }

    const adminEmail = adminRoleManager.getActiveSession()?.email || 'gaulecalculator@gmail.com';
    const campaignId = buildId('adcamp');
    const now = Date.now();
    const startDate = overrides?.startDate || request.requestedStartDate || toIsoDateLocal();
    const endDate = overrides?.endDate || request.requestedEndDate || startDate;

    const campaign: DirectAdCampaign = {
      id: campaignId,
      requestId: request.id,
      advertiserUid: request.ownerUid,
      advertiserEmail: request.email,
      businessName: request.businessName,
      contactNumber: request.contactNumber,
      adTitle: request.adTitle,
      adDetails: request.adDetails,
      targetUrl: request.targetUrl,
      format: request.format,
      placement: overrides?.placement || request.placement,
      mediaType: request.mediaType,
      mediaUrl: request.mediaUrl,
      mediaStoragePath: request.mediaStoragePath,
      startDate,
      endDate,
      enabled: true,
      agreedAmount:
        typeof overrides?.agreedAmount === 'number'
          ? Math.max(0, overrides.agreedAmount)
          : Math.max(0, request.budgetAmount || 0),
      currency: request.currency,
      impressions: 0,
      clicks: 0,
      priority: Math.min(10, Math.max(1, Math.round(overrides?.priority ?? 5))),
      createdAt: now,
      updatedAt: now,
      publishedBy: adminEmail.toLowerCase(),
    };

    try {
      await setDoc(doc(db, CAMPAIGNS_COL, campaignId), campaign);
      await updateDoc(doc(db, REQUESTS_COL, request.id), {
        status: 'published',
        publishedCampaignId: campaignId,
        adminNote: String(overrides?.adminNote ?? request.adminNote ?? '').trim().slice(0, 500),
        updatedAt: now,
      });
      void securityLogManager.recordEvent(
        'CONFIG_UPDATED',
        `Direct Ad campaign ${campaignId} published for ${campaign.businessName}`,
        adminEmail,
        adminRoleManager.getActiveSession()?.uid,
        'web'
      );
      return { success: true, data: campaign };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to publish direct campaign.' };
    }
  }

  /**
   * Super Admin creates or edits a Direct Ad Campaign manually (with optional image/video upload).
   */
  public async saveCampaign(
    draft: Omit<
      DirectAdCampaign,
      'id' | 'impressions' | 'clicks' | 'createdAt' | 'updatedAt' | 'publishedBy'
    > & {
      id?: string;
      impressions?: number;
      clicks?: number;
      createdAt?: number;
    },
    mediaFile?: File | null,
    onUploadProgress?: (pct: number) => void
  ): Promise<DirectAdServiceResult<DirectAdCampaign>> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Only verified Admin can create/edit campaigns.' };
    }
    if (!isOnline()) {
      return { success: false, error: 'Campaign save karne ke liye internet connection zaroori hai.' };
    }

    const campaignId = draft.id || buildId('adcamp');
    let mediaType = draft.mediaType;
    let mediaUrl = draft.mediaUrl || '';
    let mediaStoragePath = draft.mediaStoragePath || '';

    if (mediaFile) {
      const up = await this.uploadMediaFile(
        mediaFile,
        `direct_ads/campaigns/${campaignId}`,
        onUploadProgress
      );
      if (!up.success || !up.data) {
        return { success: false, error: up.error || 'Media upload failed.' };
      }
      mediaType = up.data.mediaType;
      mediaUrl = up.data.url;
      mediaStoragePath = up.data.path;
    }

    const now = Date.now();
    const adminEmail = (
      adminRoleManager.getActiveSession()?.email || 'gaulecalculator@gmail.com'
    ).toLowerCase();

    const record: DirectAdCampaign = {
      id: campaignId,
      requestId: draft.requestId || '',
      advertiserUid: draft.advertiserUid || '',
      advertiserEmail: (draft.advertiserEmail || '').trim().toLowerCase(),
      businessName: draft.businessName.trim(),
      contactNumber: (draft.contactNumber || '').trim(),
      adTitle: draft.adTitle.trim(),
      adDetails: (draft.adDetails || '').trim(),
      targetUrl: sanitizeDirectAdHttpsUrl(draft.targetUrl || ''),
      format: draft.format,
      placement: draft.placement,
      mediaType,
      mediaUrl,
      mediaStoragePath,
      startDate: draft.startDate,
      endDate: draft.endDate,
      enabled: Boolean(draft.enabled),
      agreedAmount: Math.max(0, Number(draft.agreedAmount) || 0),
      currency: draft.currency,
      impressions: Math.max(0, Math.round(Number(draft.impressions) || 0)),
      clicks: Math.max(0, Math.round(Number(draft.clicks) || 0)),
      priority: Math.min(10, Math.max(1, Math.round(Number(draft.priority) || 5))),
      createdAt: draft.createdAt || now,
      updatedAt: now,
      publishedBy: adminEmail,
    };

    try {
      await setDoc(doc(db, CAMPAIGNS_COL, campaignId), record);
      return { success: true, data: record };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to save campaign.' };
    }
  }

  public async toggleCampaignEnabled(
    campaignId: string,
    enabled: boolean
  ): Promise<DirectAdServiceResult> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Admin access required.' };
    }
    try {
      await updateDoc(doc(db, CAMPAIGNS_COL, campaignId), {
        enabled: Boolean(enabled),
        updatedAt: Date.now(),
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to toggle campaign.' };
    }
  }

  public async deleteCampaign(campaign: DirectAdCampaign): Promise<DirectAdServiceResult> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Admin access required.' };
    }
    try {
      await deleteDoc(doc(db, CAMPAIGNS_COL, campaign.id));
      if (campaign.mediaStoragePath && campaign.mediaStoragePath.startsWith('direct_ads/campaigns/')) {
        await deleteObject(storageRef(storage, campaign.mediaStoragePath)).catch(() => {});
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete campaign.' };
    }
  }

  public async deleteRequest(req: DirectAdRequest): Promise<DirectAdServiceResult> {
    if (!adminRoleManager.isAdmin()) {
      return { success: false, error: 'Admin access required.' };
    }
    try {
      await deleteDoc(doc(db, REQUESTS_COL, req.id));
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to delete request.' };
    }
  }

  /**
   * Real atomic +1 impression tracker (deduplicated per browser/app session).
   */
  public recordImpression(campaignId: string): void {
    if (typeof window === 'undefined' || !campaignId || !isOnline() || isFirestoreNetworkDisabled()) return;
    if (this.recordedSessionImpressions.has(campaignId)) return;
    this.recordedSessionImpressions.add(campaignId);
    void updateDoc(doc(db, CAMPAIGNS_COL, campaignId), {
      impressions: increment(1),
    }).catch(() => {
      // Allow retry later if transient network error occurred
      this.recordedSessionImpressions.delete(campaignId);
    });
  }

  /**
   * Real atomic +1 click tracker.
   */
  public recordClick(campaignId: string): void {
    if (typeof window === 'undefined' || !campaignId || !isOnline() || isFirestoreNetworkDisabled()) return;
    void updateDoc(doc(db, CAMPAIGNS_COL, campaignId), {
      clicks: increment(1),
    }).catch(() => {
      // Non-blocking
    });
  }
}

export const directAdsService = new DirectAdsService();
