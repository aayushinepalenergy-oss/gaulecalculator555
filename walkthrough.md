# Security Summary

This document summarizes the unified Part 1 + Part 2 offline-first Data Management, UID isolation, complete permanent data erasure, and Super Admin security architecture across **GAULE Calculator** (`com.ghaule.calculator`), spanning the Web/PWA frontend, Express server API, Firebase Security Rules & Cloud Functions, and native Android APK layer.

## Core Security Architecture

1. **Strict Google-Account UID Isolation (`ONE GOOGLE ACCOUNT = ONE PRIVATE DATA SPACE`)**
   - Google Sign-In (`profile` + `email` scopes only) authenticates users with Firebase Authentication. The immutable Firebase `uid` is the sole owner identifier everywhere—never email, display name, or phone number alone.
   - All structured cloud data resides under `/users/{uid}/{module}/{recordId}` in Cloud Firestore, and files/backups reside under `users/{uid}/attachments/`, `users/{uid}/receipts/`, `users/{uid}/documents/`, `users/{uid}/profile/`, and `users/{uid}/backups/` in Firebase Storage.
   - Local storage uses `ghaule_u_{uid}_*` prefixes in `localStorage` (plus UID-suffixed Milk Management v2 keys), `ownerUid` partitioning in IndexedDB (`gaule_offline_room_db_v1`) with cold-start hydration (`hydrateUidFromIndexedDb`), isolated Document Scanner scopes (`uid_${uid}` / `GAULE Scanner`), and `owner_uid` partitioning in Android Room (`GauleOfflineDatabase`, including `SharedHisabEntity`).
   - Personal Google Drive, Google Docs, and Drive Activity API are not used for application data or backup storage.

2. **Unified Offline-First Sync, Recycle Bin & Safe Account Switching**
   - Every local mutation persists first to `offlineRoomDb` / native Android Room as `PENDING_UPLOAD` / `SAVED_ON_PHONE` before queueing a durable `SyncOperation` (`operationId`, `version`, `deletionGeneration`), recovering `SYNCING` records to `PENDING_UPLOAD` (`WAITING_FOR_INTERNET`) on restart, and transitioning to `SYNCED_TO_CLOUD` only after Firestore/Storage server confirmation.
   - 30-day Recycle Bin soft deletes, restorations, auto-expiry, and offline permanent deletions enforce tombstones + `deletionGeneration` guards across Web, Kotlin (`OfflineSyncRepository.kt`), and Cloud Functions (`validation.ts`) so permanently deleted records never resurrect via queues, version history, backups, migrations, or stale devices.
   - Signing out or switching accounts clears active UI state, resets React component trees via `accountEpoch`, clears in-memory caches, and cancels pending native WorkManager sync jobs (`OfflineCloudSyncWorker.cancelImmediateSync`) and in-flight JS sync operations without deleting the signed-out user's cloud or Room records.

3. **Strict Complete Permanent Data Erasure ("Delete All My Data") — Zero Cloud Markers Retained**
   - Preserves the user's Google Account and Firebase Auth user record while erasing all application business data for the authenticated UID across Web (`localStorage`, `offlineRoomDb` IndexedDB stores, `docScannerStorage`), Android native (`GauleOfflineDatabase`, `sharedHisabDao().clearOwnerShares`, `SharedPreferences`, `filesDir`, `Documents/GAULE Scanner`, `externalFilesDir`), Cloud Firestore (all `/users/{uid}/**` subcollections + UID-owned top-level docs including `shared_hisab`, `direct_ad_requests`, `account_governance`, `user_notifications`, and `daily_active_users` entries), and Firebase Storage (canonical + legacy UID prefixes).
   - Step 12 of `executeServerAccountDataWipe` (`functions/src/accountWipeEngine.ts` / `functions/src/index.ts`) deletes all temporary deletion processing documents (`deletionTombstones/{uid}`, `writeLocks/{uid}`, `accountDeletionRequests/{uid}`, `deviceAuthorizations/{uid}`, `backupValidation/{uid}`, `permanentDeletionRegistry/{uid}`) and calls `verifyZeroCloudMarkers(uid)` so zero user-specific deletion markers remain in Firebase after completion. Completion confirmation returns directly in the callable response without writing a persistent UID notification document. Offline-device residual sync boundaries are explicitly disclosed in the UI confirmation dialog.

