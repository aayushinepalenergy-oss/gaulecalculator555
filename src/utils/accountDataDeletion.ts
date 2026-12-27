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

import { collection, getDocs, limit, query } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { verifyUserStorageEmpty } from '../firebase/storageUploader';
import { offlineRoomDb } from './offlineRoomDb';
import {
  AccountDeletionRequest,
  AccountDeletionStageReport,
  AccountDeletionState,
  generateOperationId,
} from './mdmTypes';
import { syncEngine } from '../firebase/syncEngine';
import { emitRecycleBinUpdated } from './recycleBinEngine';
import { userDriveCrypto } from '../security/userDriveCrypto';
import { keyEscrowManager } from '../security/keyEscrowManager';
import { clearStorageMonitorCache } from './storageMonitor';
import {
  invalidateAllClientStorageCaches,
  notifyBackendStorageCacheInvalidation,
} from './firebaseUsageEstimator';
import {
  clearNotificationMemoryCachesForUid,
  emitUnifiedNotification,
} from './unifiedNotifications';
import { purgeScannedDocumentsForUid } from './docScannerStorage';

export const ACCOUNT_DELETION_CONFIRMATION_WORD = 'DELETE';
export const DATA_DELETION_NOTIFICATION_TITLE = 'GAULE Calculator – Data Deletion Successful';
export const DATA_DELETION_NOTIFICATION_MESSAGE =
  'All data stored in your GAULE Calculator account has been permanently deleted from Firebase.';

export const ACCOUNT_DELETION_EVENT = 'ghaule_account_deletion_updated';
const DELETION_NOTIFICATION_PREFIX = 'ghaule_data_deletion_notif_v1_';

const VERIFY_USER_MODULES = [
  'notes',
  'history',
  'calculations',
  'savedRecords',
  'customers',
  'transactions',
  'khata',
  'dairy',
  'milkDiary',
  'milkRecords',
  'byaj',
  'byajLedger',
  'gold_silver',
  'goldSilver',
  'shop',
  'bank',
  'income_expense',
  'incomeExpense',
  'tractor',
  'documents',
  'photos',
  'backups',
  'keyVault',
  'devices',
  'versionHistory',
  'recycle_bin',
  'recycleBin',
  'syncMetadata',
  'invoices',
  'hamroPasal',
  'milkManagement',
  'bankInvestment',
  'ramNaamJaap',
  'settings',
  'branding',
  'privateProfile',
  'sharedHisabIndex',
  'savedSharedHisab',
  'securityAuditLogs',
  'auditLogs',
  'notifications',
  'fcmTokens',
  'profile',
] as const;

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

function makeOfflineStages(localWiped: boolean): AccountDeletionStageReport {
  return {
    localDeletion: localWiped ? 'completed' : 'pending',
    firestoreDeletion: 'waiting_for_internet',
    storageDeletion: 'waiting_for_internet',
    backupDeletion: 'waiting_for_internet',
    backupInvalidation: 'waiting_for_internet',
    deviceRevocation: 'waiting_for_internet',
    finalVerification: 'waiting_for_internet',
  };
}

/**
 * Permanently wipes ALL local records, drafts, queues, caches, E2EE vaults, backups, temp files,
 * and IndexedDB stores belonging strictly to `uid`, while keeping ONLY minimal metadata
 * (`deletionGeneration`, `deletedBeforeAt`, deletion request) needed to invalidate old backups
 * and resume pending cloud deletion if offline.
 * Does NOT sign out or delete the Google/Auth account.
 */
