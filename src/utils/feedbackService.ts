/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — User Feedback & Admin Support Service
 *
 * Guarantees:
 * - Zero fake submission or reply success: offline items show explicit "Queued (Offline)"
 *   state until Firebase Storage + Cloud Firestore confirm write.
 * - Supports Google/Phone/Email users AND Guest users (via Firebase Anonymous Auth UID).
 * - Automatic background sync when internet returns (single-flight, idempotent Ticket ID).
 * - Strict client + server/rules validation on screenshot type (PNG/JPEG/WEBP) and size (<= 5 MB).
 * - Real-time Admin listener + in-app / Web Notification alert on Admin replies.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytes,
} from 'firebase/storage';
import { signInAnonymously, User as FirebaseUser } from 'firebase/auth';
import {
  auth,
  db,
  isFirestoreNetworkDisabled,
  storage,
} from '../firebase/config';
import { CURRENT_APP_VERSION } from './appConfigManager';
import { adminRoleManager, SUPER_ADMIN_EMAIL } from './adminRoleManager';
import { securityLogManager } from './securityLogManager';
import { isAndroidNativeWebView } from './androidBridge';
import {
  createCloudUserNotificationForTarget,
  emitUnifiedNotification,
} from './unifiedNotifications';
import {
  FeedbackAdminSummaryCounts,
  FeedbackConversationMessage,
  FeedbackProblemCategory,
  FeedbackSubmitInput,
  FeedbackSubmitResult,
  FeedbackTicket,
  FeedbackTicketStatus,
  QueuedOfflineFeedbackItem,
  QueuedOfflineFollowUpItem,
  UserProfile,
} from '../types';

export const FEEDBACK_COLLECTION = 'feedback_tickets';
export const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
export const ALLOWED_SCREENSHOT_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const OFFLINE_QUEUE_KEY = 'ghaule_feedback_offline_queue_v1';
const OFFLINE_FOLLOWUP_KEY = 'ghaule_feedback_followup_queue_v1';
const CACHE_KEY_PREFIX = 'ghaule_feedback_cache_v1_';
const LAST_KNOWN_REPLIED_MAP_KEY = 'ghaule_feedback_last_replied_v1';

type QueueListener = () => void;
const queueListeners = new Set<QueueListener>();

function emitQueueChange(): void {
  queueListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('ghaule-feedback-updated'));
  }
}

export function subscribeFeedbackLocalState(cb: QueueListener): () => void {
  queueListeners.add(cb);
  return () => {
    queueListeners.delete(cb);
  };
}

export function isFeedbackOnline(): boolean {
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    if (typeof window !== 'undefined' && (window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) {
      return false;
    }
  } catch {
    // ignore bridge check
  }
  return true;
}

export function generateTicketId(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
    for (let i = 0; i < 8; i += 1) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
  } else {
    for (let i = 0; i < 8; i += 1) {
      suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  }
  return `TKT-${ymd}-${suffix}`;
}

export function collectMinimalDeviceInfo(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'Server / Test Environment';
  }
  const isApk = isAndroidNativeWebView();
  const isStandalonePwa =
    Boolean((window.navigator as any)?.standalone) ||
    window.matchMedia?.('(display-mode: standalone)')?.matches;
  const platformLabel = isApk ? 'Android APK' : isStandalonePwa ? 'Installed PWA' : 'Web Browser';

  const ua = String(navigator.userAgent || '');
  let osLabel = 'Unknown OS';
  if (/Android/i.test(ua)) osLabel = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) osLabel = 'iOS';
  else if (/Windows/i.test(ua)) osLabel = 'Windows';
  else if (/Mac OS X/i.test(ua)) osLabel = 'macOS';
  else if (/Linux/i.test(ua)) osLabel = 'Linux';

  const viewport = `${window.innerWidth || 0}x${window.innerHeight || 0}`;
  const lang = String(navigator.language || 'en').slice(0, 12);
  return `${platformLabel} • ${osLabel} • ${viewport} • ${lang}`.slice(0, 240);
}

export function validateScreenshotFile(file: File | null | undefined): { valid: boolean; error?: string } {
  if (!file) return { valid: true };
  if (!ALLOWED_SCREENSHOT_MIME_TYPES.has(file.type)) {
    return {
      valid: false,
      error: 'Only PNG, JPG/JPEG, or WEBP screenshot images are allowed.',
    };
  }
  if (file.size <= 0 || file.size > MAX_SCREENSHOT_BYTES) {
    return {
      valid: false,
      error: 'Screenshot size must be under 5 MB.',
    };
  }
  return { valid: true };
}

