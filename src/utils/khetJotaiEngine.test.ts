import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKhetJotaiRecordFromJob,
  calculateExactTractorRent,
  computeKhetJotaiLiveMetrics,
  createIdleKhetJotaiJob,
  filterKhetJotaiRecords,
  pauseKhetJotaiJob,
  recalculateEditedKhetJotaiRecord,
  resumeKhetJotaiJob,
  startKhetJotaiJob,
  stopKhetJotaiJob,
  validateRecoveredActiveJob,
} from './khetJotaiEngine';
import {
  deleteKhetJotaiRecordForPrefix,
  getKhetJotaiPrefixForUid,
  loadActiveKhetJotaiJobForPrefix,
  readKhetJotaiRecordsForPrefix,
  saveActiveKhetJotaiJobForPrefix,
  StorageLike,
  upsertKhetJotaiRecordForPrefix,
} from './khetJotaiStorage';
import { buildKhetJotaiReceiptHtml, buildKhetJotaiReceiptText } from './khetJotaiReceipt';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (k) => (store.has(k) ? store.get(k)! : null),
    setItem: (k, v) => {
      store.set(k, v);
    },
    removeItem: (k) => {
      store.delete(k);
    },
  };
}

test('1. 30-minute job at NPR 1000/hour = exactly NPR 500', () => {
  assert.equal(calculateExactTractorRent(30 * 60, 1000), 500);
});

test('2. 1-hour job at NPR 1000/hour = exactly NPR 1000', () => {
  assert.equal(calculateExactTractorRent(60 * 60, 1000), 1000);
});

test('3. 1-hour 20-minute job at NPR 1000/hour = exactly NPR 1333.33 (no rounding up)', () => {
  assert.equal(calculateExactTractorRent(80 * 60, 1000), 1333.33);
});

test('4. 2-hour 30-minute job at NPR 1000/hour = exactly NPR 2500', () => {
  assert.equal(calculateExactTractorRent(150 * 60, 1000), 2500);
});

test('5. Multiple pause/resume sessions strictly exclude paused time from billable rent', () => {
  const t0 = 1_700_000_000_000;
  let job = createIdleKhetJotaiJob('uid_operator_1', { hourlyRate: 1000, date: '2026-11-26' });
  job.farmerName = 'Ram Bahadur';

  // Work 20 min
  job = startKhetJotaiJob(job, t0);
  // Pause for 15 min
  job = pauseKhetJotaiJob(job, t0 + 20 * 60_000);
  // Resume and work 30 min
  job = resumeKhetJotaiJob(job, t0 + 35 * 60_000);
  // Pause again for 25 min
  job = pauseKhetJotaiJob(job, t0 + 65 * 60_000);
  // Resume and work 30 min -> Total working = 20 + 30 + 30 = 80 min (1h 20m); Total paused = 40 min
  job = resumeKhetJotaiJob(job, t0 + 90 * 60_000);
  job = stopKhetJotaiJob(job, t0 + 120 * 60_000);

  const metrics = computeKhetJotaiLiveMetrics(job, t0 + 120 * 60_000);
  assert.equal(metrics.working.totalSeconds, 80 * 60);
  assert.equal(metrics.working.hhmmss, '01:20:00');
  assert.equal(metrics.paused.totalSeconds, 40 * 60);
  assert.equal(metrics.paused.hhmmss, '00:40:00');
  assert.equal(metrics.payableAmount, 1333.33);
  assert.equal(job.pauseIntervals.length, 2);
});

test('6 & 7. Timestamp-based calculation stays exact when app minimized or screen turned off', () => {
  const t0 = 1_700_000_000_000;
  let job = createIdleKhetJotaiJob('uid_operator_1', { hourlyRate: 1200 });
  job = startKhetJotaiJob(job, t0);

  // Simulate screen OFF / app minimized for 45 minutes with zero interval ticks
  const metricsRunning = computeKhetJotaiLiveMetrics(job, t0 + 45 * 60_000);
  assert.equal(metricsRunning.working.totalSeconds, 45 * 60);
  assert.equal(metricsRunning.payableAmount, 900); // 0.75 * 1200 = 900

  // Pause at 45 min, then screen OFF for 2 hours -> working time must NOT increase!
  job = pauseKhetJotaiJob(job, t0 + 45 * 60_000);
  const metricsPaused = computeKhetJotaiLiveMetrics(job, t0 + 165 * 60_000);
  assert.equal(metricsPaused.working.totalSeconds, 45 * 60);
  assert.equal(metricsPaused.paused.totalSeconds, 120 * 60);
  assert.equal(metricsPaused.payableAmount, 900);
});

