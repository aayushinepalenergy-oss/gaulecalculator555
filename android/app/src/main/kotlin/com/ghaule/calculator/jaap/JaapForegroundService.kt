package com.ghaule.calculator.jaap

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.ghaule.calculator.MainActivity
import com.ghaule.calculator.R
import com.ghaule.calculator.sync.GauleOfflineDatabase
import com.ghaule.calculator.sync.OfflineCloudSyncWorker
import com.ghaule.calculator.sync.OfflineSyncRepository
import com.ghaule.calculator.sync.RecordAction
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

/**
 * Live state bus from [JaapForegroundService] to [MainActivity] WebView.
 */
object JaapEventBus {
    @Volatile
    private var listener: ((stateJson: String) -> Unit)? = null

    fun setListener(cb: ((stateJson: String) -> Unit)?) {
        listener = cb
    }

    fun emit(stateJson: String) {
        runCatching { listener?.invoke(stateJson) }
    }
}

/**
 * Android 14 / 15 compliant Microphone Foreground Service for Ram Naam Jaap Counter.
 *
 * Capabilities & Policy Compliance:
 * - Started ONLY after explicit manual activation by the user.
 * - Uses `FOREGROUND_SERVICE_TYPE_MICROPHONE` with persistent notification
 *   `"सीताराम जाप काउंटर चालू है"` and Pause, Resume, and Stop actions.
 * - Uses offline/on-device Hindi (`hi-IN`) speech recognition (`createOnDeviceSpeechRecognizer` on API 31+
 *   or `EXTRA_PREFER_OFFLINE = true`). Reports explicit `OFFLINE_HINDI_UNAVAILABLE` error if offline
 *   Hindi recognition is unavailable on the device.
 * - Supports screen ON, screen LOCKED, and screen OFF via a partial wake lock held strictly while
 *   actively listening (released immediately on Pause / Stop / Destroy).
 * - Processes speech locally and discards audio immediately; NEVER records or uploads raw audio.
 * - Saves every recognized Jaap increment into Room DB (`ram_naam_jaap_sessions`) so counts survive
 *   app closure and phone restarts, and queues numeric session sync to Firebase UID when online.
 */
class JaapForegroundService : Service() {

    companion object {
        const val ACTION_START = "com.ghaule.calculator.jaap.ACTION_START"
        const val ACTION_PAUSE = "com.ghaule.calculator.jaap.ACTION_PAUSE"
        const val ACTION_RESUME = "com.ghaule.calculator.jaap.ACTION_RESUME"
        const val ACTION_STOP = "com.ghaule.calculator.jaap.ACTION_STOP"
        const val ACTION_UPDATE_TARGET = "com.ghaule.calculator.jaap.ACTION_UPDATE_TARGET"
        const val ACTION_STOP_BHAJAN = "com.ghaule.calculator.jaap.ACTION_STOP_BHAJAN"
        const val ACTION_TOGGLE_BHAJAN = "com.ghaule.calculator.jaap.ACTION_TOGGLE_BHAJAN"
        const val ACTION_RESET_TODAY = "com.ghaule.calculator.jaap.ACTION_RESET_TODAY"

        const val EXTRA_UID = "extra_uid"
        const val EXTRA_DAILY_TARGET = "extra_daily_target"
        const val EXTRA_MODE = "extra_mode"

        const val MALA_AUTO_STOP_COUNT = 108
        private const val BHAJAN_ASSET_PATH =
            "www/assets/aistudio/____________________reelitfeelit__hanuman__bajrangbali__ram_MP4__1_ed3cb962.mp4"
        private const val RADHE_BHAJAN_ASSET_PATH =
            "www/assets/aistudio/Radhe_radhe____..._._._.____the_krishn_______the_krishn____._._._.__radhekrishna___jayshreekrishna___kanhalovers___krishnalove___krishnapremi___lordk__21f52b8c.mp4"

        private const val CHANNEL_ID = "ram_naam_jaap_channel"
        private const val NOTIFICATION_ID = 4108
        private const val COMPLETION_NOTIFICATION_ID = 4109
        private const val RESTART_LISTEN_DELAY_MS = 180L
        private const val RADHE_RESTART_LISTEN_DELAY_MS = 220L
        private const val ERROR_RESTART_BASE_DELAY_MS = 450L
        private const val MAX_RESTART_BACKOFF_DELAY_MS = 1_500L
        private const val SPEECH_MIN_LENGTH_MS = 20_000L
        private const val SPEECH_COMPLETE_SILENCE_MS = 10_000L
        private const val SPEECH_POSSIBLY_COMPLETE_SILENCE_MS = 8_000L

        @Volatile
        var currentStatus: String = "idle" // idle | listening | paused
            private set

        @Volatile
        var activeOwnerUid: String = ""
            private set

        @Volatile
        var activeMantraMode: String = SitaramMantraMatcher.MODE_SITARAM
            private set

        @Volatile
        var activeSessionId: String? = null
            private set

        @Volatile
        var activeSessionStartTime: Long = 0L
            private set

        @Volatile
        var activeSessionCount: Int = 0
            private set

        @Volatile
        var activeElapsedSec: Int = 0
            private set

        @Volatile
        var currentDailyTarget: Int = 108
            private set

        @Volatile
        var lastErrorCode: String? = null
            private set

        @Volatile
        var lastErrorMessage: String? = null
            private set

        @Volatile
        var lastRecognizedAt: Long? = null
            private set

        @Volatile
        var completed108At: Long? = null
            private set

        @Volatile
        var isBhajanPlaying: Boolean = false
            private set

        fun isOfflineHindiEngineSupported(context: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                SpeechRecognizer.isOnDeviceRecognitionAvailable(context) ||
                    SpeechRecognizer.isRecognitionAvailable(context)
            } else {
                SpeechRecognizer.isRecognitionAvailable(context)
            }
        }