function sanitizeFileName(name: string, fallbackExt = 'png'): string {
  const cleaned = String(name || `screenshot.${fallbackExt}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
  return `${Date.now()}_${cleaned || `screenshot.${fallbackExt}`}`;
}

export async function fileToBoundedDataUrl(file: File): Promise<{
  dataUrl: string;
  mimeType: string;
  fileName: string;
}> {
  const validation = validateScreenshotFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid screenshot file.');
  }

  // Fallback for Node/test environments without DOM Canvas
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 1) {
      bin += String.fromCharCode(buf[i]);
    }
    const base64 = typeof btoa === 'function' ? btoa(bin) : '';
    return {
      dataUrl: `data:${file.type};base64,${base64}`,
      mimeType: file.type,
      fileName: file.name || 'screenshot.png',
    };
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read selected screenshot file.'));
    reader.readAsDataURL(file);
  });

  // Compress if larger than 450 KB so offline queue fits safely inside localStorage
  if (file.size <= 450 * 1024) {
    return {
      dataUrl: rawDataUrl,
      mimeType: file.type,
      fileName: file.name || 'screenshot.png',
    };
  }

  return await new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1280;
        let width = img.width || 800;
        let height = img.height || 600;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: rawDataUrl, mimeType: file.type, fileName: file.name || 'screenshot.jpg' });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.8);
        resolve({
          dataUrl: compressed,
          mimeType: 'image/jpeg',
          fileName: (file.name || 'screenshot').replace(/\.[^.]+$/, '') + '.jpg',
        });
      } catch {
        resolve({ dataUrl: rawDataUrl, mimeType: file.type, fileName: file.name || 'screenshot.png' });
      }
    };
    img.onerror = () => resolve({ dataUrl: rawDataUrl, mimeType: file.type, fileName: file.name || 'screenshot.png' });
    img.src = rawDataUrl;
  });
}

function dataUrlToBlob(dataUrl: string, fallbackMime = 'image/jpeg'): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/data:([^;]+);base64/);
  const mime = mimeMatch?.[1] || fallbackMime;
  const binStr = atob(parts[1] || '');
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

// ---------------------------------------------------------------------------
// LOCAL QUEUE & CACHE STORAGE HELPERS
// ---------------------------------------------------------------------------
function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function getOfflineFeedbackQueue(ownerHint?: string): QueuedOfflineFeedbackItem[] {
  const all = safeReadJson<QueuedOfflineFeedbackItem[]>(OFFLINE_QUEUE_KEY, []);
  if (!ownerHint) return all;
  return all.filter(
    (item) =>
      item.ownerUidHint === ownerHint ||
      (ownerHint.startsWith('guest_') && item.isGuest) ||
      (item.guestSessionId && item.guestSessionId === ownerHint)
  );
}

function setOfflineFeedbackQueue(items: QueuedOfflineFeedbackItem[]): void {
  safeWriteJson(OFFLINE_QUEUE_KEY, items.slice(0, 25));
  emitQueueChange();
}

export function getOfflineFollowUpQueue(ownerHint?: string): QueuedOfflineFollowUpItem[] {
  const all = safeReadJson<QueuedOfflineFollowUpItem[]>(OFFLINE_FOLLOWUP_KEY, []);
  if (!ownerHint) return all;
  return all.filter((item) => item.ownerUidHint === ownerHint);
}

function setOfflineFollowUpQueue(items: QueuedOfflineFollowUpItem[]): void {
  safeWriteJson(OFFLINE_FOLLOWUP_KEY, items.slice(0, 40));
  emitQueueChange();
}

export function getCachedUserFeedbackTickets(uid: string): FeedbackTicket[] {
  if (!uid) return [];
  return safeReadJson<FeedbackTicket[]>(`${CACHE_KEY_PREFIX}${uid}`, []);
}

function setCachedUserFeedbackTickets(uid: string, tickets: FeedbackTicket[]): void {
  if (!uid) return;
  safeWriteJson(`${CACHE_KEY_PREFIX}${uid}`, tickets.slice(0, 50));
}

export function clearUserFeedbackCacheForTesting(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(OFFLINE_QUEUE_KEY);
    localStorage.removeItem(OFFLINE_FOLLOWUP_KEY);
    localStorage.removeItem(LAST_KNOWN_REPLIED_MAP_KEY);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// AUTH SESSION HELPER (SUPPORTS GOOGLE, EMAIL, PHONE & GUEST USERS)
// ---------------------------------------------------------------------------
async function ensureFirebaseAuthUser(): Promise<FirebaseUser> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  const cred = await signInAnonymously(auth);
  if (!cred?.user) {
    throw new Error('Unable to initialize guest Firebase session.');
  }
  return cred.user;
}

function formatFirestoreWriteError(err: any): string {
  const code = String(err?.code || '');
  const msg = String(err?.message || err || '');
  if (code === 'auth/operation-not-allowed' || /operation-not-allowed/i.test(msg)) {
    return 'Guest feedback requires Anonymous sign-in or Google Sign-In in Firebase Auth.';
  }
  if (code === 'permission-denied' || /Missing or insufficient permissions/i.test(msg)) {
    return 'Permission denied by Firestore security rules. Please deploy updated rules or sign in again.';
  }
  if (code === 'storage/unauthorized') {
    return 'Screenshot upload was blocked by Firebase Storage security rules.';
  }
  if (code === 'unavailable' || /offline|network/i.test(msg)) {
    return 'Network unavailable right now. Your feedback stays safely queued on this device.';
  }
  return msg || 'Could not submit feedback to Firebase.';
}

async function uploadFeedbackScreenshot(params: {
  ownerUid: string;
  ticketId: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
}): Promise<{ url: string; storagePath: string }> {
  if (!ALLOWED_SCREENSHOT_MIME_TYPES.has(params.mimeType)) {
    throw new Error('Only PNG, JPG/JPEG, or WEBP images are allowed.');
  }
  if (params.blob.size <= 0 || params.blob.size > MAX_SCREENSHOT_BYTES) {
    throw new Error('Screenshot file size must be under 5 MB.');
  }
  const safeName = sanitizeFileName(params.fileName);
  const storagePath = `feedback_attachments/${params.ownerUid}/${params.ticketId}/${safeName}`;
  const ref = storageRef(storage, storagePath);
  await uploadBytes(ref, params.blob, { contentType: params.mimeType });
  const url = await getDownloadURL(ref);
  return { url, storagePath };
}

export function validateFeedbackFormInput(input: FeedbackSubmitInput): { valid: boolean; error?: string } {
  const title = String(input.title || '').trim();
  const description = String(input.description || '').trim();
  if (title.length < 3 || title.length > 160) {
    return { valid: false, error: 'Problem Title must be 3 to 160 characters.' };
  }
  if (description.length < 10 || description.length > 4000) {
    return { valid: false, error: 'Detailed Problem Description must be 10 to 4000 characters.' };
  }
  const fileCheck = validateScreenshotFile(input.attachmentFile);
  if (!fileCheck.valid) {
    return fileCheck;
  }
  return { valid: true };
}

// ---------------------------------------------------------------------------
// SUBMIT FEEDBACK (ONLINE DIRECT TO FIREBASE OR OFFLINE LOCAL QUEUE)
// ---------------------------------------------------------------------------
export async function submitUserFeedback(
  input: FeedbackSubmitInput,
  user: UserProfile | null
): Promise<FeedbackSubmitResult> {
  const validation = validateFeedbackFormInput(input);
  if (!validation.valid) {
    return { ok: false, queuedOffline: false, error: validation.error };
  }

  const nowMs = Date.now();
  const ticketId = generateTicketId(nowMs);
  const title = input.title.trim();
  const description = input.description.trim();
  const isGuest = !user || Boolean(user.isGuest);
  const guestSessionId = isGuest ? String(user?.guestSessionId || user?.uid || 'guest_local') : '';
  const userEmail = !isGuest && user?.email && !/\.local$/i.test(user.email) ? user.email.trim() : '';
  const userName =
    user?.name && !/^guest/i.test(user.name)
      ? user.name.trim().slice(0, 120)
      : isGuest
      ? 'Guest User'
      : 'User';
  const appVersion = CURRENT_APP_VERSION;
  const deviceInfo = collectMinimalDeviceInfo();

  // Offline path: never fake submission success! Queue locally with explicit offline status.
  if (!isFeedbackOnline() || isFirestoreNetworkDisabled()) {
    let pendingData: { dataUrl: string; mimeType: string; fileName: string } | null = null;
    if (input.attachmentFile) {
      try {
        pendingData = await fileToBoundedDataUrl(input.attachmentFile);
      } catch (err: any) {
        return {
          ok: false,
          queuedOffline: false,
          error: err?.message || 'Unable to process screenshot offline.',
        };
      }
    }

    const queuedItem: QueuedOfflineFeedbackItem = {
      localId: `qfb_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      ticketId,
      ownerUidHint: user?.uid || guestSessionId,
      guestSessionId,
      isGuest,
      userEmail,
      userName,
      category: input.category,
      title,
      description,
      pendingAttachmentDataUrl: pendingData?.dataUrl,
      pendingAttachmentMimeType: pendingData?.mimeType,
      pendingAttachmentFileName: pendingData?.fileName,
      appVersion,
      deviceInfo,
      createdAt: nowMs,
      syncState: 'queued_offline',
      retryCount: 0,
    };

    const currentQueue = getOfflineFeedbackQueue();
    setOfflineFeedbackQueue([queuedItem, ...currentQueue]);
    return { ok: true, queuedOffline: true, queuedItem };
  }

  // Online path: real Firebase Auth + Storage + Firestore write
  try {
    const fbUser = await ensureFirebaseAuthUser();
    const ownerUid = fbUser.uid;
    const resolvedEmail = userEmail || (fbUser.email ? fbUser.email.trim() : '');

    const attachmentUrls: string[] = [];
    const attachmentStoragePaths: string[] = [];
    if (input.attachmentFile) {
      const uploaded = await uploadFeedbackScreenshot({
        ownerUid,
        ticketId,
        blob: input.attachmentFile,
        fileName: input.attachmentFile.name || 'screenshot.png',
        mimeType: input.attachmentFile.type,
      });
      attachmentUrls.push(uploaded.url);
      attachmentStoragePaths.push(uploaded.storagePath);
    }

    const initialMessage: FeedbackConversationMessage = {
      id: `msg_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      senderRole: 'user',
      senderName: userName,
      message: description.slice(0, 2000),
      createdAt: nowMs,
    };

    const ticket: FeedbackTicket = {
      id: ticketId,
      ticketId,
      ownerUid,
      guestSessionId: fbUser.isAnonymous ? guestSessionId || ownerUid : '',
      isGuest: Boolean(fbUser.isAnonymous || isGuest),
      userEmail: resolvedEmail,
      userName,
      category: input.category,
      title,
      description,
      attachmentUrls,
      attachmentStoragePaths,
      status: 'submitted',
      adminReply: '',
      adminRepliedAt: 0,
      adminRepliedBy: '',
      appVersion,
      deviceInfo,
      createdAt: nowMs,
      updatedAt: nowMs,
      unreadByUser: false,
      conversationHistory: [initialMessage],
    };

    await setDoc(doc(db, FEEDBACK_COLLECTION, ticketId), ticket);

    const cached = getCachedUserFeedbackTickets(ownerUid).filter((t) => t.ticketId !== ticketId);
    setCachedUserFeedbackTickets(ownerUid, [ticket, ...cached]);
    emitUnifiedNotification({
      ownerUid,
      title: `Support Message Received (${ticketId})`,
      message: `${title} has been submitted to GAULE Support.`,
      type: 'support_message_received',
      relatedModule: 'support_chat',
      relatedRecordId: ticketId,
      conversationId: ticketId,
      dedupKey: `fb_submit_${ticketId}`,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    emitQueueChange();

    return { ok: true, queuedOffline: false, ticket };
  } catch (err: any) {
    // If transient network drop occurred mid-submit, queue safely instead of losing user text
    if (!isFeedbackOnline()) {
      let pendingData: { dataUrl: string; mimeType: string; fileName: string } | null = null;
      if (input.attachmentFile) {
        pendingData = await fileToBoundedDataUrl(input.attachmentFile).catch(() => null);
      }
      const queuedItem: QueuedOfflineFeedbackItem = {
        localId: `qfb_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
        ticketId,
        ownerUidHint: user?.uid || guestSessionId,
        guestSessionId,
        isGuest,
        userEmail,
        userName,
        category: input.category,
        title,
        description,
        pendingAttachmentDataUrl: pendingData?.dataUrl,
        pendingAttachmentMimeType: pendingData?.mimeType,
        pendingAttachmentFileName: pendingData?.fileName,
        appVersion,
        deviceInfo,
        createdAt: nowMs,
        syncState: 'queued_offline',
        retryCount: 0,
      };
      setOfflineFeedbackQueue([queuedItem, ...getOfflineFeedbackQueue()]);
      return { ok: true, queuedOffline: true, queuedItem };
    }

    return {
      ok: false,
      queuedOffline: false,
      error: formatFirestoreWriteError(err),
    };
  }
}

