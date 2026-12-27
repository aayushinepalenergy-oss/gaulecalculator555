package com.ghaule.calculator

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.ghaule.calculator.error.GauleErrorManager
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import com.ghaule.calculator.ads.AdMobManager
import com.ghaule.calculator.auth.BiometricAppLockManager
import com.ghaule.calculator.auth.FirebaseAuthManager
import com.ghaule.calculator.jaap.AndroidJaapBridge
import com.ghaule.calculator.jaap.JaapEventBus
import com.ghaule.calculator.notifications.AndroidInstallationBridge
import com.ghaule.calculator.notifications.AndroidNotificationsBridge
import com.ghaule.calculator.notifications.NativeNotificationScheduler
import com.ghaule.calculator.notifications.NotificationChannels
import com.ghaule.calculator.permissions.AndroidPermissionBridge
import com.ghaule.calculator.permissions.RuntimePermissionManager
import com.ghaule.calculator.printer.BluetoothThermalPrinter
import com.ghaule.calculator.scanner.AndroidDocScannerBridge
import com.ghaule.calculator.scanner.CameraXScannerActivity
import com.ghaule.calculator.sharing.AndroidSharedHisabBridge
import com.ghaule.calculator.sync.AndroidSyncBridge
import com.ghaule.calculator.sync.SyncEventBus
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.net.URLConnection
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * MainActivity hosting GAULE CALCULATOR bundled in assets/www via WebViewAssetLoader:
 * - Serves offline bundle securely over https://appassets.androidplatform.net/assets/www/index.html
 * - Handles Android 15+ edge-to-edge WindowInsets (status bar, navigation bar, display cutout & IME keyboard)
 * - Routes WhatsApp (wa.me), tel:, mailto:, intent://, and external URLs to native Intents
 * - Supports Camera capture + Document/Gallery chooser in WebView file inputs
 * - Saves PDF, CSV, JSON, PNG (including blob: and data: URLs) directly to Downloads/GauleCalculator
 * - Provides native Android Share Sheet (text & files via FileProvider)
 * - Handles Android PrintManager HTML/document printing & Bluetooth ESC/POS printing
 * - Integrates Credential Manager + Legacy Google Sign-In, Biometric App Lock, Room + WorkManager Sync, Play Integrity & Back Button
 */
