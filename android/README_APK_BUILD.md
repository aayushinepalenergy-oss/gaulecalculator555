# GAULE CALCULATOR — Android Release APK Build Checklist

## 1. Bundle Web Assets into Android Project
Run from the repository root:
```bash
npm install
npm run build:android
```
This compiles Vite (`dist/`) and copies the production bundle into `android/app/src/main/assets/www/`.

## 2. Configure Real Firebase & Google Sign-In Credentials
Never build release APKs with placeholder credentials.
1. Generate or locate your Android release keystore:
   ```bash
   keytool -genkeypair -v -keystore android/release/gaule-release.jks -alias gaule_release -keyalg RSA -keysize 2048 -validity 10000
   keytool -list -v -keystore android/release/gaule-release.jks -alias gaule_release
   ```
2. Copy the **SHA-1** and **SHA-256** fingerprints into **Firebase Console → Project Settings (`gen-lang-client-0255150793`) → Android App (`com.ghaule.calculator`)**.
   - **Important for Debug APKs**: Because `android/app/build.gradle.kts` sets `applicationIdSuffix = ".debug"` on `debug` builds, if you build/install `./gradlew assembleDebug`, you must ALSO add `com.ghaule.calculator.debug` in Firebase Console with your `~/.android/debug.keystore` SHA-1 & SHA-256 fingerprints (or build `assembleRelease` signed with your release keystore). Without matching package name + SHA-1 in Firebase Console & Google Cloud OAuth 2.0, Google Sign-In fails with `ApiException: 10 (DEVELOPER_ERROR)`.
3. Enable **Play Integrity** in **Firebase Console → App Check** and link your SHA-256 certificate (used automatically on release builds when `google-services.json` is present).
4. Download your real `google-services.json` (containing both `com.ghaule.calculator` and `com.ghaule.calculator.debug` clients if using debug builds) from Firebase Console and place it at:
   `android/app/google-services.json` (see `android/app/google-services.json.template` for structure).
5. Copy `android/keystore.properties.example` → `android/keystore.properties` and enter your real keystore passwords.
6. Copy `android/local.properties.example` → `android/local.properties` and set `sdk.dir` (and `GOOGLE_WEB_CLIENT_ID` if overriding).

## 3. Build Debug APK & Signed Release APK / AAB
1. **Download / Export Project**: From Google AI Studio, download the project ZIP and extract it, then open the `android/` folder in **Android Studio** (uses JDK 17 + Android SDK 35).
2. If `android/gradle/wrapper/gradle-wrapper.jar` is not yet present locally, opening `android/` once in **Android Studio** (Gradle Sync) or running `gradle wrapper --gradle-version 8.7` creates it automatically.

From Android Studio GUI:
- **Debug APK**: `Build → Build Bundle(s) / APK(s) → Build APK(s)`
- **Signed Release APK / Play Store AAB**: `Build → Generate Signed Bundle / APK → APK (or Android App Bundle)` → select `android/release/gaule-release.jks`

From Terminal (`/android/`):
```bash
chmod +x ./gradlew

# 1. Debug APK (app-debug.apk)
./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk

# 2. Signed Release APK (app-release.apk)
./gradlew assembleRelease
# Output: android/app/build/outputs/apk/release/app-release.apk

# 3. Signed Play Store Bundle (app-release.aab)
./gradlew bundleRelease
# Output: android/app/build/outputs/bundle/release/app-release.aab
```

## 4. Real Device Verification Checklist
- Verify release signature: `apksigner verify --print-certs android/app/build/outputs/apk/release/app-release.apk`
- Install signed `app-release.apk` via `adb install -r android/app/build/outputs/apk/release/app-release.apk`.
- Verify native Google Sign-In dialog (Credential Manager + Legacy fallback, `profile` + `email` scopes only), logout, and switching between two Google accounts with isolated local Room DB & MY Firebase (`users/{uid}/...`) storage.
- Verify offline mode launch, airplane mode entry creation, WorkManager background sync reconciliation, and reconnect auto-sync (Notes, History, Customers, Byaj Ledger, Dairy Branding, Unlimited Milk Records).
- Verify Android 15 edge-to-edge WindowInsets spacing, Camera + Gallery file upload picker, WhatsApp (`wa.me`), phone dialer (`tel:`), `blob:` + PDF/CSV/JSON downloads (`Downloads/GauleCalculator`), native Share Sheet, system `PrintManager`, Bluetooth 58mm/80mm ESC/POS printing, and hardware Back Button navigation.