test('8. App closed and reopened recovers active running and paused jobs without losing time', () => {
  const mem = createMemoryStorage();
  const uid = 'uid_farmer_app';
  const prefix = getKhetJotaiPrefixForUid(uid);
  const t0 = 1_700_000_000_000;

  let runningJob = createIdleKhetJotaiJob(uid, { hourlyRate: 1500 });
  runningJob.farmerName = 'Sita Devi';
  runningJob = startKhetJotaiJob(runningJob, t0);
  saveActiveKhetJotaiJobForPrefix(prefix, runningJob, mem);

  // App restarts 1 hour later
  const recoveredRunning = loadActiveKhetJotaiJobForPrefix(prefix, uid, mem);
  assert.ok(recoveredRunning);
  assert.equal(recoveredRunning.status, 'running');
  assert.equal(recoveredRunning.farmerName, 'Sita Devi');
  const m1 = computeKhetJotaiLiveMetrics(recoveredRunning, t0 + 3600_000);
  assert.equal(m1.working.totalSeconds, 3600);
  assert.equal(m1.payableAmount, 1500);

  // Now pause and reopen 30 minutes later
  const pausedJob = pauseKhetJotaiJob(recoveredRunning, t0 + 3600_000);
  saveActiveKhetJotaiJobForPrefix(prefix, pausedJob, mem);
  const recoveredPaused = loadActiveKhetJotaiJobForPrefix(prefix, uid, mem);
  assert.ok(recoveredPaused);
  assert.equal(recoveredPaused.status, 'paused');
  const m2 = computeKhetJotaiLiveMetrics(recoveredPaused, t0 + 5400_000);
  assert.equal(m2.working.totalSeconds, 3600);
  assert.equal(m2.paused.totalSeconds, 1800);
  assert.equal(m2.payableAmount, 1500);

  // Foreign UID must never recover another user's active job
  assert.equal(validateRecoveredActiveJob(pausedJob, 'uid_other_user'), null);
});

test('9, 10 & 11. Offline operation, Google account switching & strict User A vs User B data isolation', () => {
  const mem = createMemoryStorage();
  const uidA = 'google_uid_A';
  const uidB = 'google_uid_B';
  const prefixA = getKhetJotaiPrefixForUid(uidA);
  const prefixB = getKhetJotaiPrefixForUid(uidB);
  const t0 = 1_700_000_000_000;

  // User A completes and saves a job offline
  let jobA = createIdleKhetJotaiJob(uidA, { hourlyRate: 1000, date: '2026-11-25' });
  jobA.farmerName = 'Hari Prasad';
  jobA.farmerMobile = '9841000001';
  jobA = startKhetJotaiJob(jobA, t0);
  jobA = stopKhetJotaiJob(jobA, t0 + 3600_000);
  const recA = buildKhetJotaiRecordFromJob(jobA, '2083-08-10', t0 + 3600_000);
  upsertKhetJotaiRecordForPrefix(prefixA, uidA, recA, mem);

  // Switch to User B -> User B sees ZERO of User A's records
  assert.equal(readKhetJotaiRecordsForPrefix(prefixB, uidB, mem).length, 0);

  // User B saves their own job with different hourly rate
  let jobB = createIdleKhetJotaiJob(uidB, { hourlyRate: 1400, date: '2026-11-26' });
  jobB.farmerName = 'Gita Kumari';
  jobB.farmerMobile = '9842000002';
  jobB = startKhetJotaiJob(jobB, t0);
  jobB = stopKhetJotaiJob(jobB, t0 + 1800_000); // 30 min -> 700 NPR
  const recB = buildKhetJotaiRecordFromJob(jobB, '2083-08-11', t0 + 1800_000);
  upsertKhetJotaiRecordForPrefix(prefixB, uidB, recB, mem);

  // Verify strict isolation both ways
  const listA = readKhetJotaiRecordsForPrefix(prefixA, uidA, mem);
  const listB = readKhetJotaiRecordsForPrefix(prefixB, uidB, mem);
  assert.equal(listA.length, 1);
  assert.equal(listA[0].farmerName, 'Hari Prasad');
  assert.equal(listA[0].finalAmount, 1000);

  assert.equal(listB.length, 1);
  assert.equal(listB[0].farmerName, 'Gita Kumari');
  assert.equal(listB[0].finalAmount, 700);
});