class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var adBannerContainer: FrameLayout
    private lateinit var adMobManager: AdMobManager
    private lateinit var webView: WebView
    private lateinit var authManager: FirebaseAuthManager
    private lateinit var biometricAppLockManager: BiometricAppLockManager
    private lateinit var thermalPrinter: BluetoothThermalPrinter
    private lateinit var androidSyncBridge: AndroidSyncBridge
    private lateinit var androidJaapBridge: AndroidJaapBridge
    private lateinit var androidSharedHisabBridge: AndroidSharedHisabBridge
    private lateinit var androidDocScannerBridge: AndroidDocScannerBridge
    private lateinit var androidPermissionBridge: AndroidPermissionBridge
    private lateinit var androidNotificationsBridge: AndroidNotificationsBridge
    private lateinit var androidInstallationBridge: AndroidInstallationBridge
    private var fcmTokenRefreshReceiverRegistered = false
    private val fcmTokenRefreshReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val token = intent?.getStringExtra("token")?.trim().orEmpty()
            if (token.isBlank() || !::webView.isInitialized) return
            val quoted = JSONObject.quote(token)
            webView.post {
                webView.evaluateJavascript(
                    "if (window.onAndroidFcmTokenRefreshed) { window.onAndroidFcmTokenRefreshed($quoted); }",
                    null
                )
            }
        }
    }
    private val runtimePermissionManager: RuntimePermissionManager = RuntimePermissionManager(
        activity = this,
        onStatusUpdated = {
            if (::androidPermissionBridge.isInitialized) {
                androidPermissionBridge.pushStatusToWebView()
            }
            if (::webView.isInitialized) {
                val camGranted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.onAndroidCameraPermissionChanged) { window.onAndroidCameraPermissionChanged($camGranted); }" +
                            "if (window.onAndroidCameraPermissionResult) { window.onAndroidCameraPermissionResult($camGranted); }",
                        null
                    )
                }
            }
        },
        onFlowCompleted = {
            if (::androidPermissionBridge.isInitialized) {
                androidPermissionBridge.notifyFlowCompletedToWebView()
            }
        }
    )
    private var pendingJaapPermissionCallback: ((Boolean) -> Unit)? = null
    private var pendingWebPermissionRequest: PermissionRequest? = null
    private var pendingInitialNotificationJson: String? = null
    private var pendingSafTempFile: File? = null
    private var pendingSafMode: String = "export"
    private var pendingSafMetaJson: String = ""
    private var pendingSafDisplayName: String = ""
    private var pendingSafMimeType: String = "application/pdf"
    private var printWebView: WebView? = null
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraPhotoUri: Uri? = null
    private var pendingFileChooserParams: WebChromeClient.FileChooserParams? = null
    private var lastBackPressedMs: Long = 0L
    private var lastOfflineFallbackAtMs: Long = 0L
    private var isScreenSecureEnabled: Boolean = false
    @Volatile
    private var isTrustedLocalOriginActive: Boolean = false

    companion object {
        private const val LOCAL_APP_HOST = "appassets.androidplatform.net"
        private const val LOCAL_APP_ORIGIN = "https://appassets.androidplatform.net"
        private const val LOCAL_APP_ENTRY_URL = "https://appassets.androidplatform.net/assets/www/index.html"
        private const val WWW_ROOT = "www"
        private const val MISSING_ASSET_SENTINEL = "__MISSING__"
    }

    private val resolvedAssetPathCache = ConcurrentHashMap<String, String>()

    private fun isLocalAppUrl(url: String?): Boolean {
        val raw = url?.trim() ?: return false
        if (raw.isEmpty()) return false
        val parsed = runCatching { Uri.parse(raw) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase(Locale.ROOT) ?: return false
        val host = parsed.host?.lowercase(Locale.ROOT) ?: return false
        return scheme == "https" && host == LOCAL_APP_HOST
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback
        val cameraUri = pendingCameraPhotoUri
        fileUploadCallback = null
        pendingCameraPhotoUri = null
        pendingFileChooserParams = null

        if (callback == null) return@registerForActivityResult

        val parsed = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        if (parsed != null && parsed.isNotEmpty()) {
            callback.onReceiveValue(parsed)
        } else if (result.resultCode == Activity.RESULT_OK && cameraUri != null) {
            callback.onReceiveValue(arrayOf(cameraUri))
        } else {
            callback.onReceiveValue(null)
        }
    }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        launchImageOrFilePicker(pendingFileChooserParams)
    }

    private val cameraXLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode != Activity.RESULT_OK) return@registerForActivityResult
        val filePath = result.data?.getStringExtra(CameraXScannerActivity.EXTRA_CAPTURED_FILE_PATH)
            ?: return@registerForActivityResult
        val file = File(filePath)
        if (!file.exists()) return@registerForActivityResult
        val dataUrl = runCatching {
            val bytes = file.readBytes()
            "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
        }.getOrNull()
        runCatching { file.delete() }
        if (!dataUrl.isNullOrBlank()) {
            val quoted = JSONObject.quote(dataUrl)
            webView.post {
                webView.evaluateJavascript(
                    "if (window.onAndroidCameraXCaptured) { window.onAndroidCameraXCaptured($quoted); }",
                    null
                )
            }
        }
    }

    private val webCameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (req != null) {
            if (granted) {
                req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            } else {
                req.deny()
            }
        }
        val prefs = getSharedPreferences("gaule_app_permissions", Context.MODE_PRIVATE)
        val wasRequestedBefore = prefs.getBoolean("camera_perm_requested_once", false)
        prefs.edit().putBoolean("camera_perm_requested_once", true).apply()
        if (::androidPermissionBridge.isInitialized) {
            androidPermissionBridge.markRequested(listOf("camera"))
            androidPermissionBridge.pushStatusToWebView()
        }
        val permanentlyDenied = !granted && wasRequestedBefore &&
            !ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.CAMERA)
        webView.post {
            webView.evaluateJavascript(
                "if (window.onAndroidCameraPermissionChanged) { window.onAndroidCameraPermissionChanged($granted); }" +
                    "if (window.onAndroidCameraPermissionResult) { window.onAndroidCameraPermissionResult($granted, $permanentlyDenied); }",
                null
            )
        }
    }

    private val safDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val tempFile = pendingSafTempFile
        val mode = pendingSafMode
        val metaStr = pendingSafMetaJson
        val displayName = pendingSafDisplayName
        val mime = pendingSafMimeType
        pendingSafTempFile = null

        val destUri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        if (tempFile == null || destUri == null) {
            tempFile?.let { runCatching { it.delete() } }
            return@registerForActivityResult
        }

        runCatching {
            contentResolver.openOutputStream(destUri)?.use { out ->
                FileInputStream(tempFile).use { input ->
                    input.copyTo(out, 64 * 1024)
                }
            }
            if (mode == "save_new") {
                val meta = runCatching { JSONObject(metaStr) }.getOrElse { JSONObject() }
                val scope = meta.optString("ownerScope", "local")
                val sizeBytes = tempFile.length()
                val now = System.currentTimeMillis()
                val record = JSONObject().apply {
                    put("id", meta.optString("id", "doc_$now"))
                    put("ownerScope", scope)
                    put("name", meta.optString("name", displayName.substringBeforeLast('.')))
                    put("fileName", displayName)
                    put("category", meta.optString("category", "Other"))
                    put("format", meta.optString("format", "pdf"))
                    put("mimeType", mime)
                    put("pageCount", meta.optInt("pageCount", 1))
                    put("sizeBytes", sizeBytes)
                    put("width", meta.optInt("width", 0))
                    put("height", meta.optInt("height", 0))
                    put("storageLocation", "Device Storage ($displayName)")
                    put("contentUri", destUri.toString())
                    put("localFilePath", "")
                    put("thumbnailDataUrl", meta.optString("thumbnailDataUrl", ""))
                    put("createdAt", meta.optLong("createdAt", now))
                    put("updatedAt", now)
                }
                androidDocScannerBridge.upsertRecord(scope, record)
                val quoted = JSONObject.quote(record.toString())
                webView.post {
                    webView.evaluateJavascript(
                        "if (window.onAndroidSafDocumentSaved) { window.onAndroidSafDocumentSaved(JSON.parse($quoted)); }",
                        null
                    )
                }
            } else {
                runOnUiThread {
                    Toast.makeText(this, "Exported $displayName", Toast.LENGTH_SHORT).show()
                }
            }
        }
        runCatching { tempFile.delete() }
    }

    private val bluetoothPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        if (::androidPermissionBridge.isInitialized) {
            androidPermissionBridge.markRequested(listOf("bluetooth"))
            androidPermissionBridge.pushStatusToWebView()
        }
    }

    private val exactAlarmSettingsLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { _ ->
        if (::androidPermissionBridge.isInitialized) {
            androidPermissionBridge.pushStatusToWebView()
        }
    }

    private val jaapPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val micGranted = results[Manifest.permission.RECORD_AUDIO] == true ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (::androidPermissionBridge.isInitialized) {
            androidPermissionBridge.markRequested(listOf("microphone"))
            androidPermissionBridge.pushStatusToWebView()
        }
        val cb = pendingJaapPermissionCallback
        pendingJaapPermissionCallback = null
        cb?.invoke(micGranted)
    }

    private val driveAuthLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        authManager.handleDriveAuthorizationActivityResult(
            resultOk = result.resultCode == Activity.RESULT_OK,
            data = result.data
        )
    }

    private val legacyGoogleSignInLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        authManager.handleLegacyGoogleSignInResult(
            resultOk = result.resultCode == Activity.RESULT_OK,
            data = result.data
        )
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NotificationChannels.ensureChannelsCreated(this)
        pendingInitialNotificationJson = NativeNotificationScheduler.intentToPayloadJson(intent)

        window.setFlags(
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
        )
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, window.decorView)?.apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#12316B"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val verticalShell = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            overScrollMode = View.OVER_SCROLL_NEVER
            isHorizontalScrollBarEnabled = false
            setLayerType(View.LAYER_TYPE_NONE, null)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        }

        // Collapsible native banner container stacked BELOW WebView (never overlaps calculator buttons)
        adBannerContainer = FrameLayout(this).apply {
            visibility = View.GONE
            setBackgroundColor(Color.parseColor("#0F172A"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        verticalShell.addView(webView)
        verticalShell.addView(adBannerContainer)
        rootContainer.addView(verticalShell)
        setContentView(rootContainer)

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(rootContainer)

        val localWwwPathHandler = WebViewAssetLoader.PathHandler { path ->
            val clean = path.trim()
            val isEntry = clean.isEmpty() || clean == "/" || clean == "index.html" || clean.endsWith("/index.html")
            buildLocalWwwResponse(clean, null, isMainFrame = isEntry)
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", localWwwPathHandler)
            .build()

        // Critical offline fix: older APK builds registered Workbox SW on appassets.androidplatform.net.
        // WebView routes SW fetches through ServiceWorkerControllerCompat rather than WebViewClient.shouldInterceptRequest.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_SHOULD_INTERCEPT_REQUEST)
        ) {
            runCatching {
                val swController = ServiceWorkerControllerCompat.getInstance()
                swController.serviceWorkerWebSettings.allowContentAccess = true
                swController.serviceWorkerWebSettings.allowFileAccess = false
                swController.setServiceWorkerClient(object : ServiceWorkerClientCompat() {
                    override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? {
                        val uri = request.url
                        val host = uri.host?.lowercase(Locale.ROOT) ?: ""
                        if (host == LOCAL_APP_HOST) {
                            val rangeHeader = request.requestHeaders["Range"] ?: request.requestHeaders["range"]
                            return buildLocalWwwResponse(
                                rawPath = uri.path ?: "/",
                                rangeHeader = rangeHeader,
                                isMainFrame = request.isForMainFrame
                            ) ?: assetLoader.shouldInterceptRequest(uri)
                        }
                        if (request.isForMainFrame) {
                            val isOnline = (application as? GauleApplication)?.connectivityObserver?.isNetworkAvailable() ?: true
                            if (!isOnline) {
                                return buildLocalWwwResponse("/assets/www/index.html", null, isMainFrame = true)
                            }
                        }
                        return null
                    }
                })
            }.onFailure { t ->
                GauleErrorManager.recordPrivateDiagnostic(this, "sw_controller_init", t)
            }
        }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = false
            allowContentAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = false
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                offscreenPreRaster = false
            }
            textZoom = 100
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
        }

        authManager = FirebaseAuthManager(
            activity = this,
            webView = webView,
            launchDriveConsentIntent = { pendingIntent: PendingIntent ->
                val req = IntentSenderRequest.Builder(pendingIntent).build()
                driveAuthLauncher.launch(req)
            },
            launchLegacyGoogleSignInIntent = { signInIntent: Intent ->
                legacyGoogleSignInLauncher.launch(signInIntent)
            },
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )
        biometricAppLockManager = BiometricAppLockManager(
            activity = this,
            webView = webView,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )
        thermalPrinter = BluetoothThermalPrinter(
            context = this,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        ) {
            requestBluetoothPermissions()
        }
        androidSyncBridge = AndroidSyncBridge(
            context = this,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )
        androidSharedHisabBridge = AndroidSharedHisabBridge(
            context = this,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )
        androidDocScannerBridge = AndroidDocScannerBridge(
            activity = this,
            onRequestSafExport = { tempFile, displayName, mimeType, _ ->
                runOnUiThread {
                    pendingSafTempFile = tempFile
                    pendingSafMode = "export"
                    pendingSafMetaJson = ""
                    pendingSafDisplayName = displayName
                    pendingSafMimeType = mimeType
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = mimeType
                        putExtra(Intent.EXTRA_TITLE, displayName)
                    }
                    safDocumentLauncher.launch(intent)
                }
            },
            onRequestSafSaveNew = { tempFile, displayName, mimeType, metaJson ->
                runOnUiThread {
                    pendingSafTempFile = tempFile
                    pendingSafMode = "save_new"
                    pendingSafMetaJson = metaJson
                    pendingSafDisplayName = displayName
                    pendingSafMimeType = mimeType
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = mimeType
                        putExtra(Intent.EXTRA_TITLE, displayName)
                    }
                    safDocumentLauncher.launch(intent)
                }
            },
            onRequestCameraXScan = { facingMode ->
                runOnUiThread {
                    val intent = Intent(this, CameraXScannerActivity::class.java).apply {
                        putExtra(CameraXScannerActivity.EXTRA_INITIAL_FACING, facingMode)
                    }
                    cameraXLauncher.launch(intent)
                }
            },
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )
        androidJaapBridge = AndroidJaapBridge(
            context = this,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        ) { onResult ->
            runOnUiThread {
                pendingJaapPermissionCallback = onResult
                val toRequest = mutableListOf(Manifest.permission.RECORD_AUDIO)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(
                        this,
                        Manifest.permission.POST_NOTIFICATIONS
                    ) != PackageManager.PERMISSION_GRANTED
                ) {
                    toRequest.add(Manifest.permission.POST_NOTIFICATIONS)
                }
                jaapPermissionLauncher.launch(toRequest.toTypedArray())
            }
        }

        adMobManager = AdMobManager(
            activity = this,
            webView = webView,
            bannerContainer = adBannerContainer,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )

        androidPermissionBridge = AndroidPermissionBridge(
            activity = this,
            runtimePermissionManager = runtimePermissionManager,
            webViewProvider = { if (::webView.isInitialized) webView else null },
            isTrustedOrigin = { isTrustedLocalOriginActive },
            onLaunchExactAlarmSettings = {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    runCatching {
                        val intent = Intent(
                            android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.fromParts("package", packageName, null)
                        )
                        exactAlarmSettingsLauncher.launch(intent)
                    }.onFailure {
                        androidPermissionBridge.openAppSettings()
                    }
                }
            }
        )

        androidNotificationsBridge = AndroidNotificationsBridge(
            activity = this,
            isTrustedOrigin = { isTrustedLocalOriginActive },
            initialDeepLinkProvider = {
                val out = pendingInitialNotificationJson
                pendingInitialNotificationJson = null
                out
            }
        )
        androidInstallationBridge = AndroidInstallationBridge(
            activity = this,
            isTrustedOrigin = { isTrustedLocalOriginActive }
        )

        runCatching {
            ContextCompat.registerReceiver(
                this,
                fcmTokenRefreshReceiver,
                IntentFilter("com.ghaule.calculator.FCM_TOKEN_REFRESHED"),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
            fcmTokenRefreshReceiverRegistered = true
        }
        runCatching {
            NativeNotificationScheduler.reconcileMissedAndActiveSchedules(this)
        }

        webView.addJavascriptInterface(AndroidAppBridge(), "AndroidApp")
        webView.addJavascriptInterface(biometricAppLockManager, "AndroidAppLock")
        webView.addJavascriptInterface(thermalPrinter, "AndroidThermalPrinter")
        webView.addJavascriptInterface(androidSyncBridge, "AndroidSync")
        webView.addJavascriptInterface(androidSharedHisabBridge, "AndroidSharedHisab")
        webView.addJavascriptInterface(androidDocScannerBridge, "AndroidDocScanner")
        webView.addJavascriptInterface(androidJaapBridge, "AndroidJaapCounter")
        webView.addJavascriptInterface(androidPermissionBridge, "AndroidPermissions")
        webView.addJavascriptInterface(androidNotificationsBridge, "AndroidNotifications")
        webView.addJavascriptInterface(androidInstallationBridge, "AndroidInstallations")
        webView.addJavascriptInterface(adMobManager, "AndroidAds")
        adMobManager.initialize()
        (application as? GauleApplication)?.connectivityObserver?.attachWebView(webView)

        SyncEventBus.setListener { _, summaryJson ->
            val quoted = JSONObject.quote(summaryJson)
            webView.post {
                webView.evaluateJavascript(
                    "if (window.onAndroidSyncStateChanged) { window.onAndroidSyncStateChanged(JSON.parse($quoted)); }",
                    null
                )
            }
        }

        JaapEventBus.setListener { stateJson ->
            val quoted = JSONObject.quote(stateJson)
            webView.post {
                webView.evaluateJavascript(
                    "if (window.onAndroidJaapStateChanged) { window.onAndroidJaapStateChanged(JSON.parse($quoted)); }",
                    null
                )
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val uri = request.url
                val host = uri.host?.lowercase(Locale.ROOT) ?: ""
                if (host == LOCAL_APP_HOST) {
                    val rangeHeader = request.requestHeaders["Range"] ?: request.requestHeaders["range"]
                    return buildLocalWwwResponse(
                        rawPath = uri.path ?: "/",
                        rangeHeader = rangeHeader,
                        isMainFrame = request.isForMainFrame
                    ) ?: assetLoader.shouldInterceptRequest(uri)
                }
                val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: ""
                if (scheme == "data" || scheme == "blob") {
                    return super.shouldInterceptRequest(view, request)
                }
                if (request.isForMainFrame) {
                    return buildLocalWwwResponse("/assets/www/index.html", null, isMainFrame = true)
                }
                return WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    403,
                    "Offline Mode",
                    emptyMap(),
                    ByteArrayInputStream(ByteArray(0))
                )
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                isTrustedLocalOriginActive = isLocalAppUrl(url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url.toString()
                val host = request.url.host?.lowercase(Locale.ROOT) ?: ""
                if (isLocalAppUrl(url) && host == LOCAL_APP_HOST) {
                    return false
                }
                handleExternalIntentUrl(url)
                // Always block external URLs from loading inside the local WebView context.
                return true
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    recoverLocalAppEntry(view)
                }
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                if (request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 400) {
                    val reqUrl = request.url?.toString() ?: ""
                    if (reqUrl != LOCAL_APP_ENTRY_URL) {
                        recoverLocalAppEntry(view)
                    }
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                isTrustedLocalOriginActive = isLocalAppUrl(url)
                val isOnline = (application as? GauleApplication)?.connectivityObserver?.isNetworkAvailable() ?: true
                view?.post {
                    view.evaluateJavascript(
                        "if (window.onAndroidConnectivityChanged) { window.onAndroidConnectivityChanged($isOnline); }",
                        null
                    )
                }
            }

            override fun onRenderProcessGone(
                view: WebView,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                runOnUiThread {
                    runCatching {
                        view.loadUrl(LOCAL_APP_ENTRY_URL)
                    }.onFailure {
                        view.reload()
                    }
                }
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val originHost = request.origin?.host?.lowercase() ?: ""
                if (originHost != "appassets.androidplatform.net") {
                    request.deny()
                    return
                }
                val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!wantsVideo && !wantsAudio) {
                    request.deny()
                    return
                }
                runOnUiThread {
                    val hasCam = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    val hasMic = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED

                    val grantedResources = mutableListOf<String>()
                    if (wantsVideo && hasCam) grantedResources.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (wantsAudio && hasMic) grantedResources.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)

                    if (grantedResources.isNotEmpty() && (!wantsVideo || hasCam)) {
                        request.grant(grantedResources.toTypedArray())
                    } else if (wantsVideo && !hasCam) {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        webCameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    } else {
                        request.deny()
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest?) {
                if (pendingWebPermissionRequest == request) {
                    pendingWebPermissionRequest = null
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                pendingFileChooserParams = fileChooserParams

                val acceptTypes = fileChooserParams?.acceptTypes ?: emptyArray()
                val acceptsImages = acceptTypes.any {
                    it.contains("image", ignoreCase = true) || it == "*/*" || it.isBlank()
                }
                val hasCameraPerm = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED

                if (acceptsImages && fileChooserParams?.isCaptureEnabled == true && !hasCameraPerm) {
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    return true
                }

                return launchImageOrFilePicker(fileChooserParams)
            }

            override fun onJsAlert(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                if (isFinishing || isDestroyed) {
                    result?.confirm()
                    return true
                }
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message ?: "")
                    .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                    .setOnCancelListener { result?.confirm() }
                    .show()
                return true
            }

            override fun onJsConfirm(
                view: WebView?,
                url: String?,
                message: String?,
                result: JsResult?
            ): Boolean {
                if (isFinishing || isDestroyed) {
                    result?.cancel()
                    return true
                }
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message ?: "")
                    .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm() }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }

            override fun onJsPrompt(
                view: WebView?,
                url: String?,
                message: String?,
                defaultValue: String?,
                result: JsPromptResult?
            ): Boolean {
                if (isFinishing || isDestroyed) {
                    result?.cancel()
                    return true
                }
                val input = EditText(this@MainActivity).apply {
                    setText(defaultValue ?: "")
                }
                AlertDialog.Builder(this@MainActivity)
                    .setMessage(message ?: "")
                    .setView(input)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result?.confirm(input.text?.toString() ?: "") }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result?.cancel() }
                    .setOnCancelListener { result?.cancel() }
                    .show()
                return true
            }
        }

        webView.setDownloadListener(DownloadListener { url, _, contentDisposition, mimeType, _ ->
            when {
                url.startsWith("data:") -> {
                    val fileName = URLUtil.guessFileName("download", contentDisposition, mimeType)
                    val resolvedMime = mimeType?.takeIf { it.isNotBlank() }
                        ?: url.substringAfter("data:", "").substringBefore(";").ifBlank { "application/octet-stream" }
                    saveBase64FileToDownloads(url, fileName, resolvedMime)
                }
                url.startsWith("blob:") -> {
                    val fileName = URLUtil.guessFileName("export", contentDisposition, mimeType)
                    val resolvedMime = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"
                    val qUrl = JSONObject.quote(url)
                    val qName = JSONObject.quote(fileName)
                    val qMime = JSONObject.quote(resolvedMime)
                    webView.post {
                        webView.evaluateJavascript(
                            """
                            (function(){
                              try {
                                fetch($qUrl).then(function(r){ return r.blob(); }).then(function(b){
                                  var rd = new FileReader();
                                  rd.onloadend = function(){
                                    if (window.AndroidApp && window.AndroidApp.saveFileBase64 && rd.result) {
                                      window.AndroidApp.saveFileBase64(String(rd.result), $qName, b.type || $qMime);
                                    }
                                  };
                                  rd.readAsDataURL(b);
                                });
                              } catch(e) {}
                            })();
                            """.trimIndent(),
                            null
                        )
                    }
                }
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return Boolean(window.__ghauleHandleBackPress && window.__ghauleHandleBackPress()); })()"
                ) { result ->
                    val handledByApp = result == "true"
                    if (!handledByApp) {
                        val history = webView.copyBackForwardList()
                        val prevIdx = history.currentIndex - 1
                        val prevUrl = if (prevIdx >= 0) history.getItemAtIndex(prevIdx)?.url.orEmpty() else ""
                        if (webView.canGoBack() && prevUrl.startsWith(LOCAL_APP_ORIGIN)) {
                            webView.goBack()
                        } else {
                            val now = System.currentTimeMillis()
                            if (now - lastBackPressedMs < 2000L) {
                                isEnabled = false
                                onBackPressedDispatcher.onBackPressed()
                            } else {
                                lastBackPressedMs = now
                                Toast.makeText(
                                    this@MainActivity,
                                    "Press back again to exit GAULE CALCULATOR",
                                    Toast.LENGTH_SHORT
                                ).show()
                            }
                        }
                    }
                }
            }
        })

        if (savedInstanceState != null) {
            val restored = webView.restoreState(savedInstanceState)
            val restoredUrl = webView.url ?: ""
            if (restored == null || !isLocalAppUrl(restoredUrl) || !restoredUrl.startsWith(LOCAL_APP_ORIGIN)) {
                isTrustedLocalOriginActive = true
                webView.loadUrl(LOCAL_APP_ENTRY_URL)
            } else {
                isTrustedLocalOriginActive = true
            }
        } else {
            isTrustedLocalOriginActive = true
            webView.loadUrl(LOCAL_APP_ENTRY_URL)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val payloadJson = NativeNotificationScheduler.intentToPayloadJson(intent) ?: return
        pendingInitialNotificationJson = payloadJson
        val quoted = JSONObject.quote(payloadJson)
        if (::webView.isInitialized) {
            webView.post {
                webView.evaluateJavascript(
                    "if (window.__ghauleOpenNotificationFromNative) { window.__ghauleOpenNotificationFromNative($quoted); }",
                    null
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        if (::adMobManager.isInitialized) adMobManager.onResume()
        ViewCompat.requestApplyInsets(rootContainer)
        runtimePermissionManager.refreshStatuses()
        runCatching {
            NativeNotificationScheduler.reconcileMissedAndActiveSchedules(this)
        }
        val isOnline = (application as? GauleApplication)?.connectivityObserver?.isNetworkAvailable() ?: true
        val camGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CAMERA
        ) == PackageManager.PERMISSION_GRANTED
        webView.post {
            webView.evaluateJavascript(
                "if (window.onAndroidConnectivityChanged) { window.onAndroidConnectivityChanged($isOnline); }" +
                    "if (window.onAndroidCameraPermissionChanged) { window.onAndroidCameraPermissionChanged($camGranted); }",
                null
            )
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        ViewCompat.requestApplyInsets(rootContainer)
    }

    override fun onPause() {
        if (::adMobManager.isInitialized) adMobManager.onPause()
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        if (fcmTokenRefreshReceiverRegistered) {
            runCatching { unregisterReceiver(fcmTokenRefreshReceiver) }
            fcmTokenRefreshReceiverRegistered = false
        }
        if (::adMobManager.isInitialized) adMobManager.onDestroy()
        SyncEventBus.setListener(null)
        JaapEventBus.setListener(null)
        printWebView = null
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    private fun recoverLocalAppEntry(view: WebView) {
        val now = System.currentTimeMillis()
        if (now - lastOfflineFallbackAtMs < 800L) {
            runOnUiThread {
                val html = runCatching {
                    assets.open("$WWW_ROOT/index.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
                }.getOrNull()
                if (!html.isNullOrBlank()) {
                    view.stopLoading()
                    view.loadDataWithBaseURL(LOCAL_APP_ENTRY_URL, html, "text/html", "UTF-8", null)
                }
            }
            return
        }
        lastOfflineFallbackAtMs = now
        runOnUiThread {
            runCatching {
                view.stopLoading()
                view.loadUrl(LOCAL_APP_ENTRY_URL)
            }.onFailure {
                val html = runCatching {
                    assets.open("$WWW_ROOT/index.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
                }.getOrNull()
                if (!html.isNullOrBlank()) {
                    view.loadDataWithBaseURL(LOCAL_APP_ENTRY_URL, html, "text/html", "UTF-8", null)
                }
            }
        }
    }

    private fun guessAssetMimeType(assetRelPath: String): String {
        val ext = assetRelPath.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return when (ext) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json", "webmanifest" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            "otf" -> "font/otf"
            "mp4" -> "video/mp4"
            "webm" -> "video/webm"
            "mp3" -> "audio/mpeg"
            "wav" -> "audio/wav"
            "ogg" -> "audio/ogg"
            "wasm" -> "application/wasm"
            "txt" -> "text/plain"
            else -> URLConnection.guessContentTypeFromName(assetRelPath) ?: "application/octet-stream"
        }
    }

    private fun buildCandidateAssetPaths(rawPath: String, isMainFrame: Boolean): List<String> {
        val noQueryOrHash = rawPath.substringBefore('?').substringBefore('#')
        val cleaned = noQueryOrHash.replace('\\', '/').trim()
        if (cleaned.contains('\u0000') || cleaned.split('/').any { it == ".." }) {
            return emptyList()
        }
        val stripped = cleaned.trimStart('/')
        val candidates = LinkedHashSet<String>()

        when {
            stripped.isEmpty() ||
                stripped == "index.html" ||
                stripped == WWW_ROOT ||
                stripped == "$WWW_ROOT/" ||
                stripped == "$WWW_ROOT/index.html" ||
                stripped == "assets/$WWW_ROOT" ||
                stripped == "assets/$WWW_ROOT/" ||
                stripped == "assets/$WWW_ROOT/index.html" -> {
                candidates.add("$WWW_ROOT/index.html")
            }
            stripped.startsWith("assets/$WWW_ROOT/") -> {
                val rel = stripped.removePrefix("assets/$WWW_ROOT/").trimStart('/')
                if (rel.isEmpty()) candidates.add("$WWW_ROOT/index.html")
                else candidates.add("$WWW_ROOT/$rel")
            }
            stripped.startsWith("$WWW_ROOT/") -> {
                val rel = stripped.removePrefix("$WWW_ROOT/").trimStart('/')
                if (rel.isEmpty()) candidates.add("$WWW_ROOT/index.html")
                else candidates.add("$WWW_ROOT/$rel")
            }
            stripped.startsWith("assets/") -> {
                candidates.add("$WWW_ROOT/$stripped")
                candidates.add(stripped)
            }
            else -> {
                candidates.add("$WWW_ROOT/$stripped")
            }
        }

        val leaf = stripped.substringAfterLast('/')
        if (isMainFrame || (leaf.isNotEmpty() && !leaf.contains('.'))) {
            candidates.add("$WWW_ROOT/index.html")
        }
        return candidates.toList()
    }

    private fun openFirstExistingAsset(candidates: List<String>): Pair<String, InputStream>? {
        for (candidate in candidates) {
            val cached = resolvedAssetPathCache[candidate]
            if (cached == MISSING_ASSET_SENTINEL) {
                continue
            }
            val opened = runCatching { assets.open(candidate) }.getOrNull()
            if (opened != null) {
                resolvedAssetPathCache[candidate] = candidate
                return candidate to BufferedInputStream(opened, 64 * 1024)
            } else {
                resolvedAssetPathCache[candidate] = MISSING_ASSET_SENTINEL
            }
        }
        return null
    }

    private fun buildLegacyServiceWorkerCleanupResponse(rawPath: String): WebResourceResponse? {
        val leaf = rawPath.substringBefore('?').substringBefore('#').substringAfterLast('/').lowercase(Locale.ROOT)
        if (leaf == "sw.js" || (leaf.startsWith("workbox-") && leaf.endsWith(".js"))) {
            val cleanupScript = """
                self.addEventListener('install', function() { self.skipWaiting(); });
                self.addEventListener('activate', function(event) {
                  event.waitUntil(
                    caches.keys().then(function(keys) {
                      return Promise.all(keys.map(function(k) { return caches.delete(k); }));
                    }).then(function() {
                      return self.registration.unregister();
                    }).then(function() {
                      return self.clients.matchAll({ type: 'window' });
                    }).then(function(clients) {
                      clients.forEach(function(client) {
                        if (client && 'navigate' in client) {
                          client.navigate(client.url).catch(function() {});
                        }
                      });
                    }).catch(function() {})
                  );
                });
            """.trimIndent()
            return WebResourceResponse(
                "application/javascript",
                "UTF-8",
                200,
                "OK",
                mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Cache-Control" to "no-store, no-cache, must-revalidate",
                    "Service-Worker-Allowed" to "/"
                ),
                ByteArrayInputStream(cleanupScript.toByteArray(Charsets.UTF_8))
            )
        }
        if (leaf == "registerSW.js" || leaf == "registersw.js") {
            val unregisterScript = """
                if ('serviceWorker' in navigator) {
                  navigator.serviceWorker.getRegistrations().then(function(regs) {
                    regs.forEach(function(r) { r.unregister().catch(function(){}); });
                  }).catch(function(){});
                }
            """.trimIndent()
            return WebResourceResponse(
                "application/javascript",
                "UTF-8",
                200,
                "OK",
                mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Cache-Control" to "no-store"
                ),
                ByteArrayInputStream(unregisterScript.toByteArray(Charsets.UTF_8))
            )
        }
        return null
    }

    private fun buildLocalWwwResponse(
        rawPath: String,
        rangeHeader: String?,
        isMainFrame: Boolean
    ): WebResourceResponse? {
        buildLegacyServiceWorkerCleanupResponse(rawPath)?.let { return it }

        val candidates = buildCandidateAssetPaths(rawPath, isMainFrame)
        val matched = openFirstExistingAsset(candidates)
            ?: if (isMainFrame) {
                runCatching { "$WWW_ROOT/index.html" to BufferedInputStream(assets.open("$WWW_ROOT/index.html"), 32 * 1024) }.getOrNull()
            } else {
                null
            }

        if (matched == null) {
            return WebResourceResponse(
                "text/plain",
                "UTF-8",
                404,
                "Not Found",
                mapOf(
                    "Access-Control-Allow-Origin" to "*",
                    "Cache-Control" to "no-store"
                ),
                ByteArrayInputStream(ByteArray(0))
            )
        }

        val (resolvedAssetPath, openedStream) = matched
        val mimeType = guessAssetMimeType(resolvedAssetPath)
        val encoding = if (mimeType.startsWith("text/") || mimeType == "application/javascript" || mimeType == "application/json" || mimeType == "image/svg+xml") {
            "UTF-8"
        } else {
            null
        }
        val headers = mutableMapOf(
            "Access-Control-Allow-Origin" to "*",
            "Cross-Origin-Resource-Policy" to "cross-origin",
            "Accept-Ranges" to "bytes",
            "Cache-Control" to if (resolvedAssetPath.endsWith(".html")) "no-cache" else "public, max-age=31536000"
        )

        if (!rangeHeader.isNullOrBlank() && rangeHeader.trim().startsWith("bytes=", ignoreCase = true)) {
            runCatching { openedStream.close() }
            return runCatching {
                val rangeSpec = rangeHeader.trim().substringAfter("bytes=").substringBefore(',').trim()
                val startStr = rangeSpec.substringBefore('-').trim()
                val endStr = rangeSpec.substringAfter('-', "").trim()

                val afdLength = runCatching { assets.openFd(resolvedAssetPath).use { it.length } }.getOrNull()
                if (afdLength != null && afdLength > 0L) {
                    val start = startStr.toLongOrNull()?.coerceIn(0L, afdLength - 1L) ?: 0L
                    val rawEnd = endStr.toLongOrNull() ?: (afdLength - 1L)
                    val end = rawEnd.coerceIn(start, afdLength - 1L)
                    val chunkLength = end - start + 1L
                    val stream = BufferedInputStream(assets.open(resolvedAssetPath), 32 * 1024)
                    var remainingToSkip = start
                    while (remainingToSkip > 0L) {
                        val skipped = stream.skip(remainingToSkip)
                        if (skipped <= 0L) {
                            if (stream.read() == -1) break
                            remainingToSkip -= 1L
                        } else {
                            remainingToSkip -= skipped
                        }
                    }
                    headers["Content-Range"] = "bytes $start-$end/$afdLength"
                    headers["Content-Length"] = chunkLength.toString()
                    WebResourceResponse(
                        mimeType,
                        encoding,
                        206,
                        "Partial Content",
                        headers,
                        BoundedAssetInputStream(stream, chunkLength)
                    )
                } else {
                    val allBytes = assets.open(resolvedAssetPath).use { it.readBytes() }
                    val total = allBytes.size.toLong()
                    if (total == 0L) {
                        WebResourceResponse(mimeType, encoding, 200, "OK", headers, ByteArrayInputStream(allBytes))
                    } else {
                        val start = (startStr.toLongOrNull() ?: 0L).coerceIn(0L, total - 1L).toInt()
                        val end = (endStr.toLongOrNull() ?: (total - 1L)).coerceIn(start.toLong(), total - 1L).toInt()
                        val slice = allBytes.copyOfRange(start, end + 1)
                        headers["Content-Range"] = "bytes $start-$end/$total"
                        headers["Content-Length"] = slice.size.toString()
                        WebResourceResponse(mimeType, encoding, 206, "Partial Content", headers, ByteArrayInputStream(slice))
                    }
                }
            }.getOrElse {
                runCatching {
                    WebResourceResponse(mimeType, encoding, 200, "OK", headers, BufferedInputStream(assets.open(resolvedAssetPath), 32 * 1024))
                }.getOrNull()
            }
        }

        return WebResourceResponse(mimeType, encoding, 200, "OK", headers, openedStream)
    }

    private class BoundedAssetInputStream(
        source: InputStream,
        private var remainingBytes: Long
    ) : FilterInputStream(source) {
        override fun read(): Int {
            if (remainingBytes <= 0L) return -1
            val b = super.read()
            if (b >= 0) remainingBytes -= 1L
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (remainingBytes <= 0L) return -1
            val allowed = minOf(len.toLong(), remainingBytes).toInt()
            val count = super.read(b, off, allowed)
            if (count > 0) remainingBytes -= count.toLong()
            return count
        }
    }

    private fun launchImageOrFilePicker(fileChooserParams: WebChromeClient.FileChooserParams?): Boolean {
        return try {
            val contentIntent = fileChooserParams?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
            }

            val acceptTypes = fileChooserParams?.acceptTypes ?: emptyArray()
            val acceptsImages = acceptTypes.any {
                it.contains("image", ignoreCase = true) || it == "*/*" || it.isBlank()
            }
            val hasCameraPerm = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED

            val extraIntents = mutableListOf<Intent>()
            if (acceptsImages && hasCameraPerm) {
                runCatching {
                    val photoDir = File(cacheDir, "camera_captures").apply { mkdirs() }
                    val photoFile = File.createTempFile("gaule_cam_${System.currentTimeMillis()}_", ".jpg", photoDir)
                    val photoUri = FileProvider.getUriForFile(
                        this,
                        "${BuildConfig.APPLICATION_ID}.fileprovider",
                        photoFile
                    )
                    val camIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                        putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                        addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    if (camIntent.resolveActivity(packageManager) != null) {
                        pendingCameraPhotoUri = photoUri
                        extraIntents.add(camIntent)
                    }
                }
            }

            val finalIntent = if (extraIntents.isNotEmpty()) {
                Intent(Intent.ACTION_CHOOSER).apply {
                    putExtra(Intent.EXTRA_INTENT, contentIntent)
                    putExtra(Intent.EXTRA_TITLE, "Select Image or Document")
                    putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toTypedArray())
                }
            } else {
                contentIntent
            }

            fileChooserLauncher.launch(finalIntent)
            true
        } catch (_: Throwable) {
            fileUploadCallback?.onReceiveValue(null)
            fileUploadCallback = null
            pendingCameraPhotoUri = null
            pendingFileChooserParams = null
            false
        }
    }

    private fun requestBluetoothPermissions() {
        runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                bluetoothPermissionLauncher.launch(
                    arrayOf(
                        Manifest.permission.BLUETOOTH_CONNECT,
                        Manifest.permission.BLUETOOTH_SCAN
                    )
                )
            } else {
                bluetoothPermissionLauncher.launch(arrayOf(Manifest.permission.BLUETOOTH))
            }
        }
    }

    private fun isSafeExternalScheme(uriString: String): Boolean {
        val scheme = Uri.parse(uriString).scheme?.lowercase() ?: return false
        return scheme in setOf("https", "http", "tel", "mailto", "whatsapp")
    }

    private fun isAllowedOfflineIntentScheme(uriString: String): Boolean {
        val scheme = Uri.parse(uriString).scheme?.lowercase() ?: return false
        return scheme in setOf("tel", "mailto")
    }

    private fun handleExternalIntentUrl(url: String): Boolean {
        return try {
            val trimmed = url.trim()
            if (!isAllowedOfflineIntentScheme(trimmed)) {
                return false
            }

            val intent = if (trimmed.startsWith("tel:", ignoreCase = true)) {
                Intent(Intent.ACTION_DIAL, Uri.parse(trimmed))
            } else {
                Intent(Intent.ACTION_SENDTO, Uri.parse(trimmed))
            }.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            runOnUiThread {
                Toast.makeText(this, "No app installed for this action", Toast.LENGTH_SHORT).show()
            }
            false
        } catch (_: Throwable) {
            false
        }
    }

    private fun saveBase64FileToDownloads(base64Data: String, filename: String, mimeType: String): Boolean {
        return try {
            val cleanBase64 = if (base64Data.contains(",")) base64Data.substringAfter(",") else base64Data
            val bytes = Base64.decode(cleanBase64, Base64.DEFAULT)
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            var savedLabel = "Downloads/GauleCalculator/$safeName"

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/GauleCalculator")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val resolver = contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return false
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                }
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
            } else {
                @Suppress("DEPRECATION")
                val publicDir = File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                    "GauleCalculator"
                )
                val targetDir = if ((publicDir.exists() || publicDir.mkdirs()) && publicDir.canWrite()) {
                    publicDir
                } else {
                    savedLabel = "App Downloads/$safeName"
                    File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir, "GauleCalculator").apply {
                        mkdirs()
                    }
                }
                val file = File(targetDir, safeName)
                FileOutputStream(file).use { out -> out.write(bytes) }
            }

            runOnUiThread {
                Toast.makeText(this, "Saved to $savedLabel", Toast.LENGTH_LONG).show()
            }
            true
        } catch (t: Throwable) {
            val hint = if (mimeType.contains("pdf", ignoreCase = true) || filename.endsWith(".pdf", ignoreCase = true)) {
                "pdf_save"
            } else {
                "file_save"
            }
            val classified = GauleErrorManager.classify(t, hint)
            GauleErrorManager.recordPrivateDiagnostic(this, hint, t, classified)
            runOnUiThread {
                Toast.makeText(this, classified.userMessageHi, Toast.LENGTH_SHORT).show()
            }
            false
        }
    }

    private fun shareTextViaNativeSheet(title: String, text: String): Boolean {
        return try {
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                if (title.isNotBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TEXT, text)
            }
            startActivity(Intent.createChooser(sendIntent, title.ifBlank { "Share via" }))
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun shareFileViaNativeSheet(
        base64Data: String,
        filename: String,
        mimeType: String,
        title: String
    ): Boolean {
        return try {
            val cleanBase64 = if (base64Data.contains(",")) base64Data.substringAfter(",") else base64Data
            val bytes = Base64.decode(cleanBase64, Base64.DEFAULT)
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val sharedDir = File(cacheDir, "shared_exports").apply { mkdirs() }
            val outFile = File(sharedDir, safeName)
            FileOutputStream(outFile).use { it.write(bytes) }

            val uri = FileProvider.getUriForFile(
                this,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                outFile
            )
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType.ifBlank { "application/octet-stream" }
                putExtra(Intent.EXTRA_STREAM, uri)
                if (title.isNotBlank()) putExtra(Intent.EXTRA_SUBJECT, title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(shareIntent, title.ifBlank { "Share File" }))
            true
        } catch (t: Throwable) {
            val hint = if (mimeType.contains("pdf", ignoreCase = true) || filename.endsWith(".pdf", ignoreCase = true)) {
                "pdf_share"
            } else {
                "file_share"
            }
            val classified = GauleErrorManager.classify(t, hint)
            GauleErrorManager.recordPrivateDiagnostic(this, hint, t, classified)
            runOnUiThread {
                Toast.makeText(this, classified.userMessageHi, Toast.LENGTH_SHORT).show()
            }
            false
        }
    }

    private fun printHtmlViaPrintManager(html: String, jobName: String) {
        runOnUiThread {
            val pwv = WebView(this)
            pwv.webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String) {
                    val printManager = getSystemService(Context.PRINT_SERVICE) as PrintManager
                    val resolvedJobName = jobName.ifBlank { "Gaule Calculator Bill" }
                    val adapter = view.createPrintDocumentAdapter(resolvedJobName)
                    printManager.print(
                        resolvedJobName,
                        adapter,
                        PrintAttributes.Builder().build()
                    )
                }
            }
            printWebView = pwv
            pwv.loadDataWithBaseURL("https://appassets.androidplatform.net/assets/www/", html, "text/html", "UTF-8", null)
        }
    }

    inner class AndroidAppBridge {

        @JavascriptInterface
        fun openExternalUrl(url: String): Boolean {
            if (!isTrustedLocalOriginActive) return false
            runOnUiThread {
                handleExternalIntentUrl(url)
            }
            return true
        }

        @JavascriptInterface
        fun saveFileBase64(base64Data: String, filename: String, mimeType: String): Boolean {
            if (!isTrustedLocalOriginActive) return false
            return saveBase64FileToDownloads(base64Data, filename, mimeType)
        }

        @JavascriptInterface
        fun shareText(title: String, text: String): Boolean {
            if (!isTrustedLocalOriginActive) return false
            runOnUiThread {
                shareTextViaNativeSheet(title, text)
            }
            return true
        }

        @JavascriptInterface
        fun shareFileBase64(base64Data: String, filename: String, mimeType: String, title: String): Boolean {
            if (!isTrustedLocalOriginActive) return false
            runOnUiThread {
                shareFileViaNativeSheet(base64Data, filename, mimeType, title)
            }
            return true
        }

        @JavascriptInterface
        fun printHtml(html: String, jobName: String) {
            if (!isTrustedLocalOriginActive) return
            printHtmlViaPrintManager(html, jobName)
        }

        @JavascriptInterface
        fun getAppVersion(): String {
            if (!isTrustedLocalOriginActive) return ""
            return "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
        }

        @JavascriptInterface
        fun hasCameraPermission(): Boolean {
            if (!isTrustedLocalOriginActive) return false
            return ContextCompat.checkSelfPermission(
                this@MainActivity,
                Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED
        }

        @JavascriptInterface
        fun requestCameraPermission(): Boolean {
            if (!isTrustedLocalOriginActive) return false
            if (hasCameraPermission()) return true
            return runCatching {
                runOnUiThread {
                    webCameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                }
                true
            }.getOrDefault(false)
        }

        @JavascriptInterface
        fun openAppSettings() {
            if (!isTrustedLocalOriginActive) return
            runOnUiThread {
                runCatching {
                    val intent = Intent(
                        android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", packageName, null)
                    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                    startActivity(intent)
                }
            }
        }

        @JavascriptInterface
        fun setScreenSecurity(enabled: Boolean): Boolean {
            if (!isTrustedLocalOriginActive) return false
            isScreenSecureEnabled = enabled
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                }
            }
            return true
        }

        @JavascriptInterface
        fun getSecurityPostureJson(): String {
            if (!isTrustedLocalOriginActive) return "{}"
            val apkSha256 = runCatching {
                val pm = packageManager
                val sigBytes = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    val info = pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                    info.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
                } else {
                    @Suppress("DEPRECATION")
                    val info = pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
                    @Suppress("DEPRECATION")
                    info.signatures?.firstOrNull()?.toByteArray()
                }
                if (sigBytes != null) {
                    MessageDigest.getInstance("SHA-256").digest(sigBytes)
                        .joinToString(":") { b -> "%02X".format(b) }
                } else ""
            }.getOrDefault("")

            val installer = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    packageManager.getInstallSourceInfo(packageName).installingPackageName ?: ""
                } else {
                    @Suppress("DEPRECATION")
                    packageManager.getInstallerPackageName(packageName) ?: ""
                }
            }.getOrDefault("")

            val testKeys = Build.TAGS?.contains("test-keys") == true
            val rootPaths = listOf(
                "/system/app/Superuser.apk",
                "/sbin/su",
                "/system/bin/su",
                "/system/xbin/su",
                "/data/local/xbin/su",
                "/data/local/bin/su",
                "/system/sd/xbin/su"
            )
            val rootFound = rootPaths.any { File(it).exists() }

            return JSONObject().apply {
                put("isDebuggable", BuildConfig.DEBUG)
                put("apkSha256", apkSha256)
                put("installerPackage", installer)
                put("testKeysDetected", testKeys)
                put("rootIndicatorsDetected", rootFound)
                put("screenSecure", isScreenSecureEnabled)
            }.toString()
        }

        @JavascriptInterface
        fun requestPlayIntegrityToken(nonce: String) {
            if (!isTrustedLocalOriginActive) return
            val integrityManager = IntegrityManagerFactory.create(this@MainActivity)
            val req = IntegrityTokenRequest.builder()
                .setNonce(nonce)
                .build()
            integrityManager.requestIntegrityToken(req)
                .addOnSuccessListener { response ->
                    val json = JSONObject().apply {
                        put("success", true)
                        put("token", response.token())
                    }
                    val escaped = JSONObject.quote(json.toString())
                    webView.post {
                        webView.evaluateJavascript(
                            "if (window.onPlayIntegrityResult) { window.onPlayIntegrityResult(JSON.parse($escaped)); }",
                            null
                        )
                    }
                }
                .addOnFailureListener { e ->
                    val classified = GauleErrorManager.classify(e, "integrity_check")
                    GauleErrorManager.recordPrivateDiagnostic(this@MainActivity, "integrity_check", e, classified)
                    val json = JSONObject().apply {
                        put("success", false)
                        put("error", classified.userMessageHi)
                    }
                    val escaped = JSONObject.quote(json.toString())
                    webView.post {
                        webView.evaluateJavascript(
                            "if (window.onPlayIntegrityResult) { window.onPlayIntegrityResult(JSON.parse($escaped)); }",
                            null
                        )
                    }
                }
        }
    }
}