async function wipeLocalUidAppDataOnly(uid: string): Promise<void> {
  if (!uid) return;

  if (uid.startsWith('guest_')) {
    await offlineRoomDb.purgeGuestLocalData(uid);
    await purgeScannedDocumentsForUid(uid).catch(() => 0);
    await userDriveCrypto.purgeUserVault(uid).catch(() => {});
    clearStorageMonitorCache(uid);
    if (typeof localStorage !== 'undefined') {
      const toDelete: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.startsWith('ghaule_guest_') ||
          key.startsWith('ghaule_gst_') ||
          key.startsWith(`ghaule_temp_${uid}`) ||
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
    await purgeScannedDocumentsForUid(uid).catch(() => 0);
    await userDriveCrypto.purgeUserVault(uid).catch(() => {});
    await offlineRoomDb.purgeUidLocalData(uid, {
      clearTombstones: true,
      preserveDeletionRequest: true,
    });
    clearStorageMonitorCache(uid);
    if (typeof localStorage !== 'undefined') {
      const uidPrefixes = [
        `ghaule_u_${uid}_`,
        `ghaule_uid_${uid}_`,
        `ghaule_synced_v_${uid}_`,
        `ghaule_draft_${uid}_`,
        `ghaule_temp_${uid}_`,
      ];
      const exactKeys = new Set([
        `ghaule_pending_sync_${uid}`,
        `ghaule_pending_sync_v1_${uid}`,
        `ghaule_last_cloud_pull_v1_${uid}`,
        `ghaule_firebase_last_pull_v1_${uid}`,
        `ghaule_firebase_last_backup_v1_${uid}`,
        `ghaule_last_synced_v1_${uid}`,
        `ghaule_last_failed_v1_${uid}`,
        `ghaule_room_records_v1_${uid}`,
        `ghaule_sync_queue_v1_${uid}`,
        `ghaule_perm_tombstones_v1_${uid}`,
        `ghaule_version_history_v1_${uid}`,
        `ghaule_vault_dek_v2_${uid}`,
        `ghaule_vault_wrapped_v3_${uid}`,
        `ghaule_devices_v1_${uid}`,
        `ghaule_devices_list_v1_${uid}`,
        `ghaule_storage_report_v1_${uid}`,
        `ghaule_storage_trends_v1_${uid}`,
        `ghaule_storage_cleanup_v1_${uid}`,
        `ghaule_auto_backup_cfg_v1_${uid}`,
        `ghaule_new_phone_restore_v1_${uid}`,
        `ghaule_migration_report_${uid}`,
        `ghaule_pre_migration_snapshot_${uid}`,
        `ghaule_mdm_schema_ver_${uid}`,
        `ghaule_sec_audit_v1_${uid}`,
        `ghaule_e2ee_mig_v1_${uid}`,
        `ghaule_recovery_report_v1_${uid}`,
        `ghaule_user_identity_${uid}`,
      ]);
      const toDelete: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        // Preserve monotonic deletionGeneration, deletedBeforeAt & minimal account deletion request state
        if (
          key === `ghaule_del_gen_v1_${uid}` ||
          key === `ghaule_del_before_v1_${uid}` ||
          key === `ghaule_acct_del_req_v1_${uid}`
        ) {
          continue;
        }
        if (
          exactKeys.has(key) ||
          uidPrefixes.some((p) => key.startsWith(p)) ||
          (key.startsWith('ghaule_milk_') && (key.endsWith(`_${uid}`) || key.includes(`_${uid}_`)))
        ) {
          toDelete.push(key);
          continue;
        }
        if (key.startsWith('ghaule_backup_') || key.startsWith('ghaule_temp_')) {
          try {
            const raw = localStorage.getItem(key) || '';
            if (key.includes(uid) || raw.includes(uid)) toDelete.push(key);
          } catch {}
        }
      }
      toDelete.forEach((k) => localStorage.removeItem(k));
    }
    syncEngine.resetUidSyncMetrics(uid);
  }

  // Clear temporary browser CacheStorage entries associated with user previews/drafts if present
  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (name.includes(uid) || name.includes('temp')) {
          await caches.delete(name).catch(() => false);
        }
      }
    }
  } catch {}

  clearNotificationMemoryCachesForUid(uid);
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