// ---------------------------------------------------------------------------
// OFFLINE QUEUE FLUSH ENGINE (AUTOMATIC ON RECONNECT OR MANUAL RETRY)
// ---------------------------------------------------------------------------
let flushInFlight: Promise<{ flushed: number; failed: number }> | null = null;

export async function flushOfflineFeedbackQueue(): Promise<{ flushed: number; failed: number }> {
  if (flushInFlight) return flushInFlight;
  if (!isFeedbackOnline() || isFirestoreNetworkDisabled()) {
    return { flushed: 0, failed: 0 };
  }

  const queuedTickets = getOfflineFeedbackQueue();
  const queuedFollowUps = getOfflineFollowUpQueue();
  if (queuedTickets.length === 0 && queuedFollowUps.length === 0) {
    return { flushed: 0, failed: 0 };
  }

  flushInFlight = (async () => {
    let flushed = 0;
    let failed = 0;

    let fbUser: FirebaseUser;
    try {
      fbUser = await ensureFirebaseAuthUser();
    } catch (authErr: any) {
      const msg = formatFirestoreWriteError(authErr);
      setOfflineFeedbackQueue(
        queuedTickets.map((item) => ({
          ...item,
          syncState: 'failed',
          lastError: msg,
          retryCount: item.retryCount + 1,
        }))
      );
      return { flushed: 0, failed: queuedTickets.length + queuedFollowUps.length };
    }

    const remainingTickets: QueuedOfflineFeedbackItem[] = [];
    for (const item of queuedTickets) {
      try {
        const attachmentUrls: string[] = [];
        const attachmentStoragePaths: string[] = [];
        if (item.pendingAttachmentDataUrl) {
          const mime = item.pendingAttachmentMimeType || 'image/jpeg';
          const blob = dataUrlToBlob(item.pendingAttachmentDataUrl, mime);
          const uploaded = await uploadFeedbackScreenshot({
            ownerUid: fbUser.uid,
            ticketId: item.ticketId,
            blob,
            fileName: item.pendingAttachmentFileName || 'screenshot.jpg',
            mimeType: mime,
          });
          attachmentUrls.push(uploaded.url);
          attachmentStoragePaths.push(uploaded.storagePath);
        }

        const submitTime = Math.max(item.createdAt, Date.now());
        const ticket: FeedbackTicket = {
          id: item.ticketId,
          ticketId: item.ticketId,
          ownerUid: fbUser.uid,
          guestSessionId: fbUser.isAnonymous ? item.guestSessionId || fbUser.uid : '',
          isGuest: Boolean(fbUser.isAnonymous || item.isGuest),
          userEmail: item.userEmail || fbUser.email || '',
          userName: item.userName || 'User',
          category: item.category,
          title: item.title,
          description: item.description,
          attachmentUrls,
          attachmentStoragePaths,
          status: 'submitted',
          adminReply: '',
          adminRepliedAt: 0,
          adminRepliedBy: '',
          appVersion: item.appVersion || CURRENT_APP_VERSION,
          deviceInfo: item.deviceInfo || collectMinimalDeviceInfo(),
          createdAt: item.createdAt,
          updatedAt: submitTime,
          unreadByUser: false,
          conversationHistory: [
            {
              id: `msg_${item.createdAt}_${Math.random().toString(36).slice(2, 6)}`,
              senderRole: 'user',
              senderName: item.userName || 'User',
              message: item.description.slice(0, 2000),
              createdAt: item.createdAt,
            },
          ],
        };

        await setDoc(doc(db, FEEDBACK_COLLECTION, item.ticketId), ticket);
        const cached = getCachedUserFeedbackTickets(fbUser.uid).filter(
          (t) => t.ticketId !== item.ticketId
        );
        setCachedUserFeedbackTickets(fbUser.uid, [ticket, ...cached]);
        emitUnifiedNotification({
          ownerUid: fbUser.uid,
          title: `Support Message Received (${item.ticketId})`,
          message: `Your offline support message "${item.title}" has been synced.`,
          type: 'support_message_received',
          relatedModule: 'support_chat',
          relatedRecordId: item.ticketId,
          conversationId: item.ticketId,
          dedupKey: `fb_submit_${item.ticketId}`,
          triggerOsPush: false,
          triggerAlertCue: false,
        });
        flushed += 1;
      } catch (err: any) {
        failed += 1;
        remainingTickets.push({
          ...item,
          syncState: 'failed',
          lastError: formatFirestoreWriteError(err),
          retryCount: item.retryCount + 1,
        });
      }
    }
    setOfflineFeedbackQueue(remainingTickets);

    const remainingFollowUps: QueuedOfflineFollowUpItem[] = [];
    for (const fu of queuedFollowUps) {
      try {
        const ref = doc(db, FEEDBACK_COLLECTION, fu.ticketId);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          throw new Error('Ticket not found on server.');
        }
        const existing = snap.data() as FeedbackTicket;
        if (existing.ownerUid !== fbUser.uid) {
          throw new Error('Owner mismatch for queued follow-up.');
        }
        if (existing.status === 'closed') {
          continue; // Drop follow-up cleanly if admin closed ticket
        }
        const alreadyIncluded = (existing.conversationHistory || []).some(
          (m) => m.id === fu.messageId || (m.senderRole === 'user' && m.message === fu.message && Math.abs(m.createdAt - fu.createdAt) < 10_000)
        );
        if (!alreadyIncluded) {
          const nextStatus: FeedbackTicketStatus =
            existing.status === 'admin_replied' || existing.status === 'resolved'
              ? 'under_review'
              : existing.status === 'submitted' || existing.status === 'under_review'
              ? existing.status
              : 'under_review';
          const nextHistory = [
            ...(existing.conversationHistory || []),
            {
              id: fu.messageId,
              senderRole: 'user' as const,
              senderName: fu.senderName || existing.userName || 'User',
              message: fu.message,
              createdAt: fu.createdAt,
            },
          ].slice(-30);
          await updateDoc(ref, {
            conversationHistory: nextHistory,
            status: nextStatus,
            unreadByUser: false,
            updatedAt: Math.max(existing.updatedAt, Date.now()),
          });
          emitUnifiedNotification({
            ownerUid: fbUser.uid,
            title: `Support Conversation Updated (${fu.ticketId})`,
            message: 'Your queued follow-up message was delivered to Support.',
            type: 'support_conversation_updated',
            relatedModule: 'support_chat',
            relatedRecordId: fu.ticketId,
            conversationId: fu.ticketId,
            dedupKey: `fb_fu_${fu.messageId}`,
            triggerOsPush: false,
            triggerAlertCue: false,
          });
        }
        flushed += 1;
      } catch (err: any) {
        failed += 1;
        remainingFollowUps.push({
          ...fu,
          syncState: 'failed',
          lastError: formatFirestoreWriteError(err),
        });
      }
    }
    setOfflineFollowUpQueue(remainingFollowUps);

    return { flushed, failed };
  })().finally(() => {
    flushInFlight = null;
  });

  return flushInFlight;
}

