import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appErrorBus,
  classifyError,
  containsTechnicalErrorLeak,
  getFriendlyMessage,
  isPermanentAuthOrPermissionError,
  privateDiagnosticLogger,
  redactSensitiveMetadata,
  redactSensitiveText,
  reportAppError,
  sanitizeUserFacingMessage,
  withExponentialBackoff,
  type RecordSyncLifecycleState,
} from './errorSystem';
import { offlineRoomDb } from './offlineRoomDb';

// Reset diagnostic log store between tests
test.beforeEach(() => {
  privateDiagnosticLogger.clear();
  appErrorBus.dismiss();
});

// ---------------------------------------------------------------------------
// SCENARIO 1: Internet disconnects during transaction
// ---------------------------------------------------------------------------
test('Scenario 1: Internet disconnects during transaction preserves local data and shows exact friendly Hindi/English message', async () => {
  const uid = 'uid_offline_test_1';
  await offlineRoomDb.purgeUidLocalData(uid);

  // Transaction saved locally while offline -> internal state is LOCAL_SAVED / SYNC_PENDING (never CLOUD_SYNCED)
  const rec = offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'customers',
    recordId: 'txn_offline_001',
    collectionPath: `users/${uid}/customers/txn_offline_001`,
    action: 'set',
    payload: { id: 'txn_offline_001', name: 'Sita Store', amount: 1500 },
  });

  assert.ok(rec);
  assert.equal(rec.syncState, 'PENDING_UPLOAD');
  const syncStateStr: string = rec.syncState;
  const lifecycle: RecordSyncLifecycleState =
    syncStateStr === 'SYNCED' ? 'CLOUD_SYNCED' : 'SYNC_PENDING';
  assert.equal(lifecycle, 'SYNC_PENDING');

  const rawNetErr = new TypeError('Failed to fetch: ERR_INTERNET_DISCONNECTED');
  const hi = classifyError(rawNetErr, 'transaction', 'hi');
  const en = classifyError(rawNetErr, 'transaction', 'en');

  assert.equal(hi.category, 'network_offline');
  assert.equal(
    hi.userMessage,
    'इंटरनेट उपलब्ध नहीं है। इंटरनेट आने पर अपने आप सिंक होगा।'
  );
  assert.equal(containsTechnicalErrorLeak(hi.userMessage), false);
  assert.equal(containsTechnicalErrorLeak(en.userMessage), false);
  assert.equal(hi.retryable, true);

  // Local record must remain intact after disconnect
  const persisted = offlineRoomDb.getRecordsForUid(uid);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].recordId, 'txn_offline_001');
  await offlineRoomDb.purgeUidLocalData(uid);
});

// ---------------------------------------------------------------------------
// SCENARIO 2: Cloud server unavailable + automatic recovery + deduplication
// ---------------------------------------------------------------------------
test('Scenario 2: Cloud database unavailable shows friendly message, retries with exponential backoff, and prevents duplicate transactions', async () => {
  const firestore503 = Object.assign(
    new Error('FirebaseError: [code=unavailable]: Cloud Firestore 503 Service Unavailable'),
    { status: 503, code: 'unavailable', name: 'FirebaseError' }
  );

  const dbClassified = classifyError(firestore503, 'firestore_database', 'hi');
  assert.equal(dbClassified.category, 'database_unavailable');
  assert.equal(
    dbClassified.userMessage,
    'सेवा अस्थायी रूप से उपलब्ध नहीं है। आपका स्थानीय डेटा सुरक्षित है।'
  );
  assert.equal(containsTechnicalErrorLeak(dbClassified.userMessage), false);

  const syncClassified = classifyError(firestore503, 'cloud_sync', 'hi');
  assert.equal(syncClassified.category, 'cloud_sync_failed');
  assert.equal(
    syncClassified.userMessage,
    'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है।'
  );

  // Automatic exponential backoff recovery with idempotent deduplication
  let executions = 0;
  const delays: number[] = [];
  const dedupeKey = 'txn_upload_uid1_rec99';

  const op = () =>
    withExponentialBackoff(
      async () => {
        executions++;
        if (executions < 3) {
          throw firestore503;
        }
        return { synced: true, id: 'rec99' };
      },
      {
        maxAttempts: 4,
        baseDelayMs: 100,
        maxDelayMs: 1000,
        jitterRatio: 0,
        dedupeKey,
        context: 'cloud_sync',
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      }
    );

  // Fire two concurrent calls with same dedupeKey -> must NOT duplicate transaction
  const [r1, r2] = await Promise.all([op(), op()]);
  assert.deepEqual(r1, { synced: true, id: 'rec99' });
  assert.deepEqual(r2, { synced: true, id: 'rec99' });
  assert.equal(executions, 3);
  assert.deepEqual(delays, [100, 200]); // exponential backoff: 100ms -> 200ms
});

