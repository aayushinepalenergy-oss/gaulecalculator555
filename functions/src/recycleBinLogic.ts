/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure Recycle Bin Retention, Attachment Reference-Counting, Conflict Resolution,
 * and Idempotent Paginated Expiry Cleanup Logic.
 *
 * Zero firebase-admin runtime side effects so both Cloud Functions and Node tests
 * execute identical server business logic.
 */

export const RETENTION_DAYS = 30;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type RecycleBinDeletionStatus =
  | 'active'
  | 'restored'
  | 'permanently_deleted'
  | 'expired';

export interface RetentionWindowResult {
  deletedAtMs: number;
  expiresAtMs: number;
  remainingMs: number;
  remainingDays: number;
  expired: boolean;
}

/**
 * Computes the server-authoritative 30-day deletion deadline.
 * Never allows a spoofed client clock in the future to extend retention beyond serverNowMs + 30 days,
 * and uses server-recorded deletedAt when already stamped on creation.
 */
export function computeTrustedRetentionWindow(
  serverNowMs: number,
  serverCreatedAtMs?: number | null
): RetentionWindowResult {
  const safeNow = Number.isFinite(serverNowMs) && serverNowMs > 0 ? Math.floor(serverNowMs) : Date.now();
  const safeDeletedAt =
    typeof serverCreatedAtMs === 'number' &&
    Number.isFinite(serverCreatedAtMs) &&
    serverCreatedAtMs > 0 &&
    serverCreatedAtMs <= safeNow
      ? Math.floor(serverCreatedAtMs)
      : safeNow;

  const expiresAtMs = safeDeletedAt + RETENTION_MS;
  const remainingMs = Math.max(0, expiresAtMs - safeNow);
  const remainingDays = remainingMs <= 0 ? 0 : Math.ceil(remainingMs / (24 * 60 * 60 * 1000));

  return {
    deletedAtMs: safeDeletedAt,
    expiresAtMs,
    remainingMs,
    remainingDays,
    expired: safeNow >= expiresAtMs,
  };
}

export function isRecordExpired(expiresAtMs: number, serverNowMs: number): boolean {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) return false;
  return serverNowMs >= expiresAtMs;
}

/**
 * Normalizes Firebase Storage paths from `users/{uid}/...`, `gs://.../users/{uid}/...`,
 * or `https://firebasestorage.googleapis.com/.../o/users%2F{uid}%2F...` URLs.
 */
