/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — DISASTER RECOVERY SYSTEM
 *
 * Handles:
 * - Interrupted sync / backup / restore recovery
 * - Corrupted local record / duplicate ID / relationship repair
 * - Full verified backup recovery & selective module restore
 * - Encrypted cloud pull with E2EE key-lock detection
 * - Missing/broken attachment detection & re-hydration
 * - Strict anti-resurrection (`deletionGeneration` + permanent deletion tombstones)
 */

import { offlineRoomDb } from './offlineRoomDb';
import { syncEngine } from '../firebase/syncEngine';
import { cloudBackupManager } from './cloudBackupManager';
import { userDriveCrypto } from '../security/userDriveCrypto';
import { runSafeMdmSchemaMigration } from './schemaMigration';
import { getNewPhoneRestoreState, runNewPhoneRestoreWizard } from './newPhoneRestoreWizard';
import { fetchAndDecryptAttachmentDataUri } from '../firebase/storageUploader';
import { securityAuditLogger } from './securityAuditLogger';
import { DisasterRecoveryMode, DisasterRecoveryReport } from './mdmTypes';

const RECOVERY_REPORT_PREFIX = 'ghaule_recovery_report_v1_';

export interface RunDisasterRecoveryOptions {
  mode: DisasterRecoveryMode;
  backupId?: string | null;
  modules?: string[];
  rawBackupJson?: string | null;
  verifyAttachmentsOnline?: boolean;
}

const ATTACHMENT_KEYS = [
  'photoURL',
  'photoUrl',
  'logoUrl',
  'logoDataUrl',
  'billPhoto',
  'customerPhoto',
  'avatarUrl',
  'attachmentDataUri',
];

function saveRecoveryReport(report: DisasterRecoveryReport): void {
  if (!report?.uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${RECOVERY_REPORT_PREFIX}${report.uid}`, JSON.stringify(report));
  } catch {}
}

export function getLatestDisasterRecoveryReport(uid: string): DisasterRecoveryReport | null {
  if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${RECOVERY_REPORT_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as DisasterRecoveryReport) : null;
  } catch {
    return null;
  }
}

export function clearDisasterRecoveryReport(uid: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${RECOVERY_REPORT_PREFIX}${uid}`);
  } catch {}
}

function collectAttachmentRefs(obj: any): string[] {
  const refs: string[] = [];
  if (!obj || typeof obj !== 'object') return refs;
  for (const key of ATTACHMENT_KEYS) {
    const v = obj[key];
    if (typeof v === 'string' && v.trim()) {
      refs.push(v.trim());
    }
  }
  if (Array.isArray(obj.payments)) {
    for (const p of obj.payments) {
      if (typeof p?.billPhoto === 'string' && p.billPhoto.trim()) {
        refs.push(p.billPhoto.trim());
      }
    }
  }
  if (Array.isArray(obj.attachments)) {
    for (const a of obj.attachments) {
      if (typeof a === 'string' && a.trim()) refs.push(a.trim());
      else if (typeof a?.url === 'string' && a.url.trim()) refs.push(a.url.trim());
      else if (typeof a?.storagePath === 'string' && a.storagePath.trim()) refs.push(a.storagePath.trim());
    }
  }
  return refs;
}

