/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — AUTOMATIC NEW-PHONE RESTORE WIZARD (PART 2)
 *
 * Guarantees:
 * - Automatically detects when an empty/new device signs into an existing Google Account
 *   that already has Cloud records or verified backups.
 * - Verifies integrity (SHA-256) and anti-resurrection Permanent Deletion Registry / tombstones.
 * - Never overwrites newer existing records, never deletes Firebase data, and preserves original IDs.
 * - Supports resumable step checkpoints if network connectivity drops mid-restore.
 */

import { collection, getDocs, limit, query } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { syncEngine } from '../firebase/syncEngine';
import { offlineRoomDb } from './offlineRoomDb';
import { cloudBackupManager } from './cloudBackupManager';
import { NewPhoneRestoreState } from './mdmTypes';
import { securityAuditLogger } from './securityAuditLogger';

const RESTORE_STATE_PREFIX = 'ghaule_new_phone_restore_v1_';
const restoreListeners = new Set<() => void>();

function emitRestoreUpdate() {
  restoreListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

export function subscribeNewPhoneRestore(cb: () => void): () => void {
  restoreListeners.add(cb);
  return () => restoreListeners.delete(cb);
}

export function getNewPhoneRestoreState(uid: string): NewPhoneRestoreState | null {
  if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${RESTORE_STATE_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as NewPhoneRestoreState) : null;
  } catch {
    return null;
  }
}

export function saveNewPhoneRestoreState(state: NewPhoneRestoreState): void {
  if (!state?.ownerUid || state.ownerUid.startsWith('guest_') || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${RESTORE_STATE_PREFIX}${state.ownerUid}`, JSON.stringify(state));
  } catch {}
  emitRestoreUpdate();
}

export function dismissNewPhoneRestoreWizard(uid: string): void {
  const existing = getNewPhoneRestoreState(uid);
  if (existing) {
    saveNewPhoneRestoreState({ ...existing, dismissed: true, updatedAt: Date.now() });
  }
}

export function resetNewPhoneRestoreState(uid: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${RESTORE_STATE_PREFIX}${uid}`);
  } catch {}
  emitRestoreUpdate();
}

const DETECTION_MODULES = ['customers', 'notes', 'savedRecords', 'history', 'hamroPasal', 'milkManagement', 'bankInvestment'];

export async function detectNewPhoneRestoreOpportunity(
  uid: string
): Promise<NewPhoneRestoreState | null> {
  if (!uid || uid.startsWith('guest_')) return null;

  const existingState = getNewPhoneRestoreState(uid);
  if (existingState?.dismissed || existingState?.step === 'completed') {
    return existingState;
  }

  // If previous restore was interrupted while offline, allow resuming immediately
  if (existingState?.step === 'paused_offline' || existingState?.step === 'restoring_backup') {
    return existingState;
  }

  const localRoomCount = offlineRoomDb
    .getRecordsForUid(uid)
    .filter((r) => !r.deleted && r.module !== 'recycle_bin').length;
  const { data: localStorageData } = cloudBackupManager.collectAllAppData(uid);
  const localArrayEntries = Object.values(localStorageData).reduce((acc, v) => {
    try {
      const p = JSON.parse(v);
      return acc + (Array.isArray(p) ? p.length : 0);
    } catch {
      return acc;
    }
  }, 0);

  // Only treat as a new/empty phone if local storage is genuinely empty
  if (localRoomCount > 0 || localArrayEntries > 0) {
    return null;
  }

  const isOffline =
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);
  if (isOffline) return null;

  let cloudCount = 0;
  let latestBackupId: string | null = null;
  let latestBackupDate: string | null = null;

  const testDetector = (globalThis as any).__GHAULE_TEST_NEW_PHONE_CLOUD_DETECTOR__;
  if (typeof testDetector === 'function') {
    const info = await testDetector(uid);
    cloudCount = Number(info?.cloudRecordCount || 0);
    latestBackupId = info?.latestBackupId || null;
    latestBackupDate = info?.latestBackupDate || null;
  } else if (auth?.currentUser?.uid === uid) {
    try {
      for (const mod of DETECTION_MODULES) {
        const snap = await getDocs(query(collection(db, 'users', uid, mod), limit(5)));
        snap.forEach((d) => {
          if (d.data()?.deleted !== true) cloudCount += 1;
        });
      }
      const currentDelGen = offlineRoomDb.getDeletionGeneration(uid);
      const backups = (await cloudBackupManager.listBackups().catch(() => [])).filter(
        (b) => Number(b.metadata?.deletionGeneration ?? 0) >= currentDelGen
      );
      if (backups.length > 0) {
        latestBackupId = backups[0].id;
        latestBackupDate = backups[0].createdTime;
      }
    } catch {
      return null;
    }
  }

  if (cloudCount <= 0 && !latestBackupId) {
    return null;
  }

  const state: NewPhoneRestoreState = {
    ownerUid: uid,
    step: 'detecting',
    detectedCloudRecordCount: cloudCount,
    detectedBackupId: latestBackupId,
    detectedBackupDate: latestBackupDate,
    restoredRecordCount: 0,
    restoredVersionCount: 0,
    skippedTombstoneCount: 0,
    skippedConflictCount: 0,
    progressPct: 10,
    message: 'Cloud data from your Google Account is ready to restore onto this device.',
    updatedAt: Date.now(),
    dismissed: false,
  };
  saveNewPhoneRestoreState(state);
  return state;
}

