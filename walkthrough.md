# Security Summary

This document summarizes the account isolation and enterprise security controls implemented across **AAYUSHI Nepal Calculator Hub** (`com.ghaule.calculator`), covering the Web/PWA frontend, Express server API, Firebase rules, and native Android APK layer.

## Core Security Architecture

1. **Strict Google-Account UID Isolation (`ONE GOOGLE ACCOUNT = ONE PRIVATE DATA SPACE`)**
   - Google Sign-In (`profile` + `email` scopes only) authenticates users with Firebase Authentication. The immutable Firebase `uid` is the primary owner identifier everywhere—never email, display name, or phone number alone.
   - All structured cloud data resides under `/users/{uid}/{module}/{recordId}` in Cloud Firestore, and files/backups reside under `users/{uid}/photos/`, `users/{uid}/attachments/`, and `users/{uid}/backups/` in Firebase Storage.
   - Local storage uses `ghaule_u_{uid}_*` prefixes in `localStorage` and `owner_uid` partitioning in Android Room (`OfflineRecordEntity`).
   - Personal Google Drive, Google Docs, and Drive Activity API are not used for application data or backup storage.

2. **Safe Account Switching, Logout & Migration**
   - Signing out or switching accounts immediately clears active UI state, resets React component trees via `accountEpoch`, clears in-memory caches, and cancels pending native WorkManager sync jobs (`OfflineCloudSyncWorker.cancelImmediateSync`) and in-flight JS sync operations without deleting the signed-out user's cloud data or encrypted Room offline records.
   - When logged out after explicit sign-out, `authManager.getActiveStoragePrefix()` isolates to an empty prefix (`ghaule_logged_out_none_`) so preserved legacy unverified data is never leaked across accounts.
   - `uidMigrationAuditor` migrates legacy local keys only when ownership can be deterministically verified against the active Firebase `uid`. Unverified legacy keys are preserved untouched without guessing an owner and surfaced in Settings.

3. **Firebase Security Rules & Immutable Audit Logging**
   - `firestore.rules` enforces default-deny catch-all rules, strict `request.auth.uid == userId` checks, `ownerUid` immutability on updates, field-level payload schema validation, and `/users` directory listing denial.
   - Administrators cannot read or write `/users/{userId}/{module}/{recordId}` private user records.
   - Security-sensitive events (`LOGIN`, `LOGOUT`, `ACCOUNT_SWITCH`, `CROSS_UID_BLOCKED`, `UNVERIFIED_MIGRATION`, `BIOMETRIC_UNLOCK`, `BIOMETRIC_FAILED`) are recorded to an immutable per-user `users/{userId}/securityAuditLogs/{logId}` trail (`allow update, delete: if false`).
   - `storage.rules` enforces UID ownership on every path, MIME allowlists, 15 MB photo limits, and 25 MB attachment/backup limits.

4. **Encryption, Hardware Keystore & Backup Integrity**
   - Sensitive cloud backup envelopes (`cloudBackupManager`) and offline sync payloads (`UserDriveCrypto` + `OfflineSyncRepository`) use AES-256-GCM encryption bound to the owner's `uid` alongside SHA-256 integrity checksums (`userDriveCrypto`). Tampered or cross-UID envelopes are rejected before decryption.
   - On Android API 28+, `UserDriveCrypto` and `SuperAdminKeystoreManager` attempt StrongBox-backed Android Keystore key generation (`setIsStrongBoxBacked(true)`) with automatic standard Android Keystore fallback on devices without a dedicated StrongBox chip.

