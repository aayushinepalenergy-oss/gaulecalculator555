/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Unit tests for Cloud Functions pure Recycle Bin logic:
 * - Server-trusted 30-day retention (immune to spoofed future client clocks)
 * - Exclusive Storage path reference counting
 * - Idempotent, paginated, retry-safe expiry cleanup
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RETENTION_MS,
  computeTrustedRetentionWindow,
  findExclusivelyOwnedStoragePaths,
  runPaginatedExpiryCleanup,
  ExpiredRecycleDocInput,
} from '../../functions/src/recycleBinLogic';

test('computeTrustedRetentionWindow clamps spoofed future timestamps to serverNowMs', () => {
  const serverNow = Date.UTC(2026, 10, 30, 0, 0, 0); // 30 Nov 2026
  const spoofedFuture = serverNow + 365 * 24 * 60 * 60 * 1000; // +1 year ahead

  const res = computeTrustedRetentionWindow(serverNow, spoofedFuture);
  assert.equal(res.deletedAtMs, serverNow);
  assert.equal(res.expiresAtMs, Date.UTC(2026, 11, 30, 0, 0, 0)); // 30 Dec 2026
  assert.equal(res.remainingDays, 30);
  assert.equal(res.expired, false);
});

test('findExclusivelyOwnedStoragePaths deletes unreferenced files and preserves shared files & foreign UIDs', () => {
  const uid = 'uid_owner_1';
  const candidates = [
    `users/${uid}/attachments/only_here.jpg`,
    `users/${uid}/attachments/shared_logo.png`,
    `users/other_uid/attachments/foreign.jpg`,
  ];
  const remainingPayloads = [
    {
      logo: `https://firebasestorage.googleapis.com/v0/b/app/o/${encodeURIComponent(
        `users/${uid}/attachments/shared_logo.png`
      )}?alt=media`,
    },
  ];

  const exclusive = findExclusivelyOwnedStoragePaths(candidates, remainingPayloads, uid);
  assert.deepEqual(exclusive, [`users/${uid}/attachments/only_here.jpg`]);
});

test('runPaginatedExpiryCleanup processes multiple pages, retries storage failures cleanly, and is idempotent', async () => {
  const serverNow = Date.UTC(2026, 11, 31, 0, 0, 0);
  const allDocs: ExpiredRecycleDocInput[] = [
    {
      ownerUid: 'u1',
      recordId: 'r1',
      originalCollection: 'notes',
      originalDocumentId: 'n1',
      expiresAtMs: serverNow - 10_000,
      deletionStatus: 'active',
      attachmentReferences: ['users/u1/attachments/a.jpg'],
    },
    {
      ownerUid: 'u1',
      recordId: 'r2',
      originalCollection: 'notes',
      originalDocumentId: 'n2',
      expiresAtMs: serverNow - 5_000,
      deletionStatus: 'active',
      attachmentReferences: ['users/u1/attachments/b_fail.jpg'],
    },
    {
      ownerUid: 'u2',
      recordId: 'r3',
      originalCollection: 'customers',
      originalDocumentId: 'c3',
      expiresAtMs: serverNow + RETENTION_MS, // NOT expired yet
      deletionStatus: 'active',
      attachmentReferences: [],
    },
  ];

  const deletedStorage: string[] = [];
  const deletedTargets: string[] = [];
  const marked: Array<{ id: string; pending: boolean }> = [];

  const summary = await runPaginatedExpiryCleanup({
    pageSize: 2,
    serverNowMs: serverNow,
    fetchPage: async (cursor, pageSize) => allDocs.slice(cursor, cursor + pageSize),
    getRemainingUserPayloads: async () => [],
    deleteStoragePath: async (_uid, path) => {
      if (path.includes('b_fail')) throw new Error('Transient storage error');
      deletedStorage.push(path);
    },
    deleteTargetRecord: async (uid, col, id) => {
      deletedTargets.push(`${uid}/${col}/${id}`);
    },
    markExpiredTombstone: async (doc, opts) => {
      marked.push({ id: doc.recordId, pending: opts.storageCleanupPending });
    },
  });

  assert.equal(summary.pagesProcessed, 2);
  assert.equal(summary.expiredFound, 2);
  assert.equal(summary.permanentlyPurged, 2);
  assert.equal(summary.skippedAlreadyProcessed, 1);
  assert.equal(summary.storageFilesDeleted, 1);
  assert.equal(summary.storageRetriesPending, 1);
  assert.deepEqual(deletedStorage, ['users/u1/attachments/a.jpg']);
  assert.deepEqual(deletedTargets, ['u1/notes/n1', 'u1/notes/n2']);
  assert.deepEqual(marked, [
    { id: 'r1', pending: false },
    { id: 'r2', pending: true },
  ]);
});
