package com.ghaule.calculator.jaap

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import com.ghaule.calculator.sync.GauleOfflineDatabase
import com.ghaule.calculator.sync.OfflineCloudSyncWorker
import com.ghaule.calculator.sync.OfflineSyncRepository
import com.ghaule.calculator.sync.RecordAction
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject

/**
 * WebView JavaScript Bridge (`window.AndroidJaapCounter`) connecting the Ram Naam Jaap Counter UI
 * to the native Android Microphone Foreground Service, offline Hindi SpeechRecognizer,
 * and Room database (`ram_naam_jaap_sessions`, `ram_naam_jaap_summary`).
 */
class AndroidJaapBridge(
    private val context: Context,
    private val isTrustedOrigin: () -> Boolean = { true },
    private val requestMicAndNotificationPermissions: (onResult: (micGranted: Boolean) -> Unit) -> Unit
) {

    private val appContext = context.applicationContext
    private val jaapDao = GauleOfflineDatabase.getInstance(appContext).jaapDao()
    private val syncRepository = OfflineSyncRepository(appContext)

    @JavascriptInterface
    fun getCapabilitiesJson(uid: String): String {
        if (!isTrustedOrigin()) return "{}"
        val micGranted = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        val notifGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        val onDevice = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
        } else {
            false
        }
        val offlineSupported = JaapForegroundService.isOfflineHindiEngineSupported(appContext)

        return JSONObject().apply {
            put("supported", true)
            put("onDeviceRecognitionAvailable", onDevice)
            put("offlineHindiAvailable", offlineSupported)
            put("microphonePermissionGranted", micGranted)
            put("notificationPermissionGranted", notifGranted)
            put("androidSdkInt", Build.VERSION.SDK_INT)
            put(
                "message",
                if (offlineSupported) {
                    "Android offline Hindi SpeechRecognizer available."
                } else {
                    "Offline Hindi speech recognition service is unavailable on this device."
                }
            )
        }.toString()
    }

    @JavascriptInterface
    fun getStateJson(uid: String): String {
        if (!isTrustedOrigin()) return "{}"
        return runBlocking {
            buildStateSnapshotJson(appContext, uid)
        }
    }

    @JavascriptInterface
    fun getHistoryJson(uid: String): String {
        if (!isTrustedOrigin()) return "[]"
        val safeUid = uid.ifBlank { "guest_local" }
        val sessions = runBlocking {
            jaapDao.getSessionsForUid(safeUid)
        }
        val arr = JSONArray()
        for (s in sessions) {
            if (s.isActive) continue
            arr.put(
                JSONObject().apply {
                    put("id", s.sessionId)
                    put("ownerUid", s.ownerUid)
                    put("mantra", s.mantra.ifBlank { SitaramMantraMatcher.TARGET_MANTRA })
                    put("date", s.dateKey)
                    put("startTime", s.startTime)
                    put("endTime", s.endTime)
                    put("recognizedCount", s.recognizedCount)
                    put("durationSeconds", s.durationSeconds)
                    put("updatedAt", s.updatedAt)
                }
            )
        }
        return arr.toString()
    }

    @JavascriptInterface
    fun startSession(uid: String, dailyTarget: Int): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        val inferredMode = if (uid.endsWith("__radhe_radhe")) {
            SitaramMantraMatcher.MODE_RADHE_RADHE
        } else {
            SitaramMantraMatcher.MODE_SITARAM
        }
        return startSessionWithMode(uid, dailyTarget, inferredMode)
    }

    @JavascriptInterface
    fun startSessionWithMode(uid: String, dailyTarget: Int, mode: String): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        val safeUid = uid.ifBlank { "guest_local" }
        val safeTarget = dailyTarget.coerceIn(1, 1000008)
        val safeMode = if (mode == SitaramMantraMatcher.MODE_RADHE_RADHE || safeUid.endsWith("__radhe_radhe")) {
            SitaramMantraMatcher.MODE_RADHE_RADHE
        } else {
            SitaramMantraMatcher.MODE_SITARAM
        }

        val micGranted = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (!micGranted) {
            requestMicAndNotificationPermissions { granted ->
                if (granted) {
                    launchForegroundAction(JaapForegroundService.ACTION_START, safeUid, safeTarget, safeMode)
                } else {
                    val deniedJson = JSONObject().apply {
                        put("ownerUid", safeUid)
                        put("targetMantra", SitaramMantraMatcher.mantraForMode(safeMode))
                        put("sessionStatus", "idle")
                        put("activeSessionId", JSONObject.NULL)
                        put("activeSessionStartTime", JSONObject.NULL)
                        put("activeSessionElapsedSec", 0)
                        put("currentSessionCount", 0)
                        put("todayJaapCount", runBlocking { jaapDao.getTodayJaapForUid(safeUid, JaapForegroundService.formatLocalDateKey()) })
                        put("totalJaapCount", runBlocking { jaapDao.getTotalJaapForUid(safeUid) })
                        put("dailyTarget", safeTarget)
                        put("lastErrorCode", "MICROPHONE_PERMISSION_DENIED")
                        put("lastErrorMessage", "माइक्रोफोन की अनुमति अस्वीकृत है। जाप काउंटर चलाने के लिए माइक्रोफोन अनुमति दें।")
                        put("lastRecognizedAt", JSONObject.NULL)
                        put("offlineHindiAvailable", JaapForegroundService.isOfflineHindiEngineSupported(appContext))
                    }.toString()
                    JaapEventBus.emit(deniedJson)
                }
            }
            return JSONObject().apply {
                put("status", "requesting_permission")
            }.toString()
        }

        launchForegroundAction(JaapForegroundService.ACTION_START, safeUid, safeTarget, safeMode)
        return JSONObject().apply {
            put("status", "starting")
        }.toString()
    }

    @JavascriptInterface
    fun pauseSession(uid: String): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        launchForegroundAction(JaapForegroundService.ACTION_PAUSE, uid, -1)
        return JSONObject().put("status", "pausing").toString()
    }

    @JavascriptInterface
    fun resumeSession(uid: String): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        launchForegroundAction(JaapForegroundService.ACTION_RESUME, uid, -1)
        return JSONObject().put("status", "resuming").toString()
    }

    @JavascriptInterface
    fun stopSession(uid: String): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        launchForegroundAction(JaapForegroundService.ACTION_STOP, uid, -1)
        return JSONObject().put("status", "stopping").toString()
    }

    @JavascriptInterface
    fun setDailyTarget(uid: String, dailyTarget: Int): String {
        if (!isTrustedOrigin()) return "{}"
        val safeUid = uid.ifBlank { "guest_local" }
        val safeTarget = dailyTarget.coerceIn(1, 1000008)
        val now = System.currentTimeMillis()
        val isRadhe = safeUid.endsWith("__radhe_radhe")
        val mode = if (isRadhe) SitaramMantraMatcher.MODE_RADHE_RADHE else SitaramMantraMatcher.MODE_SITARAM
        val firebaseUid = JaapForegroundService.extractFirebaseAccountUid(safeUid)
        runBlocking {
            jaapDao.upsertSummary(JaapSummaryEntity(ownerUid = safeUid, dailyTarget = safeTarget, updatedAt = now))
            if (firebaseUid != null) {
                val docId = if (isRadhe) "settings_radhe_radhe" else "settings_sitaram"
                val payload = JSONObject().apply {
                    put("id", docId)
                    put("ownerUid", firebaseUid)
                    put("mode", mode)
                    put("recordType", "jaap_settings")
                    put("dailyTarget", safeTarget)
                    put("updatedAt", now)
                }.toString()
                syncRepository.saveRecordOffline(
                    uid = firebaseUid,
                    module = "ramNaamJaap",
                    recordId = docId,
                    collectionPath = "users/$firebaseUid/ramNaamJaap/$docId",
                    action = RecordAction.SET,
                    payloadJson = payload,
                    updatedAt = now
                )
                OfflineCloudSyncWorker.enqueueImmediateSync(appContext, firebaseUid)
            }
        }
        if (JaapForegroundService.currentStatus != "idle") {
            launchForegroundAction(JaapForegroundService.ACTION_UPDATE_TARGET, safeUid, safeTarget)
        }
        return JSONObject().put("dailyTarget", safeTarget).toString()
    }

    @JavascriptInterface
    fun stopBhajan(): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        launchForegroundAction(JaapForegroundService.ACTION_STOP_BHAJAN, "", -1)
        return JSONObject().put("status", "stopping_bhajan").toString()
    }

    @JavascriptInterface
    fun resetTodayProgress(uid: String): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        val safeUid = uid.ifBlank { "guest_local" }
        launchForegroundAction(JaapForegroundService.ACTION_RESET_TODAY, safeUid, -1)
        return JSONObject().put("status", "reset_today").toString()
    }

    @JavascriptInterface
    fun toggleBhajan(): String {
        if (!isTrustedOrigin()) return JSONObject().put("status", "blocked").toString()
        launchForegroundAction(JaapForegroundService.ACTION_TOGGLE_BHAJAN, "", -1)
        return JSONObject().put("status", "toggling_bhajan").toString()
    }

    @JavascriptInterface
    fun downloadOfflineHindiModel(): Boolean {
        if (!isTrustedOrigin()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
        ) {
            return runCatching {
                val rec = SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
                val modelIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN")
                    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                }
                rec.triggerModelDownload(modelIntent)
                true
            }.getOrElse {
                openOfflineSpeechSettings()
            }
        }
        return openOfflineSpeechSettings()
    }

    @JavascriptInterface
    fun openOfflineSpeechSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        return try {
            val intent = Intent(Settings.ACTION_VOICE_INPUT_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            appContext.startActivity(intent)
            true
        } catch (_: Throwable) {
            runCatching {
                val fallback = Intent(Settings.ACTION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                appContext.startActivity(fallback)
                true
            }.getOrDefault(false)
        }
    }

    private fun launchForegroundAction(
        action: String,
        uid: String,
        dailyTarget: Int,
        mode: String? = null
    ) {
        val intent = Intent(appContext, JaapForegroundService::class.java).apply {
            this.action = action
            if (uid.isNotBlank()) putExtra(JaapForegroundService.EXTRA_UID, uid)
            if (dailyTarget >= 1) putExtra(JaapForegroundService.EXTRA_DAILY_TARGET, dailyTarget)
            if (!mode.isNullOrBlank()) putExtra(JaapForegroundService.EXTRA_MODE, mode)
        }
        if (action == JaapForegroundService.ACTION_START) {
            ContextCompat.startForegroundService(appContext, intent)
        } else {
            appContext.startService(intent)
        }
    }
}
