/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — ACCOUNT DATA DELETION CONTROLLER ("Delete All My Data")
 *
 * Guarantees:
 * 1. Explicit "DELETE" confirmation required before any destructive action.
 * 2. Deletes ONLY application data (local + Cloud Firestore + Storage) for the active UID.
 * 3. NEVER deletes the user's Google Account or Firebase Authentication user record.
 * 4. Offline-first safety: immediately wipes local UID data offline while keeping minimal
 *    { requestId, uid, deletionGeneration, state: 'Waiting for Internet' } and resumes
 *    automatically when internet/auth restores.
 * 5. Never shows 'Completed' until Firebase deletion is actually confirmed.
 */

import { offlineRoomDb } from './offlineRoomDb';
import {
  AccountDeletionRequest,
  AccountDeletionState,
  generateOperationId,
} from './mdmTypes';
import { syncEngine } from '../firebase/syncEngine';
import { emitRecycleBinUpdated } from './recycleBinEngine';

export const ACCOUNT_DELETION_CONFIRMATION_WORD = 'DELETE';
export const DATA_DELETION_NOTIFICATION_TITLE = 'GAULE Calculator – Data Deletion Successful';
export const DATA_DELETION_NOTIFICATION_MESSAGE =
  'All data stored in your GAULE Calculator account has been permanently deleted from Firebase.';

export const ACCOUNT_DELETION_EVENT = 'ghaule_account_deletion_updated';
const DELETION_NOTIFICATION_PREFIX = 'ghaule_data_deletion_notif_v1_';

export interface DataDeletionNotification {
  id: string;
  uid: string;
  title: string;
  message: string;
  createdAt: number;
  requestId: string;
}

export interface ExecuteAccountDeletionResult {
  ok: boolean;
  state: AccountDeletionState;
  request: AccountDeletionRequest;
  cloudConfirmed: boolean;
  localWiped: boolean;
  error?: string;
  notification?: DataDeletionNotification;
}

function emitDeletionUpdate(req: AccountDeletionRequest, notification?: DataDeletionNotification): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(ACCOUNT_DELETION_EVENT, {
        detail: { request: req, notification },
      })
    );
  }
}

export function getStoredAccountDeletionState(uid: string): AccountDeletionRequest | null {
  if (!uid) return null;
  return offlineRoomDb.getAccountDeletionRequest(uid);
}

export function getLatestDataDeletionNotification(uid: string): DataDeletionNotification | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${DELETION_NOTIFICATION_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as DataDeletionNotification) : null;
  } catch {
    return null;
  }
}

export function clearDataDeletionNotification(uid: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${DELETION_NOTIFICATION_PREFIX}${uid}`);
  } catch {}
}

function saveDataDeletionNotification(uid: string, notif: DataDeletionNotification): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${DELETION_NOTIFICATION_PREFIX}${uid}`, JSON.stringify(notif));
  } catch {}
}

/**
 * Permanently wipes ALL local records, drafts, queues, caches, and IndexedDB stores
 * belonging strictly to `uid`, while keeping ONLY minimal metadata needed to resume
 * pending cloud deletion if offline. Does NOT sign out or delete the Google/Auth account.
 */
async function wipeLocalUidAppDataOnly(uid: string): Promise<void> {
  if (!uid) return;

  if (uid.startsWith('guest_')) {
    await offlineRoomDb.purgeGuestLocalData(uid);
    if (typeof localStorage !== 'undefined') {
      const toDelete: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.startsWith('ghaule_guest_') ||
          key.startsWith(`ghaule_room_records_v1_${uid}`) ||
          key.startsWith(`ghaule_perm_tombstones_v1_${uid}`)
        ) {
          toDelete.push(key);
        }
      }
      toDelete.forEach((k) => localStorage.removeItem(k));
    }
  } else {
    syncEngine.cancelAndIsolateForAccountSwitch(uid);
    await offlineRoomDb.purgeUidLocalData(uid);
    if (typeof localStorage !== 'undefined') {
      const uidPrefixes = [
        `ghaule_u_${uid}_`,
        `ghaule_uid_${uid}_`,
        `ghaule_synced_v_${uid}_`,
        `ghaule_draft_${uid}_`,
      ];
      const exactKeys = new Set([
        `ghaule_pending_sync_v1_${uid}`,
        `ghaule_last_cloud_pull_v1_${uid}`,
        `ghaule_room_records_v1_${uid}`,
        `ghaule_sync_queue_v1_${uid}`,
        `ghaule_perm_tombstones_v1_${uid}`,
        `ghaule_version_history_v1_${uid}`,
      ]);
      const toDelete: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (exactKeys.has(key) || uidPrefixes.some((p) => key.startsWith(p))) {
          toDelete.push(key);
        }
      }
      toDelete.forEach((k) => localStorage.removeItem(k));
    }
  }

  emitRecycleBinUpdated({ type: 'account_data_wiped', uid });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ghaule_bills_updated'));
  }
  syncEngine.notifyDataUpdate('notes');
  syncEngine.notifyDataUpdate('customers');
  syncEngine.notifyDataUpdate('milkDiary');
  syncEngine.notifyDataUpdate('byaj');
  syncEngine.notifyDataUpdate('history');
  syncEngine.notifyDataUpdate('recycleBin');
}