async function verifyZeroCloudDataForUid(uid: string): Promise<{
  verifiedCloudZero: boolean;
  verifiedStorageZero: boolean;
  backupsZero: boolean;
  backupInvalidated: boolean;
  devicesZero: boolean;
}> {
  const backupInvalidated =
    offlineRoomDb.getDeletionGeneration(uid) > 0 && offlineRoomDb.getDeletedBeforeAt(uid) > 0;
  const testTransport = (syncEngine as any).getTestTransportForVerification?.() || null;

  if (testTransport) {
    let remainingDocs = 0;
    let backupsRemaining = 0;
    let devicesRemaining = 0;
    for (const mod of VERIFY_USER_MODULES) {
      try {
        const recs = await testTransport.listModuleRecords(uid, mod, 0);
        if (Array.isArray(recs) && recs.length > 0) {
          remainingDocs += recs.length;
          if (mod === 'backups') backupsRemaining += recs.length;
          if (mod === 'devices') devicesRemaining += recs.length;
        }
      } catch {}
    }
    const verifiedStorageZero = await verifyUserStorageEmpty(uid);
    return {
      verifiedCloudZero: remainingDocs === 0,
      verifiedStorageZero,
      backupsZero: backupsRemaining === 0 && backupInvalidated,
      backupInvalidated,
      devicesZero: devicesRemaining === 0,
    };
  }

  if (auth?.currentUser?.uid !== uid) {
    return {
      verifiedCloudZero: false,
      verifiedStorageZero: false,
      backupsZero: false,
      backupInvalidated,
      devicesZero: false,
    };
  }

  let remainingDocs = 0;
  let backupsZero = true;
  let devicesZero = true;

  for (const mod of VERIFY_USER_MODULES) {
    try {
      const snap = await getDocs(query(collection(db, 'users', uid, mod), limit(1)));
      if (!snap.empty) {
        remainingDocs += snap.size;
        if (mod === 'backups') backupsZero = false;
        if (mod === 'devices') devicesZero = false;
      }
    } catch {}
  }

  const verifiedStorageZero = await verifyUserStorageEmpty(uid);

  return {
    verifiedCloudZero: remainingDocs === 0,
    verifiedStorageZero,
    backupsZero: backupsZero && backupInvalidated,
    backupInvalidated,
    devicesZero,
  };
}