export async function runNewPhoneRestoreWizard(
  uid: string,
  options?: { backupId?: string | null; onProgress?: (s: NewPhoneRestoreState) => void }
): Promise<NewPhoneRestoreState> {
  const prev = getNewPhoneRestoreState(uid);
  const update = (patch: Partial<NewPhoneRestoreState>): NewPhoneRestoreState => {
    const next: NewPhoneRestoreState = {
      ownerUid: uid,
      step: 'verifying',
      detectedCloudRecordCount: prev?.detectedCloudRecordCount || 0,
      detectedBackupId: options?.backupId ?? prev?.detectedBackupId ?? null,
      detectedBackupDate: prev?.detectedBackupDate ?? null,
      restoredRecordCount: prev?.restoredRecordCount || 0,
      restoredVersionCount: prev?.restoredVersionCount || 0,
      skippedTombstoneCount: prev?.skippedTombstoneCount || 0,
      skippedConflictCount: prev?.skippedConflictCount || 0,
      progressPct: 20,
      updatedAt: Date.now(),
      dismissed: false,
      ...patch,
    };
    saveNewPhoneRestoreState(next);
    options?.onProgress?.(next);
    return next;
  };

  if (
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  ) {
    return update({
      step: 'paused_offline',
      message: 'Internet connection paused. Restore can resume automatically once connected.',
    });
  }

  let state = update({
    step: 'verifying',
    progressPct: 25,
    message: 'Verifying your Google Account and permanent deletion safeguards...',
  });

  try {
    let restoredRecords = state.restoredRecordCount;
    let restoredVersions = state.restoredVersionCount;
    const backupToUse = options?.backupId ?? state.detectedBackupId;

    if (backupToUse) {
      state = update({
        step: 'restoring_backup',
        progressPct: 50,
        message: 'Verifying checksum and restoring latest verified backup...',
      });
      const testBackupRestorer = (globalThis as any).__GHAULE_TEST_BACKUP_RESTORER__;
      if (typeof testBackupRestorer === 'function') {
        const res = await testBackupRestorer(uid, backupToUse);
        restoredRecords += Number(res?.restoredRecordCount || 0);
        restoredVersions += Number(res?.restoredVersionCount || 0);
      } else {
        const res = await cloudBackupManager.restoreBackup(backupToUse);
        restoredRecords += Number(res.keysRestored || 0);
      }
    }

    state = update({
      step: 'merging_cloud',
      progressPct: 80,
      restoredRecordCount: restoredRecords,
      restoredVersionCount: restoredVersions,
      message: 'Syncing newer cloud records and Version History safely...',
    });

    const testCloudPuller = (globalThis as any).__GHAULE_TEST_CLOUD_PULLER__;
    if (typeof testCloudPuller === 'function') {
      const pullRes = await testCloudPuller(uid);
      restoredRecords += Number(pullRes?.restoredRecordCount || 0);
      restoredVersions += Number(pullRes?.restoredVersionCount || 0);
    } else if (auth?.currentUser?.uid === uid) {
      await syncEngine.pullAllUserDataFromCloud(uid);
      const summary = syncEngine.getStatusSummary(uid);
      if (summary.recoveryRequired && (summary.undecryptableCount || 0) > 0) {
        return update({
          step: 'error',
          progressPct: 85,
          message:
            'Your encrypted records require unlocking with your Recovery Passphrase or Recovery Code before restoring.',
        });
      }
    }

    const totalLocal = offlineRoomDb.getRecordsForUid(uid).filter((r) => !r.deleted).length;
    const totalVersions = offlineRoomDb.getVersionHistory(uid).length;

    const done = update({
      step: 'completed',
      progressPct: 100,
      restoredRecordCount: Math.max(restoredRecords, totalLocal),
      restoredVersionCount: Math.max(restoredVersions, totalVersions),
      message: 'Restore completed safely. All your records are ready offline and synced.',
    });

    void securityAuditLogger.record(
      uid,
      'NEW_PHONE_RESTORE_COMPLETED',
      `Completed new-device restore (${done.restoredRecordCount} records, ${done.restoredVersionCount} version entries).`,
      'info'
    );
    return done;
  } catch (err: any) {
    const offlineNow =
      Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
      (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (offlineNow) {
      return update({
        step: 'paused_offline',
        message: 'Restore paused because connection was lost. Tap Resume when online.',
      });
    }
    return update({
      step: 'error',
      message: err?.message || 'Could not complete restore cleanly. You can retry safely.',
    });
  }
}