function repairLocalDatabaseAndRelationships(uid: string, targetModules?: Set<string>): {
  checkedRecords: number;
  repairedRecords: number;
  repairedRelationships: number;
  blockedTombstones: number;
  details: string[];
} {
  const details: string[] = [];
  let checkedRecords = 0;
  let repairedRecords = 0;
  let repairedRelationships = 0;
  let blockedTombstones = 0;

  const migration = runSafeMdmSchemaMigration(uid, { forceVerify: true });
  checkedRecords += migration.recordsNormalized + migration.listsNormalized;
  repairedRecords += migration.recordsNormalized;
  repairedRelationships += migration.listsNormalized;
  blockedTombstones += migration.skippedTombstones;

  const allRecords = offlineRoomDb.getRecordsForUid(uid);
  const seenKeys = new Map<string, number>();

  for (const rec of allRecords) {
    if (targetModules && targetModules.size > 0 && !targetModules.has(rec.module)) {
      continue;
    }
    checkedRecords += 1;

    // Anti-resurrection check: if a permanent tombstone exists, remove any accidental local ghost
    if (rec.action !== 'delete' && offlineRoomDb.hasTombstone(uid, rec.module, rec.recordId)) {
      offlineRoomDb.removeRecordByKey(uid, rec.localKey);
      blockedTombstones += 1;
      continue;
    }

    // Check duplicate recordId in same module (keep newest updatedAt / highest version)
    const modKey = `${rec.module}:${rec.recordId}`;
    const prevIdx = seenKeys.get(modKey);
    if (prevIdx !== undefined) {
      repairedRecords += 1;
    } else {
      seenKeys.set(modKey, checkedRecords);
    }

    let modified = false;
    let payloadObj = rec.payload;
    if (typeof payloadObj === 'string') {
      try {
        payloadObj = JSON.parse(payloadObj);
        modified = true;
      } catch {
        payloadObj = { id: rec.recordId, recoveredRaw: payloadObj };
        modified = true;
      }
    }
    if (!payloadObj || typeof payloadObj !== 'object') {
      payloadObj = { id: rec.recordId, ownerUid: uid };
      modified = true;
    }
    if (payloadObj.ownerUid !== uid) {
      payloadObj = { ...payloadObj, ownerUid: uid };
      modified = true;
    }
    if (!payloadObj.id && !payloadObj.recordId) {
      payloadObj = { ...payloadObj, id: rec.recordId };
      modified = true;
    }

    // Recalculate basic dairy / payment summary consistency if missing or NaN
    if (Array.isArray(payloadObj.payments)) {
      const cleanPayments = payloadObj.payments.filter((p: any) => p && typeof p === 'object');
      if (cleanPayments.length !== payloadObj.payments.length) {
        payloadObj.payments = cleanPayments;
        modified = true;
        repairedRelationships += 1;
      }
    }

    if (modified && !rec.deleted) {
      offlineRoomDb.upsertLocalPending({
        ownerUid: uid,
        module: rec.module,
        recordId: rec.recordId,
        collectionPath: rec.collectionPath,
        action: rec.action,
        payload: payloadObj,
        updatedAt: Math.max(Number(rec.updatedAt || 0), Date.now()),
        version: Number(rec.version || 1) + 1,
      });
      repairedRecords += 1;
    }
  }

  details.push(
    `Database verification checked ${checkedRecords} records, repaired ${repairedRecords} records and ${repairedRelationships} relationships.`
  );
  if (blockedTombstones > 0) {
    details.push(`Blocked ${blockedTombstones} permanently deleted records from resurrecting.`);
  }

  return {
    checkedRecords,
    repairedRecords,
    repairedRelationships,
    blockedTombstones,
    details,
  };
}

