/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — SAFE BACKWARD-COMPATIBLE LOCAL SCHEMA MIGRATION (PART 1 + PART 2)
 *
 * Guarantees:
 * - Creates a local pre-migration rollback snapshot before upgrading schema versions.
 * - Never deletes or overwrites valid user business records or settings.
 * - Populates canonical MDM metadata, validates relationships, normalizes Recycle Bin,
 *   Sync Queue & Version History, and filters out tombstoned records.
 * - Produces a detailed persisted MigrationReport with optional safe rollback.
 */

import {
  CanonicalSyncStatus,
  MigrationReport,
  generateOperationId,
  mapMdmModuleToCanonicalCollection,
} from './mdmTypes';
import { offlineRoomDb, extractRecordDisplayName, type OfflineRoomRecord } from './offlineRoomDb';
import { isPermanentlyDeletedTombstone, RECYCLE_BIN_RETENTION_MS } from './recycleBinEngine';

export const CURRENT_MDM_SCHEMA_VERSION = 3;

const MIGRATION_VERSION_PREFIX = 'ghaule_mdm_schema_ver_';
const MIGRATION_REPORT_PREFIX = 'ghaule_migration_report_v1_';
const PRE_MIGRATION_SNAPSHOT_PREFIX = 'ghaule_pre_migration_snapshot_v1_';

const LOCAL_LIST_MODULES: Array<{ suffix: string; moduleName: string }> = [
  { suffix: 'notes', moduleName: 'notes' },
  { suffix: 'calc_history', moduleName: 'history' },
  { suffix: 'customers', moduleName: 'customers' },
  { suffix: 'milk_diary', moduleName: 'milkDiary' },
  { suffix: 'byaj_ledger', moduleName: 'byajLedger' },
  { suffix: 'universal_bills_v2', moduleName: 'savedRecords' },
  { suffix: 'khet_jotai_records', moduleName: 'savedRecords' },
  { suffix: 'car_booking_records', moduleName: 'savedRecords' },
  { suffix: 'app_reminders', moduleName: 'savedRecords' },
];

function mapRoomSyncStateToCanonical(state: OfflineRoomRecord['syncState']): CanonicalSyncStatus {
  switch (state) {
    case 'SYNCED':
      return 'SYNCED_TO_CLOUD';
    case 'SYNCING':
      return 'SYNCING';
    case 'FAILED':
      return 'SYNC_FAILED';
    case 'PENDING_UPLOAD':
      return 'WAITING_FOR_INTERNET';
    case 'LOCAL_SAVED':
    default:
      return 'SAVED_ON_PHONE';
  }
}

export interface MdmMigrationSummary {
  uid: string;
  fromVersion: number;
  toVersion: number;
  recordsNormalized: number;
  listsNormalized: number;
  skippedTombstones: number;
  report?: MigrationReport;
}

