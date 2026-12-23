package com.ghaule.calculator.auth

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.ghaule.calculator.BuildConfig
import com.ghaule.calculator.error.GauleErrorManager
import com.ghaule.calculator.sync.DrivePermissionState
import com.ghaule.calculator.sync.GauleFirebaseProvider
import com.ghaule.calculator.sync.GoogleDriveSyncClient
import com.ghaule.calculator.sync.OfflineCloudSyncWorker
import com.ghaule.calculator.sync.UserDriveCrypto
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseException
import com.google.firebase.FirebaseNetworkException
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.EmailAuthProvider
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseAuthUserCollisionException
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.PhoneAuthCredential
import com.google.firebase.auth.PhoneAuthOptions
import com.google.firebase.auth.PhoneAuthProvider
import com.google.firebase.auth.UserProfileChangeRequest
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Native Firebase Authentication + One-Time Google Drive OAuth Bridge for Gaule Calculator Android APK:
 * 1. Resilient 3-Tier Google Sign-In:
 *    - Tier 1: Credential Manager GetGoogleIdOption
 *    - Tier 2: Credential Manager GetSignInWithGoogleOption
 *    - Tier 3: Legacy Play Services GoogleSignInClient intent fallback
 * 2. One-Time Play Services Drive Authorization (`drive.appdata` minimum; `drive.file` incremental)
 * 3. Phone Authentication (OTP SMS + ResendToken + Auto-Verification)
 * 4. Native Email & Password Sign-In / Registration / Reset / Verification
 * 5. Anonymous Login (Guest Mode) with UID creation & Account Linking/Upgrade
 */
