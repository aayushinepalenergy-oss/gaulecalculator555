/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — SERVER-SIDE USER-WISE COMPLETE DATA DELETION ENGINE
 *
 * Security & Reliability Guarantees:
 * - Derives ownership strictly from verified Firebase Auth UID (`authUid`).
 *   Any client-supplied UID mismatch is immediately rejected.
 * - Paginated, resumable, and idempotent Firestore + Firebase Storage purge.
 * - Locks writes, blocks stale sync operations via monotonic `deletionGeneration` + `deletedBeforeAt`,
 *   invalidates all prior backup generations, and revokes pre-deletion device authorizations.
 * - Preserves ONLY a minimal non-PII deletion tombstone (`/deletionTombstones/{uid}` & `/accountDeletionRequests/{uid}`)
 *   so old devices and pre-wipe backups can never resurrect deleted data.
 * - Independently verifies Firestore zero, Storage zero, backup invalidation, and device revocation
 *   before reporting completion. Never touches any other user's UID or Firebase Auth user account.
 */

export type ServerDeletionStageStatus = 'pending' | 'completed' | 'failed';

export interface ServerDeletionStageReport {
  localDeletion: ServerDeletionStageStatus;
  firestoreDeletion: ServerDeletionStageStatus;
  storageDeletion: ServerDeletionStageStatus;
  backupInvalidation: ServerDeletionStageStatus;
  backupDeletion: ServerDeletionStageStatus;
  deviceRevocation: ServerDeletionStageStatus;
  finalVerification: ServerDeletionStageStatus;
}

export interface MinimalDeletionTombstone {
  uid: string;
  requestId: string;
  deletionGeneration: number;
  deletedBeforeAt: number;
  minDeviceRegisteredAfterAt: number;
  backupInvalidatedBeforeAt: number;
  status: 'Deletion in Progress' | 'Partial Failure' | 'Completed';
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
}

export interface ServerWipeResult {
  ok: boolean;
  deletedUid: string;
  requestId: string;
  idempotentReplay: boolean;
  resumed: boolean;
  cloudDeletedCount: number;
  storageDeletedCount: number;
  backupsDeletedCount: number;
  devicesRevokedCount: number;
  deletionGeneration: number;
  deletedBeforeAt: number;
  verifiedCloudZero: boolean;
  verifiedStorageZero: boolean;
  verifiedBackupsInvalidated: boolean;
  verifiedDevicesRevoked: boolean;
  stages: ServerDeletionStageReport;
}

export interface WipeBackendAdapter {
  nowMs(): number;
  getRequestState(uid: string): Promise<Record<string, any> | null>;
  saveRequestState(uid: string, patch: Record<string, any>): Promise<void>;
  getTombstone(uid: string): Promise<Record<string, any> | null>;
  saveTombstone(uid: string, data: MinimalDeletionTombstone): Promise<void>;
  getSyncMetadataGen(uid: string): Promise<number>;
  setWriteLock(uid: string, payload: Record<string, any>): Promise<void>;
  listUserSubcollections(uid: string): Promise<string[]>;
  deleteSubcollectionPage(
    uid: string,
    subcollection: string,
    pageSize: number
  ): Promise<{ deletedCount: number; hasMore: boolean }>;
  deleteUserRootDoc(uid: string): Promise<void>;
  deleteQueryOwnedDocsPage(
    collectionName: string,
    uid: string,
    pageSize: number
  ): Promise<{ deletedCount: number; hasMore: boolean }>;
  deleteUidSubcollectionTreePage(
    rootCollection: string,
    uid: string,
    subcollection: string | null,
    pageSize: number
  ): Promise<{ deletedCount: number; hasMore: boolean }>;
  deleteDocIfExists(collectionName: string, docId: string): Promise<boolean>;
  revokeAllPreDeletionDevices(
    uid: string,
    params: { cutoffMs: number; requestId: string; deletionGeneration: number }
  ): Promise<{ revokedCount: number }>;
  deleteStoragePrefixPage(
    prefix: string,
    pageSize: number,
    pageToken?: string
  ): Promise<{ deletedCount: number; nextPageToken?: string }>;
  verifyUserFirestoreEmpty(uid: string): Promise<{ empty: boolean; remainingPaths: string[] }>;
  verifyUserStorageEmpty(
    uid: string,
    prefixes: string[]
  ): Promise<{ empty: boolean; remainingFiles: string[] }>;
  verifyBackupInvalidation(uid: string, expectedGen: number, cutoffMs: number): Promise<boolean>;
  verifyPreDeletionDevicesRevoked(uid: string, cutoffMs: number): Promise<boolean>;
  writeCompletionNotification(uid: string, confirmedAt: number): Promise<void>;
}

