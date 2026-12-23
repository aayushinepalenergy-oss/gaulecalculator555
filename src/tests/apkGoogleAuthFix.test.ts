import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
}

const localMem = new MemoryStorage();
const sessionMem = new MemoryStorage();

(globalThis as any).localStorage = localMem;
(globalThis as any).sessionStorage = sessionMem;
(globalThis as any).window = {
  location: {
    hostname: 'appassets.androidplatform.net',
    origin: 'https://appassets.androidplatform.net',
  },
  localStorage: localMem,
  sessionStorage: sessionMem,
  addEventListener: () => {},
  removeEventListener: () => {},
};

const { authManager } = await import('../utils/authManager');
const { syncEngine } = await import('../firebase/syncEngine');

test('parseAuthError distinguishes real Google Sign-In failures from user cancellation', () => {
  const realCancel = authManager.parseAuthError({ code: '12501', message: 'Google account selection was cancelled by user.' });
  assert.equal(realCancel.category, 'Account Selection Cancelled');
  assert.equal(realCancel.code, '12501');

  const noCred = authManager.parseAuthError({
    code: 'NO_CREDENTIAL',
    message: 'इस फ़ोन पर कोई Google Account नहीं मिला।',
  });
  assert.equal(noCred.code, 'NO_CREDENTIAL');
  assert.notEqual(noCred.category, 'Account Selection Cancelled');
  assert.match(noCred.message, /Google account/i);

  const devErr = authManager.parseAuthError({ code: '10', message: 'Developer console error 10: cancelled internal task' });
  assert.equal(devErr.code, '10');
  assert.notEqual(devErr.category, 'Account Selection Cancelled');

  const playErr = authManager.parseAuthError({ code: '12500', message: 'Google Play Services failure' });
  assert.equal(playErr.code, '12500');
  assert.notEqual(playErr.category, 'Account Selection Cancelled');

  const netErr = authManager.parseAuthError({ code: '7', message: 'Network error' });
  assert.equal(netErr.category, 'Network Unavailable');
});

test('AndroidAuth.signInWithGoogle succeeds, deduplicates concurrent calls, and maps errors cleanly', async () => {
  let signInInvocations = 0;
  let activeUid = '';

  (globalThis as any).window.AndroidAuth = {
    getActiveUid: () => activeUid,
    signInWithGoogle: () => {
      signInInvocations += 1;
      setTimeout(() => {
        activeUid = 'apk_google_uid_42';
        (globalThis as any).window.onAndroidGoogleSignInResult?.({
          success: true,
          uid: 'apk_google_uid_42',
          email: 'apk.user@gmail.com',
          name: 'APK User',
          provider: 'google.com',
        });
      }, 15);
    },
    signOut: () => {
      activeUid = '';
    },
  };

  // Concurrent calls share a single native invocation
  const [r1, r2] = await Promise.all([authManager.loginWithGoogle(), authManager.loginWithGoogle()]);
  assert.equal(signInInvocations, 1);
  assert.equal(r1.success, true);
  assert.equal(r2.success, true);
  assert.equal(r1.user?.uid, 'apk_google_uid_42');

  await authManager.logout();

  // Real failure (NO_CREDENTIAL) returns actionable error instead of cancellation
  (globalThis as any).window.AndroidAuth.signInWithGoogle = () => {
    setTimeout(() => {
      (globalThis as any).window.onAndroidGoogleSignInResult?.({
        success: false,
        cancelled: false,
        code: 'NO_CREDENTIAL',
        message: 'इस फ़ोन पर कोई Google Account नहीं मिला।',
      });
    }, 5);
  };
  const failRes = await authManager.loginWithGoogle();
  assert.equal(failRes.success, false);
  assert.equal(failRes.errorInfo?.code, 'NO_CREDENTIAL');
  assert.notEqual(failRes.errorInfo?.category, 'Account Selection Cancelled');

  delete (globalThis as any).window.AndroidAuth;
});