// ---------------------------------------------------------------------------
// READ MY TICKETS, REALTIME REPLY ALERTS, FOLLOW-UP & MARK READ
// ---------------------------------------------------------------------------
function notifyIfNewAdminReply(tickets: FeedbackTicket[]): FeedbackTicket | null {
  if (typeof window === 'undefined') return null;
  const lastSeenMap = safeReadJson<Record<string, number>>(LAST_KNOWN_REPLIED_MAP_KEY, {});
  let newlyReplied: FeedbackTicket | null = null;

  for (const t of tickets) {
    const prevAt = Number(lastSeenMap[t.ticketId] || 0);
    if (t.unreadByUser && t.adminRepliedAt > prevAt) {
      newlyReplied = t;
      lastSeenMap[t.ticketId] = t.adminRepliedAt;
    } else if (t.adminRepliedAt > prevAt) {
      lastSeenMap[t.ticketId] = t.adminRepliedAt;
    }
  }
  safeWriteJson(LAST_KNOWN_REPLIED_MAP_KEY, lastSeenMap);

  if (newlyReplied) {
    emitUnifiedNotification({
      notificationId: `fb_reply_${newlyReplied.ticketId}_${newlyReplied.adminRepliedAt}`,
      ownerUid: newlyReplied.ownerUid,
      title:
        newlyReplied.status === 'resolved'
          ? `Support Resolved (${newlyReplied.ticketId})`
          : `Support Reply (${newlyReplied.ticketId})`,
      message: (newlyReplied.adminReply || 'Admin has replied to your support message.').slice(0, 300),
      type: newlyReplied.status === 'resolved' ? 'support_resolved' : 'support_reply',
      relatedModule: 'support_chat',
      relatedRecordId: newlyReplied.ticketId,
      conversationId: newlyReplied.ticketId,
      createdAt: newlyReplied.adminRepliedAt || newlyReplied.updatedAt || Date.now(),
      skipCloudWrite: true,
    });
  }
  return newlyReplied;
}

