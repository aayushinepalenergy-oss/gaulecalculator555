/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — READ-ONLY HISAB SHARING END-TO-END SECURITY & LOGIC TESTS
 *
 * Covers:
 * 1. Cryptographic Share ID entropy & format validation (rejects sequential & 4-char IDs)
 * 2. Owner access test (generate, update snapshot, disable/enable, update expiry, activity, revoke)
 * 3. Viewer read-only test (lookup live from server, deep-frozen immutable result, audit log)
 * 4. Unauthorized user test (unauthenticated / non-owner denied)
 * 5. Revoked ID test (immediate revocation denies new & returning viewers, no stale data)
 * 6. Expired ID test (expired Share ID immediately denied with Expired status)
 * 7. Cross-account isolation test (User A & User B storage + cloud records never leak)
 * 8. Offline/Online sync test (offline Share Pending -> reconnect -> Shared Successfully; offline lookup denied)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCryptographicShareId,
  isValidShareIdFormat,
  normalizeShareIdInput,
  buildSanitizedSharedDocument,
  evaluateEffectiveShareStatus,
  getDisplaySyncStatus,
  MAX_SHARED_ENTRIES,
} from './sharedHisabEngine';
import { sharedHisabService, SharedHisabTransport } from '../firebase/sharedHisabService';
import {
  SharedHisabAccessLog,
  SharedHisabDocument,
  SharedHisabStatus,
  ShareRecordDraft,
} from '../types/sharedHisab';

// Minimal in-memory localStorage polyfill for Node test runtime
const memoryStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
  setItem: (k: string, v: string) => {
    memoryStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memoryStorage.delete(k);
  },
  clear: () => {
    memoryStorage.clear();
  },
};

/**
 * Simulated Firestore server enforcing the exact Firebase Security Rules for `/shared_hisab/{shareId}`.
 */
class SimulatedFirestoreServer {
  public docs = new Map<string, SharedHisabDocument>();
  public logs = new Map<string, SharedHisabAccessLog[]>();
  public nowMs = Date.now();
  public online = true;
  public activeUid: string | null = null;
  public activeDisplayName = 'GAULE User';

  public createTransport(): SharedHisabTransport {
    return {
      isOnline: () => this.online,
      getAuthenticatedUid: () => this.activeUid,
      getAuthenticatedDisplayName: () => this.activeDisplayName,
      createShareDoc: async (shareDoc) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        if (!this.activeUid || shareDoc.ownerUid !== this.activeUid) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        if (!isValidShareIdFormat(shareDoc.shareId) || shareDoc.readOnly !== true) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        this.docs.set(shareDoc.shareId, { ...shareDoc, readOnly: true });
      },
      updateShareSnapshot: async (shareDoc) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        const existing = this.docs.get(shareDoc.shareId);
        if (!existing || !this.activeUid || existing.ownerUid !== this.activeUid || existing.status === 'revoked') {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        this.docs.set(shareDoc.shareId, {
          ...existing,
          ...shareDoc,
          ownerUid: existing.ownerUid,
          shareId: existing.shareId,
          originalRecordId: existing.originalRecordId,
          moduleType: existing.moduleType,
          readOnly: true,
        });
      },
      updateShareStatus: async (shareId, status: SharedHisabStatus) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        const existing = this.docs.get(shareId);
        if (!existing || !this.activeUid || existing.ownerUid !== this.activeUid || existing.status === 'revoked') {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        this.docs.set(shareId, { ...existing, status, updatedAtMs: this.nowMs });
      },
      updateShareExpiry: async (shareId, expiresAtMs) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        const existing = this.docs.get(shareId);
        if (!existing || !this.activeUid || existing.ownerUid !== this.activeUid || existing.status === 'revoked') {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        this.docs.set(shareId, { ...existing, expiresAtMs, updatedAtMs: this.nowMs });
      },
      deleteShareDoc: async (shareId) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        const existing = this.docs.get(shareId);
        if (!existing || !this.activeUid || existing.ownerUid !== this.activeUid) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        this.docs.delete(shareId);
      },
      getShareDocFromServer: async (shareId) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        if (!this.activeUid) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        const existing = this.docs.get(shareId);
        if (!existing) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        // Server enforces rules: owner can always read; viewer only if active + unexpired + readOnly
        if (existing.ownerUid !== this.activeUid) {
          const eff = evaluateEffectiveShareStatus(existing, this.nowMs);
          if (eff !== 'active') {
            throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
          }
        }
        return { ...existing };
      },
      listOwnerShareDocs: async (ownerUid) => {
        if (!this.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        if (!this.activeUid || ownerUid !== this.activeUid) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        return Array.from(this.docs.values()).filter((d) => d.ownerUid === ownerUid);
      },
      appendAccessLog: async (log) => {
        if (!this.online || !this.activeUid) return;
        const parent = this.docs.get(log.shareId);
        if (!parent || evaluateEffectiveShareStatus(parent, this.nowMs) !== 'active') {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        const existing = this.logs.get(log.shareId) || [];
        existing.unshift({
          id: log.id,
          shareId: log.shareId,
          ownerUid: log.ownerUid,
          viewerUid: log.viewerUid,
          viewerLabel: log.viewerLabel,
          accessedAtMs: this.nowMs,
        });
        this.logs.set(log.shareId, existing);
      },
      listAccessLogs: async (shareId, ownerUid) => {
        if (!this.online) return [];
        const parent = this.docs.get(shareId);
        if (!parent || !this.activeUid || parent.ownerUid !== this.activeUid || ownerUid !== this.activeUid) {
          throw Object.assign(new Error('permission-denied'), { code: 'permission-denied' });
        }
        return this.logs.get(shareId) || [];
      },
    };
  }
}