export class WipePermissionError extends Error {
  public readonly code: 'unauthenticated' | 'permission-denied' | 'invalid-argument' | 'internal';
  constructor(
    code: 'unauthenticated' | 'permission-denied' | 'invalid-argument' | 'internal',
    message: string
  ) {
    super(message);
    this.code = code;
    this.name = 'WipePermissionError';
  }
}

export function buildUserStoragePrefixes(uid: string): string[] {
  return [
    `users/${uid}/`,
    `direct_ads/requests/${uid}/`,
    `backups/${uid}/`,
    `attachments/${uid}/`,
    `invoices/${uid}/`,
    `documents/${uid}/`,
    `temporary/${uid}/`,
    `temp/${uid}/`,
  ];
}

export function buildUserStorageVerifySubprefixes(uid: string): string[] {
  return [
    `users/${uid}/`,
    `users/${uid}/attachments/`,
    `users/${uid}/invoices/`,
    `users/${uid}/documents/`,
    `users/${uid}/backups/`,
    `users/${uid}/temporary/`,
    `users/${uid}/temp/`,
    `users/${uid}/profile/`,
    `users/${uid}/receipts/`,
    `users/${uid}/photos/`,
    `users/${uid}/scanned/`,
    `direct_ads/requests/${uid}/`,
    `backups/${uid}/`,
    `attachments/${uid}/`,
    `invoices/${uid}/`,
    `documents/${uid}/`,
    `temporary/${uid}/`,
    `temp/${uid}/`,
  ];
}

const KNOWN_USER_SUBCOLLECTIONS = [
  'profile',
  'invoices',
  'incomeExpense',
  'goldSilver',
  'recycleBin',
  'versionHistory',
  'devices',
  'syncMetadata',
  'auditLogs',
  'notifications',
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
  'shop',
  'hamroPasal',
  'bank',
  'milkManagement',
  'bankInvestment',
  'income_expense',
  'tractor',
  'settings',
  'branding',
  'privateProfile',
  'ramNaamJaap',
  'sharedHisabIndex',
  'savedSharedHisab',
  'documents',
  'photos',
  'backups',
  'recycle_bin',
  'securityAuditLogs',
  'keyVault',
];

const MAX_PAGES_PER_COLLECTION = 500;

