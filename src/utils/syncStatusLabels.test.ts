import test from 'node:test';
import assert from 'node:assert/strict';
import { getUserSyncPresentation } from './syncStatusLabels';
import type { SyncStatusSummary } from '../types';

function makeSummary(overrides: Partial<SyncStatusSummary> = {}): SyncStatusSummary {
  return {
    uid: null,
    status: 'synced',
    offlineStatusLabel: 'Saved Offline',
    backupStatus: 'Backup Available',
    isOnline: true,
    pending: 0,
    syncing: 0,
    synced: 0,
    failed: 0,
    total: 0,
    lastSyncedAt: null,
    lastError: null,
    backupSizeBytes: 0,
    restoreStatus: 'idle',
    restoreMessage: null,
    recentRecords: [],
    ...overrides,
  };
}

const FORBIDDEN_TECHNICAL_RX =
  /\b(firebase|firestore|room\s*db|room\s*database|uid|backend|database|api|workmanager|cloud\s*infrastructure)\b/i;

test('Never falsely claims synced when 0 records have synced', () => {
  const hi = getUserSyncPresentation(makeSummary({ isOnline: true, synced: 0 }), 'hi');
  const en = getUserSyncPresentation(makeSummary({ isOnline: true, synced: 0 }), 'en');

  assert.equal(hi.state, 'saved_safely');
  assert.equal(hi.isSyncedConfirmed, false);
  assert.equal(hi.statusMessage, 'सुरक्षित रूप से सेव हो गया');
  assert.equal(en.isSyncedConfirmed, false);
  assert.equal(en.statusMessage, 'Saved on Phone');
});

test('Confirmed synced state uses exact Hindi synced message', () => {
  const hi = getUserSyncPresentation(makeSummary({ isOnline: true, synced: 5 }), 'hi');
  assert.equal(hi.state, 'synced');
  assert.equal(hi.isSyncedConfirmed, true);
  assert.equal(hi.statusMessage, 'आपका डेटा सिंक हो गया है');
});

test('Syncing state uses exact Hindi syncing message', () => {
  const hi = getUserSyncPresentation(
    makeSummary({ isOnline: true, syncing: 2, status: 'syncing' }),
    'hi'
  );
  assert.equal(hi.state, 'syncing');
  assert.equal(hi.isSyncedConfirmed, false);
  assert.equal(hi.statusMessage, 'Google Account में सिंक हो रहा है');
});

test('Offline states use exact Hindi offline and auto-sync-on-internet messages', () => {
  const offlinePending = getUserSyncPresentation(
    makeSummary({ isOnline: false, pending: 3 }),
    'hi'
  );
  assert.equal(offlinePending.state, 'offline_pending');
  assert.equal(offlinePending.isSyncedConfirmed, false);
  assert.equal(offlinePending.statusMessage, 'इंटरनेट उपलब्ध नहीं है');
  assert.equal(offlinePending.detailMessage, 'इंटरनेट आने पर अपने आप सिंक होगा');

  const offlineClean = getUserSyncPresentation(
    makeSummary({ isOnline: false, pending: 0 }),
    'hi'
  );
  assert.equal(offlineClean.state, 'offline_saved');
  assert.equal(offlineClean.statusMessage, 'इंटरनेट उपलब्ध नहीं है');
  assert.ok(offlineClean.detailMessage.includes('सुरक्षित रूप से सेव हो गया'));
  assert.ok(offlineClean.detailMessage.includes('इंटरनेट आने पर अपने आप सिंक होगा'));
});

test('Failed sync state uses exact Hindi retry message and never claims synced', () => {
  const hi = getUserSyncPresentation(
    makeSummary({ isOnline: true, failed: 2, synced: 10 }),
    'hi'
  );
  assert.equal(hi.state, 'failed');
  assert.equal(hi.isSyncedConfirmed, false);
  assert.equal(hi.statusMessage, 'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है');
});

test('Zero technical terminology leaks in any state or language', () => {
  const states: Partial<SyncStatusSummary>[] = [
    { isOnline: true, synced: 0 },
    { isOnline: true, synced: 4 },
    { isOnline: true, syncing: 1, status: 'syncing' },
    { isOnline: true, pending: 2 },
    { isOnline: true, failed: 1 },
    { isOnline: false, pending: 0 },
    { isOnline: false, pending: 3 },
  ];
  const langs: Array<'en' | 'hi' | 'bho' | 'mai' | 'ne'> = ['en', 'hi', 'bho', 'mai', 'ne'];

  for (const s of states) {
    for (const lang of langs) {
      const pres = getUserSyncPresentation(makeSummary(s), lang);
      const combined = `${pres.badgeLabel} ${pres.statusMessage} ${pres.detailMessage} ${pres.backupStatusLabel}`;
      assert.equal(
        FORBIDDEN_TECHNICAL_RX.test(combined),
        false,
        `Technical term leaked for ${lang} / ${pres.state}: ${combined}`
      );
    }
  }
});