async function performCloudDeletionForUid(
  uid: string,
  requestId: string
): Promise<{
  ok: boolean;
  cloudDeletedCount: number;
  storageDeletedCount: number;
  backupsDeletedCount?: number;
  devicesRevokedCount?: number;
  deletionGeneration?: number;
  deletedBeforeAt?: number;
  minDeviceRegisteredAfterAt?: number;
  backupInvalidatedBeforeAt?: number;
  verifiedCloudZero: boolean;
  verifiedStorageZero: boolean;
  stages: AccountDeletionStageReport;
}> {
  const testHandler = (globalThis as any).__GHAULE_TEST_ACCOUNT_DELETION_FN__;
  if (typeof testHandler === 'function') {
    const handlerRes = (await testHandler(uid, requestId)) || {};
    const verifiedCloudZero = handlerRes.verifiedCloudZero !== false;
    const verifiedStorageZero = handlerRes.verifiedStorageZero !== false;
    const deletedBeforeAt = Number(handlerRes.deletedBeforeAt || Date.now());
    if (handlerRes.deletionGeneration) {
      offlineRoomDb.setDeletionGeneration(uid, Number(handlerRes.deletionGeneration));
    }
    offlineRoomDb.setDeletedBeforeAt(uid, deletedBeforeAt);
    const stages: AccountDeletionStageReport = handlerRes.stages || {
      localDeletion: 'completed',
      firestoreDeletion: verifiedCloudZero ? 'completed' : 'failed',
      storageDeletion: verifiedStorageZero ? 'completed' : 'failed',
      backupDeletion: verifiedCloudZero ? 'completed' : 'failed',
      backupInvalidation: verifiedCloudZero ? 'completed' : 'failed',
      deviceRevocation: verifiedCloudZero ? 'completed' : 'failed',
      finalVerification: verifiedCloudZero && verifiedStorageZero ? 'completed' : 'failed',
    };
    return {
      ok: Boolean(
        handlerRes.ok !== false &&
          verifiedCloudZero &&
          verifiedStorageZero &&
          stages.finalVerification === 'completed'
      ),
      cloudDeletedCount: Number(handlerRes.cloudDeletedCount || 0),
      storageDeletedCount: Number(handlerRes.storageDeletedCount || 0),
      backupsDeletedCount: Number(handlerRes.backupsDeletedCount || 0),
      devicesRevokedCount: Number(handlerRes.devicesRevokedCount || 0),
      deletionGeneration: Number(handlerRes.deletionGeneration || offlineRoomDb.getDeletionGeneration(uid)),
      deletedBeforeAt,
      minDeviceRegisteredAfterAt: Number(handlerRes.minDeviceRegisteredAfterAt || deletedBeforeAt),
      backupInvalidatedBeforeAt: Number(handlerRes.backupInvalidatedBeforeAt || deletedBeforeAt),
      verifiedCloudZero,
      verifiedStorageZero,
      stages,
    };
  }

  if (!syncEngine.isOnline() || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
    throw new Error('Internet connection required to confirm cloud data deletion.');
  }

  const localDevicesCount = offlineRoomDb.getDeviceListForUid(uid).length;
  await keyEscrowManager.purgeCloudKeyVault(uid).catch(() => 0);

  // If a test transport is active in unit tests, use syncEngine.deleteAllUserCloudData directly
  const hasTestTransport = Boolean((syncEngine as any).isUsingTestTransport?.());
  if (hasTestTransport) {
    const res = await syncEngine.deleteAllUserCloudData(uid);
    const cutoff = offlineRoomDb.setDeletedBeforeAt(uid, Date.now());
    const verified = await verifyZeroCloudDataForUid(uid);
    const allOk =
      verified.verifiedCloudZero &&
      verified.verifiedStorageZero &&
      verified.backupInvalidated &&
      verified.devicesZero;
    return {
      ok: allOk,
      cloudDeletedCount: res.deletedDocs,
      storageDeletedCount: res.deletedFiles,
      devicesRevokedCount: localDevicesCount,
      deletionGeneration: offlineRoomDb.getDeletionGeneration(uid),
      deletedBeforeAt: cutoff,
      minDeviceRegisteredAfterAt: cutoff,
      backupInvalidatedBeforeAt: cutoff,
      verifiedCloudZero: verified.verifiedCloudZero,
      verifiedStorageZero: verified.verifiedStorageZero,
      stages: {
        localDeletion: 'completed',
        firestoreDeletion: verified.verifiedCloudZero ? 'completed' : 'failed',
        storageDeletion: verified.verifiedStorageZero ? 'completed' : 'failed',
        backupDeletion: verified.backupsZero ? 'completed' : 'failed',
        backupInvalidation: verified.backupInvalidated ? 'completed' : 'failed',
        deviceRevocation: verified.devicesZero ? 'completed' : 'failed',
        finalVerification: allOk ? 'completed' : 'failed',
      },
    };
  }

  // Primary server-side callable Cloud Function `DeleteMyAccountData`
  // (strictly derives owner UID from verified Firebase Auth token, writes tombstone,
  //  revokes pre-deletion devices, invalidates old backups, purges Firestore + Storage,
  //  and performs independent zero verification before completion).
  try {
    const { getFunctions, httpsCallable } = await import('firebase/functions');
    const { app } = await import('../firebase/config');
    if (app) {
      const functions = getFunctions(app, 'asia-south1');
      const fn = httpsCallable<{ uid: string; requestId: string }, any>(
        functions,
        'DeleteMyAccountData'
      );
      const res = await fn({ uid, requestId });
      const data = res?.data;
      if (data && typeof data === 'object') {
        if (typeof data.deletionGeneration === 'number' && data.deletionGeneration > 0) {
          offlineRoomDb.setDeletionGeneration(uid, data.deletionGeneration);
        }
        const serverDeletedBeforeAt = Number(data.deletedBeforeAt || data.tombstone?.deletedBeforeAt || 0);
        if (serverDeletedBeforeAt > 0) {
          offlineRoomDb.setDeletedBeforeAt(uid, serverDeletedBeforeAt);
        }

        const verifiedCloudZero = Boolean(data.verifiedCloudZero);
        const verifiedStorageZero = Boolean(data.verifiedStorageZero);
        const stages: AccountDeletionStageReport = data.stages || {
          localDeletion: 'completed',
          firestoreDeletion: verifiedCloudZero ? 'completed' : 'failed',
          storageDeletion: verifiedStorageZero ? 'completed' : 'failed',
          backupDeletion: verifiedCloudZero && verifiedStorageZero ? 'completed' : 'failed',
          backupInvalidation: data.backupInvalidated !== false ? 'completed' : 'failed',
          deviceRevocation: data.devicesRevoked !== false ? 'completed' : 'failed',
          finalVerification:
            data.ok && verifiedCloudZero && verifiedStorageZero ? 'completed' : 'failed',
        };
        if (!stages.backupInvalidation) {
          stages.backupInvalidation =
            data.backupInvalidated === false ? 'failed' : stages.backupDeletion;
        }

        if (data.ok && verifiedCloudZero && verifiedStorageZero) {
          await syncEngine.deleteAllUserCloudData(uid).catch(() => {});
        }

        return {
          ok: Boolean(
            data.ok &&
              verifiedCloudZero &&
              verifiedStorageZero &&
              stages.finalVerification === 'completed'
          ),
          cloudDeletedCount: Number(data.cloudDeletedCount || 0),
          storageDeletedCount: Number(data.storageDeletedCount || 0),
          backupsDeletedCount: Number(data.backupsDeletedCount || 0),
          devicesRevokedCount: Number(data.devicesRevokedCount || localDevicesCount),
          deletionGeneration: Number(
            data.deletionGeneration || offlineRoomDb.getDeletionGeneration(uid)
          ),
          deletedBeforeAt: serverDeletedBeforeAt || offlineRoomDb.getDeletedBeforeAt(uid),
          minDeviceRegisteredAfterAt: Number(
            data.minDeviceRegisteredAfterAt || serverDeletedBeforeAt || 0
          ),
          backupInvalidatedBeforeAt: Number(
            data.backupInvalidatedBeforeAt || serverDeletedBeforeAt || 0
          ),
          verifiedCloudZero,
          verifiedStorageZero,
          stages,
        };
      }
    }
  } catch (cfErr: any) {
    const code = String(cfErr?.code || '').toLowerCase();
    // Never mask security/auth/validation errors or claim deletion succeeded
    if (
      code.includes('permission-denied') ||
      code.includes('unauthenticated') ||
      code.includes('invalid-argument')
    ) {
      throw cfErr;
    }
    // Only fall through to verified client-SDK UID-scoped purge when callable itself is unavailable
  }

  const res = await syncEngine.deleteAllUserCloudData(uid);
  const cutoff = offlineRoomDb.setDeletedBeforeAt(uid, Date.now());
  const verified = await verifyZeroCloudDataForUid(uid);
  const allOk =
    verified.verifiedCloudZero &&
    verified.verifiedStorageZero &&
    verified.backupInvalidated &&
    verified.devicesZero;

  return {
    ok: allOk,
    cloudDeletedCount: res.deletedDocs,
    storageDeletedCount: res.deletedFiles,
    devicesRevokedCount: localDevicesCount,
    deletionGeneration: offlineRoomDb.getDeletionGeneration(uid),
    deletedBeforeAt: cutoff,
    minDeviceRegisteredAfterAt: cutoff,
    backupInvalidatedBeforeAt: cutoff,
    verifiedCloudZero: verified.verifiedCloudZero,
    verifiedStorageZero: verified.verifiedStorageZero,
    stages: {
      localDeletion: 'completed',
      firestoreDeletion: verified.verifiedCloudZero ? 'completed' : 'failed',
      storageDeletion: verified.verifiedStorageZero ? 'completed' : 'failed',
      backupDeletion: verified.backupsZero ? 'completed' : 'failed',
      backupInvalidation: verified.backupInvalidated ? 'completed' : 'failed',
      deviceRevocation: verified.devicesZero ? 'completed' : 'failed',
      finalVerification: allOk ? 'completed' : 'failed',
    },
  };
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
  if (!isGuest) {
    offlineRoomDb.setDeletedBeforeAt(uid, now);
  }
  const requestId = generateOperationId('acct_del');

  // Step 1: Immediate local wipe of all module data, E2EE vaults, backups, temp files, and caches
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
      deletedBeforeAt: now,
      state: 'Completed',
      status: 'Completed',
      requestedAt: now,
      updatedAt: Date.now(),
      confirmedAt: Date.now(),
      completedAt: Date.now(),
      retryCount: 0,
      localWiped: true,
      verifiedCloudZero: true,
      verifiedStorageZero: true,
      stages: {
        localDeletion: 'completed',
        firestoreDeletion: 'completed',
        storageDeletion: 'completed',
        backupDeletion: 'completed',
        backupInvalidation: 'completed',
        deviceRevocation: 'completed',
        finalVerification: 'completed',
      },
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
    emitUnifiedNotification({
      notificationId: notif.id,
      ownerUid: uid,
      title: notif.title,
      message: notif.message,
      type: 'data_deletion_completed',
      relatedModule: 'settings',
      relatedRecordId: requestId,
      skipCloudWrite: true,
      triggerOsPush: false,
    });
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
      deletedBeforeAt: now,
      state: 'Waiting for Internet',
      status: 'Waiting for Internet',
      requestedAt: now,
      updatedAt: now,
      retryCount: 0,
      localWiped: true,
      verifiedCloudZero: false,
      verifiedStorageZero: false,
      stages: makeOfflineStages(true),
    };
    offlineRoomDb.saveAccountDeletionRequest(waitingReq);
    emitUnifiedNotification({
      ownerUid: uid,
      title: 'Delete All My Data — Waiting for Internet',
      message: 'Local data is cleared. Cloud deletion will finish automatically when internet returns.',
      type: 'delete_data_status',
      relatedModule: 'settings',
      relatedRecordId: requestId,
      dedupKey: `del_wait_${requestId}`,
      skipCloudWrite: true,
      triggerOsPush: false,
    });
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
    deletedBeforeAt: offlineRoomDb.getDeletedBeforeAt(uid) || requestedAt,
    state: 'Request Submitted',
    status: 'Request Submitted',
    requestedAt,
    updatedAt: Date.now(),
    retryCount,
    localWiped: true,
    stages: {
      localDeletion: 'completed',
      firestoreDeletion: 'pending',
      storageDeletion: 'pending',
      backupDeletion: 'pending',
      backupInvalidation: 'pending',
      deviceRevocation: 'pending',
      finalVerification: 'pending',
    },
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

    // Re-wipe local caches & vaults to ensure zero leftover entries after cloud purge
    await wipeLocalUidAppDataOnly(uid);

    const allStagesConfirmed =
      cloudRes.ok &&
      cloudRes.verifiedCloudZero &&
      cloudRes.verifiedStorageZero &&
      cloudRes.stages.firestoreDeletion === 'completed' &&
      cloudRes.stages.storageDeletion === 'completed' &&
      cloudRes.stages.backupInvalidation !== 'failed' &&
      cloudRes.stages.deviceRevocation === 'completed' &&
      cloudRes.stages.finalVerification === 'completed';

    if (!allStagesConfirmed) {
      const failAt = Date.now();
      const partialReq: AccountDeletionRequest = {
        ...inProgressReq,
        deletionGeneration: cloudRes.deletionGeneration ?? deletionGeneration,
        deletedBeforeAt: cloudRes.deletedBeforeAt ?? inProgressReq.deletedBeforeAt,
        minDeviceRegisteredAfterAt: cloudRes.minDeviceRegisteredAfterAt,
        backupInvalidatedBeforeAt: cloudRes.backupInvalidatedBeforeAt,
        state: 'Partial Failure',
        status: 'Partial Failure',
        retryCount: retryCount + 1,
        cloudDeletedCount: cloudRes.cloudDeletedCount,
        storageDeletedCount: cloudRes.storageDeletedCount,
        backupsDeletedCount: cloudRes.backupsDeletedCount,
        devicesRevokedCount: cloudRes.devicesRevokedCount,
        verifiedCloudZero: cloudRes.verifiedCloudZero,
        verifiedStorageZero: cloudRes.verifiedStorageZero,
        stages: cloudRes.stages,
        lastError: 'Verification found remaining cloud items or unconfirmed stage. Please retry.',
        updatedAt: failAt,
      };
      offlineRoomDb.saveAccountDeletionRequest(partialReq);
      emitUnifiedNotification({
        ownerUid: uid,
        title: 'Delete All My Data — Partial Failure',
        message: partialReq.lastError || 'Cloud verification requires a retry.',
        type: 'delete_data_status',
        relatedModule: 'settings',
        relatedRecordId: requestId,
        dedupKey: `del_partial_${requestId}`,
        skipCloudWrite: true,
        triggerOsPush: false,
      });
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

    const confirmedAt = Date.now();
    const confirmedReq: AccountDeletionRequest = {
      ...inProgressReq,
      deletionGeneration: cloudRes.deletionGeneration ?? deletionGeneration,
      deletedBeforeAt: cloudRes.deletedBeforeAt ?? inProgressReq.deletedBeforeAt,
      minDeviceRegisteredAfterAt: cloudRes.minDeviceRegisteredAfterAt,
      backupInvalidatedBeforeAt: cloudRes.backupInvalidatedBeforeAt,
      state: 'Firebase Deletion Confirmed',
      status: 'Firebase Deletion Confirmed',
      confirmedAt,
      updatedAt: confirmedAt,
      cloudDeletedCount: cloudRes.cloudDeletedCount,
      storageDeletedCount: cloudRes.storageDeletedCount,
      backupsDeletedCount: cloudRes.backupsDeletedCount,
      devicesRevokedCount: cloudRes.devicesRevokedCount,
      verifiedCloudZero: true,
      verifiedStorageZero: true,
      stages: cloudRes.stages,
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
    invalidateAllClientStorageCaches(uid);
    void notifyBackendStorageCacheInvalidation();
    emitUnifiedNotification({
      notificationId: notif.id,
      ownerUid: uid,
      title: notif.title,
      message: notif.message,
      type: 'data_deletion_completed',
      relatedModule: 'settings',
      relatedRecordId: requestId,
      skipCloudWrite: true,
      triggerOsPush: false,
    });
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
      verifiedCloudZero: false,
      verifiedStorageZero: false,
      stages: {
        localDeletion: 'completed',
        firestoreDeletion: 'failed',
        storageDeletion: 'failed',
        backupDeletion: 'failed',
        backupInvalidation: 'failed',
        deviceRevocation: 'failed',
        finalVerification: 'failed',
      },
      lastError: String(err?.message || 'Cloud deletion interrupted').slice(0, 240),
      updatedAt: failAt,
    };
    offlineRoomDb.saveAccountDeletionRequest(partialReq);
    emitUnifiedNotification({
      ownerUid: uid,
      title: 'Delete All My Data — Partial Failure',
      message: partialReq.lastError || 'Cloud deletion was interrupted. Please retry.',
      type: 'delete_data_status',
      relatedModule: 'settings',
      relatedRecordId: requestId,
      dedupKey: `del_partial_${requestId}`,
      skipCloudWrite: true,
      triggerOsPush: false,
    });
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

export const resumePendingAccountDeletionIfAny = resumePendingAccountDeletion;