export async function requestBrowserReplyNotifications(): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'default') {
    try {
      await Notification.requestPermission();
    } catch {
      // ignore
    }
  }
}

export async function fetchMyFeedbackTickets(uidHint?: string): Promise<FeedbackTicket[]> {
  const activeUid = auth.currentUser?.uid || uidHint || '';
  if (!isFeedbackOnline() || isFirestoreNetworkDisabled() || !auth.currentUser) {
    return activeUid ? getCachedUserFeedbackTickets(activeUid) : [];
  }

  const uid = auth.currentUser.uid;
  try {
    const q = query(
      collection(db, FEEDBACK_COLLECTION),
      where('ownerUid', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as FeedbackTicket);
    setCachedUserFeedbackTickets(uid, list);
    notifyIfNewAdminReply(list);
    return list;
  } catch (err: any) {
    // Fallback if composite index is still building
    if (/index/i.test(String(err?.message || ''))) {
      const q2 = query(
        collection(db, FEEDBACK_COLLECTION),
        where('ownerUid', '==', uid),
        limit(50)
      );
      const snap2 = await getDocs(q2);
      const list = snap2.docs
        .map((d) => d.data() as FeedbackTicket)
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      setCachedUserFeedbackTickets(uid, list);
      return list;
    }
    return getCachedUserFeedbackTickets(uid);
  }
}

export function subscribeMyFeedbackTickets(
  onTickets: (tickets: FeedbackTicket[], newlyReplied: FeedbackTicket | null) => void,
  uidHint?: string
): () => void {
  const fbUid = auth.currentUser?.uid || '';
  if (!fbUid || !isFeedbackOnline() || isFirestoreNetworkDisabled()) {
    onTickets(uidHint ? getCachedUserFeedbackTickets(uidHint) : [], null);
    return () => {};
  }

  let fallbackUnsub: (() => void) | null = null;
  const qPrimary = query(
    collection(db, FEEDBACK_COLLECTION),
    where('ownerUid', '==', fbUid),
    orderBy('updatedAt', 'desc'),
    limit(50)
  );

  const unsubPrimary = onSnapshot(
    qPrimary,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as FeedbackTicket);
      setCachedUserFeedbackTickets(fbUid, list);
      const newlyReplied = notifyIfNewAdminReply(list);
      onTickets(list, newlyReplied);
    },
    (err) => {
      if (/index/i.test(String(err?.message || ''))) {
        const qFallback = query(
          collection(db, FEEDBACK_COLLECTION),
          where('ownerUid', '==', fbUid),
          limit(50)
        );
        fallbackUnsub = onSnapshot(
          qFallback,
          (snap2) => {
            const list = snap2.docs
              .map((d) => d.data() as FeedbackTicket)
              .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
            setCachedUserFeedbackTickets(fbUid, list);
            const newlyReplied = notifyIfNewAdminReply(list);
            onTickets(list, newlyReplied);
          },
          () => {
            onTickets(getCachedUserFeedbackTickets(fbUid), null);
          }
        );
      } else {
        onTickets(getCachedUserFeedbackTickets(fbUid), null);
      }
    }
  );

  return () => {
    unsubPrimary();
    if (fallbackUnsub) fallbackUnsub();
  };
}