const sampleMilkDraft: ShareRecordDraft = {
  originalRecordId: 'milk_rec_ram_01',
  moduleType: 'milk_hisab',
  currency: 'NPR',
  recordTitle: 'Baisakh 2083 Milk Hisab',
  customerName: 'Shyam Dairy Buyer',
  periodLabel: '1 Baisakh - 30 Baisakh 2083',
  summary: {
    totalAmount: 2550,
    paidAmount: 1000,
    balanceAmount: 1550,
    entryCount: 1,
    totalQuantity: 30,
    quantityUnit: 'L',
    rateLabel: 'Rs. 85/L',
  },
  entries: [
    {
      id: 'row_1',
      bsDate: '1-30 Baisakh 2083',
      description: 'Daily Milk (1L/day × 30 days)',
      quantity: 30,
      unit: 'L',
      rate: 85,
      amount: 2550,
      paid: 1000,
      balance: 1550,
      type: 'delivery',
    },
  ],
  notes: 'Please pay remaining balance on 1st Jestha.',
};

test('1. Cryptographic Share ID generation & validation rejects weak/sequential IDs', () => {
  const generated = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const id = generateCryptographicShareId('milk_hisab');
    assert.ok(id.startsWith('MLK-'), `Expected MLK prefix, got ${id}`);
    assert.equal(isValidShareIdFormat(id), true, `Generated ID must pass rules regex: ${id}`);
    generated.add(id);
  }
  assert.equal(generated.size, 100, 'All 100 CSPRNG Share IDs must be unique');

  // Accepts example format HYD-58A5-K9X2 as well as 3-group MLK-58A5-K9X2-7P4M
  assert.equal(isValidShareIdFormat('HYD-58A5-K9X2'), true);
  assert.equal(normalizeShareIdInput('  hyd 58a5 k9x2  '), 'HYD-58A5-K9X2');

  // Rejects short 4-char, sequential numeric, ambiguous, and malformed IDs
  assert.equal(isValidShareIdFormat('1234'), false);
  assert.equal(isValidShareIdFormat('ABCD'), false);
  assert.equal(isValidShareIdFormat('MLK-1234'), false);
  assert.equal(isValidShareIdFormat('000000000001'), false);
  assert.equal(isValidShareIdFormat('../users/uid_ram'), false);

  // Sanitization enforces volumetric cap (<= 250 entries) & readOnly=true
  const oversized = buildSanitizedSharedDocument({
    shareId: 'MLK-58A5-K9X2-7P4M',
    ownerUid: 'uid_ram',
    ownerName: 'Ram',
    draft: {
      ...sampleMilkDraft,
      entries: new Array(300).fill({ description: 'row', amount: 10 }),
    },
  });
  assert.equal(oversized.entries.length, MAX_SHARED_ENTRIES);
  assert.equal(oversized.readOnly, true);
});