export function getLatestMigrationReport(uid: string): MigrationReport | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${MIGRATION_REPORT_PREFIX}${uid}`);
    return raw ? (JSON.parse(raw) as MigrationReport) : null;
  } catch {
    return null;
  }
}

export function getCurrentMdmSchemaVersion(uid: string): number {
  if (!uid || typeof localStorage === 'undefined') return CURRENT_MDM_SCHEMA_VERSION;
  return Number(localStorage.getItem(`${MIGRATION_VERSION_PREFIX}${uid}`) || '1') || 1;
}

export function hasPreMigrationSnapshot(uid: string): boolean {
  if (!uid || typeof localStorage === 'undefined') return false;
  return Boolean(localStorage.getItem(`${PRE_MIGRATION_SNAPSHOT_PREFIX}${uid}`));
}

function capturePreMigrationSnapshot(uid: string, fromVersion: number): number | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  const isGuest = uid.startsWith('guest_');
  const prefix = isGuest ? `ghaule_gst_${uid}_` : `ghaule_u_${uid}_`;
  const listDump: Record<string, string> = {};
  for (const { suffix } of LOCAL_LIST_MODULES) {
    const key = `${prefix}${suffix}`;
    const raw = localStorage.getItem(key);
    if (raw !== null) listDump[key] = raw;
  }
  const rbKey = `${prefix}recycle_bin_v1`;
  const rbRaw = localStorage.getItem(rbKey);
  if (rbRaw !== null) listDump[rbKey] = rbRaw;

  const createdAt = Date.now();
  const snapshot = {
    uid,
    fromVersion,
    createdAt,
    roomRecords: isGuest ? offlineRoomDb.getGuestLocalRecords(uid) : offlineRoomDb.getRecordsForUid(uid),
    versionHistory: isGuest ? [] : offlineRoomDb.getVersionHistory(uid),
    listDump,
  };
  try {
    localStorage.setItem(`${PRE_MIGRATION_SNAPSHOT_PREFIX}${uid}`, JSON.stringify(snapshot));
    return createdAt;
  } catch {
    return null;
  }
}

export function rollbackLastMigration(uid: string): { ok: boolean; restoredKeys: number; reason?: string } {
  if (!uid || typeof localStorage === 'undefined') {
    return { ok: false, restoredKeys: 0, reason: 'Local storage is not available.' };
  }
  const raw = localStorage.getItem(`${PRE_MIGRATION_SNAPSHOT_PREFIX}${uid}`);
  if (!raw) {
    return { ok: false, restoredKeys: 0, reason: 'No pre-migration snapshot found for this account.' };
  }
  try {
    const snap = JSON.parse(raw);
    const isGuest = uid.startsWith('guest_');
    let restoredKeys = 0;

    if (!isGuest && Array.isArray(snap.roomRecords)) {
      offlineRoomDb.replaceNormalizedRecordsForUid(uid, snap.roomRecords);
    }
    if (!isGuest && Array.isArray(snap.versionHistory)) {
      offlineRoomDb.replaceVersionHistoryForUid(uid, snap.versionHistory);
    }
    if (snap.listDump && typeof snap.listDump === 'object') {
      for (const [k, v] of Object.entries(snap.listDump)) {
        if (typeof v === 'string') {
          localStorage.setItem(k, v);
          restoredKeys += 1;
        }
      }
    }
    localStorage.setItem(`${MIGRATION_VERSION_PREFIX}${uid}`, String(snap.fromVersion || 2));

    const prevReport = getLatestMigrationReport(uid);
    const rolledBackReport: MigrationReport = {
      uid,
      previousVersion: CURRENT_MDM_SCHEMA_VERSION,
      newVersion: Number(snap.fromVersion || 2),
      totalFound: prevReport?.totalFound || 0,
      migratedCount: 0,
      attentionCount: 0,
      failedCount: 0,
      skippedTombstones: 0,
      relationshipsRepaired: 0,
      recycleBinNormalized: 0,
      syncQueueNormalized: 0,
      versionHistoryNormalized: 0,
      snapshotAvailable: true,
      snapshotCreatedAt: snap.createdAt || null,
      completedAt: Date.now(),
      status: 'rolled_back',
      details: ['Restored local data cleanly from pre-migration snapshot.'],
    };
    localStorage.setItem(`${MIGRATION_REPORT_PREFIX}${uid}`, JSON.stringify(rolledBackReport));
    return { ok: true, restoredKeys };
  } catch {
    return { ok: false, restoredKeys: 0, reason: 'Pre-migration snapshot could not be restored.' };
  }
}

export function runSafeMdmSchemaMigration(
  uid: string,
  options?: { forceVerify?: boolean }
): MdmMigrationSummary {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid || typeof localStorage === 'undefined') {
    return {
      uid: cleanUid,
      fromVersion: 0,
      toVersion: CURRENT_MDM_SCHEMA_VERSION,
      recordsNormalized: 0,
      listsNormalized: 0,
      skippedTombstones: 0,
    };
  }

  const verKey = `${MIGRATION_VERSION_PREFIX}${cleanUid}`;
  const prevVersion = Number(localStorage.getItem(verKey) || '1') || 1;
  const deletionGeneration = offlineRoomDb.getDeletionGeneration(cleanUid);
  const now = Date.now();

  let snapshotCreatedAt: number | null = null;
  if (prevVersion < CURRENT_MDM_SCHEMA_VERSION || !hasPreMigrationSnapshot(cleanUid)) {
    snapshotCreatedAt = capturePreMigrationSnapshot(cleanUid, prevVersion);
  } else {
    try {
      const existingSnap = JSON.parse(localStorage.getItem(`${PRE_MIGRATION_SNAPSHOT_PREFIX}${cleanUid}`) || '{}');
      snapshotCreatedAt = existingSnap.createdAt || null;
    } catch {}
  }

  let recordsNormalized = 0;
  let listsNormalized = 0;
  let skippedTombstones = 0;
  let relationshipsRepaired = 0;
  let recycleBinNormalized = 0;
  let syncQueueNormalized = 0;
  let versionHistoryNormalized = 0;
  let attentionCount = 0;
  let failedCount = 0;
  const details: string[] = [];

  // 1. Normalize OfflineRoomRecord entries in-place without destroying existing data
  const roomRecords = cleanUid.startsWith('guest_') ? [] : offlineRoomDb.getRecordsForUid(cleanUid);
  const patchedRecords: OfflineRoomRecord[] = [];
  for (const rec of roomRecords) {
    const isTombstoned =
      !rec.deleted &&
      rec.action !== 'delete' &&
      isPermanentlyDeletedTombstone(cleanUid, rec.module, rec.recordId);
    if (isTombstoned) {
      skippedTombstones += 1;
      continue;
    }

    const canonicalCollection = mapMdmModuleToCanonicalCollection(
      rec.module,
      rec.recordId,
      rec.payload
    );
    const nextSyncStatus = mapRoomSyncStateToCanonical(rec.syncState);
    const nextDeletionStatus =
      rec.deletionStatus ||
      (rec.deleted || rec.action === 'delete'
        ? rec.payload?.permanentlyDeleted
          ? 'permanently_deleted'
          : 'soft_deleted'
        : 'active');

    const needsPatch =
      !rec.operationId ||
      !rec.syncStatus ||
      !rec.deletionStatus ||
      rec.deletionGeneration === undefined ||
      !rec.canonicalCollection;

    if (needsPatch) {
      patchedRecords.push({
        ...rec,
        canonicalCollection,
        syncStatus: nextSyncStatus,
        deletionStatus: nextDeletionStatus,
        operationId: rec.operationId || generateOperationId('mig'),
        deletionGeneration: rec.deletionGeneration ?? deletionGeneration,
      });
      recordsNormalized += 1;
    } else {
      patchedRecords.push(rec);
    }
  }

  if (!cleanUid.startsWith('guest_') && (recordsNormalized > 0 || skippedTombstones > 0)) {
    offlineRoomDb.replaceNormalizedRecordsForUid(cleanUid, patchedRecords);
  }

  // 2. Backfill canonical metadata + validate parent-child relationships on per-UID list keys safely
  const isGuest = cleanUid.startsWith('guest_');
  const prefix = isGuest ? `ghaule_gst_${cleanUid}_` : `ghaule_u_${cleanUid}_`;
  let totalFound = roomRecords.length;

  for (const { suffix, moduleName } of LOCAL_LIST_MODULES) {
    const key = `${prefix}${suffix}`;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        attentionCount += 1;
        details.push(`Skipped non-list structure in ${suffix}`);
        continue;
      }
      totalFound += parsed.length;

      let changed = false;
      const nextArr: any[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') {
          attentionCount += 1;
          continue;
        }
        const id = String(item.id || item.recordId || '').trim() || generateOperationId('id');
        if (!item.id && !item.recordId) {
          relationshipsRepaired += 1;
          changed = true;
        }
        if (isPermanentlyDeletedTombstone(cleanUid, moduleName, id)) {
          skippedTombstones += 1;
          changed = true;
          continue;
        }

        let normalizedItem = { ...item };

        // Relationship normalization: Byaj payments & Customer transactions
        if (suffix === 'byaj_ledger' && normalizedItem.payments !== undefined) {
          if (!Array.isArray(normalizedItem.payments)) {
            normalizedItem.payments = [];
            relationshipsRepaired += 1;
            changed = true;
          } else {
            const fixedPayments = normalizedItem.payments
              .filter((p: any) => p && typeof p === 'object')
              .map((p: any, idx: number) => ({
                ...p,
                id: p.id || `pay_${id}_${idx}`,
                loanId: p.loanId || id,
              }));
            if (JSON.stringify(fixedPayments) !== JSON.stringify(normalizedItem.payments)) {
              normalizedItem.payments = fixedPayments;
              relationshipsRepaired += 1;
              changed = true;
            }
          }
        }
        if (suffix === 'customers' && normalizedItem.transactions !== undefined) {
          if (!Array.isArray(normalizedItem.transactions)) {
            normalizedItem.transactions = [];
            relationshipsRepaired += 1;
            changed = true;
          } else {
            const fixedTx = normalizedItem.transactions
              .filter((t: any) => t && typeof t === 'object')
              .map((t: any, idx: number) => ({
                ...t,
                id: t.id || `tx_${id}_${idx}`,
                customerId: t.customerId || id,
              }));
            if (JSON.stringify(fixedTx) !== JSON.stringify(normalizedItem.transactions)) {
              normalizedItem.transactions = fixedTx;
              relationshipsRepaired += 1;
              changed = true;
            }
          }
        }

        const missingMeta =
          !normalizedItem.recordId ||
          !normalizedItem.ownerUid ||
          !normalizedItem.moduleName ||
          !normalizedItem.createdAt ||
          !normalizedItem.updatedAt ||
          !normalizedItem.version ||
          !normalizedItem.operationId;

        if (missingMeta) {
          const ts = Number(
            normalizedItem.updatedAt || normalizedItem.createdAt || normalizedItem.timestamp || now
          );
          normalizedItem = {
            ...normalizedItem,
            id: normalizedItem.id || id,
            recordId: normalizedItem.recordId || id,
            ownerUid: normalizedItem.ownerUid || cleanUid,
            moduleName: normalizedItem.moduleName || moduleName,
            createdAt: Number(normalizedItem.createdAt || normalizedItem.timestamp || ts),
            updatedAt: Number(normalizedItem.updatedAt || ts),
            version: Number(normalizedItem.version || 1),
            syncStatus: normalizedItem.syncStatus || (isGuest ? 'SAVED_ON_PHONE' : 'WAITING_FOR_INTERNET'),
            deletionStatus: normalizedItem.deletionStatus || 'active',
            operationId: normalizedItem.operationId || generateOperationId('rec'),
            deletionGeneration: normalizedItem.deletionGeneration ?? deletionGeneration,
          };
          changed = true;
        }
        nextArr.push(normalizedItem);
      }

      if (changed) {
        localStorage.setItem(key, JSON.stringify(nextArr));
        listsNormalized += 1;
      }
    } catch {
      failedCount += 1;
      details.push(`Failed reading ${suffix}; kept original data untouched.`);
    }
  }

  // 3. Validate & normalize Recycle Bin retention metadata
  const rbKey = `${prefix}recycle_bin_v1`;
  try {
    const rbRaw = localStorage.getItem(rbKey);
    if (rbRaw) {
      const rbParsed = JSON.parse(rbRaw);
      if (Array.isArray(rbParsed)) {
        totalFound += rbParsed.length;
        let rbChanged = false;
        const rbNext = rbParsed.map((r: any) => {
          if (!r || typeof r !== 'object') return r;
          const deletedAt = Number(r.deletedAt || now);
          const expiresAt = Number(r.expiresAtMs || r.expiresAt || deletedAt + RECYCLE_BIN_RETENTION_MS);
          if (!r.expiresAtMs || !r.deletionStatus || !r.recordId) {
            rbChanged = true;
            recycleBinNormalized += 1;
            return {
              ...r,
              recordId: r.recordId || r.id || generateOperationId('rb'),
              deletionStatus: r.deletionStatus || 'active',
              deletedAt,
              expiresAt,
              expiresAtMs: expiresAt,
            };
          }
          return r;
        });
        if (rbChanged) {
          localStorage.setItem(rbKey, JSON.stringify(rbNext));
        }
      }
    }
  } catch {
    attentionCount += 1;
  }

  // 4. Normalize Sync Queue & Version History entries (non-guest)
  if (!isGuest) {
    const repairedQueue = offlineRoomDb.repairQueuedRecordsForUid(cleanUid);
    syncQueueNormalized = repairedQueue;

    const existingVersions = offlineRoomDb.getVersionHistory(cleanUid);
    totalFound += existingVersions.length;
    let vhChanged = false;
    const normalizedVersions = existingVersions.map((v) => {
      const needsName = !v.recordName;
      const needsUpdatedVals = v.updatedValues === undefined;
      if (needsName || needsUpdatedVals) {
        vhChanged = true;
        versionHistoryNormalized += 1;
        return {
          ...v,
          recordName:
            v.recordName || extractRecordDisplayName(v.moduleName, v.recordId, v.snapshot, v.previousValues),
          updatedValues: v.updatedValues ?? v.snapshot,
          deletionGeneration: v.deletionGeneration ?? deletionGeneration,
        };
      }
      return v;
    });
    if (vhChanged) {
      offlineRoomDb.replaceVersionHistoryForUid(cleanUid, normalizedVersions);
    }
  }

  const migratedTotal =
    recordsNormalized +
    listsNormalized +
    relationshipsRepaired +
    recycleBinNormalized +
    syncQueueNormalized +
    versionHistoryNormalized;

  if (details.length === 0) {
    details.push(
      migratedTotal > 0 || options?.forceVerify
        ? `Verified ${totalFound} item(s); normalized ${migratedTotal} entry(s), skipped ${skippedTombstones} tombstone(s).`
        : `All ${totalFound} record(s) already match Schema v${CURRENT_MDM_SCHEMA_VERSION}.`
    );
  }

  const report: MigrationReport = {
    uid: cleanUid,
    previousVersion: prevVersion,
    newVersion: CURRENT_MDM_SCHEMA_VERSION,
    totalFound,
    migratedCount: migratedTotal,
    attentionCount,
    failedCount,
    skippedTombstones,
    relationshipsRepaired,
    recycleBinNormalized,
    syncQueueNormalized,
    versionHistoryNormalized,
    snapshotAvailable: Boolean(snapshotCreatedAt || hasPreMigrationSnapshot(cleanUid)),
    snapshotCreatedAt,
    completedAt: now,
    status: failedCount > 0 ? 'needs_attention' : attentionCount > 0 ? 'needs_attention' : 'completed',
    details,
  };

  try {
    localStorage.setItem(verKey, String(CURRENT_MDM_SCHEMA_VERSION));
    localStorage.setItem(`${MIGRATION_REPORT_PREFIX}${cleanUid}`, JSON.stringify(report));
  } catch {}

  return {
    uid: cleanUid,
    fromVersion: prevVersion,
    toVersion: CURRENT_MDM_SCHEMA_VERSION,
    recordsNormalized,
    listsNormalized,
    skippedTombstones,
    report,
  };
}