async function performCloudDeletionForUid(
  uid: string,
  requestId: string
): Promise<{ cloudDeletedCount: number; storageDeletedCount: number }> {
  const testHandler = (globalThis as any).__GHAULE_TEST_ACCOUNT_DELETION_FN__;
  if (typeof testHandler === 'function') {
    return await testHandler(uid, requestId);
  }

  if (!syncEngine.isOnline() || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
    throw new Error('Internet connection required to confirm cloud data deletion.');
  }

  // If a test transport is active in unit tests, use syncEngine.deleteAllUserCloudData directly
  const hasTestTransport = Boolean((syncEngine as any).isUsingTestTransport?.());
  if (hasTestTransport) {
    const res = await syncEngine.deleteAllUserCloudData(uid);
    return { cloudDeletedCount: res.deletedDocs, storageDeletedCount: res.deletedFiles };
  }

  // Prefer server-side callable Cloud Function `requestAccountDataDeletion` for recursive Firestore + Storage + writeLocks
  try {
    const { getFunctions, httpsCallable } = await import('firebase/functions');
    const { app } = await import('../firebase/config');
    if (app) {
      const functions = getFunctions(app, 'asia-south1');
      const fn = httpsCallable<{ uid: string; requestId: string }, any>(
        functions,
        'requestAccountDataDeletion'
      );
      const res = await fn({ uid, requestId });
      if (res?.data?.ok) {
        // Ensure local UID data is wiped cleanly too
        await syncEngine.deleteAllUserCloudData(uid).catch(() => {});
        return {
          cloudDeletedCount: Number(res.data.cloudDeletedCount || 0),
          storageDeletedCount: Number(res.data.storageDeletedCount || 0),
        };
      }
    }
  } catch (cfErr: any) {
    const code = String(cfErr?.code || '').toLowerCase();
    // If permission denied or unauthenticated, fail loudly rather than faking confirmation
    if (code.includes('permission-denied') || code.includes('unauthenticated')) {
      throw cfErr;
    }
    // Otherwise fall through to verified client-SDK UID-scoped purge when callable isn't deployed in preview
  }

  const res = await syncEngine.deleteAllUserCloudData(uid);
  return { cloudDeletedCount: res.deletedDocs, storageDeletedCount: res.deletedFiles };
}

/**
 * Executes the "Delete All My Data" workflow for the active account.
 * Requires explicit "DELETE" text confirmation.
 */
export async function executeDeleteAllMyData(params: {
  uid: string;
  email: string;
  confirmationText: string;
}): Promise<ExecuteAccountDeletionResult> {
  const { uid, email, confirmationText } = params;
  if (!uid) {
    throw new Error('No active account selected.');
  }
  if (confirmationText.trim() !== ACCOUNT_DELETION_CONFIRMATION_WORD) {
    throw new Error(`Please type ${ACCOUNT_DELETION_CONFIRMATION_WORD} exactly to confirm.`);
  }

  const now = Date.now();
  const isGuest = uid.startsWith('guest_');
  const nextGen = isGuest ? 1 : offlineRoomDb.incrementDeletionGeneration(uid);
  const requestId = generateOperationId('acct_del');

  // Step 1: Immediate local wipe of all module data while keeping minimal deletion state
  await wipeLocalUidAppDataOnly(uid);

  const isOnline =
    typeof navigator === 'undefined'
      ? !(globalThis as any).__GHAULE_OFFLINE_TEST__
      : navigator.onLine !== false && !(globalThis as any).__GHAULE_OFFLINE_TEST__;

  if (isGuest) {
    const completedReq: AccountDeletionRequest = {
      requestId,
      uid,
      email: email || 'local_device',
      deletionGeneration: nextGen,
      state: 'Completed',
      status: 'Completed',
      requestedAt: now,
      updatedAt: Date.now(),
      confirmedAt: Date.now(),
      completedAt: Date.now(),
      retryCount: 0,
      localWiped: true,
      notificationCreated: true,
    };
    offlineRoomDb.saveAccountDeletionRequest(completedReq);
    const notif: DataDeletionNotification = {
      id: `notif_${requestId}`,
      uid,
      title: DATA_DELETION_NOTIFICATION_TITLE,
      message: DATA_DELETION_NOTIFICATION_MESSAGE,
      createdAt: Date.now(),
      requestId,
    };
    saveDataDeletionNotification(uid, notif);
    emitDeletionUpdate(completedReq, notif);
    return {
      ok: true,
      state: 'Completed',
      request: completedReq,
      cloudConfirmed: true,
      localWiped: true,
      notification: notif,
    };
  }

  if (!isOnline) {
    const waitingReq: AccountDeletionRequest = {
      requestId,
      uid,
      email,
      deletionGeneration: nextGen,
      state: 'Waiting for Internet',
      status: 'Waiting for Internet',
      requestedAt: now,
      updatedAt: now,
      retryCount: 0,
      localWiped: true,
    };
    offlineRoomDb.saveAccountDeletionRequest(waitingReq);
    emitDeletionUpdate(waitingReq);
    return {
      ok: true,
      state: 'Waiting for Internet',
      request: waitingReq,
      cloudConfirmed: false,
      localWiped: true,
    };
  }

  return await runCloudAccountDeletionPipeline(uid, email, requestId, nextGen, now, 0);
}