test('upgradeGuestWithGoogle falls back to signInWithGoogle and migrates guest data when linkGoogleAccount returns auth/no-current-user', async () => {
  const guest = authManager.loginAsGuest();
  const guestKey = `${authManager.getActiveStoragePrefix()}notes`;
  localMem.setItem(guestKey, JSON.stringify([{ id: 'note_1', title: 'Doodh Hisab', content: '200' }]));

  let activeUid = guest.uid;
  let fallbackSignInCalled = false;

  (globalThis as any).window.AndroidAuth = {
    getActiveUid: () => activeUid,
    linkGoogleAccount: () => {
      setTimeout(() => {
        (globalThis as any).window.onAndroidAuthResult?.({
          success: false,
          code: 'auth/no-current-user',
          message: 'No active user session to link.',
        });
      }, 5);
    },
    signInWithGoogle: () => {
      fallbackSignInCalled = true;
      setTimeout(() => {
        activeUid = 'google_migrated_uid_99';
        (globalThis as any).window.onAndroidGoogleSignInResult?.({
          success: true,
          uid: 'google_migrated_uid_99',
          email: 'migrated@gmail.com',
          name: 'Migrated User',
          provider: 'google.com',
        });
      }, 5);
    },
    signOut: () => {
      activeUid = '';
    },
  };

  const upgradeRes = await authManager.upgradeGuestWithGoogle();
  assert.equal(fallbackSignInCalled, true);
  assert.equal(upgradeRes.success, true);
  assert.equal(upgradeRes.migratedFromGuest, true);
  assert.equal(upgradeRes.user?.uid, 'google_migrated_uid_99');

  const migratedNotes = JSON.parse(localMem.getItem('ghaule_u_google_migrated_uid_99_notes') || '[]');
  assert.equal(migratedNotes.length, 1);
  assert.equal(migratedNotes[0].id, 'note_1');

  await authManager.logout();
  delete (globalThis as any).window.AndroidAuth;
});

test('syncEngine recognizes native UID yet blocks unauthenticated Web Firestore SDK calls in native-only APK sessions', async () => {
  let nativeSyncTriggeredFor = '';
  (globalThis as any).window.AndroidAuth = {
    getActiveUid: () => 'native_only_uid_77',
  };
  (globalThis as any).window.AndroidSync = {
    triggerImmediateSync: (uid: string) => {
      nativeSyncTriggeredFor = uid;
      return true;
    },
    getAllRecordsJson: () => '[]',
    saveRecordOffline: () => true,
  };

  assert.equal((syncEngine as any).isAuthorizedFirebaseUser('native_only_uid_77'), true);
  assert.equal((syncEngine as any).canUseWebFirestoreSdk('native_only_uid_77'), false);

  await syncEngine.pushItemChange('native_only_uid_77', 'notes', 'n_77', { id: 'n_77', title: 'Test' }, 'set');
  assert.equal(nativeSyncTriggeredFor, 'native_only_uid_77');

  delete (globalThis as any).window.AndroidAuth;
  delete (globalThis as any).window.AndroidSync;
});

test('Android Kotlin sources enforce App Check gating, async profile sync, and safe error dispatch', () => {
  const gauleAppKt = fs.readFileSync(
    path.join(process.cwd(), 'android/app/src/main/kotlin/com/ghaule/calculator/GauleApplication.kt'),
    'utf8'
  );
  const firebaseAuthKt = fs.readFileSync(
    path.join(process.cwd(), 'android/app/src/main/kotlin/com/ghaule/calculator/auth/FirebaseAuthManager.kt'),
    'utf8'
  );

  // App Check must be gated on real google-services.json + non-debug build
  assert.match(gauleAppKt, /if\s*\(\s*fromGoogleServices\s*&&\s*!BuildConfig\.DEBUG\s*\)/);

  // FirebaseAuthManager must not blindly treat any string with "cancel" as 12501
  assert.equal(firebaseAuthKt.includes('lower.contains("cancel")'), false);
  assert.equal(firebaseAuthKt.includes('(e as? ApiException) ?: (e.cause as? ApiException)'), true);

  // FirebaseAuthManager must not overwrite safe messages blindly with classified.userMessageHi
  assert.equal(firebaseAuthKt.includes('put("message", safeUserMessage)'), true);

  // Firestore user profile sync in exchangeGoogleIdTokenWithFirebase must be launched asynchronously
  assert.match(firebaseAuthKt, /scope\.launch\(Dispatchers\.IO\)\s*\{\s*syncUserProfileToFirestore/);
});

test.after(() => {
  syncEngine.stopLiveMultiDeviceSync();
  setTimeout(() => process.exit(0), 20);
});
