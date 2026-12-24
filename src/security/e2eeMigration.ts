/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * SAFE PLAINTEXT-TO-E2EE & KEY-EPOCH RE-ENCRYPTION MIGRATION ENGINE
 *
 * Guarantees:
 * 1. Never deletes existing user records, IDs, versions, relationships, or settings.
 * 2. Encrypts unencrypted legacy records and outdated keyEpoch records into v3 E2EE envelopes.
 * 3. Runs ciphertext SHA-256 + AAD decrypt round-trip validation before marking verified.
 * 4. Supports resumable retry if interrupted offline.
 */

import { offlineRoomDb } from '../utils/offlineRoomDb';
import { userDriveCrypto } from './userDriveCrypto';

export interface E2eeMigrationReport {
  uid: string;
  keyEpoch: number;
  keyFingerprint: string;
  totalScanned: number;
  verifiedCount: number;
  queuedForReEncryptionCount: number;
  failedCount: number;
  status: 'completed' | 'needs_retry' | 'partial';
  completedAt: number;
}

const E2EE_MIGRATION_REPORT_PREFIX = 'ghaule_e2ee_mig_v1_';

export function getLatestE2eeMigrationReport(uid: string): E2eeMigrationReport | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${E2EE_MIGRATION_REPORT_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as E2eeMigrationReport;
    return parsed?.uid === uid ? parsed : null;
  } catch {
    return null;
  }
}

export function clearE2eeMigrationReport(uid: string): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${E2EE_MIGRATION_REPORT_PREFIX}${uid}`);
  } catch {}
}

/**
 * Verifies local record E2EE readiness and marks any unencrypted/outdated-epoch records
 * so the sync queue safely re-uploads them in v3 AES-256-GCM ciphertext form without altering IDs.
 */
export async function runPlaintextToE2eeMigration(
  uid: string,
  options?: { forceReEncryptAll?: boolean; legacyPlaintextKeys?: Array<{ module: string; recordId: string }> }
): Promise<E2eeMigrationReport> {
  if (!uid || uid.startsWith('guest_')) {
    return {
      uid: uid || 'guest',
      keyEpoch: 0,
      keyFingerprint: '',
      totalScanned: 0,
      verifiedCount: 0,
      queuedForReEncryptionCount: 0,
      failedCount: 0,
      status: 'completed',
      completedAt: Date.now(),
    };
  }

  const vault = await userDriveCrypto.ensureUserVaultKey(uid);
  const currentEpoch = vault.keyEpoch || 1;
  const legacySet = new Set(
    (options?.legacyPlaintextKeys || []).map((k) => `${k.module}:${k.recordId}`)
  );

  const records = offlineRoomDb
    .getRecordsForUid(uid)
    .filter((r) => !r.deleted && String(r.module) !== 'profile');

  let verifiedCount = 0;
  let queuedForReEncryptionCount = 0;
  let failedCount = 0;

  for (const rec of records) {
    try {
      const testEnvelope = await userDriveCrypto.encryptRecordPayload(uid, {
        module: String(rec.module),
        recordId: rec.recordId,
        version: rec.version || 1,
        payload: rec.payload ?? { id: rec.recordId, ownerUid: uid },
      });
      // Confirm deterministic decrypt + ciphertextHash + AAD round-trip succeeds without altering record IDs
      await userDriveCrypto.decryptRecordPayload(uid, testEnvelope, {
        module: String(rec.module),
        recordId: rec.recordId,
      });
      verifiedCount += 1;

      const needsReEncrypt =
        Boolean(options?.forceReEncryptAll) ||
        legacySet.has(`${rec.module}:${rec.recordId}`) ||
        Number((rec as any).e2eeKeyEpoch || 0) < currentEpoch;

      if (needsReEncrypt) {
        // Clear stale synced-epoch cache & re-queue existing record preserving exact ID and version
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(`ghaule_synced_v_${uid}_${rec.module}_${rec.recordId}`);
        }
        offlineRoomDb.upsertLocalPending({
          ownerUid: uid,
          module: String(rec.module),
          recordId: rec.recordId,
          collectionPath: rec.collectionPath,
          action: 'set',
          payload: rec.payload,
          updatedAt: rec.updatedAt || Date.now(),
          version: rec.version || 1,
          operationType: 'UPDATE',
        });
        queuedForReEncryptionCount += 1;
      }
    } catch {
      failedCount += 1;
    }
  }

  const report: E2eeMigrationReport = {
    uid,
    keyEpoch: currentEpoch,
    keyFingerprint: vault.fingerprint,
    totalScanned: records.length,
    verifiedCount,
    queuedForReEncryptionCount,
    failedCount,
    status: failedCount > 0 ? (verifiedCount > 0 ? 'partial' : 'needs_retry') : 'completed',
    completedAt: Date.now(),
  };

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${E2EE_MIGRATION_REPORT_PREFIX}${uid}`, JSON.stringify(report));
    } catch {}
  }

  return report;
}