// ---------------------------------------------------------------------------
// SCENARIO 3: Firebase login failure
// ---------------------------------------------------------------------------
test('Scenario 3: Firebase login failure shows exact friendly Hindi message, never fakes success, and stops retry immediately', async () => {
  const fbErr = Object.assign(
    new Error('FirebaseError: Firebase: Error (auth/invalid-credential).'),
    { code: 'auth/invalid-credential', name: 'FirebaseError' }
  );

  const classified = classifyError(fbErr, 'google_login', 'hi');
  assert.equal(classified.category, 'google_login_failed');
  assert.equal(classified.userMessage, 'लॉगिन पूरा नहीं हो पाया। कृपया दोबारा कोशिश करें।');
  assert.equal(classified.isPermanentAuthOrPermission, true);
  assert.equal(classified.retryable, false);
  assert.equal(containsTechnicalErrorLeak(classified.userMessage), false);

  // Must not endlessly retry permanent login failure
  let attempts = 0;
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          attempts++;
          throw fbErr;
        },
        { maxAttempts: 5, sleepFn: async () => {} }
      )
  );
  assert.equal(attempts, 1);
});

// ---------------------------------------------------------------------------
// SCENARIO 4: Google account switching & session expiry
// ---------------------------------------------------------------------------
test('Scenario 4: Google account switching isolates local Room data per UID and handles expired sessions cleanly', async () => {
  const uidA = 'uid_account_A_101';
  const uidB = 'uid_account_B_202';
  await offlineRoomDb.purgeUidLocalData(uidA);
  await offlineRoomDb.purgeUidLocalData(uidB);

  offlineRoomDb.upsertLocalPending({
    ownerUid: uidA,
    module: 'khata',
    recordId: 'khata_A_1',
    collectionPath: `users/${uidA}/khata/khata_A_1`,
    action: 'set',
    payload: { id: 'khata_A_1', balance: 5000 },
  });

  // Switch to Account B: Account A records stay preserved for A and are invisible to B
  assert.equal(offlineRoomDb.getRecordsForUid(uidB).length, 0);
  assert.equal(offlineRoomDb.getRecordsForUid(uidA).length, 1);

  // Expired token during account switch -> session_expired, non-retryable
  const expiredErr = Object.assign(new Error('PGRST301 JWT expired'), {
    status: 401,
    code: 'auth/user-token-expired',
  });
  const classified = classifyError(expiredErr, 'cloud_sync', 'hi');
  assert.equal(classified.category, 'session_expired');
  assert.equal(classified.userMessage, 'आपका सेशन समाप्त हो गया है। कृपया दोबारा लॉगिन करें।');
  assert.equal(classified.isPermanentAuthOrPermission, true);
  assert.equal(classified.retryable, false);

  let attempts = 0;
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          attempts++;
          throw expiredErr;
        },
        { maxAttempts: 4, sleepFn: async () => {} }
      )
  );
  assert.equal(attempts, 1);

  await offlineRoomDb.purgeUidLocalData(uidA);
  await offlineRoomDb.purgeUidLocalData(uidB);
});

// ---------------------------------------------------------------------------
// SCENARIO 5: Room database / local storage error
// ---------------------------------------------------------------------------
test('Scenario 5: Room database / SQLite error shows calm storage message and never deletes existing user records', async () => {
  const uid = 'uid_room_err_test';
  await offlineRoomDb.purgeUidLocalData(uid);

  offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'milkDiary',
    recordId: 'milk_01',
    collectionPath: `users/${uid}/milkDiary/milk_01`,
    action: 'set',
    payload: { id: 'milk_01', liters: 4.5 },
  });

  const sqliteErr = new Error('SQLiteFullException: database or disk is full (code 13 SQLITE_FULL)');
  const classified = classifyError(sqliteErr, 'room_storage', 'hi');
  assert.equal(classified.category, 'room_storage_error');
  assert.equal(containsTechnicalErrorLeak(classified.userMessage), false);
  assert.equal(
    sanitizeUserFacingMessage(sqliteErr.message, 'room_storage', 'hi'),
    classified.userMessage
  );

  // Existing user records remain untouched
  assert.equal(offlineRoomDb.getRecordsForUid(uid).length, 1);
  await offlineRoomDb.purgeUidLocalData(uid);
});