async function runCloudAccountDeletionPipeline(
  uid: string,
  email: string,
  requestId: string,
  deletionGeneration: number,
  requestedAt: number,
  retryCount: number
): Promise<ExecuteAccountDeletionResult> {
  const submittedReq: AccountDeletionRequest = {
    requestId,
    uid,
    email,
    deletionGeneration,
    state: 'Request Submitted',
    status: 'Request Submitted',
    requestedAt,
    updatedAt: Date.now(),
    retryCount,
    localWiped: true,
  };
  offlineRoomDb.saveAccountDeletionRequest(submittedReq);
  emitDeletionUpdate(submittedReq);

  const inProgressReq: AccountDeletionRequest = {
    ...submittedReq,
    state: 'Deletion in Progress',
    status: 'Deletion in Progress',
    updatedAt: Date.now(),
  };
  offlineRoomDb.saveAccountDeletionRequest(inProgressReq);
  emitDeletionUpdate(inProgressReq);

  try {
    const cloudRes = await performCloudDeletionForUid(uid, requestId);

    // Re-persist deletion state since purgeUidLocalData clears localStorage
    await wipeLocalUidAppDataOnly(uid);

    const confirmedAt = Date.now();
    const confirmedReq: AccountDeletionRequest = {
      ...inProgressReq,
      state: 'Firebase Deletion Confirmed',
      status: 'Firebase Deletion Confirmed',
      confirmedAt,
      updatedAt: confirmedAt,
      cloudDeletedCount: cloudRes.cloudDeletedCount,
      storageDeletedCount: cloudRes.storageDeletedCount,
      localWiped: true,
    };
    offlineRoomDb.saveAccountDeletionRequest(confirmedReq);
    emitDeletionUpdate(confirmedReq);

    const completedAt = Date.now();
    const completedReq: AccountDeletionRequest = {
      ...confirmedReq,
      state: 'Completed',
      status: 'Completed',
      completedAt,
      updatedAt: completedAt,
      notificationCreated: true,
    };
    offlineRoomDb.saveAccountDeletionRequest(completedReq);

    const notif: DataDeletionNotification = {
      id: `notif_${requestId}`,
      uid,
      title: DATA_DELETION_NOTIFICATION_TITLE,
      message: DATA_DELETION_NOTIFICATION_MESSAGE,
      createdAt: completedAt,
      requestId,
    };
    saveDataDeletionNotification(uid, notif);
    emitDeletionUpdate(completedReq, notif);

    return {
      ok: true,
      state: 'Completed',
      request: completedReq,
      cloudConfirmed: true,
      localWiped: true,
      notification: notif,
    };
  } catch (err: any) {
    const failAt = Date.now();
    const partialReq: AccountDeletionRequest = {
      ...inProgressReq,
      state: 'Partial Failure',
      status: 'Partial Failure',
      retryCount: retryCount + 1,
      lastError: String(err?.message || 'Cloud deletion interrupted').slice(0, 240),
      updatedAt: failAt,
    };
    offlineRoomDb.saveAccountDeletionRequest(partialReq);
    emitDeletionUpdate(partialReq);
    return {
      ok: false,
      state: 'Partial Failure',
      request: partialReq,
      cloudConfirmed: false,
      localWiped: true,
      error: partialReq.lastError,
    };
  }
}

/**
 * Automatically resumes an interrupted or offline-initiated account deletion request
 * once connectivity and matching authenticated UID are available.
 */
export async function resumePendingAccountDeletion(uid: string): Promise<ExecuteAccountDeletionResult | null> {
  if (!uid || uid.startsWith('guest_')) return null;
  const pending = offlineRoomDb.getAccountDeletionRequest(uid);
  if (!pending) return null;
  if (
    pending.state !== 'Waiting for Internet' &&
    pending.state !== 'Request Submitted' &&
    pending.state !== 'Deletion in Progress' &&
    pending.state !== 'Partial Failure'
  ) {
    return null;
  }

  const isOnline =
    typeof navigator === 'undefined'
      ? !(globalThis as any).__GHAULE_OFFLINE_TEST__
      : navigator.onLine !== false && !(globalThis as any).__GHAULE_OFFLINE_TEST__;
  if (!isOnline) {
    return null;
  }

  return await runCloudAccountDeletionPipeline(
    uid,
    pending.email || '',
    pending.requestId,
    pending.deletionGeneration,
    pending.requestedAt,
    pending.retryCount || 0
  );
}