class FirebaseAuthManager(
    private val activity: Activity,
    private val webView: WebView,
    private val launchDriveConsentIntent: ((PendingIntent) -> Unit)? = null,
    private val launchLegacyGoogleSignInIntent: ((Intent) -> Unit)? = null,
    private val isTrustedOrigin: () -> Boolean = { true }
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val credentialManager by lazy { CredentialManager.create(activity) }
    private val driveClient by lazy { GoogleDriveSyncClient(activity) }
    private val crypto by lazy { UserDriveCrypto(activity) }

    @Volatile
    private var lastResendToken: PhoneAuthProvider.ForceResendingToken? = null

    @Volatile
    private var pendingPhoneNumber: String? = null

    @Volatile
    private var pendingPhoneLinkMode: Boolean = false

    private data class PendingLegacyGoogleSession(
        val linkMode: Boolean,
        val callbackFn: String
    )

    @Volatile
    private var pendingLegacyGoogleSession: PendingLegacyGoogleSession? = null

    @Volatile
    private var isGoogleSignInInProgress: Boolean = false

    @Volatile
    private var googleSignInStartedAtMs: Long = 0L

    private data class PendingDriveConsentSession(
        val uid: String,
        val idToken: String?,
        val extraProvider: String?,
        val authCallbackFn: String?,
        val mergedExistingAccount: Boolean,
        val includeVisibleExportScope: Boolean,
        val isStandaloneDriveRequest: Boolean,
        val requestedScopes: List<String> = listOf(GoogleDriveSyncClient.DRIVE_APP_DATA_SCOPE)
    )

    @Volatile
    private var pendingDriveConsent: PendingDriveConsentSession? = null

    companion object {
        private const val TAG = "GauleAuthBridge"
        private const val GOOGLE_SIGN_IN_LOCK_TIMEOUT_MS = 90_000L
    }

    private fun resolveWebClientId(context: Context): String? {
        val resId = context.resources.getIdentifier("default_web_client_id", "string", context.packageName)
        if (resId != 0) {
            val fromRes = context.getString(resId).trim()
            if (fromRes.isNotEmpty() &&
                !fromRes.contains("PLACEHOLDER", ignoreCase = true) &&
                !fromRes.contains("REPLACE_WITH", ignoreCase = true)
            ) {
                return fromRes
            }
        }
        val fromBuildConfig = BuildConfig.GOOGLE_WEB_CLIENT_ID.trim()
        if (fromBuildConfig.isNotEmpty() &&
            !fromBuildConfig.contains("YOUR_REAL", ignoreCase = true) &&
            !fromBuildConfig.contains("REPLACE_WITH", ignoreCase = true)
        ) {
            return fromBuildConfig
        }
        return null
    }

    private fun ensureFirebaseConfigured(callbackFn: String): Boolean {
        if (FirebaseApp.getApps(activity).isNotEmpty()) {
            return true
        }
        val initialized = runCatching {
            val defaultApp = FirebaseApp.initializeApp(activity)
            if (defaultApp != null) {
                true
            } else if (
                BuildConfig.FIREBASE_API_KEY.isNotBlank() &&
                BuildConfig.FIREBASE_APP_ID.isNotBlank() &&
                BuildConfig.FIREBASE_PROJECT_ID.isNotBlank()
            ) {
                val options = FirebaseOptions.Builder()
                    .setApiKey(BuildConfig.FIREBASE_API_KEY)
                    .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                    .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                    .apply {
                        if (BuildConfig.FIREBASE_STORAGE_BUCKET.isNotBlank()) {
                            setStorageBucket(BuildConfig.FIREBASE_STORAGE_BUCKET)
                        }
                        if (BuildConfig.FIREBASE_SENDER_ID.isNotBlank()) {
                            setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                        }
                    }
                    .build()
                FirebaseApp.initializeApp(activity, options) != null
            } else {
                false
            }
        }.getOrDefault(false)

        if (!initialized && FirebaseApp.getApps(activity).isEmpty()) {
            val errJson = JSONObject().apply {
                put("success", false)
                put("cancelled", false)
                put("code", "DEVELOPER_CONFIG_MISSING")
                put(
                    "message",
                    "लॉगिन सेवा अभी उपलब्ध नहीं है। कृपया थोड़ी देर बाद दोबारा प्रयास करें।"
                )
            }
            dispatchToJs(callbackFn, errJson)
            return false
        }
        return true
    }

    @JavascriptInterface
    fun getActiveUid(): String {
        if (!isTrustedOrigin()) return ""
        return try {
            if (FirebaseApp.getApps(activity).isEmpty()) {
                ""
            } else {
                FirebaseAuth.getInstance().currentUser?.uid ?: ""
            }
        } catch (_: Throwable) {
            ""
        }
    }

    private fun buildUserPayload(
        fbUser: FirebaseUser,
        idToken: String? = null,
        extraProvider: String? = null
    ): JSONObject {
        val providers = JSONArray()
        fbUser.providerData.forEach { info ->
            if (info.providerId.isNotBlank() && info.providerId != "firebase") {
                providers.put(info.providerId)
            }
        }
        val resolvedProvider = when {
            fbUser.isAnonymous -> "anonymous"
            !extraProvider.isNullOrBlank() -> extraProvider
            fbUser.providerData.any { it.providerId == "google.com" } -> "google.com"
            fbUser.providerData.any { it.providerId == "phone" } -> "phone"
            fbUser.providerData.any { it.providerId == "password" } -> "password"
            else -> "google.com"
        }

        return JSONObject().apply {
            put("success", true)
            put("uid", fbUser.uid)
            put("email", fbUser.email ?: "")
            put("phoneNumber", fbUser.phoneNumber ?: "")
            put("name", fbUser.displayName ?: if (fbUser.isAnonymous) "Guest User" else (fbUser.phoneNumber ?: fbUser.email ?: "User"))
            put("photoUrl", fbUser.photoUrl?.toString() ?: "")
            put("emailVerified", fbUser.emailVerified)
            put("isAnonymous", fbUser.isAnonymous)
            put("provider", resolvedProvider)
            put("linkedProviders", providers)
            if (!idToken.isNullOrBlank()) {
                put("idToken", idToken)
            }
        }
    }

    private fun extractGoogleErrorCodeAndMessage(e: Throwable): Pair<String, String> {
        val rawMsg = e.localizedMessage ?: e.message ?: ""
        val lower = rawMsg.lowercase()
        val apiEx = (e as? ApiException) ?: (e.cause as? ApiException)
        val statusCode = apiEx?.statusCode
        val classSimple = e.javaClass.simpleName

        val isExplicitUserCancel =
            e is GetCredentialCancellationException ||
                statusCode == 12501 ||
                lower.contains("12501") ||
                lower.contains("sign_in_cancelled") ||
                lower.contains("user cancel") ||
                lower.contains("cancelled by user") ||
                lower.contains("canceled by user") ||
                lower.contains("activity is cancelled") ||
                lower.contains("activity was canceled")

        if (isExplicitUserCancel) {
            return "12501" to "Google account selection was cancelled by user."
        }
        if (e is FirebaseNetworkException ||
            statusCode == 7 ||
            lower.contains("network") ||
            lower.contains("timeout") ||
            rawMsg.contains("7:")
        ) {
            return "7" to "इंटरनेट उपलब्ध नहीं है। कृपया नेटवर्क जांचकर दोबारा प्रयास करें।"
        }
        if (statusCode == 10 ||
            rawMsg.contains("10:") ||
            lower.contains("developer_error") ||
            lower.contains("sha1") ||
            lower.contains("sha-1") ||
            lower.contains("caller is not allowed") ||
            lower.contains("reauth failed")
        ) {
            return "10" to "Google Account साइन इन इस ऐप बिल्ड में अभी उपलब्ध नहीं है। कृपया Phone / Email या ऑफलाइन मोड आज़माएं।"
        }
        if (statusCode == 12500 || rawMsg.contains("12500") || lower.contains("12500")) {
            return "12500" to "Google Play Services से साइन इन पूरा नहीं हो पाया। कृपया Play Services अपडेट जांचकर दोबारा प्रयास करें।"
        }
        if (e is NoCredentialException || lower.contains("no credential") || lower.contains("cannot find a matching credential")) {
            return "NO_CREDENTIAL" to "इस फ़ोन पर कोई Google Account नहीं मिला। कृपया अपने फ़ोन की Settings में Google Account जोड़ें।"
        }
        if (e is GetCredentialUnsupportedException || classSimple.contains("Unsupported")) {
            return "CREDENTIAL_UNSUPPORTED" to "इस फ़ोन पर Google Account साइन इन उपलब्ध नहीं है।"
        }
        if (classSimple.contains("ProviderConfiguration")) {
            return "DEVELOPER_CONFIG_MISSING" to "Google Sign-In सेवा इस डिवाइस पर कॉन्फ़िगर नहीं है। कृपया ऐप अपडेट करें या Phone / Email से लॉगिन करें।"
        }
        if (e is FirebaseAuthException) {
            return normalizeFirebaseCode(e.errorCode) to "साइन इन पूरा नहीं हो पाया। कृपया दोबारा प्रयास करें।"
        }
        if (statusCode == 16) {
            return "12501" to "Google account selection was cancelled by user."
        }
        if (statusCode != null) {
            return statusCode.toString() to "Google Account साइन इन पूरा नहीं हो पाया। कृपया दोबारा प्रयास करें।"
        }
        if (e is GetCredentialException) {
            return "CREDENTIAL_ERROR" to "Google Account साइन इन पूरा नहीं हो पाया। कृपया दोबारा प्रयास करें।"
        }
        return "AUTH_FAILED" to "Google Account साइन इन पूरा नहीं हो पाया। कृपया दोबारा प्रयास करें।"
    }

    /**
     * Tier 1 + Tier 2 Google Credential Manager acquisition on the Main dispatcher.
     * Returns null when Credential Manager cannot provide a credential and legacy GoogleSignIn fallback was launched.
     */
    private suspend fun requestCredentialOrLaunchLegacy(
        webClientId: String,
        linkMode: Boolean,
        callbackFn: String
    ): GoogleIdTokenCredential? {
        // Tier 1: GetGoogleIdOption (One-Tap bottom sheet)
        val tier1Option = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(webClientId)
            .setAutoSelectEnabled(false)
            .build()
        val tier1Req = GetCredentialRequest.Builder()
            .addCredentialOption(tier1Option)
            .build()

        var lastError: Throwable? = null
        try {
            val result = credentialManager.getCredential(request = tier1Req, context = activity)
            val cred = result.credential
            if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                return GoogleIdTokenCredential.createFrom(cred.data)
            }
        } catch (cancel: GetCredentialCancellationException) {
            throw cancel
        } catch (t: Throwable) {
            lastError = t
            if (BuildConfig.DEBUG) {
                Log.w(TAG, "Tier-1 GetGoogleIdOption failed (${t.javaClass.simpleName}): ${t.message}")
            }
        }

        // Tier 2: Explicit Sign In With Google button sheet (works when One-Tap has no cached credential)
        try {
            val tier2Option = GetSignInWithGoogleOption.Builder(webClientId).build()
            val tier2Req = GetCredentialRequest.Builder()
                .addCredentialOption(tier2Option)
                .build()
            val result = credentialManager.getCredential(request = tier2Req, context = activity)
            val cred = result.credential
            if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                return GoogleIdTokenCredential.createFrom(cred.data)
            }
        } catch (cancel: GetCredentialCancellationException) {
            throw cancel
        } catch (t: Throwable) {
            lastError = t
            if (BuildConfig.DEBUG) {
                Log.w(TAG, "Tier-2 GetSignInWithGoogleOption failed (${t.javaClass.simpleName}): ${t.message}")
            }
        }

        // Tier 3: Legacy Play Services GoogleSignInClient Intent fallback
        // Essential for Android <14, emulators, MIUI/ColorOS/Vivo devices, and sideloaded APKs where Credential Manager fails
        if (launchLegacyGoogleSignInIntent != null) {
            try {
                val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                    .requestIdToken(webClientId)
                    .requestEmail()
                    .build()
                val googleSignInClient = GoogleSignIn.getClient(activity, gso)
                pendingLegacyGoogleSession = PendingLegacyGoogleSession(
                    linkMode = linkMode,
                    callbackFn = callbackFn
                )
                launchLegacyGoogleSignInIntent.invoke(googleSignInClient.signInIntent)
                return null
            } catch (legacyLaunchErr: Throwable) {
                pendingLegacyGoogleSession = null
                if (BuildConfig.DEBUG) {
                    Log.w(TAG, "Tier-3 Legacy GoogleSignIn launch failed: ${legacyLaunchErr.message}")
                }
                if (lastError == null) lastError = legacyLaunchErr
            }
        }

        throw lastError ?: IllegalStateException("Google Sign-In did not return a valid credential.")
    }

    private suspend fun exchangeGoogleIdTokenWithFirebase(
        idToken: String,
        displayNameHint: String?,
        emailHint: String?,
        linkMode: Boolean,
        callbackFn: String
    ) {
        val auth = FirebaseAuth.getInstance()
        val firebaseCred = GoogleAuthProvider.getCredential(idToken, null)
        var mergedExistingAccount = false

        val fbUser: FirebaseUser? = if (linkMode && auth.currentUser != null) {
            try {
                withContext(Dispatchers.IO) {
                    auth.currentUser!!.linkWithCredential(firebaseCred).await().user
                }
            } catch (_: FirebaseAuthUserCollisionException) {
                mergedExistingAccount = true
                withContext(Dispatchers.IO) {
                    auth.signInWithCredential(firebaseCred).await().user
                }
            }
        } else {
            withContext(Dispatchers.IO) {
                auth.signInWithCredential(firebaseCred).await().user
            }
        }

        if (fbUser == null) {
            dispatchAuthError(callbackFn, "AUTH_USER_NULL", "Google Account साइन इन पूरा नहीं हो पाया।")
            return
        }

        scope.launch(Dispatchers.IO) {
            syncUserProfileToFirestore(
                uid = fbUser.uid,
                name = fbUser.displayName ?: displayNameHint ?: "Google User",
                email = fbUser.email ?: emailHint ?: "",
                phoneNumber = fbUser.phoneNumber,
                photoUrl = fbUser.photoUrl?.toString(),
                provider = "google.com",
                isAnonymous = false
            )
        }

        runCatching { crypto.ensureUserVaultKey(fbUser.uid) }
        OfflineCloudSyncWorker.enqueueImmediateSync(activity.applicationContext, fbUser.uid)
        val payload = buildUserPayload(
            fbUser = fbUser,
            idToken = idToken,
            extraProvider = "google.com"
        ).apply {
            if (mergedExistingAccount) put("mergedExistingAccount", true)
            put("drivePermissionState", DrivePermissionState.AUTHORIZED.jsValue)
        }
        dispatchToJs(callbackFn, payload)
    }

    fun handleLegacyGoogleSignInResult(resultOk: Boolean, data: Intent?) {
        scope.launch {
            val session = pendingLegacyGoogleSession
            pendingLegacyGoogleSession = null
            isGoogleSignInInProgress = false
            val callbackFn = session?.callbackFn ?: "onAndroidGoogleSignInResult"
            val linkMode = session?.linkMode ?: false

            try {
                if (data == null && !resultOk) {
                    val cancelJson = JSONObject().apply {
                        put("success", false)
                        put("cancelled", true)
                        put("code", "12501")
                        put("message", "Google account selection was cancelled by user.")
                    }
                    dispatchToJs(callbackFn, cancelJson)
                    return@launch
                }

                val task = GoogleSignIn.getSignedInAccountFromIntent(data)
                val account = task.getResult(ApiException::class.java)
                val idToken = account?.idToken
                if (idToken.isNullOrBlank()) {
                    dispatchAuthError(
                        callbackFn,
                        "12500",
                        "Google Play Services से साइन इन पूरा नहीं हो पाया। कृपया दोबारा प्रयास करें।"
                    )
                    return@launch
                }

                exchangeGoogleIdTokenWithFirebase(
                    idToken = idToken,
                    displayNameHint = account.displayName,
                    emailHint = account.email,
                    linkMode = linkMode,
                    callbackFn = callbackFn
                )
            } catch (apiEx: ApiException) {
                val statusCode = apiEx.statusCode
                if (statusCode == 12501 || statusCode == 16) {
                    val cancelJson = JSONObject().apply {
                        put("success", false)
                        put("cancelled", true)
                        put("code", "12501")
                        put("message", "Google account selection was cancelled by user.")
                    }
                    dispatchToJs(callbackFn, cancelJson)
                } else {
                    val (codeStr, friendlyMsg) = extractGoogleErrorCodeAndMessage(apiEx)
                    dispatchAuthError(callbackFn, codeStr, friendlyMsg)
                }
            } catch (t: Throwable) {
                val (code, msg) = extractGoogleErrorCodeAndMessage(t)
                dispatchAuthError(callbackFn, code, msg)
            }
        }
    }

    @JavascriptInterface
    fun signInWithGoogle() {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            val now = System.currentTimeMillis()
            if (isGoogleSignInInProgress && (now - googleSignInStartedAtMs) < GOOGLE_SIGN_IN_LOCK_TIMEOUT_MS) {
                return@runOnUiThread
            }
            isGoogleSignInInProgress = true
            googleSignInStartedAtMs = now
            scope.launch {
                var launchedLegacyIntent = false
                try {
                    if (!ensureFirebaseConfigured("onAndroidGoogleSignInResult")) return@launch

                    val webClientId = resolveWebClientId(activity)
                    if (webClientId.isNullOrBlank()) {
                        dispatchGoogleError(
                            "DEVELOPER_ERROR_NO_CLIENT_ID",
                            "Google Account साइन इन अभी उपलब्ध नहीं है। कृपया दोबारा प्रयास करें।"
                        )
                        return@launch
                    }

                    val googleCred = requestCredentialOrLaunchLegacy(
                        webClientId = webClientId,
                        linkMode = false,
                        callbackFn = "onAndroidGoogleSignInResult"
                    )
                    if (googleCred == null) {
                        launchedLegacyIntent = pendingLegacyGoogleSession != null
                        return@launch
                    }

                    exchangeGoogleIdTokenWithFirebase(
                        idToken = googleCred.idToken,
                        displayNameHint = googleCred.displayName,
                        emailHint = googleCred.id,
                        linkMode = false,
                        callbackFn = "onAndroidGoogleSignInResult"
                    )
                } catch (_: GetCredentialCancellationException) {
                    val cancelJson = JSONObject().apply {
                        put("success", false)
                        put("cancelled", true)
                        put("code", "12501")
                        put("message", "Google account selection was cancelled by user.")
                    }
                    dispatchToJs("onAndroidGoogleSignInResult", cancelJson)
                } catch (e: Throwable) {
                    if (BuildConfig.DEBUG) {
                        Log.e(TAG, "Native Google Sign-In failure", e)
                    }
                    val (code, msg) = extractGoogleErrorCodeAndMessage(e)
                    if (code == "12501") {
                        dispatchToJs(
                            "onAndroidGoogleSignInResult",
                            JSONObject().apply {
                                put("success", false)
                                put("cancelled", true)
                                put("code", "12501")
                                put("message", msg)
                            }
                        )
                    } else {
                        dispatchGoogleError(code, msg)
                    }
                } finally {
                    if (!launchedLegacyIntent) {
                        isGoogleSignInInProgress = false
                    }
                }
            }
        }
    }

    @JavascriptInterface
    fun signInWithEmailPassword(email: String, password: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidAuthResult")) return@launch
                    val auth = FirebaseAuth.getInstance()
                    val result = withContext(Dispatchers.IO) {
                        auth.signInWithEmailAndPassword(email.trim(), password).await()
                    }
                    val fbUser = result.user
                    if (fbUser == null) {
                        dispatchAuthError("onAndroidAuthResult", "AUTH_USER_NULL", "लॉगिन पूरा नहीं हो पाया। कृपया दोबारा प्रयास करें।")
                        return@launch
                    }

                    val usesPasswordOnly = fbUser.providerData.any { it.providerId == "password" } &&
                        !fbUser.providerData.any { it.providerId == "google.com" || it.providerId == "phone" }
                    if (usesPasswordOnly && !fbUser.emailVerified) {
                        val json = JSONObject().apply {
                            put("success", false)
                            put("needsVerification", true)
                            put("email", fbUser.email ?: email.trim())
                            put("code", "auth/email-not-verified")
                            put("message", "Please verify your email address via the link sent to your inbox before signing in.")
                        }
                        dispatchToJs("onAndroidAuthResult", json)
                        return@launch
                    }

                    syncUserProfileToFirestore(
                        uid = fbUser.uid,
                        name = fbUser.displayName ?: email.trim().substringBefore("@"),
                        email = fbUser.email ?: email.trim(),
                        phoneNumber = fbUser.phoneNumber,
                        photoUrl = fbUser.photoUrl?.toString(),
                        provider = "password",
                        isAnonymous = false
                    )
                    dispatchToJs("onAndroidAuthResult", buildUserPayload(fbUser, extraProvider = "password"))
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidAuthResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Email login failed.")
                } catch (e: FirebaseNetworkException) {
                    dispatchAuthError("onAndroidAuthResult", "auth/network-request-failed", e.localizedMessage ?: "Network unavailable.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidAuthResult", "AUTH_FAILED", t.localizedMessage ?: "Email login failed.")
                }
            }
        }
    }

    @JavascriptInterface
    fun registerWithEmailPassword(fullName: String, email: String, password: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidAuthResult")) return@launch
                    val auth = FirebaseAuth.getInstance()
                    val cleanEmail = email.trim()
                    val cleanName = fullName.trim()
                    val result = withContext(Dispatchers.IO) {
                        auth.createUserWithEmailAndPassword(cleanEmail, password).await()
                    }
                    val fbUser = result.user
                    if (fbUser == null) {
                        dispatchAuthError("onAndroidAuthResult", "AUTH_USER_NULL", "Registration failed.")
                        return@launch
                    }

                    if (cleanName.isNotBlank()) {
                        runCatching {
                            val req = UserProfileChangeRequest.Builder().setDisplayName(cleanName).build()
                            withContext(Dispatchers.IO) { fbUser.updateProfile(req).await() }
                        }
                    }

                    runCatching {
                        withContext(Dispatchers.IO) { fbUser.sendEmailVerification().await() }
                    }

                    val json = JSONObject().apply {
                        put("success", true)
                        put("needsVerification", !fbUser.emailVerified)
                        put("email", fbUser.email ?: cleanEmail)
                        put("uid", fbUser.uid)
                        put("name", cleanName.ifBlank { fbUser.displayName ?: "User" })
                        put("emailVerified", fbUser.emailVerified)
                        put("provider", "password")
                    }
                    dispatchToJs("onAndroidAuthResult", json)
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidAuthResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Registration failed.")
                } catch (e: FirebaseNetworkException) {
                    dispatchAuthError("onAndroidAuthResult", "auth/network-request-failed", e.localizedMessage ?: "Network unavailable.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidAuthResult", "AUTH_FAILED", t.localizedMessage ?: "Registration failed.")
                }
            }
        }
    }

    @JavascriptInterface
    fun sendPasswordReset(email: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidPasswordResetResult")) return@launch
                    withContext(Dispatchers.IO) {
                        FirebaseAuth.getInstance().sendPasswordResetEmail(email.trim()).await()
                    }
                    dispatchToJs("onAndroidPasswordResetResult", JSONObject().apply {
                        put("success", true)
                    })
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidPasswordResetResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Password reset failed.")
                } catch (e: FirebaseNetworkException) {
                    dispatchAuthError("onAndroidPasswordResetResult", "auth/network-request-failed", e.localizedMessage ?: "Network unavailable.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidPasswordResetResult", "AUTH_FAILED", t.localizedMessage ?: "Password reset failed.")
                }
            }
        }
    }

    @JavascriptInterface
    fun resendVerificationEmail() {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidVerificationResult")) return@launch
                    val user = FirebaseAuth.getInstance().currentUser
                    if (user == null) {
                        dispatchAuthError("onAndroidVerificationResult", "auth/no-current-user", "No pending verification session. Please login again.")
                        return@launch
                    }
                    withContext(Dispatchers.IO) { user.sendEmailVerification().await() }
                    dispatchToJs("onAndroidVerificationResult", JSONObject().apply {
                        put("success", true)
                    })
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidVerificationResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Unable to resend verification email.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidVerificationResult", "AUTH_FAILED", t.localizedMessage ?: "Unable to resend verification email.")
                }
            }
        }
    }

    @JavascriptInterface
    fun checkEmailVerified() {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidVerificationResult")) return@launch
                    val user = FirebaseAuth.getInstance().currentUser
                    if (user == null) {
                        dispatchAuthError("onAndroidVerificationResult", "auth/no-current-user", "Session not found. Please login again.")
                        return@launch
                    }
                    withContext(Dispatchers.IO) { user.reload().await() }
                    if (user.emailVerified) {
                        syncUserProfileToFirestore(
                            uid = user.uid,
                            name = user.displayName ?: user.email?.substringBefore("@") ?: "User",
                            email = user.email ?: "",
                            phoneNumber = user.phoneNumber,
                            photoUrl = user.photoUrl?.toString(),
                            provider = "password",
                            isAnonymous = false
                        )
                        val payload = buildUserPayload(user, extraProvider = "password").apply {
                            put("verified", true)
                        }
                        dispatchToJs("onAndroidVerificationResult", payload)
                    } else {
                        dispatchToJs("onAndroidVerificationResult", JSONObject().apply {
                            put("success", true)
                            put("verified", false)
                            put("error", "Email is not verified yet. Please click the link in your inbox.")
                        })
                    }
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidVerificationResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Verification check failed.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidVerificationResult", "AUTH_FAILED", t.localizedMessage ?: "Verification check failed.")
                }
            }
        }
    }

    @JavascriptInterface
    fun signInAnonymously() {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidAuthResult")) return@launch
                    val auth = FirebaseAuth.getInstance()
                    val existing = auth.currentUser
                    val fbUser = if (existing != null && existing.isAnonymous) {
                        existing
                    } else {
                        withContext(Dispatchers.IO) {
                            auth.signInAnonymously().await().user
                        }
                    }

                    if (fbUser != null) {
                        syncUserProfileToFirestore(
                            uid = fbUser.uid,
                            name = "Guest User",
                            email = "",
                            phoneNumber = null,
                            photoUrl = null,
                            provider = "anonymous",
                            isAnonymous = true
                        )
                        dispatchToJs("onAndroidAuthResult", buildUserPayload(fbUser, extraProvider = "anonymous"))
                    } else {
                        dispatchAuthError("onAndroidAuthResult", "AUTH_USER_NULL", "गेस्ट सत्र शुरू नहीं हो सका। कृपया दोबारा प्रयास करें।")
                    }
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidAuthResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Anonymous login failed.")
                } catch (e: FirebaseNetworkException) {
                    dispatchAuthError("onAndroidAuthResult", "auth/network-request-failed", e.localizedMessage ?: "Network unavailable.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidAuthResult", "AUTH_FAILED", t.localizedMessage ?: "Anonymous login failed.")
                }
            }
        }
    }

    @JavascriptInterface
    fun sendPhoneOtp(phoneNumber: String, isLinkMode: Boolean, forceResend: Boolean) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            if (!ensureFirebaseConfigured("onAndroidPhoneAuthEvent")) return@runOnUiThread

            val cleanPhone = phoneNumber.trim()
            pendingPhoneNumber = cleanPhone
            pendingPhoneLinkMode = isLinkMode

            val auth = FirebaseAuth.getInstance()
            val callbacks = object : PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
                override fun onVerificationCompleted(credential: PhoneAuthCredential) {
                    scope.launch {
                        completePhoneCredential(credential, isLinkMode)
                    }
                }

                override fun onVerificationFailed(e: FirebaseException) {
                    val code = when (e) {
                        is FirebaseAuthException -> normalizeFirebaseCode(e.errorCode)
                        is FirebaseNetworkException -> "auth/network-request-failed"
                        else -> "auth/phone-verification-failed"
                    }
                    val classified = GauleErrorManager.classify(e, "google_login")
                    val json = JSONObject().apply {
                        put("type", "error")
                        put("success", false)
                        put("code", code)
                        put("message", classified.userMessageHi)
                    }
                    dispatchToJs("onAndroidPhoneAuthEvent", json)
                }

                override fun onCodeSent(
                    verificationId: String,
                    token: PhoneAuthProvider.ForceResendingToken
                ) {
                    lastResendToken = token
                    val json = JSONObject().apply {
                        put("type", "codeSent")
                        put("success", true)
                        put("verificationId", verificationId)
                        put("phoneNumber", cleanPhone)
                    }
                    dispatchToJs("onAndroidPhoneAuthEvent", json)
                }
            }

            try {
                val optionsBuilder = PhoneAuthOptions.newBuilder(auth)
                    .setPhoneNumber(cleanPhone)
                    .setTimeout(60L, TimeUnit.SECONDS)
                    .setActivity(activity)
                    .setCallbacks(callbacks)

                if (forceResend && lastResendToken != null) {
                    optionsBuilder.setForceResendingToken(lastResendToken!!)
                }

                PhoneAuthProvider.verifyPhoneNumber(optionsBuilder.build())
            } catch (t: Throwable) {
                dispatchAuthError("onAndroidPhoneAuthEvent", "auth/invalid-phone-number", t.localizedMessage ?: "Failed to send OTP.")
            }
        }
    }

    @JavascriptInterface
    fun verifyPhoneOtp(verificationId: String, smsCode: String, isLinkMode: Boolean) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                if (!ensureFirebaseConfigured("onAndroidPhoneAuthEvent")) return@launch
                try {
                    val credential = PhoneAuthProvider.getCredential(verificationId.trim(), smsCode.trim())
                    completePhoneCredential(credential, isLinkMode)
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidPhoneAuthEvent", "auth/invalid-verification-code", t.localizedMessage ?: "Invalid OTP code.")
                }
            }
        }
    }

    private suspend fun completePhoneCredential(credential: PhoneAuthCredential, isLinkMode: Boolean) {
        val auth = FirebaseAuth.getInstance()
        val currentUser = auth.currentUser

        try {
            val authResult = withContext(Dispatchers.IO) {
                if (isLinkMode && currentUser != null) {
                    currentUser.linkWithCredential(credential).await()
                } else {
                    auth.signInWithCredential(credential).await()
                }
            }

            val fbUser = authResult.user
            if (fbUser != null) {
                syncUserProfileToFirestore(
                    uid = fbUser.uid,
                    name = fbUser.displayName ?: fbUser.phoneNumber ?: "Phone User",
                    email = fbUser.email ?: "",
                    phoneNumber = fbUser.phoneNumber,
                    photoUrl = fbUser.photoUrl?.toString(),
                    provider = "phone",
                    isAnonymous = false
                )
                val payload = buildUserPayload(fbUser, extraProvider = "phone").apply {
                    put("type", "signedIn")
                }
                dispatchToJs("onAndroidPhoneAuthEvent", payload)
            } else {
                dispatchAuthError("onAndroidPhoneAuthEvent", "AUTH_USER_NULL", "Phone verification returned no user.")
            }
        } catch (collision: FirebaseAuthUserCollisionException) {
            if (isLinkMode) {
                try {
                    val signInResult = withContext(Dispatchers.IO) {
                        auth.signInWithCredential(credential).await()
                    }
                    val fbUser = signInResult.user
                    if (fbUser != null) {
                        val payload = buildUserPayload(fbUser, extraProvider = "phone").apply {
                            put("type", "signedIn")
                            put("mergedExistingAccount", true)
                        }
                        dispatchToJs("onAndroidPhoneAuthEvent", payload)
                        return
                    }
                } catch (inner: Throwable) {
                    dispatchAuthError("onAndroidPhoneAuthEvent", "auth/credential-already-in-use", inner.localizedMessage ?: "Phone already linked to another account.")
                    return
                }
            }
            dispatchAuthError("onAndroidPhoneAuthEvent", "auth/credential-already-in-use", collision.localizedMessage ?: "Phone number collision.")
        } catch (e: FirebaseAuthException) {
            dispatchAuthError("onAndroidPhoneAuthEvent", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "OTP verification failed.")
        } catch (t: Throwable) {
            dispatchAuthError("onAndroidPhoneAuthEvent", "auth/invalid-verification-code", t.localizedMessage ?: "OTP verification failed.")
        }
    }

    @JavascriptInterface
    fun linkGoogleAccount() {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            val now = System.currentTimeMillis()
            if (isGoogleSignInInProgress && (now - googleSignInStartedAtMs) < GOOGLE_SIGN_IN_LOCK_TIMEOUT_MS) {
                return@runOnUiThread
            }
            isGoogleSignInInProgress = true
            googleSignInStartedAtMs = now
            scope.launch {
                var launchedLegacyIntent = false
                try {
                    if (!ensureFirebaseConfigured("onAndroidAuthResult")) return@launch
                    val currentUser = FirebaseAuth.getInstance().currentUser
                    if (currentUser == null) {
                        dispatchAuthError("onAndroidAuthResult", "auth/no-current-user", "No active user session to link.")
                        return@launch
                    }

                    val webClientId = resolveWebClientId(activity)
                    if (webClientId.isNullOrBlank()) {
                        dispatchAuthError("onAndroidAuthResult", "DEVELOPER_ERROR_NO_CLIENT_ID", "Google Account जोड़ना अभी उपलब्ध नहीं है।")
                        return@launch
                    }

                    val googleCred = requestCredentialOrLaunchLegacy(
                        webClientId = webClientId,
                        linkMode = true,
                        callbackFn = "onAndroidAuthResult"
                    )
                    if (googleCred == null) {
                        launchedLegacyIntent = pendingLegacyGoogleSession != null
                        return@launch
                    }

                    exchangeGoogleIdTokenWithFirebase(
                        idToken = googleCred.idToken,
                        displayNameHint = googleCred.displayName,
                        emailHint = googleCred.id,
                        linkMode = true,
                        callbackFn = "onAndroidAuthResult"
                    )
                } catch (_: GetCredentialCancellationException) {
                    val cancelJson = JSONObject().apply {
                        put("success", false)
                        put("cancelled", true)
                        put("code", "12501")
                        put("message", "Google account selection was cancelled by user.")
                    }
                    dispatchToJs("onAndroidAuthResult", cancelJson)
                } catch (t: Throwable) {
                    val (code, msg) = extractGoogleErrorCodeAndMessage(t)
                    if (code == "12501") {
                        dispatchToJs(
                            "onAndroidAuthResult",
                            JSONObject().apply {
                                put("success", false)
                                put("cancelled", true)
                                put("code", "12501")
                                put("message", msg)
                            }
                        )
                    } else {
                        dispatchAuthError("onAndroidAuthResult", code, msg)
                    }
                } finally {
                    if (!launchedLegacyIntent) {
                        isGoogleSignInInProgress = false
                    }
                }
            }
        }
    }

    @JavascriptInterface
    fun linkEmailPassword(email: String, password: String, fullName: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            scope.launch {
                try {
                    if (!ensureFirebaseConfigured("onAndroidAuthResult")) return@launch
                    val currentUser = FirebaseAuth.getInstance().currentUser
                    if (currentUser == null) {
                        dispatchAuthError("onAndroidAuthResult", "auth/no-current-user", "No active user session to link.")
                        return@launch
                    }

                    val cred = EmailAuthProvider.getCredential(email.trim(), password)
                    val linkRes = withContext(Dispatchers.IO) {
                        currentUser.linkWithCredential(cred).await()
                    }
                    val fbUser = linkRes.user
                    if (fbUser != null) {
                        if (fullName.isNotBlank()) {
                            val profileUpdate = UserProfileChangeRequest.Builder()
                                .setDisplayName(fullName.trim())
                                .build()
                            withContext(Dispatchers.IO) { fbUser.updateProfile(profileUpdate).await() }
                        }
                        try {
                            withContext(Dispatchers.IO) { fbUser.sendEmailVerification().await() }
                        } catch (_: Throwable) {
                            // Ignore verification email rate notice
                        }
                        syncUserProfileToFirestore(
                            uid = fbUser.uid,
                            name = fbUser.displayName ?: fullName.ifBlank { "User" },
                            email = fbUser.email ?: email.trim(),
                            phoneNumber = fbUser.phoneNumber,
                            photoUrl = fbUser.photoUrl?.toString(),
                            provider = "password",
                            isAnonymous = false
                        )
                        dispatchToJs("onAndroidAuthResult", buildUserPayload(fbUser, extraProvider = "password"))
                    } else {
                        dispatchAuthError("onAndroidAuthResult", "AUTH_USER_NULL", "Linked account returned empty user.")
                    }
                } catch (e: FirebaseAuthException) {
                    dispatchAuthError("onAndroidAuthResult", normalizeFirebaseCode(e.errorCode), e.localizedMessage ?: "Failed to link Email/Password.")
                } catch (t: Throwable) {
                    dispatchAuthError("onAndroidAuthResult", "AUTH_FAILED", t.localizedMessage ?: "Failed to link Email/Password.")
                }
            }
        }
    }

    @JavascriptInterface
    fun signOut() {
        if (!isTrustedOrigin()) return
        OfflineCloudSyncWorker.cancelImmediateSync(activity.applicationContext)
        activity.runOnUiThread {
            scope.launch {
                try {
                    withContext(Dispatchers.IO) {
                        if (FirebaseApp.getApps(activity).isNotEmpty()) {
                            val currentUid = FirebaseAuth.getInstance().currentUser?.uid
                            if (!currentUid.isNullOrBlank()) {
                                driveClient.clearSessionForUid(currentUid)
                            }
                            runCatching { FirebaseAuth.getInstance().signOut() }
                        }
                        withTimeoutOrNull(2500L) {
                            runCatching {
                                val webClientId = resolveWebClientId(activity)
                                val gsoBuilder = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                                if (!webClientId.isNullOrBlank()) {
                                    gsoBuilder.requestIdToken(webClientId)
                                }
                                GoogleSignIn.getClient(activity, gsoBuilder.build()).signOut().await()
                            }
                        }
                    }
                    withTimeoutOrNull(2000L) {
                        runCatching {
                            credentialManager.clearCredentialState(ClearCredentialStateRequest())
                        }
                    }
                } catch (t: Throwable) {
                    if (BuildConfig.DEBUG) {
                        Log.w(TAG, "SignOut warning", t)
                    }
                }
            }
        }
    }

    /**
     * Compatibility stub: Google Drive is no longer used for app data storage.
     * Cloud sync uses MY Firebase (`users/{uid}/...`) directly after Firebase Authentication.
     */
    @JavascriptInterface
    fun requestDriveAuthorization(expectedUid: String, includeVisibleExportScope: Boolean) {
        if (!isTrustedOrigin()) return
        requestDriveAuthorizationWithScopes(expectedUid, "")
    }

    @JavascriptInterface
    fun requestDriveAuthorizationWithScopes(expectedUid: String, scopesCsv: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            val fbUser = if (FirebaseApp.getApps(activity).isNotEmpty()) {
                FirebaseAuth.getInstance().currentUser
            } else null

            if (fbUser == null || fbUser.uid != expectedUid || expectedUid.startsWith("guest_")) {
                dispatchToJs(
                    "onAndroidDriveAuthorizationResult",
                    JSONObject().apply {
                        put("success", false)
                        put("error", "Please sign in first.")
                    }
                )
                return@runOnUiThread
            }

            OfflineCloudSyncWorker.enqueueImmediateSync(activity.applicationContext, fbUser.uid)
            dispatchToJs(
                "onAndroidDriveAuthorizationResult",
                JSONObject().apply {
                    put("success", true)
                    put("email", fbUser.email ?: "")
                    put("scopes", JSONArray())
                }
            )
        }
    }

    @JavascriptInterface
    fun refreshDriveTokenSilently(expectedUid: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            dispatchToJs(
                "onAndroidSilentDriveRefreshResult",
                JSONObject().apply {
                    put("success", false)
                    put("permissionState", DrivePermissionState.AUTHORIZED.jsValue)
                }
            )
        }
    }

    fun handleDriveAuthorizationActivityResult(resultOk: Boolean, data: Intent?) {
        scope.launch {
            val pending = pendingDriveConsent
            pendingDriveConsent = null
            if (pending == null) return@launch

            val fbUser = if (FirebaseApp.getApps(activity).isNotEmpty()) {
                FirebaseAuth.getInstance().currentUser
            } else null

            var accessToken: String? = null
            var grantedScopes: List<String> = emptyList()

            if (resultOk && data != null) {
                runCatching {
                    val authRes = Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data)
                    accessToken = authRes.accessToken
                    grantedScopes = authRes.grantedScopes.ifEmpty {
                        pending.requestedScopes.ifEmpty {
                            if (pending.includeVisibleExportScope) {
                                listOf(GoogleDriveSyncClient.DRIVE_APP_DATA_SCOPE, GoogleDriveSyncClient.DRIVE_VISIBLE_EXPORT_SCOPE)
                            } else {
                                listOf(GoogleDriveSyncClient.DRIVE_APP_DATA_SCOPE)
                            }
                        }
                    }
                }
            }

            val authorized = !accessToken.isNullOrBlank() && fbUser != null && fbUser.uid == pending.uid
            val permState = if (authorized) {
                driveClient.saveAuthorizedTokenSession(
                    uid = fbUser!!.uid,
                    email = fbUser.email,
                    accessToken = accessToken!!,
                    grantedScopes = grantedScopes
                )
                OfflineCloudSyncWorker.enqueueImmediateSync(activity.applicationContext, fbUser.uid)
                DrivePermissionState.AUTHORIZED
            } else {
                val state = if (driveClient.hasCompletedInitialConsent(pending.uid)) {
                    DrivePermissionState.REVOKED
                } else {
                    DrivePermissionState.NEEDS_CONSENT
                }
                driveClient.markPermissionState(pending.uid, state)
                state
            }

            if (fbUser != null && fbUser.uid == pending.uid) {
                dispatchDriveAuthStateChanged(
                    uid = fbUser.uid,
                    email = fbUser.email,
                    name = fbUser.displayName,
                    photoUrl = fbUser.photoUrl?.toString(),
                    accessToken = if (authorized) accessToken else null,
                    scopes = grantedScopes,
                    permissionState = permState
                )
            }

            if (pending.isStandaloneDriveRequest) {
                dispatchToJs(
                    "onAndroidDriveAuthorizationResult",
                    JSONObject().apply {
                        put("success", authorized)
                        if (authorized) {
                            put("accessToken", accessToken)
                            put("email", fbUser?.email ?: "")
                            put("scopes", JSONArray(grantedScopes))
                        } else {
                            put("revoked", permState == DrivePermissionState.REVOKED)
                            put("error", "Google permission was not granted. Please try again.")
                        }
                    }
                )
            } else if (!pending.authCallbackFn.isNullOrBlank() && fbUser != null) {
                val payload = buildUserPayload(
                    fbUser = fbUser,
                    idToken = pending.idToken,
                    extraProvider = pending.extraProvider
                ).apply {
                    if (pending.mergedExistingAccount) put("mergedExistingAccount", true)
                    if (authorized) {
                        put("driveAccessToken", accessToken)
                        put("driveScopes", JSONArray(grantedScopes))
                    }
                    put("drivePermissionState", permState.jsValue)
                }
                dispatchToJs(pending.authCallbackFn, payload)
            }
        }
    }

    private fun dispatchDriveAuthStateChanged(
        uid: String,
        email: String?,
        name: String?,
        photoUrl: String?,
        accessToken: String?,
        scopes: List<String>,
        permissionState: DrivePermissionState
    ) {
        val json = JSONObject().apply {
            put("uid", uid)
            put("email", email ?: "")
            put("name", name ?: "")
            put("photoUrl", photoUrl ?: "")
            if (!accessToken.isNullOrBlank()) {
                put("accessToken", accessToken)
                put("driveAccessToken", accessToken)
            }
            put("grantedScopes", JSONArray(scopes))
            put("permissionState", permissionState.jsValue)
            put("expiresInSeconds", 3300)
        }
        dispatchToJs("onAndroidDriveAuthStateChanged", json)
    }

    private fun normalizeFirebaseCode(rawCode: String): String {
        return when {
            rawCode.startsWith("auth/") -> rawCode
            rawCode == "ERROR_WRONG_PASSWORD" -> "auth/wrong-password"
            rawCode == "ERROR_INVALID_CREDENTIAL" -> "auth/invalid-credential"
            rawCode == "ERROR_USER_NOT_FOUND" -> "auth/user-not-found"
            rawCode == "ERROR_INVALID_EMAIL" -> "auth/invalid-email"
            rawCode == "ERROR_WEAK_PASSWORD" -> "auth/weak-password"
            rawCode == "ERROR_USER_DISABLED" -> "auth/user-disabled"
            rawCode == "ERROR_ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL" -> "auth/account-exists-with-different-credential"
            rawCode == "ERROR_INVALID_VERIFICATION_CODE" -> "auth/invalid-verification-code"
            rawCode == "ERROR_SESSION_EXPIRED" -> "auth/code-expired"
            rawCode == "ERROR_TOO_MANY_REQUESTS" -> "auth/too-many-requests"
            rawCode == "ERROR_QUOTA_EXCEEDED" -> "auth/quota-exceeded"
            rawCode == "ERROR_INVALID_PHONE_NUMBER" -> "auth/invalid-phone-number"
            rawCode == "ERROR_CREDENTIAL_ALREADY_IN_USE" -> "auth/credential-already-in-use"
            rawCode == "ERROR_EMAIL_ALREADY_IN_USE" -> "auth/email-already-in-use"
            rawCode == "ERROR_OPERATION_NOT_ALLOWED" -> "auth/operation-not-allowed"
            else -> rawCode
        }
    }

    /**
     * Syncs allowlisted account metadata to Cloud Firestore `users/{uid}`
     * authenticated exclusively via Firebase Auth.
     */
    private suspend fun syncUserProfileToFirestore(
        uid: String,
        name: String,
        email: String,
        phoneNumber: String?,
        photoUrl: String?,
        provider: String,
        isAnonymous: Boolean
    ) {
        if (isAnonymous) return
        withContext(Dispatchers.IO) {
            try {
                val safePhoto = photoUrl?.trim()?.takeIf {
                    it.startsWith("https://", ignoreCase = true) || it.startsWith("http://", ignoreCase = true)
                }?.take(1024) ?: ""
                val nowIso = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply {
                    timeZone = java.util.TimeZone.getTimeZone("UTC")
                }.format(java.util.Date())
                val profileData = hashMapOf<String, Any>(
                    "uid" to uid,
                    "ownerUid" to uid,
                    "name" to name.ifBlank { "GAULE User" }.take(128),
                    "email" to email.take(256),
                    "phoneNumber" to (phoneNumber ?: "").take(32),
                    "photoURL" to safePhoto,
                    "provider" to provider.ifBlank { "google.com" },
                    "isAnonymous" to false,
                    "lastLogin" to nowIso,
                    "updatedAt" to System.currentTimeMillis()
                )
                GauleFirebaseProvider.getFirestore()
                    .collection("users")
                    .document(uid)
                    .set(profileData, SetOptions.merge())
                    .await()
            } catch (e: Throwable) {
                if (BuildConfig.DEBUG) {
                    Log.w(TAG, "Profile Firestore sync warning: ${e.message}")
                }
            }
        }
    }

    private fun dispatchGoogleError(code: String, message: String) {
        dispatchAuthError("onAndroidGoogleSignInResult", code, message)
    }

    private fun dispatchAuthError(callbackName: String, code: String, message: String) {
        val syntheticErr = RuntimeException("$code $message")
        val classified = GauleErrorManager.classify(syntheticErr, "google_login")
        GauleErrorManager.recordPrivateDiagnostic(activity.applicationContext, "firebase_auth", syntheticErr, classified)
        val unsafeKeywords = listOf(
            "exception", "firebase", "firestore", "http", "sha", "database",
            "room", "backend", "api", "uid", "user id", "workmanager",
            "oauth", "gms", "credential", "play services", "sync error",
            "developer", "client", "token", "null", "timeout", "infrastructure",
            "technical", "stack", "sql"
        )
        val isUnsafeTechnical = message.isBlank() ||
            unsafeKeywords.any { kw -> message.contains(kw, ignoreCase = true) }
        val safeUserMessage = if (isUnsafeTechnical) classified.userMessageHi else message
        val json = JSONObject().apply {
            put("type", "error")
            put("success", false)
            put("cancelled", false)
            put("code", code)
            put("message", safeUserMessage)
        }
        dispatchToJs(callbackName, json)
    }

    private fun dispatchToJs(callbackName: String, json: JSONObject) {
        val escaped = JSONObject.quote(json.toString())
        val js = "if (window.$callbackName) { window.$callbackName(JSON.parse($escaped)); }"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }
}