// ---------------------------------------------------------------------------
// SCENARIO 6: Background sync failure (transient cap vs permanent RLS stop)
// ---------------------------------------------------------------------------
test('Scenario 6: Background sync caps transient retries, stops immediately on RLS 42501, and never marks unsynced data as CLOUD_SYNCED', async () => {
  const uid = 'uid_bg_sync_test';
  await offlineRoomDb.purgeUidLocalData(uid);

  const rec = offlineRoomDb.upsertLocalPending({
    ownerUid: uid,
    module: 'transactions',
    recordId: 'tx_bg_1',
    collectionPath: `users/${uid}/transactions/tx_bg_1`,
    action: 'set',
    payload: { id: 'tx_bg_1', total: 850 },
  });
  assert.ok(rec);

  // 6a. Persistent transient failure hits maxAttempts cleanly without infinite loop
  let transientAttempts = 0;
  const delays: number[] = [];
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          transientAttempts++;
          throw new Error('ETIMEDOUT network request failed during background sync');
        },
        {
          maxAttempts: 3,
          baseDelayMs: 50,
          jitterRatio: 0,
          context: 'cloud_sync',
          sleepFn: async (ms) => {
            delays.push(ms);
          },
        }
      )
  );
  assert.equal(transientAttempts, 3);
  assert.deepEqual(delays, [50, 100]);

  // Mark failed with friendly message; record is preserved and NOT marked SYNCED
  offlineRoomDb.markFailed(uid, rec.localKey, getFriendlyMessage('cloud_sync_failed', 'hi'));
  const afterFail = offlineRoomDb.getRecordsForUid(uid)[0];
  assert.equal(afterFail.syncState, 'FAILED');
  assert.notEqual(afterFail.syncState, 'SYNCED');
  assert.equal(containsTechnicalErrorLeak(afterFail.lastError || ''), false);

  // 6b. PostgreSQL RLS violation (42501 / 403) must stop immediately on attempt 1
  const rlsErr = Object.assign(
    new Error('new row violates row-level security policy for table "accounting_records"'),
    { code: '42501', status: 403 }
  );
  assert.equal(isPermanentAuthOrPermissionError(rlsErr), true);
  let rlsAttempts = 0;
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          rlsAttempts++;
          throw rlsErr;
        },
        { maxAttempts: 5, context: 'cloud_sync', sleepFn: async () => {} }
      )
  );
  assert.equal(rlsAttempts, 1);

  await offlineRoomDb.purgeUidLocalData(uid);
});

// ---------------------------------------------------------------------------
// SCENARIO 7: PDF generation failure
// ---------------------------------------------------------------------------
test('Scenario 7: PDF generation failure shows exact friendly Hindi message without leaking jsPDF/stack details', () => {
  const pdfErr = new Error('jsPDF autoTable failed: Invalid font metrics at Object.render (jspdf.es.min.js:42:11)');
  const classified = classifyError(pdfErr, 'pdf_export', 'hi');

  assert.equal(classified.category, 'pdf_generation_failed');
  assert.equal(classified.userMessage, 'PDF तैयार नहीं हो सकी। कृपया दोबारा कोशिश करें।');
  assert.equal(classified.retryable, true);
  assert.equal(containsTechnicalErrorLeak(classified.userMessage), false);
});

// ---------------------------------------------------------------------------
// SCENARIO 8: Bluetooth printer disconnection
// ---------------------------------------------------------------------------
test('Scenario 8: Bluetooth printer disconnection shows exact friendly Hindi message and strips RFCOMM socket details', () => {
  const btErr = new Error(
    'Failed to connect to printer MPT-II (00:11:22:33:44:55): read failed, socket might closed or timeout, read ret: -1 (RFCOMM)'
  );
  const classified = classifyError(btErr, 'bluetooth_printer', 'hi');

  assert.equal(classified.category, 'bluetooth_printer_unavailable');
  assert.equal(
    classified.userMessage,
    'प्रिंटर से कनेक्शन नहीं हो पाया। Bluetooth और प्रिंटर जांचें।'
  );
  assert.equal(classified.retryable, true);
  assert.equal(containsTechnicalErrorLeak(classified.userMessage), false);
});

// ---------------------------------------------------------------------------
// SCENARIO 9: Android permission denial
// ---------------------------------------------------------------------------
test('Scenario 9: Android permission denial shows exact friendly Hindi message and is non-retryable', () => {
  const permErr = Object.assign(
    new Error('SecurityException: Need android.permission.BLUETOOTH_CONNECT permission'),
    { name: 'SecurityException' }
  );

  const classified = classifyError(permErr, 'android_permission', 'hi');
  assert.equal(classified.category, 'permission_denied');
  assert.equal(classified.userMessage, 'इस सुविधा के लिए आवश्यक अनुमति दें।');
  assert.equal(classified.isPermanentAuthOrPermission, true);
  assert.equal(classified.retryable, false);

  // Even when a caller passes onRetry, notification bus must NOT expose Retry for non-retryable permission errors
  let latestNotice: any = null;
  const unsub = appErrorBus.subscribe((n) => {
    latestNotice = n;
  });
  reportAppError(permErr, {
    context: 'android_permission',
    language: 'hi',
    onRetry: () => {},
  });
  unsub();

  assert.ok(latestNotice);
  assert.equal(latestNotice.message, 'इस सुविधा के लिए आवश्यक अनुमति दें।');
  assert.equal(latestNotice.retryable, false);
});