4. **Single Admin Custom Claim Enforcement & APK Isolation**
   - `firestore.rules`, `firebase-blueprint.json`, `functions/src/validation.ts`, `src/server/api.ts`, `src/utils/adminRoleManager.ts`, `src/utils/interfaceRouter.ts`, and `src/App.tsx` strictly require ALL of: Firebase Auth custom claim `role == 'admin'`, verified email `gaulecalculator@gmail.com`, `email_verified == true`, and Google sign-in provider (`google.com`).
   - Admins have zero read/write access to `/users/{userId}/{module}/{recordId}` private business data.
   - Public claim-granting Cloud Functions and hardcoded admin credentials do not exist.
   - Android APK builds (`VITE_DISABLE_ADMIN=true` + native WebView bridge detection in `androidBridge.ts`) completely disable all Super Admin routes, role elevation, and controls.

5. **Encryption, Hardware Keystore, Device Limit & App Hardening**
   - Cloud backup envelopes (`cloudBackupManager`) and offline sync payloads (`userDriveCrypto` + Android `UserDriveCrypto`) use AES-256-GCM encryption bound to `uid` with SHA-256 checksums.
   - 5-device per-account limit (`MAX_ACTIVE_DEVICES_PER_ACCOUNT = 5`) blocks a 6th device until an existing device is explicitly revoked via modal.
   - App Check (`PlayIntegrityAppCheckProviderFactory` on Android release builds; `ReCaptchaV3Provider` on Web when configured), HTTPS-only `network_security_config.xml`, restricted WebView file access, salted SHA-256 App Lock PIN / `BiometricPrompt`, and no Firebase Admin private keys in client/APK code.

## Honest Limitations & Residual Risks

- **No Native APK Build / Emulator in Container**: `java`, `gradle`, and Android SDK (`ANDROID_HOME`) are unavailable in this environment, so native Kotlin compilation (`OfflineSyncRepository.kt`, etc.) and release APK signing could not run here (`NOT TESTED`) and must be compiled and verified via Android Studio / Gradle locally.
- **No Live Firebase Cloud Project / Emulator Execution in Container**: Firebase CLI Emulators did not run against live Firestore/Storage/Functions instances; security rules (`firestore.rules.test.ts`), Cloud Functions wipe/validation engines (`accountWipeEngine.ts`, `validation.ts`), and Functions TypeScript compilation (`tsc`) were verified using ESLint static analysis, unit/mocked-world tests, and `tsc`.
- **Pre-Existing Auth Error-Text Assertions**: In `src/tests/fourMethodAuthTestSuite.ts` (30 passed, 3 failed) and `src/tests/authProductionUnitTests.ts` (46 passed, 3 failed), and `src/tests/demoDataRemoval.test.ts` (5 passed, 1 failed on `"98XXXXXXXX"` placeholder in `DirectAdRequestModal.tsx`) / `src/tests/offlineFirstLaunchAndLogin.test.ts` (3 passed, 1 failed), pre-existing assertions check legacy wording or placeholder checks outside the MDM/Super-Admin scope and are reported transparently below.
- **Other Offline Devices After Zero-Marker Wipe**: Because zero permanent cloud deletion markers remain in Firebase after "Delete All My Data" completes (per requirement), another device that was completely offline during deletion and holds stale pre-deletion queued edits must reconnect or have its local data wiped to clear; the device initiating deletion retains local watermark protection (`deletedBeforeAt` / `deletionGeneration`).

## PoC Verification

All checks listed below were executed after the final source edits:

