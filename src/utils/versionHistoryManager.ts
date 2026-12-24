/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — VERSION HISTORY ENGINE (PART 2)
 *
 * Provides:
 * - Meaningful field-level diff comparison (Compare Versions)
 * - Safe Version Restoration preserving original recordId, creating a new incremented
 *   version, keeping complete history, and blocking permanently deleted records via
 *   local tombstones + server Permanent Deletion Registry.
 */

import { doc, getDoc, getDocs, collection, query, where, limit } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase/config';
import { syncEngine, DataUpdateCategory } from '../firebase/syncEngine';
import { offlineRoomDb, extractRecordDisplayName } from './offlineRoomDb';
import { isPermanentlyDeletedTombstone } from './recycleBinEngine';
import { VersionDiffItem, VersionHistoryEntry, generateOperationId } from './mdmTypes';

const IGNORED_DIFF_KEYS = new Set([
  'ownerUid',
  'recordId',
  'moduleName',
  'operationId',
  'syncStatus',
  'deletionGeneration',
  '_version',
  'version',
  'syncedAt',
  'serverUpdatedAt',
  'deleted',
  'deletionStatus',
]);

function humanizeFieldName(key: string): string {
  return String(key || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function computeVersionDiff(previousValues: any, currentValues: any): VersionDiffItem[] {
  const prevObj =
    previousValues && typeof previousValues === 'object' && !Array.isArray(previousValues)
      ? (previousValues as Record<string, unknown>)
      : {};
  const currObj =
    currentValues && typeof currentValues === 'object' && !Array.isArray(currentValues)
      ? (currentValues as Record<string, unknown>)
      : {};

  const allKeys = Array.from(new Set([...Object.keys(prevObj), ...Object.keys(currObj)])).sort();
  const diffs: VersionDiffItem[] = [];

  for (const key of allKeys) {
    if (IGNORED_DIFF_KEYS.has(key)) continue;
    const hasPrev = Object.prototype.hasOwnProperty.call(prevObj, key) && prevObj[key] !== undefined;
    const hasCurr = Object.prototype.hasOwnProperty.call(currObj, key) && currObj[key] !== undefined;
    const pVal = hasPrev ? prevObj[key] : undefined;
    const cVal = hasCurr ? currObj[key] : undefined;

    if (!hasPrev && hasCurr) {
      diffs.push({
        field: key,
        label: humanizeFieldName(key),
        previousValue: undefined,
        currentValue: cVal,
        changeType: 'added',
      });
    } else if (hasPrev && !hasCurr) {
      diffs.push({
        field: key,
        label: humanizeFieldName(key),
        previousValue: pVal,
        currentValue: undefined,
        changeType: 'removed',
      });
    } else if (JSON.stringify(pVal) !== JSON.stringify(cVal)) {
      diffs.push({
        field: key,
        label: humanizeFieldName(key),
        previousValue: pVal,
        currentValue: cVal,
        changeType: 'changed',
      });
    }
  }

  return diffs;
}

function getArrayModuleTarget(
  moduleName: string,
  snapshot: any
): { lsSuffix: string; updateCat: DataUpdateCategory } | null {
  const mod = String(moduleName || '').toLowerCase();
  const recType = String(snapshot?.recordType || '').toLowerCase();
  if (mod === 'notes') return { lsSuffix: 'notes', updateCat: 'notes' };
  if (mod === 'history' || mod === 'calculations') return { lsSuffix: 'calc_history', updateCat: 'history' };
  if (mod === 'customers' || mod === 'khata') return { lsSuffix: 'customers', updateCat: 'customers' };
  if (mod === 'milkdiary' || mod === 'dairy' || mod === 'milkrecords') {
    return { lsSuffix: 'milk_diary', updateCat: 'milkDiary' };
  }
  if (mod === 'byajledger' || mod === 'byaj') return { lsSuffix: 'byaj_ledger', updateCat: 'byaj' };
  if (recType === 'universal_bill' || mod === 'invoices') {
    return { lsSuffix: 'universal_bills_v2', updateCat: 'universalBills' };
  }
  if (recType === 'khet_jotai' || mod === 'tractor') {
    return { lsSuffix: 'khet_jotai_records', updateCat: 'khetJotai' };
  }
  if (recType === 'car_booking') {
    return { lsSuffix: 'car_booking_records', updateCat: 'carBooking' };
  }
  if (recType === 'calendar_reminder') {
    return { lsSuffix: 'app_reminders', updateCat: 'calendarReminders' };
  }
  if (mod === 'ramnaamjaap' || recType === 'jaap_session') {
    return { lsSuffix: 'ram_naam_jaap_sessions_v1', updateCat: 'ramNaamJaap' };
  }
  if (mod === 'savedrecords') {
    if (snapshot?.borrowerName || snapshot?.principal) return { lsSuffix: 'byaj_ledger', updateCat: 'byaj' };
    if (snapshot?.liters !== undefined || snapshot?.fat !== undefined) {
      return { lsSuffix: 'milk_diary', updateCat: 'milkDiary' };
    }
    return { lsSuffix: 'customers', updateCat: 'customers' };
  }
  return null;
}

function writeRestoredRecordToLocalStore(
  uid: string,
  entry: VersionHistoryEntry,
  restoredPayload: any
): DataUpdateCategory | null {
  if (typeof localStorage === 'undefined' || !uid || uid.startsWith('guest_')) return null;
  const prefix = `ghaule_u_${uid}_`;
  const target = getArrayModuleTarget(entry.moduleName, restoredPayload);

  if (target) {
    const lsKey = `${prefix}${target.lsSuffix}`;
    try {
      const raw = localStorage.getItem(lsKey);
      const list = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(list) ? list : [];
      const idx = arr.findIndex(
        (item: any) => String(item?.id || item?.recordId || '') === entry.recordId
      );
      const cleanItem = {
        ...(restoredPayload && typeof restoredPayload === 'object' ? restoredPayload : {}),
        id: entry.recordId,
        recordId: entry.recordId,
        ownerUid: uid,
        deleted: false,
      };
      if (idx >= 0) {
        arr[idx] = cleanItem;
      } else {
        arr.unshift(cleanItem);
      }
      localStorage.setItem(lsKey, JSON.stringify(arr));
      return target.updateCat;
    } catch {
      return target.updateCat;
    }
  }

  const modLower = String(entry.moduleName || '').toLowerCase();
  if (modLower === 'branding') {
    localStorage.setItem(`${prefix}dairy_branding_profile_v1`, JSON.stringify(restoredPayload));
    return 'branding';
  }
  if (modLower === 'privateprofile') {
    localStorage.setItem(`${prefix}private_profile_v1`, JSON.stringify(restoredPayload));
    return 'privateProfile';
  }
  if (modLower === 'bankinvestment' || modLower === 'bank') {
    localStorage.setItem(`${prefix}bank_investment_v2`, JSON.stringify(restoredPayload));
    return 'bankInvestment';
  }
  if (modLower === 'milkmanagement') {
    if (entry.recordId.startsWith('customer_') || restoredPayload?.ratePerLiter !== undefined) {
      return 'milkManagement';
    }
    return 'milkManagement';
  }
  return null;
}

export async function checkServerPermanentDeletionRegistry(
  uid: string,
  moduleName: string,
  recordId: string
): Promise<boolean> {
  if (!uid || uid.startsWith('guest_')) return false;
  if (offlineRoomDb.hasTombstone(uid, moduleName, recordId)) return true;
  if (isPermanentlyDeletedTombstone(uid, moduleName, recordId)) return true;

  const testChecker = (globalThis as any).__GHAULE_TEST_PERM_DELETE_CHECKER__;
  if (typeof testChecker === 'function') {
    const blocked = await testChecker(uid, moduleName, recordId);
    if (blocked) return true;
  }

  if (
    (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    !auth?.currentUser ||
    auth.currentUser.uid !== uid
  ) {
    return false;
  }

  try {
    const safeMod = String(moduleName || 'record').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 60);
    const safeId = String(recordId || 'id').replace(/[^a-zA-Z0-9_.\-:]/g, '_').slice(0, 120);
    const regSnap = await getDoc(
      doc(db, 'permanentDeletionRegistry', uid, 'records', `${safeMod}__${safeId}`)
    );
    if (regSnap.exists() && regSnap.data()?.permanent === true) {
      offlineRoomDb.upsertTombstone({
        recordId,
        ownerUid: uid,
        moduleName,
        originalCollection: moduleName,
        originalDocumentId: recordId,
        deletionGeneration: Number(regSnap.data()?.deletionGeneration || offlineRoomDb.getDeletionGeneration(uid)),
        deletedAt: Number(regSnap.data()?.deletedAt || Date.now()),
        operationId: String(regSnap.data()?.operationId || generateOperationId('tomb')),
        serverConfirmed: true,
      });
      return true;
    }

    const byIdSnap = await getDocs(
      query(
        collection(db, 'permanentDeletionRegistry', uid, 'records'),
        where('recordId', '==', recordId),
        limit(1)
      )
    );
    if (!byIdSnap.empty) {
      const regData = byIdSnap.docs[0].data() || {};
      offlineRoomDb.upsertTombstone({
        recordId,
        ownerUid: uid,
        moduleName,
        originalCollection: moduleName,
        originalDocumentId: recordId,
        deletionGeneration: Number(regData.deletionGeneration || offlineRoomDb.getDeletionGeneration(uid)),
        deletedAt: Number(regData.deletedAt || Date.now()),
        operationId: String(regData.operationId || generateOperationId('tomb')),
        serverConfirmed: true,
      });
      return true;
    }
  } catch {
    // non-fatal offline fallback
  }

  return false;
}

export function listFilteredVersionHistory(
  uid: string,
  options?: {
    moduleFilter?: string;
    recordId?: string;
    searchQuery?: string;
  }
): VersionHistoryEntry[] {
  if (!uid || uid.startsWith('guest_')) return [];
  const raw = offlineRoomDb.getVersionHistory(uid, options?.moduleFilter === 'all' ? undefined : options?.moduleFilter, options?.recordId);
  const q = String(options?.searchQuery || '').trim().toLowerCase();

  return raw
    .filter((entry) => {
      if (isPermanentlyDeletedTombstone(uid, entry.moduleName, entry.recordId)) return false;
      if (offlineRoomDb.hasTombstone(uid, entry.moduleName, entry.recordId)) return false;
      if (!q) return true;
      const name = (entry.recordName || extractRecordDisplayName(entry.moduleName, entry.recordId, entry.snapshot)).toLowerCase();
      return (
        name.includes(q) ||
        entry.recordId.toLowerCase().includes(q) ||
        entry.moduleName.toLowerCase().includes(q) ||
        `v${entry.version}`.includes(q)
      );
    })
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

export interface RestoreVersionResult {
  ok: boolean;
  blockedPermanentDelete?: boolean;
  recordId?: string;
  moduleName?: string;
  restoredVersion?: number;
  newVersionEntry?: VersionHistoryEntry | null;
  reason?: string;
}

export async function restoreVersionFromHistory(
  uid: string,
  versionId: string,
  options?: { nowMs?: number }
): Promise<RestoreVersionResult> {
  if (!uid || uid.startsWith('guest_') || !versionId) {
    return { ok: false, reason: 'Please sign in with your Google Account to restore versions.' };
  }

  const allEntries = offlineRoomDb.getVersionHistory(uid);
  const targetEntry = allEntries.find((v) => v.versionId === versionId);
  if (!targetEntry) {
    return { ok: false, reason: 'Selected version snapshot was not found.' };
  }

  if (targetEntry.ownerUid !== uid) {
    return { ok: false, reason: 'Access denied: version snapshot belongs to another account.' };
  }

  // Enforce anti-resurrection check locally + via server Permanent Deletion Registry
  const isPermanentlyDeleted = await checkServerPermanentDeletionRegistry(
    uid,
    targetEntry.moduleName,
    targetEntry.recordId
  );
  if (isPermanentlyDeleted) {
    return {
      ok: false,
      blockedPermanentDelete: true,
      recordId: targetEntry.recordId,
      moduleName: targetEntry.moduleName,
      reason: 'This record was permanently deleted and can no longer be restored from Version History.',
    };
  }

  const now = options?.nowMs ?? Date.now();
  const existingRecord = offlineRoomDb
    .getRecordsForUid(uid)
    .find((r) => r.recordId === targetEntry.recordId && r.module === targetEntry.moduleName);
  const maxVersionInHistory = allEntries
    .filter((v) => v.recordId === targetEntry.recordId && v.moduleName === targetEntry.moduleName)
    .reduce((acc, v) => Math.max(acc, Number(v.version || 1)), 1);
  const nextVersion = Math.max(Number(existingRecord?.version || 0), maxVersionInHistory, targetEntry.version) + 1;

  const baseSnapshot = targetEntry.updatedValues || targetEntry.snapshot || {};
  const restoredPayload = {
    ...(typeof baseSnapshot === 'object' && baseSnapshot !== null ? baseSnapshot : {}),
    id: targetEntry.recordId,
    recordId: targetEntry.recordId,
    ownerUid: uid,
    moduleName: targetEntry.moduleName,
    deleted: false,
    _version: nextVersion,
    updatedAt: now,
  };

  // Optional online server validation via Cloud Function if authenticated
  const isOnline =
    !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
    (typeof navigator === 'undefined' || navigator.onLine !== false);
  if (isOnline && auth?.currentUser?.uid === uid && functions) {
    try {
      const callable = httpsCallable<
        { versionId: string },
        { ok: boolean; recordId?: string; moduleName?: string; version?: number }
      >(functions, 'restoreVersionSnapshot');
      await callable({ versionId });
    } catch (err: any) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('permanently deleted')) {
        offlineRoomDb.upsertTombstone({
          recordId: targetEntry.recordId,
          ownerUid: uid,
          moduleName: targetEntry.moduleName,
          originalCollection: targetEntry.moduleName,
          originalDocumentId: targetEntry.recordId,
          deletionGeneration: offlineRoomDb.getDeletionGeneration(uid),
          deletedAt: now,
          operationId: generateOperationId('tomb'),
          serverConfirmed: true,
        });
        return {
          ok: false,
          blockedPermanentDelete: true,
          recordId: targetEntry.recordId,
          moduleName: targetEntry.moduleName,
          reason: 'This record was permanently deleted on the server and cannot be restored.',
        };
      }
      // If offline/unreached/version only created locally so far, proceed safely via Sync Queue
    }
  }

  // Write restored values back into localStorage store while preserving original recordId
  const updateCat = writeRestoredRecordToLocalStore(uid, targetEntry, restoredPayload);

  // Save via offlineRoomDb preserving original recordId & creating a NEW version snapshot (VERSION_RESTORE)
  const roomRecord = offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: targetEntry.moduleName,
    recordId: targetEntry.recordId,
    collectionPath: syncEngine.resolveCloudPath(uid, targetEntry.moduleName, targetEntry.recordId),
    action: 'set',
    payload: restoredPayload,
    updatedAt: now,
    version: nextVersion,
    operationType: 'VERSION_RESTORE',
    restoredFromVersionId: targetEntry.versionId,
  });

  if (!roomRecord) {
    return {
      ok: false,
      blockedPermanentDelete: true,
      reason: 'Could not restore record because it is permanently deleted.',
    };
  }

  if (updateCat) {
    syncEngine.notifyDataUpdate(updateCat);
  } else {
    syncEngine.notifyDataUpdate('settings');
  }

  if (isOnline && !(globalThis as any).__GHAULE_OFFLINE_TEST__) {
    void syncEngine.flushPendingQueue(uid);
  }

  const latestVersion = offlineRoomDb
    .getVersionHistory(uid, targetEntry.moduleName, targetEntry.recordId)
    .find((v) => v.version === nextVersion) || null;

  return {
    ok: true,
    recordId: targetEntry.recordId,
    moduleName: targetEntry.moduleName,
    restoredVersion: nextVersion,
    newVersionEntry: latestVersion,
  };
}