5. **App Check, Tamper Detection, App Lock & Runtime Hardening**
   - **App Check**: `GauleApplication.kt` initializes Firebase App Check (`PlayIntegrityAppCheckProviderFactory` in release builds, debug provider in debug builds). Web initializes `ReCaptchaV3Provider` when `VITE_RECAPTCHA_SITE_KEY` is configured.
   - **Device & APK Posture**: `MainActivity.getSecurityPostureJson()` inspects APK signing certificate SHA-256 digest, `BuildConfig.DEBUG`, installer package, `test-keys`, and common root binary paths.
   - **Biometric / PIN App Lock & Screen Security**: `appLockManager` + `SuperAdminKeystoreManager` provide optional Android `BiometricPrompt` or salted SHA-256 Owner PIN locking (auto-locks after >90 seconds in the background) protected by persistent `ActionRateLimiter` lockouts (5-attempt failure threshold), plus optional `FLAG_SECURE` screen capture blocking.
   - **Network, WebView & Input Security**: `network_security_config.xml` and `AndroidManifest.xml` disable cleartext HTTP traffic; `MainActivity.kt` disables `allowFileAccessFromFileURLs` / `allowUniversalAccessFromFileURLs`, enables Safe Browsing, restricts `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`, and validates external intent schemes (`https`, `http`, `tel`, `mailto`, `whatsapp`).
   - **Web / Server Controls**: `sanitizeExternalUrl`, `escapeHtml`, `safeJsonParse` (strips `__proto__`, `constructor`, `prototype`), production log redaction (`disableSensitiveProductionLogs`), and Express API per-IP rate limiting (60 requests/minute). Zero Firebase Admin private keys or service-account secrets exist in frontend or APK configuration.

## Honest Limitations & Residual Risks

- **No Native APK Build in Container**: `java`, `gradle`, and Android SDK (`ANDROID_HOME`) are unavailable in this environment, so native Kotlin compilation and release APK signing could not run here and must be completed locally via Android Studio or Gradle.
- **Play Integrity & App Check Activation**: Full Play Integrity attestation requires placing a real `android/app/google-services.json`, configuring `android/keystore.properties`, and registering the release SHA-256 fingerprint in Firebase Console → App Check.
- **Browser Local Storage Boundaries**: On desktop/mobile web browsers (outside the native Android APK), `localStorage` and IndexedDB do not have access to Android hardware Keystore isolation; App Lock and PIN checks on Web serve as UI privacy locks rather than OS-enforced sandboxes.

## PoC Verification

All checks below were executed after the final code changes (except native Gradle compilation, which is blocked by the missing JDK/Android SDK toolchain in this environment):

- **Mandatory Isolation & Enterprise Security Suite (`src/tests/accountIsolationAndSecurityTestSuite.ts`)**: **17 passed, 0 failed**
  - Verified Account A login + 10 isolated records, Account A logout visibility clearing, Account B login with 0 leaked Account A records, Account B saving 5 records, Account B logout, Account A re-login restoring original 10 records, Account B re-login restoring original 5 records, offline Room UID isolation & `reconcileFromNativeRoom`, sync cancellation (`cancelSyncWork`) during account switching with cross-UID apply rejection and `CROSS_UID_BLOCKED` audit logging.
  - Verified legacy unverified data preservation without owner guessing, AES-256-GCM wrong-UID/tamper rejection, URL scheme sanitization (`javascript:`, `file:`, `data:`, `content:` blocked), `__proto__` / `constructor` stripping, salted PIN + 5-attempt rate-limit lockout, SHA-256 digest consistency, static Android security posture, and absence of embedded private keys.
- **Existing Regression Test Suites** (all **0 failed**):
  - `apkUpgradeTestSuite.ts`: 21 passed, 0 failed
  - `authProductionUnitTests.ts`: 49 passed, 0 failed
  - `offlineToCloudSyncTestSuite.ts`: 48 passed, 0 failed
  - `authSyncTestSuite.ts`: 41 passed, 0 failed
  - `masterReleaseTestSuite.ts`: 20 passed, 0 failed
  - `firebaseAccountDriveSyncTestSuite.ts`: 18 passed, 0 failed
  - `multiDeviceSyncTestSuite.ts`: 22 passed, 0 failed
  - `adminSecurityTestSuite.ts`: 23 passed, 0 failed
- **Static & Build Verification**:
  - `npx eslint firestore.rules`: **0 errors** (3 intentional warnings on public read collections `app_config`, `calendar_versions`, `gold_silver_rates`)
  - `compile_applet` (Vite production build): **Succeeded**
  - `lint_applet` (`tsc --noEmit`): **Succeeded**
  - `npm run build:android`: **Succeeded** (bundled `dist/` assets synced to `android/app/src/main/assets/www/`)