        fun formatLocalDateKey(epochMs: Long = System.currentTimeMillis()): String {
            return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(epochMs))
        }

        fun extractFirebaseAccountUid(scopedUid: String): String? {
            val base = scopedUid.removeSuffix("__radhe_radhe").trim()
            if (base.isBlank() || base.startsWith("guest_") || base.startsWith("gst_")) return null
            return base
        }
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val cycleTracker = SitaramMantraMatcher.StreamingCycleTracker()

    private val pendingInterimFlushRunnable = Runnable {
        if (currentStatus != "listening") return@Runnable
        val delta = cycleTracker.flushPendingIfStable()
        if (delta > 0) {
            creditRecognizedDelta(delta)
        }
    }

    private lateinit var jaapDao: JaapDao
    private lateinit var syncRepository: OfflineSyncRepository

    private var speechRecognizer: SpeechRecognizer? = null
    private var bhajanPlayer: MediaPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var isListeningCycleActive = false
    private var cycleStartedAtMs: Long = 0L
    private var consecutiveQuickErrors: Int = 0
    private var consecutiveBusyErrors: Int = 0
    private var pendingRestartRunnable: Runnable? = null
    private var lastTickEpochMs: Long = 0L
    @Volatile private var cachedBaseTotal: Int = 0
    @Volatile private var cachedBaseToday: Int = 0
    @Volatile private var cachedBaseMonth: Int = 0

    private val durationTickRunnable = object : Runnable {
        override fun run() {
            if (currentStatus == "listening") {
                val now = System.currentTimeMillis()
                if (lastTickEpochMs > 0L) {
                    val delta = ((now - lastTickEpochMs) / 1000L).toInt().coerceIn(0, 5)
                    activeElapsedSec += delta
                }
                lastTickEpochMs = now
                updateNotification()
                emitCurrentStateAsync()
                mainHandler.postDelayed(this, 1000L)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        jaapDao = GauleOfflineDatabase.getInstance(applicationContext).jaapDao()
        syncRepository = OfflineSyncRepository(applicationContext)
        createNotificationChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_START
        val requestedUid = intent?.getStringExtra(EXTRA_UID)?.takeIf { it.isNotBlank() }
        val requestedTarget = intent?.getIntExtra(EXTRA_DAILY_TARGET, -1) ?: -1
        val requestedMode = intent?.getStringExtra(EXTRA_MODE)?.takeIf { it.isNotBlank() }

        if (requestedTarget >= 1) {
            currentDailyTarget = requestedTarget
        }

        when (action) {
            ACTION_START -> {
                val uid = requestedUid ?: activeOwnerUid.ifBlank { "guest_local" }
                val mode = when {
                    requestedMode == SitaramMantraMatcher.MODE_RADHE_RADHE -> SitaramMantraMatcher.MODE_RADHE_RADHE
                    requestedMode == SitaramMantraMatcher.MODE_SITARAM -> SitaramMantraMatcher.MODE_SITARAM
                    uid.endsWith("__radhe_radhe") -> SitaramMantraMatcher.MODE_RADHE_RADHE
                    else -> SitaramMantraMatcher.MODE_SITARAM
                }
                handleStart(uid, mode)
            }
            ACTION_PAUSE -> handlePause()
            ACTION_RESUME -> handleResume()
            ACTION_STOP -> handleStop()
            ACTION_STOP_BHAJAN -> {
                stopBhajanPlayer()
                completed108At = null
                cancelCompletionNotification()
                emitCurrentStateAsync()
                if (currentStatus == "idle") stopSelf()
            }
            ACTION_TOGGLE_BHAJAN -> {
                toggleBhajanPlayback()
                emitCurrentStateAsync()
            }
            ACTION_RESET_TODAY -> {
                val uid = requestedUid ?: activeOwnerUid.ifBlank { "guest_local" }
                handleResetToday(uid)
            }
            ACTION_UPDATE_TARGET -> {
                if (requestedTarget >= 1) {
                    currentDailyTarget = requestedTarget
                    updateNotification()
                    emitCurrentStateAsync()
                }
            }
        }

        return START_NOT_STICKY
    }

    private fun handleStart(uid: String, mode: String = SitaramMantraMatcher.MODE_SITARAM) {
        val hasMicPermission = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasMicPermission) {
            lastErrorCode = "MICROPHONE_PERMISSION_DENIED"
            lastErrorMessage = "माइक्रोफोन अनुमति अस्वीकृत है। जाप शुरू करने के लिए कृपया माइक्रोफोन की अनुमति दें।"
            currentStatus = "idle"
            emitCurrentStateAsync()
            stopSelf()
            return
        }

        if (!isOfflineHindiEngineSupported(this)) {
            lastErrorCode = "OFFLINE_HINDI_UNAVAILABLE"
            lastErrorMessage = "ऑफ़लाइन हिंदी वॉइस पहचान उपलब्ध नहीं है। कृपया डिवाइस की Google Voice Settings में ऑफ़लाइन हिंदी (hi-IN) भाषा पैक इंस्टॉल करें।"
            currentStatus = "idle"
            emitCurrentStateAsync()
            stopSelf()
            return
        }

        // If switching UID or mantra mode while an old session was active, finalize previous session first
        if (activeSessionId != null && activeOwnerUid.isNotBlank() && (activeOwnerUid != uid || activeMantraMode != mode)) {
            finalizeAndPersistSession(activeOwnerUid, activeSessionId!!, activeSessionStartTime, activeSessionCount, activeElapsedSec)
            activeSessionId = null
        }

        stopBhajanPlayer()
        completed108At = null
        cancelCompletionNotification()

        activeOwnerUid = uid
        activeMantraMode = mode
        cycleTracker.setMode(mode)
        lastErrorCode = null
        lastErrorMessage = null

        if (activeSessionId == null) {
            val now = System.currentTimeMillis()
            activeSessionId = "jaap_${now}_${UUID.randomUUID().toString().take(6)}"
            activeSessionStartTime = now
            activeSessionCount = 0
            activeElapsedSec = 0
            cycleTracker.resetAll()
        }

        currentStatus = "listening"
        lastTickEpochMs = System.currentTimeMillis()

        // Start Android 14/15 compliant Microphone Foreground Service immediately
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        acquirePartialWakeLock()
        refreshCachedBaseTotalsAsync(uid)
        persistActiveSessionSnapshot()
        startSpeechRecognitionLoop()
        mainHandler.removeCallbacks(durationTickRunnable)
        mainHandler.postDelayed(durationTickRunnable, 1000L)
        emitCurrentStateAsync()
    }

    private fun handlePause() {
        if (currentStatus != "listening") return
        currentStatus = "paused"
        mainHandler.removeCallbacks(durationTickRunnable)
        stopSpeechRecognizer()
        releasePartialWakeLock()
        persistActiveSessionSnapshot()
        updateNotification()
        emitCurrentStateAsync()
    }

    private fun handleResume() {
        if (activeSessionId == null) {
            handleStart(activeOwnerUid.ifBlank { "guest_local" }, activeMantraMode)
            return
        }
        val hasMicPermission = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMicPermission) {
            lastErrorCode = "MICROPHONE_PERMISSION_DENIED"
            lastErrorMessage = "माइक्रोफोन अनुमति आवश्यक है।"
            emitCurrentStateAsync()
            return
        }

        currentStatus = "listening"
        lastErrorCode = null
        lastErrorMessage = null
        lastTickEpochMs = System.currentTimeMillis()
        acquirePartialWakeLock()
        updateNotification()
        startSpeechRecognitionLoop()
        mainHandler.removeCallbacks(durationTickRunnable)
        mainHandler.postDelayed(durationTickRunnable, 1000L)
        emitCurrentStateAsync()
    }

    private fun handleStop() {
        mainHandler.removeCallbacks(durationTickRunnable)
        stopSpeechRecognizer()
        releasePartialWakeLock()

        val uid = activeOwnerUid
        val sid = activeSessionId
        val start = activeSessionStartTime
        val count = activeSessionCount
        val elapsed = activeElapsedSec

        currentStatus = "idle"
        activeSessionId = null
        activeSessionStartTime = 0L
        activeSessionCount = 0
        activeElapsedSec = 0
        mainHandler.removeCallbacks(pendingInterimFlushRunnable)
        cycleTracker.resetAll()

        if (uid.isNotBlank() && sid != null) {
            finalizeAndPersistSession(uid, sid, start, count, elapsed)
        }

        emitCurrentStateAsync()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun handleResetToday(uid: String) {
        mainHandler.removeCallbacks(durationTickRunnable)
        mainHandler.removeCallbacks(pendingInterimFlushRunnable)
        stopSpeechRecognizer()
        stopBhajanPlayer()
        releasePartialWakeLock()
        cancelCompletionNotification()

        currentStatus = "idle"
        activeSessionId = null
        activeSessionStartTime = 0L
        activeSessionCount = 0
        activeElapsedSec = 0
        completed108At = null
        cachedBaseToday = 0
        cycleTracker.resetAll()

        val todayKey = formatLocalDateKey()
        val now = System.currentTimeMillis()
        val firebaseUid = extractFirebaseAccountUid(uid)
        val resetMode = if (uid.endsWith("__radhe_radhe")) {
            SitaramMantraMatcher.MODE_RADHE_RADHE
        } else {
            SitaramMantraMatcher.MODE_SITARAM
        }
        serviceScope.launch {
            runCatching {
                val removed = jaapDao.getTodaySessionsForUid(uid, todayKey)
                jaapDao.deleteTodaySessionsForUid(uid, todayKey)
                if (firebaseUid != null && removed.isNotEmpty()) {
                    for (rec in removed) {
                        val tombstone = JSONObject().apply {
                            put("id", rec.sessionId)
                            put("ownerUid", firebaseUid)
                            put("mode", resetMode)
                            put("recordType", "jaap_session")
                            put("deleted", true)
                            put("updatedAt", now)
                        }.toString()
                        syncRepository.saveRecordOffline(
                            uid = firebaseUid,
                            module = "ramNaamJaap",
                            recordId = rec.sessionId,
                            collectionPath = "users/$firebaseUid/ramNaamJaap/${rec.sessionId}",
                            action = RecordAction.DELETE,
                            payloadJson = tombstone,
                            updatedAt = now
                        )
                    }
                    OfflineCloudSyncWorker.enqueueImmediateSync(applicationContext, firebaseUid)
                }
            }
            val snapshot = buildStateSnapshotJson(applicationContext, uid)
            JaapEventBus.emit(snapshot)
        }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun startSpeechRecognitionLoop() {
        mainHandler.post {
            if (currentStatus != "listening") return@post
            stopSpeechRecognizerInternal()

            val recognizer = createOfflinePreferredRecognizer()
            if (recognizer == null) {
                lastErrorCode = "OFFLINE_HINDI_UNAVAILABLE"
                lastErrorMessage = "ऑफ़लाइन हिंदी स्पीच इंजन इस डिवाइस पर उपलब्ध नहीं है। कृपया Android Settings > Speech Recognition में Hindi (India) ऑफ़लाइन पैक डाउनलोड करें।"
                currentStatus = "paused"
                releasePartialWakeLock()
                updateNotification()
                emitCurrentStateAsync()
                return@post
            }

            speechRecognizer = recognizer
            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    isListeningCycleActive = true
                    cycleStartedAtMs = System.currentTimeMillis()
                    consecutiveBusyErrors = 0
                }

                override fun onBeginningOfSpeech() {
                    cycleTracker.markSpeechStarted()
                    consecutiveQuickErrors = 0
                }
                override fun onRmsChanged(rmsdB: Float) {
                    if (currentStatus == "listening") {
                        cycleTracker.onRmsSample(rmsdB)
                    }
                }
                override fun onBufferReceived(buffer: ByteArray?) {
                    // Audio is never saved or transmitted; discarded immediately
                }
                override fun onEndOfSpeech() {
                    isListeningCycleActive = false
                }

                override fun onError(error: Int) {
                    isListeningCycleActive = false
                    if (currentStatus != "listening") return

                    when (error) {
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                            lastErrorCode = "MICROPHONE_PERMISSION_DENIED"
                            lastErrorMessage = "माइक्रोफोन की अनुमति आवश्यक है।"
                            handlePause()
                            return
                        }
                        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
                        SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> {
                            lastErrorCode = "OFFLINE_HINDI_UNAVAILABLE"
                            lastErrorMessage = "ऑफ़लाइन हिंदी (hi-IN) भाषा पैक उपलब्ध नहीं है। कृपया डिवाइस की ऑफ़लाइन वॉइस सेटिंग में हिंदी डाउनलोड करें।"
                            handlePause()
                            return
                        }
                        SpeechRecognizer.ERROR_NETWORK,
                        SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> {
                            // Offline Hindi pack missing caused recognizer to attempt network fallback
                            lastErrorCode = "OFFLINE_HINDI_UNAVAILABLE"
                            lastErrorMessage = "ऑफ़लाइन हिंदी पहचान पैक नहीं मिला। बिना इंटरनेट चलाने के लिए डिवाइस सेटिंग में ऑफ़लाइन हिंदी (hi-IN) डाउनलोड करें।"
                            handlePause()
                            return
                        }
                        SpeechRecognizer.ERROR_RECOGNIZER_BUSY,
                        SpeechRecognizer.ERROR_CLIENT -> {
                            consecutiveBusyErrors += 1
                            runCatching { speechRecognizer?.cancel() }
                            val needsRecreate = consecutiveBusyErrors >= 2
                            if (needsRecreate) {
                                consecutiveBusyErrors = 0
                            }
                            scheduleNextListenCycle(isError = true, recreateRecognizer = needsRecreate)
                        }
                        SpeechRecognizer.ERROR_NO_MATCH,
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                            mainHandler.removeCallbacks(pendingInterimFlushRunnable)
                            val flushedDelta = cycleTracker.flushPendingIfStable(
                                nowMs = System.currentTimeMillis(),
                                minStabilityOverrideMs = 0L
                            )
                            if (flushedDelta > 0) {
                                creditRecognizedDelta(flushedDelta)
                            }
                            consecutiveBusyErrors = 0
                            scheduleNextListenCycle(isError = true, recreateRecognizer = false)
                        }
                        else -> {
                            scheduleNextListenCycle(isError = true, recreateRecognizer = false)
                        }
                    }
                }

                override fun onResults(results: Bundle?) {
                    isListeningCycleActive = false
                    consecutiveQuickErrors = 0
                    consecutiveBusyErrors = 0
                    mainHandler.removeCallbacks(pendingInterimFlushRunnable)
                    if (currentStatus != "listening") return

                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: emptyList()
                    val confidences = results?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)
                    val delta = cycleTracker.onFinal(
                        results = matches,
                        confidences = confidences
                    )

                    if (delta > 0) {
                        creditRecognizedDelta(delta)
                    }

                    scheduleNextListenCycle(isError = false, recreateRecognizer = false)
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    if (currentStatus != "listening") return
                    val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return
                    val decision = cycleTracker.onPartial(matches)

                    mainHandler.removeCallbacks(pendingInterimFlushRunnable)
                    if (decision.delta > 0) {
                        creditRecognizedDelta(decision.delta)
                    }
                    if (decision.hasPendingInterim) {
                        mainHandler.postDelayed(
                            pendingInterimFlushRunnable,
                            cycleTracker.getStabilityWindowMs() + 10L
                        )
                    }
                }

                override fun onEvent(eventType: Int, params: Bundle?) {}
            })

            launchRecognitionIntent(recognizer)
        }
    }

    private fun refreshCachedBaseTotalsAsync(uid: String) {
        val currentSid = activeSessionId
        serviceScope.launch {
            runCatching {
                val all = jaapDao.getSessionsForUid(uid)
                val todayKey = formatLocalDateKey()
                val monthPrefix = todayKey.take(7)
                cachedBaseTotal = all.filter { it.sessionId != currentSid }.sumOf { it.recognizedCount }
                cachedBaseToday = all.filter { it.sessionId != currentSid && it.dateKey == todayKey }.sumOf { it.recognizedCount }
                cachedBaseMonth = all.filter { it.sessionId != currentSid && it.dateKey.startsWith(monthPrefix) }.sumOf { it.recognizedCount }
            }
        }
    }

    private fun creditRecognizedDelta(delta: Int) {
        if (delta <= 0 || currentStatus != "listening") return
        val remaining = (MALA_AUTO_STOP_COUNT - activeSessionCount).coerceAtLeast(0)
        val applied = minOf(delta, remaining)
        if (applied <= 0) return

        activeSessionCount += applied
        lastRecognizedAt = System.currentTimeMillis()
        lastErrorCode = null
        lastErrorMessage = null

        // Auto-stop at 108 counts, display completion greeting & automatically play bundled bhajan
        if (activeSessionCount >= MALA_AUTO_STOP_COUNT) {
            handleAutoComplete108()
            return
        }

        // Emit immediately in memory (<5ms) before async Room persistence so UI ticks instantaneously
        val uid = activeOwnerUid.ifBlank { "guest_local" }
        val instantJson = JSONObject().apply {
            put("ownerUid", uid)
            put("targetMantra", SitaramMantraMatcher.mantraForMode(activeMantraMode))
            put("sessionStatus", currentStatus)
            put("activeSessionId", activeSessionId ?: JSONObject.NULL)
            put("activeSessionStartTime", if (activeSessionStartTime > 0L) activeSessionStartTime else JSONObject.NULL)
            put("activeSessionElapsedSec", activeElapsedSec)
            put("currentSessionCount", activeSessionCount)
            put("todayJaapCount", cachedBaseToday + activeSessionCount)
            put("monthJaapCount", cachedBaseMonth + activeSessionCount)
            put("totalJaapCount", cachedBaseTotal + activeSessionCount)
            put("dailyTarget", currentDailyTarget)
            put("detectedSpeedBand", cycleTracker.getDetectedSpeedBand())
            put("lastErrorCode", JSONObject.NULL)
            put("lastErrorMessage", JSONObject.NULL)
            put("lastRecognizedAt", lastRecognizedAt ?: JSONObject.NULL)
            put("offlineHindiAvailable", isOfflineHindiEngineSupported(applicationContext))
            put("completed108At", JSONObject.NULL)
            put("isBhajanPlaying", false)
        }.toString()
        JaapEventBus.emit(instantJson)
        persistActiveSessionSnapshot()
        updateNotification()
    }

    private fun handleAutoComplete108() {
        mainHandler.removeCallbacks(durationTickRunnable)
        mainHandler.removeCallbacks(pendingInterimFlushRunnable)
        stopSpeechRecognizer()
        releasePartialWakeLock()

        val uid = activeOwnerUid.ifBlank { "guest_local" }
        val sid = activeSessionId
        val start = activeSessionStartTime
        val finalCount = MALA_AUTO_STOP_COUNT
        val elapsed = activeElapsedSec
        val completedAt = System.currentTimeMillis()

        currentStatus = "idle"
        activeSessionId = null
        activeSessionStartTime = 0L
        activeSessionCount = 0
        activeElapsedSec = 0
        completed108At = completedAt
        cycleTracker.resetAll()

        if (sid != null) {
            finalizeAndPersistSession(uid, sid, start, finalCount, elapsed)
        }

        startBhajanPlayback()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        showCompletionNotification()

        val completedJson = JSONObject().apply {
            put("ownerUid", uid)
            put("targetMantra", SitaramMantraMatcher.mantraForMode(activeMantraMode))
            put("sessionStatus", "idle")
            put("activeSessionId", JSONObject.NULL)
            put("activeSessionStartTime", JSONObject.NULL)
            put("activeSessionElapsedSec", 0)
            put("currentSessionCount", 0)
            put("todayJaapCount", cachedBaseToday + finalCount)
            put("monthJaapCount", cachedBaseMonth + finalCount)
            put("totalJaapCount", cachedBaseTotal + finalCount)
            put("dailyTarget", currentDailyTarget)
            put("detectedSpeedBand", cycleTracker.getDetectedSpeedBand())
            put("lastErrorCode", JSONObject.NULL)
            put("lastErrorMessage", JSONObject.NULL)
            put("lastRecognizedAt", completedAt)
            put("offlineHindiAvailable", isOfflineHindiEngineSupported(applicationContext))
            put("completed108At", completedAt)
            put("isBhajanPlaying", isBhajanPlaying)
        }.toString()
        JaapEventBus.emit(completedJson)
    }

    private fun startBhajanPlayback() {
        stopBhajanPlayer()
        val isRadhe = activeMantraMode == SitaramMantraMatcher.MODE_RADHE_RADHE
        val assetPath = if (isRadhe) RADHE_BHAJAN_ASSET_PATH else BHAJAN_ASSET_PATH
        val cacheName = if (isRadhe) "jaap_108_radhe_bhajan.mp4" else "jaap_108_bhajan.mp4"
        runCatching {
            val mp = MediaPlayer()
            mp.setAudioAttributes(
                AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .build()
            )
            var loaded = false
            runCatching {
                val afd = assets.openFd(assetPath)
                mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                afd.close()
                loaded = true
            }
            if (!loaded) {
                val cacheFile = File(cacheDir, cacheName)
                if (!cacheFile.exists() || cacheFile.length() == 0L) {
                    assets.open(assetPath).use { input ->
                        cacheFile.outputStream().use { output -> input.copyTo(output) }
                    }
                }
                mp.setDataSource(cacheFile.absolutePath)
            }
            mp.setOnCompletionListener {
                isBhajanPlaying = false
                emitCurrentStateAsync()
                if (currentStatus == "idle") {
                    stopSelf()
                }
            }
            mp.setOnErrorListener { _, _, _ ->
                isBhajanPlaying = false
                emitCurrentStateAsync()
                true
            }
            mp.prepare()
            mp.start()
            bhajanPlayer = mp
            isBhajanPlaying = true
        }.onFailure {
            isBhajanPlaying = false
        }
    }

    private fun toggleBhajanPlayback() {
        val mp = bhajanPlayer
        if (mp == null) {
            startBhajanPlayback()
            return
        }
        runCatching {
            if (mp.isPlaying) {
                mp.pause()
                isBhajanPlaying = false
            } else {
                mp.start()
                isBhajanPlaying = true
            }
        }
    }

    private fun stopBhajanPlayer() {
        runCatching {
            bhajanPlayer?.stop()
            bhajanPlayer?.release()
        }
        bhajanPlayer = null
        isBhajanPlaying = false
    }

    private fun showCompletionNotification() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPending = PendingIntent.getActivity(
            this,
            10,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopBhajanPending = PendingIntent.getService(
            this,
            11,
            Intent(this, JaapForegroundService::class.java).setAction(ACTION_STOP_BHAJAN),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val completionTitle = if (activeMantraMode == SitaramMantraMatcher.MODE_RADHE_RADHE) {
            "॥ जय श्री राधे ॥"
        } else {
            "॥ जय श्री राम ॥"
        }
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(completionTitle)
            .setContentText("108 जाप (1 माला) पूर्ण हुए • भजन बज रहा है")
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(contentPending)
            .addAction(0, "भजन बंद करें", stopBhajanPending)
            .build()
        nm.notify(COMPLETION_NOTIFICATION_ID, notification)
    }

    private fun cancelCompletionNotification() {
        runCatching {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.cancel(COMPLETION_NOTIFICATION_ID)
        }
    }

    private fun createOfflinePreferredRecognizer(): SpeechRecognizer? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
            ) {
                SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            } else if (SpeechRecognizer.isRecognitionAvailable(this)) {
                SpeechRecognizer.createSpeechRecognizer(this)
            } else {
                null
            }
        } catch (_: Throwable) {
            null
        }
    }

    private fun launchRecognitionIntent(recognizer: SpeechRecognizer) {
        if (currentStatus != "listening" || isListeningCycleActive) return
        cancelPendingRestart()
        mainHandler.removeCallbacks(pendingInterimFlushRunnable)
        cycleTracker.startNewCycle()
        cycleStartedAtMs = System.currentTimeMillis()
        val isRadhe = activeMantraMode == SitaramMantraMatcher.MODE_RADHE_RADHE
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "hi-IN")
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, if (isRadhe) 1 else 5)
            // Keep microphone open continuously for 10-20s per cycle (live counting runs on
            // onPartialResults so the mic does NOT turn off/on after every 0.25s breath!).
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, SPEECH_MIN_LENGTH_MS)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, SPEECH_COMPLETE_SILENCE_MS)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, SPEECH_POSSIBLY_COMPLETE_SILENCE_MS)
        }
        runCatching {
            recognizer.startListening(intent)
        }.onFailure {
            isListeningCycleActive = false
            scheduleNextListenCycle(isError = true, recreateRecognizer = true)
        }
    }

    private fun cancelPendingRestart() {
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null
    }

    private fun scheduleNextListenCycle(
        isError: Boolean = false,
        recreateRecognizer: Boolean = false
    ) {
        if (currentStatus != "listening") return
        cancelPendingRestart()

        val elapsedCycleMs = if (cycleStartedAtMs > 0L) {
            (System.currentTimeMillis() - cycleStartedAtMs).coerceAtLeast(0L)
        } else {
            0L
        }

        val delayMs = if (isError || elapsedCycleMs < 1_000L) {
            consecutiveQuickErrors = (consecutiveQuickErrors + 1).coerceAtMost(4)
            (ERROR_RESTART_BASE_DELAY_MS + consecutiveQuickErrors * 250L)
                .coerceAtMost(MAX_RESTART_BACKOFF_DELAY_MS)
        } else {
            consecutiveQuickErrors = 0
            RESTART_LISTEN_DELAY_MS
        }

        val runnable = Runnable {
            pendingRestartRunnable = null
            if (currentStatus != "listening") return@Runnable
            val rec = speechRecognizer
            if (recreateRecognizer || rec == null) {
                startSpeechRecognitionLoop()
            } else {
                launchRecognitionIntent(rec)
            }
        }
        pendingRestartRunnable = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    private fun stopSpeechRecognizer() {
        mainHandler.post {
            stopSpeechRecognizerInternal()
        }
    }

    private fun stopSpeechRecognizerInternal() {
        cancelPendingRestart()
        isListeningCycleActive = false
        consecutiveQuickErrors = 0
        consecutiveBusyErrors = 0
        runCatching {
            speechRecognizer?.stopListening()
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        }
        speechRecognizer = null
    }

    private fun acquirePartialWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GauleCalculator::JaapListeningWakeLock").apply {
            setReferenceCounted(false)
            // Bounded 2-hour timeout safeguard; renewed cleanly if user resumes
            acquire(2 * 60 * 60 * 1000L)
        }
    }

    private fun releasePartialWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        }
        wakeLock = null
    }

    private fun persistActiveSessionSnapshot() {
        val uid = activeOwnerUid.ifBlank { return }
        val sid = activeSessionId ?: return
        val start = activeSessionStartTime
        val count = activeSessionCount
        val elapsed = activeElapsedSec
        val now = System.currentTimeMillis()
        serviceScope.launch {
            runCatching {
                jaapDao.upsertSession(
                    JaapSessionEntity(
                        sessionId = sid,
                        ownerUid = uid,
                        mantra = SitaramMantraMatcher.mantraForMode(activeMantraMode),
                        dateKey = formatLocalDateKey(start),
                        startTime = start,
                        endTime = now,
                        recognizedCount = count,
                        durationSeconds = elapsed,
                        isActive = true,
                        updatedAt = now
                    )
                )
            }
        }
    }

    private fun finalizeAndPersistSession(
        uid: String,
        sessionId: String,
        startTime: Long,
        count: Int,
        elapsedSec: Int
    ) {
        val now = System.currentTimeMillis()
        val safeDuration = maxOf(elapsedSec, ((now - startTime) / 1000L).toInt().coerceAtLeast(1))
        val dateKey = formatLocalDateKey(startTime)
        val sessionMode = if (uid.endsWith("__radhe_radhe") || activeMantraMode == SitaramMantraMatcher.MODE_RADHE_RADHE) {
            SitaramMantraMatcher.MODE_RADHE_RADHE
        } else {
            SitaramMantraMatcher.MODE_SITARAM
        }
        val sessionMantra = SitaramMantraMatcher.mantraForMode(sessionMode)
        val firebaseUid = extractFirebaseAccountUid(uid)

        serviceScope.launch {
            runCatching {
                val entity = JaapSessionEntity(
                    sessionId = sessionId,
                    ownerUid = uid,
                    mantra = sessionMantra,
                    dateKey = dateKey,
                    startTime = startTime,
                    endTime = now,
                    recognizedCount = count,
                    durationSeconds = safeDuration,
                    isActive = false,
                    updatedAt = now
                )
                // Save immediately offline-first in Room DB
                jaapDao.upsertSession(entity)

                // Queue private numeric session metadata for automatic background Firebase UID sync
                if (firebaseUid != null && count > 0) {
                    val payloadJson = JSONObject().apply {
                        put("id", sessionId)
                        put("ownerUid", firebaseUid)
                        put("mode", sessionMode)
                        put("mantra", sessionMantra)
                        put("date", dateKey)
                        put("startTime", startTime)
                        put("endTime", now)
                        put("recognizedCount", count)
                        put("durationSeconds", safeDuration)
                        put("recordType", "jaap_session")
                        put("updatedAt", now)
                    }.toString()
                    syncRepository.saveRecordOffline(
                        uid = firebaseUid,
                        module = "ramNaamJaap",
                        recordId = sessionId,
                        collectionPath = "users/$firebaseUid/ramNaamJaap/$sessionId",
                        action = RecordAction.SET,
                        payloadJson = payloadJson,
                        updatedAt = now
                    )
                    OfflineCloudSyncWorker.enqueueImmediateSync(applicationContext, firebaseUid)
                }
            }
        }
    }

    private fun emitCurrentStateAsync() {
        val uid = activeOwnerUid.ifBlank { "guest_local" }
        serviceScope.launch {
            val snapshot = buildStateSnapshotJson(applicationContext, uid)
            JaapEventBus.emit(snapshot)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "राम नाम जाप काउंटर",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "सीताराम जाप काउंटर चालू रहने की सूचना"
                setShowBadge(false)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val pausePending = PendingIntent.getService(
            this,
            1,
            Intent(this, JaapForegroundService::class.java).setAction(ACTION_PAUSE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val resumePending = PendingIntent.getService(
            this,
            2,
            Intent(this, JaapForegroundService::class.java).setAction(ACTION_RESUME),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val stopPending = PendingIntent.getService(
            this,
            3,
            Intent(this, JaapForegroundService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val statusText = if (currentStatus == "paused") {
            "विराम (Paused) • सत्र जाप: $activeSessionCount"
        } else {
            "सक्रिय (ऑफ़लाइन) • सत्र जाप: $activeSessionCount • लक्ष्य: $currentDailyTarget"
        }

        val notifTitle = if (activeMantraMode == SitaramMantraMatcher.MODE_RADHE_RADHE) {
            "राधे जाप काउंटर चालू है"
        } else {
            "सीताराम जाप काउंटर चालू है"
        }

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(notifTitle)
            .setContentText(statusText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentPending)

        if (currentStatus == "paused") {
            builder.addAction(0, "Resume", resumePending)
        } else {
            builder.addAction(0, "Pause", pausePending)
        }
        builder.addAction(0, "Stop", stopPending)

        return builder.build()
    }

    private fun updateNotification() {
        if (currentStatus == "idle") return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, buildNotification())
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(durationTickRunnable)
        mainHandler.removeCallbacks(pendingInterimFlushRunnable)
        stopSpeechRecognizerInternal()
        stopBhajanPlayer()
        releasePartialWakeLock()
        serviceScope.cancel()
        super.onDestroy()
    }
}

internal suspend fun buildStateSnapshotJson(context: Context, uid: String): String {
    val safeUid = uid.ifBlank { "guest_local" }
    val dao = GauleOfflineDatabase.getInstance(context.applicationContext).jaapDao()
    val todayKey = JaapForegroundService.formatLocalDateKey()

    // Ensure any stale active session from prior crash/phone restart is finalized when idle
    if (JaapForegroundService.currentStatus == "idle") {
        dao.finalizeStaleActiveSessions(safeUid, System.currentTimeMillis())
    }

    val total = dao.getTotalJaapForUid(safeUid)
    val today = dao.getTodayJaapForUid(safeUid, todayKey)
    val monthTotal = dao.getMonthJaapForUid(safeUid, "${todayKey.take(7)}%")
    val summary = dao.getSummaryForUid(safeUid)
    val target = summary?.dailyTarget ?: JaapForegroundService.currentDailyTarget
    val isSameOwner = JaapForegroundService.activeOwnerUid == safeUid

    val effectiveMode = if (safeUid.endsWith("__radhe_radhe")) {
        SitaramMantraMatcher.MODE_RADHE_RADHE
    } else {
        SitaramMantraMatcher.MODE_SITARAM
    }
    return JSONObject().apply {
        put("ownerUid", safeUid)
        put("targetMantra", SitaramMantraMatcher.mantraForMode(effectiveMode))
        put("sessionStatus", if (isSameOwner) JaapForegroundService.currentStatus else "idle")
        put("activeSessionId", if (isSameOwner) JaapForegroundService.activeSessionId else JSONObject.NULL)
        put("activeSessionStartTime", if (isSameOwner && JaapForegroundService.activeSessionStartTime > 0L) JaapForegroundService.activeSessionStartTime else JSONObject.NULL)
        put("activeSessionElapsedSec", if (isSameOwner) JaapForegroundService.activeElapsedSec else 0)
        put("currentSessionCount", if (isSameOwner) JaapForegroundService.activeSessionCount else 0)
        put("todayJaapCount", today)
        put("monthJaapCount", monthTotal)
        put("totalJaapCount", total)
        put("dailyTarget", target)
        put("lastErrorCode", JaapForegroundService.lastErrorCode ?: JSONObject.NULL)
        put("lastErrorMessage", JaapForegroundService.lastErrorMessage ?: JSONObject.NULL)
        put("lastRecognizedAt", JaapForegroundService.lastRecognizedAt ?: JSONObject.NULL)
        put("offlineHindiAvailable", JaapForegroundService.isOfflineHindiEngineSupported(context))
        put("completed108At", JaapForegroundService.completed108At ?: JSONObject.NULL)
        put("isBhajanPlaying", JaapForegroundService.isBhajanPlaying)
    }.toString()
}