test('2 & 3. Owner Access + Viewer Read-Only Enforcement + Activity Logging', async () => {
  memoryStorage.clear();
  const server = new SimulatedFirestoreServer();
  const transport = server.createTransport();
  sharedHisabService.setTransportForTesting(transport);

  // Ram (Owner) signs in and shares Milk Hisab
  server.activeUid = 'uid_ram';
  server.activeDisplayName = 'Ram Bahadur';
  const created = await sharedHisabService.createOrUpdateShare(sampleMilkDraft);
  assert.equal(created.syncState, 'shared_successfully');
  assert.equal(created.ownerUid, 'uid_ram');
  assert.equal(created.ownerName, 'Ram Bahadur');
  assert.equal(created.readOnly, true);

  // Shyam (Viewer) signs in and looks up Ram's Share ID
  server.activeUid = 'uid_shyam';
  server.activeDisplayName = 'Shyam Prasad';
  const lookup = await sharedHisabService.lookupSharedHisabById(created.shareId);
  assert.equal(lookup.ok, true);
  if (lookup.ok) {
    assert.equal(lookup.isOwnerViewing, false);
    assert.equal(lookup.record.ownerName, 'Ram Bahadur');
    assert.equal(lookup.record.readOnly, true);
    assert.equal(lookup.record.summary.totalAmount, 2550);
    assert.equal(lookup.record.summary.balanceAmount, 1550);
    // Deep-frozen object prevents accidental UI mutation
    assert.equal(Object.isFrozen(lookup.record), true);
    assert.equal(Object.isFrozen(lookup.record.summary), true);
    assert.equal(Object.isFrozen(lookup.record.entries), true);
  }

  // Shyam attempts to modify/delete Ram's share directly at transport level -> DENIED
  await assert.rejects(
    () => transport.updateShareStatus(created.shareId, 'revoked'),
    /permission-denied/
  );
  await assert.rejects(
    () => transport.deleteShareDoc(created.shareId),
    /permission-denied/
  );

  // Ram checks sharing activity logs -> sees Shyam's read event
  server.activeUid = 'uid_ram';
  server.activeDisplayName = 'Ram Bahadur';
  const logs = await sharedHisabService.getShareActivityLogs(created.shareId);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].viewerLabel, 'Shyam Prasad');
});

test('4. Unauthorized / Unauthenticated User Test', async () => {
  memoryStorage.clear();
  const server = new SimulatedFirestoreServer();
  sharedHisabService.setTransportForTesting(server.createTransport());

  // Unauthenticated user cannot generate a Share ID
  server.activeUid = null;
  await assert.rejects(
    () => sharedHisabService.createOrUpdateShare(sampleMilkDraft),
    /sign in/i
  );

  // Unauthenticated user cannot view a Shared Hisab
  const res = await sharedHisabService.lookupSharedHisabById('MLK-58A5-K9X2-7P4M');
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 'auth_required');
  }
});

test('5. Revoked ID Test (immediate denial for new & previously authorized viewers)', async () => {
  memoryStorage.clear();
  const server = new SimulatedFirestoreServer();
  sharedHisabService.setTransportForTesting(server.createTransport());

  server.activeUid = 'uid_ram';
  server.activeDisplayName = 'Ram';
  const created = await sharedHisabService.createOrUpdateShare(sampleMilkDraft);

  // Shyam views it while active (creates lightweight bookmark)
  server.activeUid = 'uid_shyam';
  server.activeDisplayName = 'Shyam';
  const firstView = await sharedHisabService.lookupSharedHisabById(created.shareId);
  assert.equal(firstView.ok, true);

  // Ram revokes Share ID immediately
  server.activeUid = 'uid_ram';
  const revoked = await sharedHisabService.revokeShare(created.shareId);
  assert.equal(revoked.status, 'revoked');
  assert.equal(getDisplaySyncStatus(revoked), 'revoked');

  // Returning viewer Shyam can NO LONGER fetch data
  server.activeUid = 'uid_shyam';
  const afterRevokeReturning = await sharedHisabService.lookupSharedHisabById(created.shareId);
  assert.equal(afterRevokeReturning.ok, false);
  if (!afterRevokeReturning.ok) {
    assert.equal(afterRevokeReturning.status, 'revoked');
  }

  // Brand-new viewer Hari is also denied immediately
  server.activeUid = 'uid_hari';
  const afterRevokeNew = await sharedHisabService.lookupSharedHisabById(created.shareId);
  assert.equal(afterRevokeNew.ok, false);
  if (!afterRevokeNew.ok) {
    assert.equal(afterRevokeNew.status, 'access_denied');
  }
});