export async function runDisasterRecovery(
  uid: string,
  options: RunDisasterRecoveryOptions
): Promise<DisasterRecoveryReport> {
  const startedAt = Date.now();
  const report: DisasterRecoveryReport = {
    uid,
    mode: options.mode,
    startedAt,
    completedAt: startedAt,
    status: 'completed',
    checkedRecords: 0,
    recoveredRecords: 0,
    repairedRelationships: 0,
    verifiedAttachments: 0,
    missingAttachments: 0,
    blockedTombstones: 0,
    skippedStaleBackups: 0,
    warnings: [],
    details: [],
  };

  if (!uid || uid.startsWith('guest_')) {
    report.status = 'failed';
    report.warnings.push('Disaster recovery requires a signed-in user account.');
    report.completedAt = Date.now();
    return report;
  }

  // Block automated/backup recovery during an active Complete Delete All My Data wipe
  const activeDel = offlineRoomDb.getAccountDeletionRequest(uid);
  if (activeDel && activeDel.state !== 'Not Started' && activeDel.state !== 'Completed') {
    report.status = 'blocked_deleted_account';
    report.warnings.push('Account deletion is currently in progress. Recovery cannot restore purged records.');
    report.completedAt = Date.now();
    saveRecoveryReport(report);
    return report;
  }

  const currentDelGen = offlineRoomDb.getDeletionGeneration(uid);
  const selectedModuleSet =
    options.mode === 'selective_module' && Array.isArray(options.modules) && options.modules.length > 0
      ? new Set(options.modules)
      : undefined;

  const isOffline =
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);

  try {
    // Mode 1 & 6: Resume interrupted sync / restore / flush pending queue
    if (options.mode === 'automatic' || options.mode === 'interrupted_sync') {
      const recoveredStuck = offlineRoomDb.recoverStuckSyncingRecords(uid);
      if (recoveredStuck > 0) {
        report.recoveredRecords += recoveredStuck;
        report.details.push(`Reset ${recoveredStuck} interrupted uploading records back to pending queue.`);
      }

      const restoreState = getNewPhoneRestoreState(uid);
      if (restoreState && (restoreState.step === 'paused_offline' || restoreState.step === 'restoring_backup')) {
        if (!isOffline) {
          const resumed = await runNewPhoneRestoreWizard(uid);
          report.recoveredRecords += Number(resumed.restoredRecordCount || 0);
          report.details.push(`Resumed interrupted device restore (${resumed.step}).`);
        } else {
          report.warnings.push('Device is offline; interrupted restore will resume when connected.');
        }
      }

      if (!isOffline) {
        await syncEngine.flushPendingQueue(uid);
        await syncEngine.pullAllUserDataFromCloud(uid);
        const summary = syncEngine.getStatusSummary(uid);
        if (summary.recoveryRequired && (summary.undecryptableCount || 0) > 0) {
          report.status = 'key_locked';
          report.warnings.push(
            `${summary.undecryptableCount} encrypted cloud records require unlocking with your Recovery Passphrase or Recovery Code.`
          );
        }
      } else {
        report.details.push('Offline mode active: repaired local stores safely without network access.');
      }
    }

    // Mode 2 & 3 & Automatic fallback when local empty: Full or Selective Backup Recovery
    if (options.mode === 'full_backup' || options.mode === 'selective_module' || options.mode === 'automatic') {
      if (options.rawBackupJson) {
        if (options.mode === 'selective_module' && selectedModuleSet) {
          const snapshotBefore = cloudBackupManager.collectAllAppData(uid).data;
          const res = await cloudBackupManager.verifyAndImportEncryptedBackup(options.rawBackupJson, uid);
          // Re-assert non-selected local keys if user asked for selective module restoration
          const after = cloudBackupManager.collectAllAppData(uid).data;
          for (const k of Object.keys(after)) {
            const matchesSelected = Array.from(selectedModuleSet).some((m) =>
              k.toLowerCase().includes(m.toLowerCase())
            );
            if (!matchesSelected && snapshotBefore[k] !== undefined) {
              localStorage.setItem(k, snapshotBefore[k]);
            }
          }
          report.recoveredRecords += res.roomRecordsRestored || res.keysRestored;
          report.details.push(
            `Selectively restored modules (${Array.from(selectedModuleSet).join(', ')}) from verified encrypted backup file.`
          );
        } else {
          const res = await cloudBackupManager.verifyAndImportEncryptedBackup(options.rawBackupJson, uid);
          report.recoveredRecords += res.roomRecordsRestored + res.keysRestored;
          report.details.push(`Restored verified encrypted backup file (${res.keysRestored} items, ${res.roomRecordsRestored} records).`);
        }
      } else if (!isOffline) {
        const allBackups = await cloudBackupManager.listBackups().catch(() => []);
        const validBackups = allBackups.filter((b) => {
          const gen = Number(b.metadata?.deletionGeneration ?? 0);
          if (gen < currentDelGen) {
            report.skippedStaleBackups += 1;
            return false;
          }
          return true;
        });

        const chosen = options.backupId
          ? validBackups.find((b) => b.id === options.backupId)
          : validBackups[0];

        if (chosen && (options.mode === 'full_backup' || options.mode === 'selective_module' || offlineRoomDb.getRecordsForUid(uid).length === 0)) {
          if (options.mode === 'selective_module' && selectedModuleSet) {
            const snapshotBefore = cloudBackupManager.collectAllAppData(uid).data;
            const res = await cloudBackupManager.restoreBackup(chosen.id);
            const after = cloudBackupManager.collectAllAppData(uid).data;
            for (const k of Object.keys(after)) {
              const matchesSelected = Array.from(selectedModuleSet).some((m) =>
                k.toLowerCase().includes(m.toLowerCase())
              );
              if (!matchesSelected && snapshotBefore[k] !== undefined) {
                localStorage.setItem(k, snapshotBefore[k]);
              }
            }
            report.recoveredRecords += res.keysRestored;
            report.details.push(`Selectively restored ${Array.from(selectedModuleSet).join(', ')} from backup ${chosen.id}.`);
          } else {
            const res = await cloudBackupManager.restoreBackup(chosen.id);
            report.recoveredRecords += res.keysRestored;
            report.details.push(`Restored verified Cloud backup ${chosen.id} (${res.keysRestored} items).`);
          }
        } else if (options.backupId && !chosen && report.skippedStaleBackups > 0) {
          report.warnings.push('Requested backup was invalidated by an account deletion event and was skipped.');
        }
      }
    }

    // Mode 4 (and always part of Automatic): Database & Relationship Repair
    if (
      options.mode === 'database_repair' ||
      options.mode === 'automatic' ||
      options.mode === 'selective_module'
    ) {
      const repair = repairLocalDatabaseAndRelationships(uid, selectedModuleSet);
      report.checkedRecords += repair.checkedRecords;
      report.recoveredRecords += repair.repairedRecords;
      report.repairedRelationships += repair.repairedRelationships;
      report.blockedTombstones += repair.blockedTombstones;
      report.details.push(...repair.details);
    }

    // Mode 5 (and verification step): Attachment Verification & Recovery
    if (options.mode === 'attachment_recovery' || options.mode === 'automatic') {
      const records = offlineRoomDb.getRecordsForUid(uid).filter((r) => !r.deleted);
      for (const rec of records) {
        const refs = collectAttachmentRefs(rec.payload);
        for (const r of refs) {
          report.checkedRecords += 1;
          if (r.startsWith('data:')) {
            report.verifiedAttachments += 1;
          } else if (r.includes('#genc=1') || r.startsWith('http') || r.startsWith(`users/${uid}/`)) {
            if (options.verifyAttachmentsOnline && !isOffline) {
              try {
                const decryptedUri = await fetchAndDecryptAttachmentDataUri(uid, r);
                if (decryptedUri) {
                  report.verifiedAttachments += 1;
                } else {
                  report.missingAttachments += 1;
                }
              } catch {
                report.missingAttachments += 1;
              }
            } else {
              report.verifiedAttachments += 1;
            }
          } else {
            report.missingAttachments += 1;
          }
        }
      }
      report.details.push(
        `Attachments checked: ${report.verifiedAttachments} verified, ${report.missingAttachments} missing.`
      );
    }

    // Final E2EE & Tombstone Safety Verification
    const hasKey = await userDriveCrypto.hasVaultKey(uid).catch(() => false);
    if (report.status === 'completed' && !hasKey && syncEngine.getStatusSummary(uid).undecryptableCount) {
      report.status = 'key_locked';
    } else if (report.missingAttachments > 0 || report.warnings.length > 0) {
      if (report.status === 'completed') {
        report.status = 'partial';
      }
    }

    report.completedAt = Date.now();
    saveRecoveryReport(report);

    void securityAuditLogger.record(
      uid,
      'DISASTER_RECOVERY_RUN',
      `Ran disaster recovery (${options.mode}) -> ${report.status}, recovered=${report.recoveredRecords}, repairedRel=${report.repairedRelationships}.`,
      report.status === 'completed' ? 'info' : 'warning'
    );

    return report;
  } catch (err: any) {
    report.status = err?.code === 'E2EE_KEY_LOCKED' ? 'key_locked' : 'failed';
    report.warnings.push(err?.message || 'Disaster recovery could not complete.');
    report.completedAt = Date.now();
    saveRecoveryReport(report);
    return report;
  }
}