test('12. Duplicate save prevention, edit recalculation, delete & search filtering', () => {
  const mem = createMemoryStorage();
  const uid = 'uid_dup_test';
  const prefix = getKhetJotaiPrefixForUid(uid);
  const t0 = 1_700_000_000_000;

  let job = createIdleKhetJotaiJob(uid, { hourlyRate: 1000, date: '2026-11-26' });
  job.farmerName = 'Bikram Thapa';
  job.farmerMobile = '9851122334';
  job.villageAddress = 'Chitwan';
  job = startKhetJotaiJob(job, t0);
  job = stopKhetJotaiJob(job, t0 + 9000_000); // 2h 30m -> 2500 NPR

  const rec1 = buildKhetJotaiRecordFromJob(job, '2083-08-11', t0 + 9000_000);
  const firstSave = upsertKhetJotaiRecordForPrefix(prefix, uid, rec1, mem);
  assert.equal(firstSave.isDuplicateUpdate, false);
  assert.equal(firstSave.allRecords.length, 1);

  // Attempting to save the same job again updates in place without creating a duplicate
  const secondSave = upsertKhetJotaiRecordForPrefix(prefix, uid, rec1, mem);
  assert.equal(secondSave.isDuplicateUpdate, true);
  assert.equal(secondSave.allRecords.length, 1);

  // Edit hourly rate to 1200 and working duration to 1h 20m -> 1600 NPR
  const edited = recalculateEditedKhetJotaiRecord(firstSave.saved, {
    hourlyRate: 1200,
    workingHours: 1,
    workingMinutes: 20,
    workingSeconds: 0,
  });
  assert.equal(edited.totalWorkingSeconds, 4800);
  assert.equal(edited.finalAmount, 1600);
  const savedEdited = upsertKhetJotaiRecordForPrefix(prefix, uid, edited, mem);
  assert.equal(savedEdited.allRecords.length, 1);

  // Search by farmer name, mobile number, and date
  assert.equal(filterKhetJotaiRecords(savedEdited.allRecords, 'bikram').length, 1);
  assert.equal(filterKhetJotaiRecords(savedEdited.allRecords, '9851122334').length, 1);
  assert.equal(filterKhetJotaiRecords(savedEdited.allRecords, '', '2026-11-26').length, 1);
  assert.equal(filterKhetJotaiRecords(savedEdited.allRecords, 'nonexistent').length, 0);

  // Verify official receipt content
  const textReceipt = buildKhetJotaiReceiptText(edited);
  const htmlReceipt = buildKhetJotaiReceiptHtml(edited);
  assert.match(textReceipt, /GAULE CALCULATOR/);
  assert.match(textReceipt, /Khet Jotai – Tractor Rent Receipt/);
  assert.match(textReceipt, /Bikram Thapa/);
  assert.match(textReceipt, /9851122334/);
  assert.match(textReceipt, /NPR 1,600\.00/);
  assert.match(htmlReceipt, /GAULE CALCULATOR/);
  assert.match(htmlReceipt, /Khet Jotai – Tractor Rent Receipt/);

  // Delete record
  const afterDelete = deleteKhetJotaiRecordForPrefix(prefix, uid, edited.id, mem);
  assert.equal(afterDelete.length, 0);
});