export async function executeServerAccountDataWipe(
  adapter: WipeBackendAdapter,
  input: {
    authUid: string | undefined | null;
    bodyUid?: string | null;
    requestId?: string | null;
    pageSize?: number;
  }
): Promise<ServerWipeResult> {
  const authUid = typeof input.authUid === 'string' ? input.authUid.trim() : '';
  if (!authUid || authUid.startsWith('guest_')) {
    throw new WipePermissionError('unauthenticated', 'Authenticated owner account required.');
  }

  const bodyUid = typeof input.bodyUid === 'string' ? input.bodyUid.trim() : '';
  if (bodyUid && bodyUid !== authUid) {
    throw new WipePermissionError(
      'permission-denied',
      'Cannot delete another user account. Authenticated UID mismatch.'
    );
  }

  const uid = authUid;
  const pageSize = Math.max(10, Math.min(400, Number(input.pageSize || 200)));
  const rawReqId = typeof input.requestId === 'string' ? input.requestId.trim() : '';
  if (rawReqId && !/^[a-zA-Z0-9_.\-:]{3,160}$/.test(rawReqId)) {
    throw new WipePermissionError('invalid-argument', 'Invalid deletion requestId.');
  }
  const serverNowMs = adapter.nowMs();
  const requestId = rawReqId || `acct_del_${serverNowMs}_${Math.random().toString(36).slice(2, 8)}`;

  const existingReq = await adapter.getRequestState(uid).catch(() => null);
  const existingTomb = await adapter.getTombstone(uid).catch(() => null);

  // Idempotency guard: if this exact requestId already completed, verify live zero state and return safely
  const sameRequestCompleted =
    existingReq &&
    existingReq.requestId === requestId &&
    (existingReq.status === 'Firebase Deletion Confirmed' || existingReq.status === 'Completed');

  if (sameRequestCompleted) {
    const storageVerifyPrefixes = buildUserStorageVerifySubprefixes(uid);
    const fsCheck = await adapter.verifyUserFirestoreEmpty(uid);
    const stCheck = await adapter.verifyUserStorageEmpty(uid, storageVerifyPrefixes);
    const gen = Number(
      existingTomb?.deletionGeneration || existingReq.deletionGeneration || 1
    );
    const cutoff = Number(
      existingTomb?.deletedBeforeAt || existingReq.deletedBeforeAt || existingReq.requestedAt || serverNowMs
    );
    const bakOk = await adapter.verifyBackupInvalidation(uid, gen, cutoff);
    const devOk = await adapter.verifyPreDeletionDevicesRevoked(uid, cutoff);

    if (fsCheck.empty && stCheck.empty && bakOk && devOk) {
      return {
        ok: true,
        deletedUid: uid,
        requestId,
        idempotentReplay: true,
        resumed: false,
        cloudDeletedCount: Number(existingReq.cloudDeletedCount || 0),
        storageDeletedCount: Number(existingReq.storageDeletedCount || 0),
        backupsDeletedCount: Number(existingReq.backupsDeletedCount || 0),
        devicesRevokedCount: Number(existingReq.devicesRevokedCount || 0),
        deletionGeneration: gen,
        deletedBeforeAt: cutoff,
        verifiedCloudZero: true,
        verifiedStorageZero: true,
        verifiedBackupsInvalidated: true,
        verifiedDevicesRevoked: true,
        stages: {
          localDeletion: 'completed',
          firestoreDeletion: 'completed',
          storageDeletion: 'completed',
          backupInvalidation: 'completed',
          backupDeletion: 'completed',
          deviceRevocation: 'completed',
          finalVerification: 'completed',
        },
      };
    }
  }

  // Resumable detection: if same requestId was interrupted or failed partially, resume with prior generation & cutoff
  const isResumingSameRequest =
    Boolean(existingReq && existingReq.requestId === requestId && !sameRequestCompleted);

  const syncMetaGen = await adapter.getSyncMetadataGen(uid).catch(() => 0);
  const prevReqGen = Number(existingReq?.deletionGeneration || 0);
  const prevTombGen = Number(existingTomb?.deletionGeneration || 0);
  const maxExistingGen = Math.max(syncMetaGen, prevReqGen, prevTombGen);

  const nextDeletionGeneration = isResumingSameRequest
    ? Math.max(1, prevReqGen || prevTombGen || maxExistingGen + 1)
    : maxExistingGen + 1;

  const cutoffMs = isResumingSameRequest
    ? Number(existingTomb?.deletedBeforeAt || existingReq?.deletedBeforeAt || serverNowMs)
    : serverNowMs;

  let cloudDeletedCount = isResumingSameRequest ? Number(existingReq?.cloudDeletedCount || 0) : 0;
  let storageDeletedCount = isResumingSameRequest ? Number(existingReq?.storageDeletedCount || 0) : 0;
  let backupsDeletedCount = isResumingSameRequest ? Number(existingReq?.backupsDeletedCount || 0) : 0;
  let devicesRevokedCount = isResumingSameRequest ? Number(existingReq?.devicesRevokedCount || 0) : 0;

  // Step 1: Lock writes immediately & write minimal anti-resurrection deletion tombstone
  await adapter.saveRequestState(uid, {
    requestId,
    uid,
    deletionGeneration: nextDeletionGeneration,
    deletedBeforeAt: cutoffMs,
    minDeviceRegisteredAfterAt: cutoffMs,
    backupInvalidatedBeforeAt: cutoffMs,
    status: 'Request Submitted',
    resumed: isResumingSameRequest,
    requestedAt: isResumingSameRequest ? Number(existingReq?.requestedAt || serverNowMs) : serverNowMs,
    updatedAt: serverNowMs,
  });

  await adapter.setWriteLock(uid, {
    uid,
    locked: true,
    requestId,
    reason: 'account_data_deletion',
    deletionGeneration: nextDeletionGeneration,
    deletedBeforeAt: cutoffMs,
    lockedAt: serverNowMs,
  });

  const baseTombstone: MinimalDeletionTombstone = {
    uid,
    requestId,
    deletionGeneration: nextDeletionGeneration,
    deletedBeforeAt: cutoffMs,
    minDeviceRegisteredAfterAt: cutoffMs,
    backupInvalidatedBeforeAt: cutoffMs,
    status: 'Deletion in Progress',
    createdAt: Number(existingTomb?.createdAt || serverNowMs),
    updatedAt: serverNowMs,
  };
  await adapter.saveTombstone(uid, baseTombstone);

  await adapter.saveRequestState(uid, {
    requestId,
    uid,
    status: 'Deletion in Progress',
    deletionGeneration: nextDeletionGeneration,
    deletedBeforeAt: cutoffMs,
    updatedAt: adapter.nowMs(),
  });

  try {
    // Step 2: Revoke all pre-deletion devices FIRST (preserve revoked records, do not delete them!)
    const devRes = await adapter.revokeAllPreDeletionDevices(uid, {
      cutoffMs,
      requestId,
      deletionGeneration: nextDeletionGeneration,
    });
    devicesRevokedCount = Math.max(devicesRevokedCount, devRes.revokedCount);

    await adapter.saveRequestState(uid, {
      devicesRevokedCount,
      updatedAt: adapter.nowMs(),
      checkpointPhase: 'devices_revoked',
    });

    // Step 3: Paginated deletion of Firestore user subcollections (dynamically discovered + known modules)
    const discoveredCols = await adapter.listUserSubcollections(uid).catch(() => []);
    const allSubcols = Array.from(new Set([...discoveredCols, ...KNOWN_USER_SUBCOLLECTIONS]));

    for (const subCol of allSubcols) {
      let page = 0;
      while (page < MAX_PAGES_PER_COLLECTION) {
        page += 1;
        const pageRes = await adapter.deleteSubcollectionPage(uid, subCol, pageSize);
        cloudDeletedCount += pageRes.deletedCount;
        if (subCol === 'backups') {
          backupsDeletedCount += pageRes.deletedCount;
        }
        if (subCol === 'devices') {
          devicesRevokedCount = Math.max(devicesRevokedCount, pageRes.deletedCount);
        }
        if (!pageRes.hasMore) break;
      }
    }

    await adapter.deleteUserRootDoc(uid);

    // Step 4: Paginated deletion of owned top-level docs (`shared_hisab`, `direct_ad_requests`)
    for (const ownedCol of ['shared_hisab', 'direct_ad_requests']) {
      let page = 0;
      while (page < MAX_PAGES_PER_COLLECTION) {
        page += 1;
        const res = await adapter.deleteQueryOwnedDocsPage(ownedCol, uid, pageSize);
        cloudDeletedCount += res.deletedCount;
        if (!res.hasMore) break;
      }
    }

    // Step 5: Paginated cleanup of backupValidation, permanentDeletionRegistry, account_governance
    {
      let page = 0;
      while (page < MAX_PAGES_PER_COLLECTION) {
        page += 1;
        const res = await adapter.deleteUidSubcollectionTreePage('backupValidation', uid, 'records', pageSize);
        backupsDeletedCount += res.deletedCount;
        cloudDeletedCount += res.deletedCount;
        if (!res.hasMore) break;
      }
      await adapter.deleteDocIfExists('backupValidation', uid);
    }

    {
      let page = 0;
      while (page < MAX_PAGES_PER_COLLECTION) {
        page += 1;
        const res = await adapter.deleteUidSubcollectionTreePage(
          'permanentDeletionRegistry',
          uid,
          'records',
          pageSize
        );
        cloudDeletedCount += res.deletedCount;
        if (!res.hasMore) break;
      }
      await adapter.deleteDocIfExists('permanentDeletionRegistry', uid);
    }

    if (await adapter.deleteDocIfExists('account_governance', uid)) {
      cloudDeletedCount += 1;
    }

    await adapter.saveRequestState(uid, {
      cloudDeletedCount,
      backupsDeletedCount,
      updatedAt: adapter.nowMs(),
      checkpointPhase: 'firestore_deleted',
    });

    // Step 6: Paginated Firebase Storage deletion across canonical + legacy UID prefixes
    const storagePrefixes = buildUserStoragePrefixes(uid);
    for (const prefix of storagePrefixes) {
      let pageToken: string | undefined = undefined;
      let page = 0;
      while (page < MAX_PAGES_PER_COLLECTION) {
        page += 1;
        const pageRes = await adapter.deleteStoragePrefixPage(prefix, pageSize, pageToken);
        storageDeletedCount += pageRes.deletedCount;
        if (!pageRes.nextPageToken) break;
        pageToken = pageRes.nextPageToken;
      }
    }

    await adapter.saveRequestState(uid, {
      storageDeletedCount,
      updatedAt: adapter.nowMs(),
      checkpointPhase: 'storage_deleted',
    });

    // Step 7: Independent Post-Wipe Verifications
    const storageVerifyPrefixes = buildUserStorageVerifySubprefixes(uid);
    const [fsVerify, stVerify, bakVerify, devVerify] = await Promise.all([
      adapter.verifyUserFirestoreEmpty(uid),
      adapter.verifyUserStorageEmpty(uid, storageVerifyPrefixes),
      adapter.verifyBackupInvalidation(uid, nextDeletionGeneration, cutoffMs),
      adapter.verifyPreDeletionDevicesRevoked(uid, cutoffMs),
    ]);

    const verifiedCloudZero = fsVerify.empty;
    const verifiedStorageZero = stVerify.empty;
    const verifiedBackupsInvalidated = bakVerify && verifiedCloudZero && verifiedStorageZero;
    const verifiedDevicesRevoked = devVerify;
    const allVerified =
      verifiedCloudZero && verifiedStorageZero && verifiedBackupsInvalidated && verifiedDevicesRevoked;

    const stages: ServerDeletionStageReport = {
      localDeletion: 'completed',
      firestoreDeletion: verifiedCloudZero ? 'completed' : 'failed',
      storageDeletion: verifiedStorageZero ? 'completed' : 'failed',
      backupInvalidation: verifiedBackupsInvalidated ? 'completed' : 'failed',
      backupDeletion: verifiedBackupsInvalidated ? 'completed' : 'failed',
      deviceRevocation: verifiedDevicesRevoked ? 'completed' : 'failed',
      finalVerification: allVerified ? 'completed' : 'failed',
    };

    if (!allVerified) {
      const errAt = adapter.nowMs();
      await adapter.saveTombstone(uid, {
        ...baseTombstone,
        status: 'Partial Failure',
        updatedAt: errAt,
      });
      await adapter.saveRequestState(uid, {
        requestId,
        uid,
        deletionGeneration: nextDeletionGeneration,
        deletedBeforeAt: cutoffMs,
        status: 'Partial Failure',
        cloudDeletedCount,
        storageDeletedCount,
        backupsDeletedCount,
        devicesRevokedCount,
        verifiedCloudZero,
        verifiedStorageZero,
        verifiedBackupsInvalidated,
        verifiedDevicesRevoked,
        remainingPaths: fsVerify.remainingPaths.slice(0, 20),
        remainingFiles: stVerify.remainingFiles.slice(0, 20),
        stages,
        lastError: 'Independent verification detected residual cloud items or unrevoked state.',
        updatedAt: errAt,
      });
      await adapter.setWriteLock(uid, {
        uid,
        locked: false,
        unlockedAt: errAt,
        deletionGeneration: nextDeletionGeneration,
      });
      throw new WipePermissionError(
        'internal',
        'Residual cloud data or device authorization remained after deletion; please retry.'
      );
    }

    const confirmedAt = adapter.nowMs();
    await adapter.saveTombstone(uid, {
      ...baseTombstone,
      status: 'Completed',
      updatedAt: confirmedAt,
      completedAt: confirmedAt,
    });

    await adapter.saveRequestState(uid, {
      requestId,
      uid,
      deletionGeneration: nextDeletionGeneration,
      deletedBeforeAt: cutoffMs,
      minDeviceRegisteredAfterAt: cutoffMs,
      backupInvalidatedBeforeAt: cutoffMs,
      status: 'Firebase Deletion Confirmed',
      confirmedAt,
      updatedAt: confirmedAt,
      cloudDeletedCount,
      storageDeletedCount,
      backupsDeletedCount,
      devicesRevokedCount,
      verifiedCloudZero: true,
      verifiedStorageZero: true,
      verifiedBackupsInvalidated: true,
      verifiedDevicesRevoked: true,
      stages,
      lastError: null,
    });

    await adapter.writeCompletionNotification(uid, confirmedAt).catch(() => {});

    await adapter.setWriteLock(uid, {
      uid,
      locked: false,
      unlockedAt: confirmedAt,
      completedRequestId: requestId,
      deletionGeneration: nextDeletionGeneration,
      deletedBeforeAt: cutoffMs,
    });

    return {
      ok: true,
      deletedUid: uid,
      requestId,
      idempotentReplay: false,
      resumed: isResumingSameRequest,
      cloudDeletedCount,
      storageDeletedCount,
      backupsDeletedCount,
      devicesRevokedCount,
      deletionGeneration: nextDeletionGeneration,
      deletedBeforeAt: cutoffMs,
      verifiedCloudZero: true,
      verifiedStorageZero: true,
      verifiedBackupsInvalidated: true,
      verifiedDevicesRevoked: true,
      stages,
    };
  } catch (err: any) {
    const errAt = adapter.nowMs();
    await adapter
      .saveTombstone(uid, {
        ...baseTombstone,
        status: 'Partial Failure',
        updatedAt: errAt,
      })
      .catch(() => {});
    await adapter
      .saveRequestState(uid, {
        requestId,
        uid,
        deletionGeneration: nextDeletionGeneration,
        deletedBeforeAt: cutoffMs,
        status: 'Partial Failure',
        cloudDeletedCount,
        storageDeletedCount,
        backupsDeletedCount,
        devicesRevokedCount,
        lastError: String(err?.message || 'Cloud deletion interrupted').slice(0, 300),
        updatedAt: errAt,
      })
      .catch(() => {});
    await adapter
      .setWriteLock(uid, {
        uid,
        locked: false,
        unlockedAt: errAt,
        deletionGeneration: nextDeletionGeneration,
      })
      .catch(() => {});
    throw err;
  }
}