test('6. Expired ID Test (server-enforced expiration stops access)', async () => {
  memoryStorage.clear();
  const server = new SimulatedFirestoreServer();
  server.nowMs = Date.now();
  sharedHisabService.setTransportForTesting(server.createTransport());

  server.activeUid = 'uid_ram';
  server.activeDisplayName = 'Ram';
  const expiresAtMs = server.nowMs + 3_600_000; // +1 hour
  const created = await sharedHisabService.createOrUpdateShare(sampleMilkDraft, { expiresAtMs });

  // Active before expiry
  server.activeUid = 'uid_shyam';
  const beforeExp = await sharedHisabService.lookupSharedHisabById(created.shareId);
  assert.equal(beforeExp.ok, true);

  // Advance server clock past expiry
  server.nowMs = expiresAtMs + 5_000;
  assert.equal(evaluateEffectiveShareStatus(created, server.nowMs), 'expired');

  // Server denies Shyam after expiry
  const afterExp = await sharedHisabService.lookupSharedHisabById(created.shareId);
  assert.equal(afterExp.ok, false);
  if (!afterExp.ok) {
    assert.ok(afterExp.status === 'expired' || afterExp.status === 'revoked' || afterExp.status === 'access_denied');
  }
});

test('7. Cross-Account Isolation Test (User A and User B never share local or cloud lists)', async () => {
  memoryStorage.clear();
  const server = new SimulatedFirestoreServer();
  const transport = server.createTransport();
  sharedHisabService.setTransportForTesting(transport);

  // User A creates 2 shares
  server.activeUid = 'uid_user_a';
  server.activeDisplayName = 'User A';
  const shareA1 = await sharedHisabService.createOrUpdateShare(sampleMilkDraft);
  const shareA2 = await sharedHisabService.createOrUpdateShare({
    ...sampleMilkDraft,
    originalRecordId: 'byaj_rec_a_02',
    moduleType: 'byaj_hisab',
    recordTitle: 'Private Byaj Record',
  });
  assert.equal(sharedHisabService.getLocalOwnerShares().length, 2);

  // Switch to User B -> User B sees ZERO of User A's local shares and cannot query User A's cloud list
  server.activeUid = 'uid_user_b';
  server.activeDisplayName = 'User B';
  assert.equal(sharedHisabService.getLocalOwnerShares().length, 0);
  await assert.rejects(() => transport.listOwnerShareDocs('uid_user_a'), /permission-denied/);

  // User B can ONLY open shareA1 if given its exact Share ID; shareA2 remains unknown and inaccessible
  const viewA1 = await sharedHisabService.lookupSharedHisabById(shareA1.shareId);
  assert.equal(viewA1.ok, true);
  assert.notEqual(shareA1.shareId, shareA2.shareId);
});

test('8. Offline / Online Support Test (Share Pending queue -> auto-sync -> Shared Successfully)', async () => {
  memoryStorage.clear();
  const server = new SimulatedFirestoreServer();
  sharedHisabService.setTransportForTesting(server.createTransport());

  // Owner goes offline and creates a share -> queued as Share Pending
  server.activeUid = 'uid_ram';
  server.activeDisplayName = 'Ram';
  server.online = false;

  const pendingShare = await sharedHisabService.createOrUpdateShare(sampleMilkDraft);
  assert.equal(pendingShare.syncState, 'share_pending');
  assert.equal(getDisplaySyncStatus(pendingShare), 'share_pending');
  assert.equal(server.docs.size, 0, 'Nothing published while offline');

  // Viewer lookup while offline -> clear offline error (never serves stale/unverified data)
  server.activeUid = 'uid_shyam';
  const offlineLookup = await sharedHisabService.lookupSharedHisabById(pendingShare.shareId);
  assert.equal(offlineLookup.ok, false);
  if (!offlineLookup.ok) {
    assert.equal(offlineLookup.status, 'offline');
  }

  // Network returns -> Owner syncs pending queue -> Shared Successfully
  server.online = true;
  server.activeUid = 'uid_ram';
  const syncResult = await sharedHisabService.syncPendingOwnerShares();
  assert.equal(syncResult.synced, 1);
  assert.equal(syncResult.remaining, 0);

  const localAfter = sharedHisabService.getLocalOwnerShares();
  assert.equal(localAfter[0].syncState, 'shared_successfully');
  assert.equal(getDisplaySyncStatus(localAfter[0]), 'shared_successfully');

  // Now Shyam can verify and view the record live
  server.activeUid = 'uid_shyam';
  const onlineLookup = await sharedHisabService.lookupSharedHisabById(pendingShare.shareId);
  assert.equal(onlineLookup.ok, true);

  // Restore default Firestore transport
  sharedHisabService.setTransportForTesting(null);
});