export async function markTicketReadByUser(ticket: FeedbackTicket): Promise<void> {
  if (!ticket.unreadByUser) return;
  if (!isFeedbackOnline() || isFirestoreNetworkDisabled() || !auth.currentUser) return;
  if (auth.currentUser.uid !== ticket.ownerUid) return;

  try {
    const nowMs = Math.max(ticket.updatedAt, Date.now());
    await updateDoc(doc(db, FEEDBACK_COLLECTION, ticket.ticketId), {
      unreadByUser: false,
      updatedAt: nowMs,
    });
    const updated = { ...ticket, unreadByUser: false, updatedAt: nowMs };
    const cached = getCachedUserFeedbackTickets(ticket.ownerUid).map((t) =>
      t.ticketId === ticket.ticketId ? updated : t
    );
    setCachedUserFeedbackTickets(ticket.ownerUid, cached);
    emitQueueChange();
  } catch {
    // non-fatal
  }
}

export async function sendUserFollowUp(params: {
  ticket: FeedbackTicket;
  message: string;
  user: UserProfile | null;
}): Promise<{ ok: boolean; queuedOffline: boolean; ticket?: FeedbackTicket; error?: string }> {
  const cleanMsg = String(params.message || '').trim();
  if (cleanMsg.length < 1 || cleanMsg.length > 2000) {
    return { ok: false, queuedOffline: false, error: 'Follow-up message must be 1 to 2000 characters.' };
  }
  if (params.ticket.status === 'closed') {
    return { ok: false, queuedOffline: false, error: 'This ticket is closed.' };
  }
  if ((params.ticket.conversationHistory || []).length >= 30) {
    return {
      ok: false,
      queuedOffline: false,
      error: 'Maximum reply limit reached for this ticket. Please submit a new ticket.',
    };
  }

  const nowMs = Date.now();
  const recentDuplicateHistory = (params.ticket.conversationHistory || []).some(
    (m) => m.senderRole === 'user' && m.message === cleanMsg && nowMs - m.createdAt < 5000
  );
  const existingQueued = getOfflineFollowUpQueue();
  const recentDuplicateQueue = existingQueued.some(
    (q) => q.ticketId === params.ticket.ticketId && q.message === cleanMsg && nowMs - q.createdAt < 5000
  );
  if (recentDuplicateHistory || recentDuplicateQueue) {
    return { ok: true, queuedOffline: !isFeedbackOnline(), ticket: params.ticket };
  }

  const messageId = `msg_${nowMs}_${Math.random().toString(36).slice(2, 7)}`;
  const senderName =
    params.user?.name && !/^guest/i.test(params.user.name)
      ? params.user.name.trim().slice(0, 120)
      : params.ticket.userName || 'User';

  if (!isFeedbackOnline() || isFirestoreNetworkDisabled()) {
    const queued: QueuedOfflineFollowUpItem = {
      localId: `qfu_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      ticketId: params.ticket.ticketId,
      ownerUidHint: params.user?.uid || params.ticket.ownerUid,
      messageId,
      senderName,
      message: cleanMsg,
      createdAt: nowMs,
      syncState: 'queued_offline',
    };
    setOfflineFollowUpQueue([...existingQueued, queued]);
    return { ok: true, queuedOffline: true };
  }

  try {
    const fbUser = await ensureFirebaseAuthUser();
    if (fbUser.uid !== params.ticket.ownerUid) {
      return { ok: false, queuedOffline: false, error: 'You can only reply to your own tickets.' };
    }

    const nextStatus: FeedbackTicketStatus =
      params.ticket.status === 'admin_replied' || params.ticket.status === 'resolved'
        ? 'under_review'
        : params.ticket.status === 'submitted' || params.ticket.status === 'under_review'
        ? params.ticket.status
        : 'under_review';

    const newMsg: FeedbackConversationMessage = {
      id: messageId,
      senderRole: 'user',
      senderName,
      message: cleanMsg,
      createdAt: nowMs,
    };

    const nextHistory = [...(params.ticket.conversationHistory || []), newMsg].slice(-30);
    await updateDoc(doc(db, FEEDBACK_COLLECTION, params.ticket.ticketId), {
      conversationHistory: nextHistory,
      status: nextStatus,
      unreadByUser: false,
      updatedAt: Math.max(params.ticket.updatedAt, nowMs),
    });

    const updated: FeedbackTicket = {
      ...params.ticket,
      conversationHistory: nextHistory,
      status: nextStatus,
      unreadByUser: false,
      updatedAt: Math.max(params.ticket.updatedAt, nowMs),
    };
    const cached = getCachedUserFeedbackTickets(fbUser.uid).map((t) =>
      t.ticketId === updated.ticketId ? updated : t
    );
    setCachedUserFeedbackTickets(fbUser.uid, cached);
    emitUnifiedNotification({
      ownerUid: fbUser.uid,
      title: `Support Conversation Updated (${params.ticket.ticketId})`,
      message: 'Your follow-up reply was sent to GAULE Support.',
      type: 'support_conversation_updated',
      relatedModule: 'support_chat',
      relatedRecordId: params.ticket.ticketId,
      conversationId: params.ticket.ticketId,
      dedupKey: `fb_fu_${messageId}`,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    emitQueueChange();

    return { ok: true, queuedOffline: false, ticket: updated };
  } catch (err: any) {
    return {
      ok: false,
      queuedOffline: false,
      error: formatFirestoreWriteError(err),
    };
  }
}

// ---------------------------------------------------------------------------
// SUPER ADMIN MANAGEMENT METHODS (STRICTLY SERVER/RULES PROTECTED)
// ---------------------------------------------------------------------------
function assertClientAdminIdentity(): void {
  const fbUser = auth.currentUser;
  if (!fbUser || !adminRoleManager.isAuthorizedAdminIdentity(fbUser.email)) {
    throw new Error(`Admin authorization (${SUPER_ADMIN_EMAIL}) is required.`);
  }
}

export function summarizeFeedbackTickets(tickets: FeedbackTicket[]): FeedbackAdminSummaryCounts {
  let newProblems = 0;
  let inProgress = 0;
  let replied = 0;
  let resolved = 0;
  let closed = 0;

  for (const t of tickets) {
    if (t.status === 'submitted' || t.status === 'under_review') newProblems += 1;
    else if (t.status === 'in_progress') inProgress += 1;
    else if (t.status === 'admin_replied') replied += 1;
    else if (t.status === 'resolved') resolved += 1;
    else if (t.status === 'closed') closed += 1;
  }

  return {
    total: tickets.length,
    newProblems,
    inProgress,
    replied,
    resolved,
    closed,
  };
}

export function subscribeAllFeedbackTicketsAdmin(
  onData: (tickets: FeedbackTicket[], error?: string) => void
): () => void {
  try {
    assertClientAdminIdentity();
  } catch (err: any) {
    onData([], err?.message || 'Admin authorization required.');
    return () => {};
  }

  if (isFirestoreNetworkDisabled()) {
    onData([], 'Firestore database is currently unavailable.');
    return () => {};
  }

  const qAll = query(
    collection(db, FEEDBACK_COLLECTION),
    orderBy('updatedAt', 'desc'),
    limit(250)
  );

  return onSnapshot(
    qAll,
    (snap) => {
      const tickets = snap.docs.map((d) => d.data() as FeedbackTicket);
      onData(tickets);
    },
    (err) => {
      onData([], formatFirestoreWriteError(err));
    }
  );
}

export async function fetchAllFeedbackTicketsAdmin(): Promise<{
  tickets: FeedbackTicket[];
  error?: string;
}> {
  try {
    assertClientAdminIdentity();
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) {
      try {
        const resp = await fetch('/api/v1/admin/feedback', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          const json = await resp.json();
          if (json?.success && Array.isArray(json?.data?.tickets)) {
            return { tickets: json.data.tickets };
          }
        }
      } catch {
        // Fallback smoothly to rule-enforced Firestore client query
      }
    }

    const qAll = query(
      collection(db, FEEDBACK_COLLECTION),
      orderBy('updatedAt', 'desc'),
      limit(250)
    );
    const snap = await getDocs(qAll);
    return { tickets: snap.docs.map((d) => d.data() as FeedbackTicket) };
  } catch (err: any) {
    return { tickets: [], error: formatFirestoreWriteError(err) };
  }
}

export async function replyToFeedbackTicketAdmin(params: {
  ticket: FeedbackTicket;
  replyMessage: string;
  nextStatus?: FeedbackTicketStatus;
}): Promise<{ ok: boolean; ticket?: FeedbackTicket; error?: string }> {
  try {
    assertClientAdminIdentity();
    const cleanReply = String(params.replyMessage || '').trim();
    if (cleanReply.length < 1 || cleanReply.length > 4000) {
      return { ok: false, error: 'Reply message must be 1 to 4000 characters.' };
    }
    const targetStatus: FeedbackTicketStatus = params.nextStatus || 'admin_replied';

    // Try server API first when Admin SDK IAM is active
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) {
      try {
        const resp = await fetch(
          `/api/v1/admin/feedback/${encodeURIComponent(params.ticket.ticketId)}/reply`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ reply: cleanReply, status: targetStatus }),
          }
        );
        if (resp.ok) {
          const json = await resp.json();
          if (json?.success && json?.data?.ticket) {
            return { ok: true, ticket: json.data.ticket as FeedbackTicket };
          }
        }
      } catch {
        // Fallback cleanly to Super Admin Firestore SDK
      }
    }

    const nowMs = Math.max(params.ticket.updatedAt, Date.now());
    const adminMsg: FeedbackConversationMessage = {
      id: `msg_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      senderRole: 'admin',
      senderName: 'GAULE Support',
      message: cleanReply.slice(0, 2000),
      createdAt: nowMs,
    };
    const nextHistory = [...(params.ticket.conversationHistory || []), adminMsg].slice(-30);

    const updated: FeedbackTicket = {
      ...params.ticket,
      status: targetStatus,
      adminReply: cleanReply,
      adminRepliedAt: nowMs,
      adminRepliedBy: SUPER_ADMIN_EMAIL,
      unreadByUser: true,
      updatedAt: nowMs,
      conversationHistory: nextHistory,
    };

    await setDoc(doc(db, FEEDBACK_COLLECTION, params.ticket.ticketId), updated);

    // Also create a user notification entry so it appears in the user's bell/inbox
    const adminUid = auth.currentUser?.uid || 'admin';
    const notifId = `fb_reply_${params.ticket.ticketId}_${nowMs}`;
    const notifTitle =
      targetStatus === 'resolved'
        ? `Support Resolved (${params.ticket.ticketId})`
        : `Support Reply (${params.ticket.ticketId})`;
    await setDoc(doc(db, 'user_notifications', notifId), {
      id: notifId,
      title: notifTitle,
      message: cleanReply.slice(0, 1800),
      type: 'service_info',
      targetType: 'single',
      targetUid: params.ticket.ownerUid,
      targetEmail: params.ticket.userEmail || '',
      targetName: params.ticket.userName || '',
      relatedModule: 'support_chat',
      relatedRecordId: params.ticket.ticketId,
      conversationId: params.ticket.ticketId,
      deliveryStatus: 'sent',
      createdByUid: adminUid,
      createdByEmail: SUPER_ADMIN_EMAIL,
      createdAt: nowMs,
    }).catch(() => {});

    await createCloudUserNotificationForTarget({
      targetUid: params.ticket.ownerUid,
      notificationId: notifId,
      title: notifTitle,
      message: cleanReply.slice(0, 1800),
      type: targetStatus === 'resolved' ? 'support_resolved' : 'support_reply',
      relatedModule: 'support_chat',
      relatedRecordId: params.ticket.ticketId,
      conversationId: params.ticket.ticketId,
      createdAt: nowMs,
    }).catch(() => false);

    void securityLogManager.recordEvent(
      'ADMIN_FEEDBACK_REPLY',
      `Replied to feedback ticket ${params.ticket.ticketId} (${targetStatus})`,
      SUPER_ADMIN_EMAIL,
      adminUid
    );

    return { ok: true, ticket: updated };
  } catch (err: any) {
    return { ok: false, error: formatFirestoreWriteError(err) };
  }
}