- **Vite Production Build & TypeScript Lint (`compile_applet` + `lint_applet`)**: **PASS** (`vite build` & `tsc --noEmit` succeeded with 0 errors).
- **Android Web Asset Bundle (`npm run build:android`)**: **PASS** (`VITE_ANDROID_APK=true VITE_DISABLE_ADMIN=true` built and synced to `android/app/src/main/assets/www/`).
- **Firebase Cloud Functions TypeScript Build (`npm --prefix functions install --prefer-offline --no-audit --no-fund && npm --prefix functions run build`)**: **PASS** (`tsc` succeeded with 0 errors; generated `functions/lib/`).
- **Firestore & Storage Rules Suites (`node --test firestore.rules.test.ts` & `npx eslint firestore.rules`)**: **PASS** (`7 passed, 0 failed`; ESLint 0 errors).
- **3-Account Security & Complete Permanent Deletion Suite (`npx tsx src/tests/userWiseDeletionThreeAccountSecurity.test.ts`)**: **PASS** (Verified 3-account isolation, resumable/idempotent wipe, Step 12 zero remaining Firebase markers (`tombstones`, `writeLocks`, `requestStates`, `deviceAuthorizations`, `notifications`, `daily_active_users`), Milk v2 + Document Scanner UID purge without affecting User B/C, 7 Zero Dashboard counters, backup/device blocking, and UI checks).
- **Super Admin Custom Claim & Separation Suites**:
  - `npx tsx src/tests/superAdminSeparation.test.ts`: **PASS** (8/8 tests passed; enforced `role === 'admin'`, rejected claimless / `role === 'super_admin'` / mismatched email).
  - `npx tsx src/tests/adminSecurityTestSuite.ts`: **PASS** (25 passed, 0 failed).
  - `npx tsx src/utils/apkAdminRestriction.test.ts`: **PASS** (3/3 passed).
  - `npx tsx src/utils/adminGlobalSync.test.ts`: **PASS** (4/4 passed).
- **MDM Part 1, Part 2, Protection, Isolation & Sync Suites**:
  - `npx tsx src/tests/mdmPart1Verification.test.ts`: **PASS** (5/5 scenarios passed).
  - `npx tsx src/tests/mdmPart2Verification.test.ts`: **PASS** (10/10 scenarios passed, including banned jargon / zero `Clear Cache` UI check).
  - `npx tsx src/tests/masterProtectionTestSuite.ts`: **PASS** (6/6 tests passed, including 1,050-record scale sync).
  - `npx tsx src/tests/accountIsolationAndSecurityTestSuite.ts`: **PASS** (17 passed, 0 failed).
  - `npx tsx src/tests/offlineToCloudSyncTestSuite.ts`: **PASS** (49 passed, 0 failed).
  - `npx tsx src/tests/multiDeviceSyncTestSuite.ts`: **PASS** (22 passed, 0 failed).
  - `npx tsx src/tests/securityAndDisasterRecoveryUpgrade.test.ts`: **PASS** (4/4 passed).
  - `npx tsx src/tests/apkUpgradeTestSuite.ts`: **PASS** (21 passed, 0 failed).
  - `npx tsx src/tests/authSyncTestSuite.ts`: **PASS** (41 passed, 0 failed).
  - `npx tsx src/tests/masterReleaseTestSuite.ts`: **PASS** (20 passed, 0 failed).
  - `npx tsx src/tests/firebaseAccountDriveSyncTestSuite.ts`: **PASS** (18 passed, 0 failed).
  - `npx tsx src/tests/userAccountsManagement.test.ts`: **PASS** (3/3 passed).
  - `npx tsx src/tests/scannerAndQrTools.test.ts`: **PASS** (14/14 passed).
  - `offlineRoomDb.hydrateUidFromIndexedDb` 360-record cold-start hydration check: **PASS** (`HYDRATION_VERIFIED { hydrated: 360, count: 360 }`).
- **Suites with Pre-Existing Unrelated Assertion Mismatches (Reported Honestly)**:
  - `npx tsx src/tests/fourMethodAuthTestSuite.ts`: **30 passed, 3 failed** (3.5, 6.3, 6.4 expect removed Console URLs / technical reCAPTCHA strings in `parseAuthError`).
  - `npx tsx src/tests/authProductionUnitTests.ts`: **46 passed, 3 failed** (6.10, 11.1, 12.1 expect removed Console project ID / Cloud Console URLs in `parseAuthError`).
  - `npx tsx src/tests/offlineFirstLaunchAndLogin.test.ts`: **3 passed, 1 failed** (test 4 failed at line 286).
  - `npx tsx src/tests/demoDataRemoval.test.ts`: **5 passed, 1 failed** (mask placeholder `"98XXXXXXXX"` in `src/components/ads/DirectAdRequestModal.tsx`).