// ---------------------------------------------------------------------------
// SCENARIO 10: Unexpected application exceptions + PII-Redacted Encrypted Logs
// ---------------------------------------------------------------------------
test('Scenario 10: Unexpected exceptions never expose raw errors and encrypted diagnostic logs redact all PII with retention caps', () => {
  const rawStack =
    'TypeError: Cannot read properties of undefined (reading "total")\n    at KhataView (src/views/KhataView.tsx:188:21)';
  const sanitized = sanitizeUserFacingMessage(rawStack, 'ui_crash', 'hi');
  assert.equal(sanitized, 'अभी यह काम पूरा नहीं हो पाया। कृपया थोड़ी देर बाद दोबारा कोशिश करें।');
  assert.equal(containsTechnicalErrorLeak(sanitized), false);

  // Clean user-friendly messages pass through sanitizeUserFacingMessage untouched
  const cleanMsg = 'हिसाब सुरक्षित रूप से सेव हो गया।';
  assert.equal(sanitizeUserFacingMessage(cleanMsg, 'toast', 'hi'), cleanMsg);

  // Verify strict PII redaction in text and metadata
  const sensitiveSample =
    'Auth failed for ram.sharma@gmail.com phone +977-9841234567 Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.signature12345 password=MySecret99 path users/uidSecret9988/khata';
  const redacted = redactSensitiveText(sensitiveSample);
  assert.equal(redacted.includes('ram.sharma@gmail.com'), false);
  assert.equal(redacted.includes('9841234567'), false);
  assert.equal(redacted.includes('eyJhbGci'), false);
  assert.equal(redacted.includes('MySecret99'), false);
  assert.equal(redacted.includes('uidSecret9988'), false);
  assert.ok(redacted.includes('[REDACTED_EMAIL]'));
  assert.ok(redacted.includes('[REDACTED_PHONE]'));
  assert.ok(redacted.includes('[REDACTED_UID]'));

  const cleanMeta = redactSensitiveMetadata({
    module: 'khata',
    attempt: 2,
    email: 'private@gmail.com',
    phoneNumber: '9800001122',
    accessToken: 'tok_live_secret_999',
    customerName: 'Hari Prasad',
    amount: 42500,
    balance: 12000,
    entries: [{ a: 1 }],
  });
  assert.equal(cleanMeta.module, 'khata');
  assert.equal(cleanMeta.attempt, 2);
  assert.equal(cleanMeta.email, '[REDACTED]');
  assert.equal(cleanMeta.phoneNumber, '[REDACTED]');
  assert.equal(cleanMeta.accessToken, '[REDACTED]');
  assert.equal(cleanMeta.customerName, '[REDACTED]');
  assert.equal(cleanMeta.amount, '[REDACTED]');
  assert.equal(cleanMeta.balance, '[REDACTED]');
  assert.equal(cleanMeta.entries, '[REDACTED]');

  // Record into encrypted private diagnostic log and verify ciphertext hides plaintext
  const now = Date.now();
  const classified = classifyError(new Error(sensitiveSample), 'unexpected_error', 'hi');
  privateDiagnosticLogger.record(
    new Error(sensitiveSample),
    'unexpected_error',
    classified,
    { email: 'owner@gmail.com', amount: 99999 },
    now
  );

  const rawBlob = privateDiagnosticLogger.getRawEncryptedBlob();
  assert.ok(rawBlob && rawBlob.startsWith('v1:'));
  assert.equal(rawBlob.includes('ram.sharma@gmail.com'), false);
  assert.equal(rawBlob.includes('owner@gmail.com'), false);
  assert.equal(rawBlob.includes('9841234567'), false);
  assert.equal(rawBlob.includes('99999'), false);
  assert.equal(rawBlob.includes('unexpected_error'), false); // Encrypted, not plaintext JSON

  // Retention cap: 75 entries written -> only latest 60 retained
  privateDiagnosticLogger.clear();
  for (let i = 0; i < 75; i++) {
    privateDiagnosticLogger.record(
      new Error(`Transient issue #${i}`),
      `ctx_${i}`,
      classified,
      undefined,
      now + i
    );
  }
  const retained = privateDiagnosticLogger.readLogs(now + 100);
  assert.equal(retained.length, 60);
  assert.equal(retained[0].context, 'ctx_15');
  assert.equal(retained[59].context, 'ctx_74');

  // Age retention cap: entries older than 7 days are pruned automatically
  const eightDaysLater = now + 8 * 24 * 60 * 60 * 1000;
  assert.equal(privateDiagnosticLogger.readLogs(eightDaysLater).length, 0);
});