export async function updateFeedbackStatusAdmin(
  ticket: FeedbackTicket,
  nextStatus: FeedbackTicketStatus
): Promise<{ ok: boolean; ticket?: FeedbackTicket; error?: string }> {
  try {
    assertClientAdminIdentity();
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) {
      try {
        const resp = await fetch(
          `/api/v1/admin/feedback/${encodeURIComponent(ticket.ticketId)}/status`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ status: nextStatus }),
          }
        );
        if (resp.ok) {
          const json = await resp.json();
          if (json?.success && json?.data?.ticket) {
            return { ok: true, ticket: json.data.ticket as FeedbackTicket };
          }
        }
      } catch {
        // Fallback to Super Admin Firestore SDK
      }
    }

    const nowMs = Math.max(ticket.updatedAt, Date.now());
    const updated: FeedbackTicket = {
      ...ticket,
      status: nextStatus,
      updatedAt: nowMs,
    };
    await setDoc(doc(db, FEEDBACK_COLLECTION, ticket.ticketId), updated);

    if (nextStatus === 'resolved') {
      await createCloudUserNotificationForTarget({
        targetUid: ticket.ownerUid,
        notificationId: `fb_res_${ticket.ticketId}_${nowMs}`,
        title: `Support Resolved (${ticket.ticketId})`,
        message: 'Your support request has been marked as resolved by GAULE Support.',
        type: 'support_resolved',
        relatedModule: 'support_chat',
        relatedRecordId: ticket.ticketId,
        conversationId: ticket.ticketId,
        createdAt: nowMs,
      }).catch(() => false);
    }

    void securityLogManager.recordEvent(
      'ADMIN_FEEDBACK_STATUS_CHANGE',
      `Updated ticket ${ticket.ticketId} status to ${nextStatus}`,
      SUPER_ADMIN_EMAIL,
      auth.currentUser?.uid || 'admin'
    );

    return { ok: true, ticket: updated };
  } catch (err: any) {
    return { ok: false, error: formatFirestoreWriteError(err) };
  }
}

export async function deleteFeedbackTicketAdmin(
  ticket: FeedbackTicket
): Promise<{ ok: boolean; error?: string }> {
  try {
    assertClientAdminIdentity();
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) {
      try {
        const resp = await fetch(
          `/api/v1/admin/feedback/${encodeURIComponent(ticket.ticketId)}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (resp.ok) {
          return { ok: true };
        }
      } catch {
        // Fallback to Super Admin Firestore + Storage SDK
      }
    }

    for (const path of ticket.attachmentStoragePaths || []) {
      if (path && path.startsWith('feedback_attachments/')) {
        await deleteObject(storageRef(storage, path)).catch(() => {});
      }
    }
    await deleteDoc(doc(db, FEEDBACK_COLLECTION, ticket.ticketId));

    void securityLogManager.recordEvent(
      'ADMIN_FEEDBACK_DELETE',
      `Deleted feedback ticket ${ticket.ticketId}`,
      SUPER_ADMIN_EMAIL,
      auth.currentUser?.uid || 'admin'
    );

    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: formatFirestoreWriteError(err) };
  }
}
