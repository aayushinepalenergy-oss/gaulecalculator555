/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Production Unit & Security Tests for src/utils/authManager.ts
 * Tests real exported logic:
 * - Email format & field validation
 * - Password strength scoring & weak password rejection
 * - Mismatched password checks on Register & Reset
 * - All Firebase Auth error code mappings (Wrong Password, Duplicate Email, Unverified, Disabled, Expired, Rate Limit, Network, Unauthorized Domain)
 * - Remember Me preference & plain-text password non-storage guarantee
 * - Guest login & purge isolation
 */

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
  location: { hostname: 'gen-lang-client-0255150793.firebaseapp.com', origin: 'https://gen-lang-client-0255150793.firebaseapp.com' },
  localStorage: localMem,
  sessionStorage: sessionMem,
  addEventListener: () => {},
  removeEventListener: () => {},
};

let passed = 0;
let failed = 0;

function assert(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`[PASS] ${name}`);
  } else {
    failed++;
    console.error(`[FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function run() {
  const { authManager, evaluatePasswordStrength, isValidEmailFormat } = await import('../utils/authManager');

  // 1. Email Format Validation
  assert('1.1 Valid email accepted', isValidEmailFormat('ram.sharma@gmail.com') === true);
  assert('1.2 Missing @ rejected', isValidEmailFormat('ram.sharma.gmail.com') === false);
  assert('1.3 Missing TLD rejected', isValidEmailFormat('ram@localhost') === false);
  assert('1.4 Empty email rejected', isValidEmailFormat('   ') === false);

  // 2. Password Strength Indicator
  const weak = evaluatePasswordStrength('12345');
  assert('2.1 <6 chars scored 0 Weak', weak.score === 0 && weak.label === 'Weak');
  const fair = evaluatePasswordStrength('abcdef12');
  assert('2.2 8 chars lowercase+digit scored >=2 (Fair/Good)', fair.score >= 2);
  const strong = evaluatePasswordStrength('Gaule@2026#Safe');
  assert('2.3 Mixed upper/lower/digit/symbol 8+ scored 4 Strong', strong.score === 4 && strong.label === 'Strong');

  // 3. Register Input Validation (real authManager calls)
  const regBadName = await authManager.registerWithEmailPassword('A', 'ram@gmail.com', 'Strong#123', 'Strong#123');
  assert('3.1 Short name rejected', regBadName.success === false);

  const regBadEmail = await authManager.registerWithEmailPassword('Ram Sharma', 'bad-email', 'Strong#123', 'Strong#123');
  assert('3.2 Invalid email rejected on register', regBadEmail.success === false && regBadEmail.errorInfo?.code === 'auth/invalid-email');

  const regWeakPw = await authManager.registerWithEmailPassword('Ram Sharma', 'ram@gmail.com', '123', '123');
  assert('3.3 Weak password (<6 chars) rejected on register', regWeakPw.success === false && regWeakPw.errorInfo?.code === 'auth/weak-password');

  const regMismatch = await authManager.registerWithEmailPassword('Ram Sharma', 'ram@gmail.com', 'Strong#123', 'Strong#999');
  assert('3.4 Password mismatch rejected on register', regMismatch.success === false && regMismatch.errorInfo?.code === 'auth/password-mismatch');

  // 4. Login Validation
  const loginBadEmail = await authManager.loginWithEmailPassword('invalid-email', 'Secret123');
  assert('4.1 Invalid email rejected on login', loginBadEmail.success === false && loginBadEmail.errorInfo?.code === 'auth/invalid-email');

  const loginEmptyPw = await authManager.loginWithEmailPassword('ram@gmail.com', '');
  assert('4.2 Empty password rejected on login', loginBadEmail.success === false && loginEmptyPw.errorInfo?.code === 'auth/missing-password');

  // 5. Forgot Password & Reset Confirmation Validation
  const resetBadEmail = await authManager.sendPasswordReset('not-an-email');
  assert('5.1 Invalid email rejected on forgot password', resetBadEmail.success === false);

  const resetWeak = await authManager.confirmResetPasswordWithCode('code123', '123', '123');
  assert('5.2 Weak password rejected on reset confirm', resetWeak.success === false);

  const resetMismatch = await authManager.confirmResetPasswordWithCode('code123', 'Pass#123', 'Pass#999');
  assert('5.3 Mismatch rejected on reset confirm', resetMismatch.success === false);

  // 6. Comprehensive Error Parser Checks
  const eWrong = authManager.parseAuthError({ code: 'auth/wrong-password' });
  assert('6.1 Wrong password mapped clearly', eWrong.category === 'Authentication Error' && eWrong.message.includes('Incorrect email or password'));

  const eInvalidCred = authManager.parseAuthError({ code: 'auth/invalid-credential' });
  assert('6.2 Invalid credential mapped clearly', eInvalidCred.message.includes('Incorrect email or password'));

  const eDuplicate = authManager.parseAuthError({ code: 'auth/email-already-in-use' });
  assert('6.3 Already registered email mapped clearly', eDuplicate.message.includes('already registered'));

  const eDiffCred = authManager.parseAuthError({ code: 'auth/account-exists-with-different-credential' });
  assert('6.4 Different credential conflict mapped clearly', eDiffCred.message.includes('different sign-in method'));

  const eUnverified = authManager.parseAuthError({ code: 'auth/email-not-verified' });
  assert('6.5 Verification required mapped cleanly', eUnverified.category === 'Verification Required');

  const eDisabled = authManager.parseAuthError({ code: 'auth/user-disabled' });
  assert('6.6 Account disabled mapped cleanly', eDisabled.category === 'Account Disabled');

  const eExpired = authManager.parseAuthError({ code: 'auth/user-token-expired' });
  assert('6.7 Session expired mapped cleanly', eExpired.category === 'Session Expired');

  const eRate = authManager.parseAuthError({ code: 'auth/too-many-requests' });
  assert('6.8 Rate limiting mapped cleanly', eRate.category === 'Rate Limited');

  const eNet = authManager.parseAuthError({ code: 'auth/network-request-failed' });
  assert('6.9 Network error mapped cleanly', eNet.category === 'Network Unavailable');

  const eDomain = authManager.parseAuthError({ code: 'auth/unauthorized-domain' });
  assert('6.10 Unauthorized domain references gen-lang-client-0255150793', eDomain.message.includes('gen-lang-client-0255150793'));

  // 7. Remember Me Preference & Security Check (No plain-text password persisted)
  authManager.setRememberMePreference(true, 'user@example.com');
  assert('7.1 Remember Me stored cleanly', authManager.getRememberMePreference() === true && authManager.getRememberedEmail() === 'user@example.com');
  authManager.setRememberMePreference(false);
  assert('7.2 Remember Me false removes remembered email', authManager.getRememberMePreference() === false && authManager.getRememberedEmail() === '');

  let plainTextLeak = false;
  for (let i = 0; i < localMem.length; i++) {
    const k = localMem.key(i)!;
    const v = localMem.getItem(k) || '';
    if (v.includes('Strong#123') || v.includes('Pass#123')) plainTextLeak = true;
  }
  assert('7.3 Zero plain-text passwords stored in localStorage', plainTextLeak === false);

  // 8. No fake login method exists on authManager
  assert('8.1 Insecure passwordless loginWithAccount removed', typeof (authManager as any).loginWithAccount === 'undefined');

  // 9. Guest Login + Explicit Logout Tracking
  const guest = authManager.loginAsGuest();
  assert('9.1 Guest login creates isolated guest profile', guest.isGuest === true && authManager.wasExplicitlyLoggedOut() === false);
  localMem.setItem(`${authManager.getActiveStoragePrefix()}notes`, JSON.stringify([{ id: '1' }]));
  await authManager.logout();
  assert('9.2 Explicit logout flags wasExplicitlyLoggedOut() = true', authManager.wasExplicitlyLoggedOut() === true);
  assert('9.3 Active user cleared & guest data purged', authManager.getCurrentUser() === null && localMem.getItem(`ghaule_gst_${guest.guestSessionId}_notes`) === null);

  // 10. Popup Cancellation & Cloud Backup Guard Checks
  const eCancelledPopup = authManager.parseAuthError({ code: 'auth/cancelled-popup-request' });
  assert('10.1 Cancelled popup request mapped cleanly', eCancelledPopup.category === 'Account Selection Cancelled' && eCancelledPopup.code === 'auth/cancelled-popup-request');

  const eBlockedPopup = authManager.parseAuthError({ code: 'auth/popup-blocked' });
  assert('10.2 Blocked popup mapped cleanly', eBlockedPopup.category === 'Popup Blocked' && eBlockedPopup.code === 'auth/popup-blocked');

  const { googleDriveBackupEngine } = await import('../utils/googleDriveBackupEngine');
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false },
    configurable: true,
  });
  let offlineBackupConnect: { success: boolean; error?: string } = { success: true };
  try {
    offlineBackupConnect = await googleDriveBackupEngine.connectAccount(true);
  } finally {
    if (prevNavDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    }
  }
  assert('10.3 Backup Google connect blocks cleanly when offline', offlineBackupConnect.success === false && (offlineBackupConnect.error || '').includes('offline'));

  // 11. Android APK Login Error Parsing & Native Bridge Contract Checks
  const eCfgMissing = authManager.parseAuthError({ code: 'DEVELOPER_CONFIG_MISSING' });
  assert('11.1 DEVELOPER_CONFIG_MISSING mapped cleanly', eCfgMissing.category === 'Developer Configuration Error' && eCfgMissing.code === 'DEVELOPER_CONFIG_MISSING');

  const eNoCred = authManager.parseAuthError({ code: 'NO_CREDENTIAL' });
  assert('11.2 NO_CREDENTIAL mapped with device guidance', eNoCred.code === 'NO_CREDENTIAL' && eNoCred.message.includes('Google account'));

  const eCredErr = authManager.parseAuthError({ code: 'CREDENTIAL_ERROR', message: 'Credential manager failed' });
  assert('11.3 CREDENTIAL_ERROR mapped cleanly', eCredErr.code === 'CREDENTIAL_ERROR');

  const eDisallowed = authManager.parseAuthError({ message: 'Error 403: disallowed_useragent' });
  assert('11.4 disallowed_useragent mapped cleanly', eDisallowed.code === 'auth/disallowed-useragent');

  const eTimeout = authManager.parseAuthError({ code: 'auth/timeout' });
  assert('11.5 auth/timeout mapped cleanly when online', eTimeout.code === 'auth/timeout' && eTimeout.message.toLowerCase().includes('timed out'));

  // 11.6 Simulate AndroidAuth Google Sign-In fallback (valid uid + no idToken, verifying logout calls AndroidAuth.signOut)
  let nativeSignOutCalled = 0;
  let nativeActiveUid = 'apk_uid_101';
  (globalThis as any).window.AndroidAuth = {
    getActiveUid: () => nativeActiveUid,
    signInWithGoogle: () => {
      setTimeout(() => {
        (globalThis as any).window.onAndroidGoogleSignInResult?.({
          success: true,
          uid: 'apk_uid_101',
          email: 'farmer.apk@gmail.com',
          name: 'APK Farmer',
          provider: 'google.com',
          driveAccessToken: 'ya29.apk_drive_token_123',
          driveScopes: ['https://www.googleapis.com/auth/drive.appdata'],
          drivePermissionState: 'authorized',
        });
      }, 5);
    },
    signOut: () => {
      nativeSignOutCalled += 1;
      nativeActiveUid = '';
    },
  };

  const apkGoogleRes = await authManager.loginWithGoogle();
  assert(
    '11.6 AndroidAuth loginWithGoogle succeeds cleanly with native UID + Drive session',
    apkGoogleRes.success === true && apkGoogleRes.user?.uid === 'apk_uid_101' && authManager.getCurrentUser()?.uid === 'apk_uid_101'
  );

  const { syncEngine } = await import('../firebase/syncEngine');
  const syncAllowed = (syncEngine as any).isAuthorizedFirebaseUser('apk_uid_101');
  assert('11.7 syncEngine recognizes AndroidAuth.getActiveUid() for native UID sessions', syncAllowed === true);

  await authManager.logout();
  assert('11.8 logout() calls AndroidAuth.signOut() and clears native session', nativeSignOutCalled === 1 && authManager.getCurrentUser() === null);

  // 11.9 Native Email/Password bridge invocation check
  let nativeEmailAttempted = false;
  (globalThis as any).window.AndroidAuth.signInWithEmailPassword = (emailArg: string) => {
    nativeEmailAttempted = true;
    nativeActiveUid = 'apk_email_uid_202';
    setTimeout(() => {
      (globalThis as any).window.onAndroidAuthResult?.({
        success: true,
        uid: 'apk_email_uid_202',
        email: emailArg,
        name: 'Email APK User',
        emailVerified: true,
        provider: 'password',
      });
    }, 5);
  };
  const apkEmailRes = await authManager.loginWithEmailPassword('apkuser@example.com', 'Strong#123', true);
  assert('11.9 loginWithEmailPassword delegates to AndroidAuth bridge inside APK', nativeEmailAttempted && apkEmailRes.success === true && apkEmailRes.user?.uid === 'apk_email_uid_202');
  await authManager.logout();
  delete (globalThis as any).window.AndroidAuth;

  // 11.10 Verify Android Kotlin files contain 3-tier Google Sign-In & FirebaseOptions fallback (static check)
  const fs = await import('fs');
  const path = await import('path');
  const firebaseAuthKt = fs.readFileSync(path.join(process.cwd(), 'android/app/src/main/kotlin/com/ghaule/calculator/auth/FirebaseAuthManager.kt'), 'utf8');
  const gauleAppKt = fs.readFileSync(path.join(process.cwd(), 'android/app/src/main/kotlin/com/ghaule/calculator/GauleApplication.kt'), 'utf8');
  const mainActKt = fs.readFileSync(path.join(process.cwd(), 'android/app/src/main/kotlin/com/ghaule/calculator/MainActivity.kt'), 'utf8');
  const appGradle = fs.readFileSync(path.join(process.cwd(), 'android/app/build.gradle.kts'), 'utf8');

  assert(
    '11.10 FirebaseAuthManager.kt uses 3-tier Google Sign-In (GetGoogleIdOption + GetSignInWithGoogleOption + GoogleSignIn) on Main dispatcher',
    firebaseAuthKt.includes('GetGoogleIdOption') &&
      firebaseAuthKt.includes('GetSignInWithGoogleOption') &&
      firebaseAuthKt.includes('GoogleSignIn.getClient') &&
      !firebaseAuthKt.includes('withContext(Dispatchers.IO) {\n                        credentialManager.getCredential') &&
      firebaseAuthKt.includes('fun getActiveUid()')
  );
  assert(
    '11.11 GauleApplication.kt & build.gradle.kts provide FirebaseOptions + GOOGLE_WEB_CLIENT_ID fallback',
    gauleAppKt.includes('FirebaseOptions.Builder()') &&
      appGradle.includes('FIREBASE_API_KEY') &&
      mainActKt.includes('legacyGoogleSignInLauncher')
  );

  // 12. Google OAuth Verification / Testing Block Error & Account-Only Provider
  const eOauthVerify = authManager.parseAuthError({
    code: 'auth/internal-error',
    message: 'Access blocked: gen-lang-client-0255150793.firebaseapp.com has not completed the Google verification process.',
  });
  assert(
    '12.1 Unverified/Testing Google OAuth block maps to auth/oauth-access-denied with Cloud Console URL',
    eOauthVerify.code === 'auth/oauth-access-denied' &&
      Boolean(eOauthVerify.consoleUrl?.includes('console.cloud.google.com/apis/credentials/consent'))
  );

  const { createGoogleLoginWithDriveProvider } = await import('../firebase/config');
  const accountOnlyProvider = createGoogleLoginWithDriveProvider({ includeAppData: false });
  const accountOnlyScopes: string[] = (accountOnlyProvider as any).getScopes ? (accountOnlyProvider as any).getScopes() : [];
  assert(
    '12.2 Account-Only Google provider excludes drive.appdata and all Drive/Docs scopes',
    accountOnlyScopes.includes('profile') &&
      accountOnlyScopes.includes('email') &&
      !accountOnlyScopes.some((s) => s.includes('drive') || s.includes('documents'))
  );

  console.log(`\n✅ PRODUCTION AUTH TESTS: ${passed} PASSED, ${failed} FAILED`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