export function normalizeUserStoragePath(rawValue: unknown, ownerUid: string): string | null {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed || !ownerUid) return null;

  const expectedPrefix = `users/${ownerUid}/`;
  if (trimmed.startsWith(expectedPrefix)) {
    return trimmed;
  }

  if (trimmed.startsWith('gs://')) {
    const idx = trimmed.indexOf(expectedPrefix);
    if (idx >= 0) return trimmed.slice(idx);
    return null;
  }

  if (trimmed.includes('firebasestorage.googleapis.com') && trimmed.includes('/o/')) {
    const afterO = trimmed.split('/o/')[1] || '';
    const encodedPath = afterO.split('?')[0] || '';
    try {
      const decoded = decodeURIComponent(encodedPath);
      if (decoded.startsWith(expectedPrefix)) {
        return decoded;
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Walks an arbitrary JSON structure and returns all Storage paths owned strictly by `ownerUid`.
 */
export function collectStorageReferencesFromValue(
  value: unknown,
  ownerUid: string,
  seen = new Set<string>(),
  depth = 0
): string[] {
  if (!ownerUid || depth > 8 || value == null) return Array.from(seen);

  if (typeof value === 'string') {
    const norm = normalizeUserStoragePath(value, ownerUid);
    if (norm) seen.add(norm);
    return Array.from(seen);
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectStorageReferencesFromValue(item, ownerUid, seen, depth + 1);
    }
    return Array.from(seen);
  }

  if (typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      collectStorageReferencesFromValue(val, ownerUid, seen, depth + 1);
    }
  }

  return Array.from(seen);
}

/**
 * Given candidate Storage paths from a deleted Recycle Bin item, returns ONLY paths
 * that are NOT referenced by any remaining active document or active Recycle Bin entry.
 * Prevents deleting shared images/logos/bills still needed elsewhere.
 */
export function findExclusivelyOwnedStoragePaths(
  candidatePaths: string[],
  remainingPayloads: unknown[],
  ownerUid: string
): string[] {
  if (!ownerUid || candidatePaths.length === 0) return [];
  const stillReferenced = new Set<string>();
  for (const payload of remainingPayloads) {
    collectStorageReferencesFromValue(payload, ownerUid, stillReferenced);
  }
  const uniqueCandidates = Array.from(
    new Set(
      candidatePaths
        .map((p) => normalizeUserStoragePath(p, ownerUid))
        .filter((p): p is string => Boolean(p))
    )
  );
  return uniqueCandidates.filter((p) => !stillReferenced.has(p));
}

export interface RestoreConflictCheckResult {
  hasConflict: boolean;
  reason?: string;
  existingUpdatedAt?: number;
  snapshotUpdatedAt?: number;
}

export function checkRestoreConflict(
  existingActiveDoc: Record<string, any> | null | undefined,
  snapshotUpdatedAt: number
): RestoreConflictCheckResult {
  if (!existingActiveDoc || existingActiveDoc.deleted === true) {
    return { hasConflict: false };
  }
  const existingUpdatedAt = Number(existingActiveDoc.updatedAt || existingActiveDoc.data?.updatedAt || 0);
  if (existingUpdatedAt > 0 && existingUpdatedAt >= snapshotUpdatedAt) {
    return {
      hasConflict: true,
      reason: 'An active record with the same ID already exists with newer or equal edits.',
      existingUpdatedAt,
      snapshotUpdatedAt,
    };
  }
  return {
    hasConflict: true,
    reason: 'An active record with the same ID already exists.',
    existingUpdatedAt,
    snapshotUpdatedAt,
  };
}

export interface ExpiredRecycleDocInput {
  ownerUid: string;
  recordId: string;
  originalCollection: string;
  originalDocumentId: string;
  expiresAtMs: number;
  deletionStatus: RecycleBinDeletionStatus | string;
  attachmentReferences: string[];
  payload?: unknown;
}

export interface PaginatedCleanupDeps {
  fetchPage: (cursorIndex: number, pageSize: number) => Promise<ExpiredRecycleDocInput[]>;
  getRemainingUserPayloads: (ownerUid: string, excludingRecordId: string) => Promise<unknown[]>;
  deleteStoragePath: (ownerUid: string, storagePath: string) => Promise<void>;
  deleteTargetRecord: (ownerUid: string, collection: string, docId: string) => Promise<void>;
  markExpiredTombstone: (
    doc: ExpiredRecycleDocInput,
    opts: { storageCleanupPending: boolean; failedPathsCount: number; cleanedPathsCount: number; serverNowMs: number }
  ) => Promise<void>;
  pageSize?: number;
  serverNowMs?: number;
}

export interface PaginatedCleanupSummary {
  pagesProcessed: number;
  expiredFound: number;
  permanentlyPurged: number;
  skippedAlreadyProcessed: number;
  storageFilesDeleted: number;
  storageRetriesPending: number;
}

/**
 * Idempotent, paginated, retry-safe cleanup runner for expired Recycle Bin items.
 * Never logs sensitive user data; tracks storage cleanup retry state on transient failures.
 */
export async function runPaginatedExpiryCleanup(
  deps: PaginatedCleanupDeps
): Promise<PaginatedCleanupSummary> {
  const pageSize = Math.max(1, Math.min(250, deps.pageSize || 100));
  const serverNowMs = deps.serverNowMs ?? Date.now();

  const summary: PaginatedCleanupSummary = {
    pagesProcessed: 0,
    expiredFound: 0,
    permanentlyPurged: 0,
    skippedAlreadyProcessed: 0,
    storageFilesDeleted: 0,
    storageRetriesPending: 0,
  };

  const seenKeys = new Set<string>();
  let cursor = 0;

  while (true) {
    const page = await deps.fetchPage(cursor, pageSize);
    if (!page || page.length === 0) break;
    summary.pagesProcessed += 1;

    for (const item of page) {
      const dedupeKey = `${item.ownerUid}:${item.recordId}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      if (
        (item.deletionStatus !== 'active' && item.deletionStatus !== 'expired') ||
        !isRecordExpired(item.expiresAtMs, serverNowMs)
      ) {
        summary.skippedAlreadyProcessed += 1;
        continue;
      }

      summary.expiredFound += 1;

      const candidatePaths = Array.from(
        new Set([
          ...item.attachmentReferences,
          ...collectStorageReferencesFromValue(item.payload, item.ownerUid),
        ])
      );

      let cleanedPathsCount = 0;
      let failedPathsCount = 0;

      if (candidatePaths.length > 0) {
        const remaining = await deps.getRemainingUserPayloads(item.ownerUid, item.recordId);
        const exclusivePaths = findExclusivelyOwnedStoragePaths(
          candidatePaths,
          remaining,
          item.ownerUid
        );

        for (const path of exclusivePaths) {
          try {
            await deps.deleteStoragePath(item.ownerUid, path);
            cleanedPathsCount += 1;
            summary.storageFilesDeleted += 1;
          } catch {
            failedPathsCount += 1;
            summary.storageRetriesPending += 1;
          }
        }
      }

      if (item.originalCollection && item.originalDocumentId) {
        await deps.deleteTargetRecord(item.ownerUid, item.originalCollection, item.originalDocumentId);
      }

      await deps.markExpiredTombstone(item, {
        storageCleanupPending: failedPathsCount > 0,
        failedPathsCount,
        cleanedPathsCount,
        serverNowMs,
      });

      summary.permanentlyPurged += 1;
    }

    if (page.length < pageSize) break;
    cursor += page.length;
  }

  return summary;
}
