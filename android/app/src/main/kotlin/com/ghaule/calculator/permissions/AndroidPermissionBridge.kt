package com.ghaule.calculator.permissions

import android.Manifest
import android.app.AlarmManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.UserManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Real Android Permission Bridge exposed to WebView as `window.AndroidPermissions`.
 * Delegates runtime permission checks and ActivityResultContracts launches to
 * [RuntimePermissionManager].
 *
 * - Never fakes granted status.
 * - Handles Android API 24-35+ permission rules (POST_NOTIFICATIONS on 33+,
 *   VIBRATE normal permission + hardware vibrator check, CAMERA, RECORD_AUDIO).
 * - Never requests Location, Contacts, SMS, or Call Logs.
 */
class AndroidPermissionBridge(
    private val activity: AppCompatActivity,
    private val runtimePermissionManager: RuntimePermissionManager,
    private val webViewProvider: () -> WebView?,
    private val isTrustedOrigin: () -> Boolean,
    private val onLaunchExactAlarmSettings: () -> Unit
) {

    fun markRequested(logicalIds: Iterable<String>) {
        runtimePermissionManager.markRequested(logicalIds)
    }

    private fun isEnterpriseRestricted(): Boolean {
        return runCatching {
            val um = activity.getSystemService(Context.USER_SERVICE) as? UserManager
            um?.hasUserRestriction(UserManager.DISALLOW_APPS_CONTROL) == true
        }.getOrDefault(false)
    }

    private fun evalRuntimePermissionList(
        logicalId: String,
        permissions: List<String>
    ): JSONObject {
        val allGranted = permissions.all { runtimePermissionManager.hasManifestPermission(it) }
        if (allGranted) {
            return JSONObject().apply {
                put("status", "Permission Granted")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        if (isEnterpriseRestricted()) {
            return JSONObject().apply {
                put("status", "Restricted by Android")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        val requested = runtimePermissionManager.wasRequested(logicalId)
        val shouldShowRationale = permissions.any {
            runtimePermissionManager.shouldShowRationale(it)
        }
        val status = when {
            shouldShowRationale -> "Permission Denied"
            requested -> "Permanently Denied / Settings Required"
            else -> "Not Requested"
        }
        return JSONObject().apply {
            put("status", status)
            put("canRequest", status != "Permanently Denied / Settings Required")
            put("requiresSettings", status == "Permanently Denied / Settings Required")
        }
    }

    private fun buildNotificationsEntry(): JSONObject {
        val notificationsEnabled = runCatching {
            NotificationManagerCompat.from(activity).areNotificationsEnabled()
        }.getOrDefault(true)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val permObj = evalRuntimePermissionList(
                "notifications",
                listOf(Manifest.permission.POST_NOTIFICATIONS)
            )
            if (permObj.optString("status") == "Permission Granted" && !notificationsEnabled) {
                return JSONObject().apply {
                    put("status", "Permanently Denied / Settings Required")
                    put("canRequest", false)
                    put("requiresSettings", true)
                }
            }
            return permObj
        }

        return JSONObject().apply {
            if (notificationsEnabled) {
                put("status", "Permission Granted")
                put("canRequest", false)
                put("requiresSettings", false)
            } else {
                put("status", "Permanently Denied / Settings Required")
                put("canRequest", false)
                put("requiresSettings", true)
            }
        }
    }

    private fun buildCameraEntry(): JSONObject {
        if (!activity.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            return JSONObject().apply {
                put("status", "Not Required")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        return evalRuntimePermissionList("camera", listOf(Manifest.permission.CAMERA))
    }

    private fun buildPhotosVideosEntry(): JSONObject {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return JSONObject().apply {
                put("status", "Not Required")
                put("canRequest", false)
                put("requiresSettings", false)
                put("usesSystemPickerOrSaf", true)
                put("fallbackNote", "Uses Android Photo Picker without broad media access.")
            }
        }
        return evalRuntimePermissionList(
            "photos_videos",
            listOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        )
    }

    private fun buildFilesDocumentsEntry(): JSONObject {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return JSONObject().apply {
                put("status", "Not Required")
                put("canRequest", false)
                put("requiresSettings", false)
                put("usesSystemPickerOrSaf", true)
                put("fallbackNote", "Uses Android Storage Access Framework safely.")
            }
        }
        return evalRuntimePermissionList(
            "files_documents",
            listOf(
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            )
        )
    }

    private fun buildBluetoothEntry(): JSONObject {
        if (!activity.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH)) {
            return JSONObject().apply {
                put("status", "Not Required")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return evalRuntimePermissionList(
                "bluetooth",
                listOf(
                    Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_SCAN
                )
            )
        }
        return JSONObject().apply {
            put("status", "Permission Granted")
            put("canRequest", false)
            put("requiresSettings", false)
        }
    }

    private fun buildMicrophoneEntry(): JSONObject {
        if (!activity.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE)) {
            return JSONObject().apply {
                put("status", "Not Required")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        return evalRuntimePermissionList("microphone", listOf(Manifest.permission.RECORD_AUDIO))
    }

    private fun buildExactAlarmEntry(): JSONObject {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return JSONObject().apply {
                put("status", "Permission Granted")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        val am = activity.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val canExact = runCatching { am?.canScheduleExactAlarms() == true }.getOrDefault(false)
        if (canExact) {
            return JSONObject().apply {
                put("status", "Permission Granted")
                put("canRequest", false)
                put("requiresSettings", false)
            }
        }
        val requested = runtimePermissionManager.wasRequested("exact_alarm")
        val status = if (requested) "Permanently Denied / Settings Required" else "Not Requested"
        return JSONObject().apply {
            put("status", status)
            put("canRequest", !requested)
            put("requiresSettings", requested)
            put("fallbackNote", "Uses standard WorkManager/inexact fallback if Exact Alarm is off.")
        }
    }

    private fun buildVibrationEntry(): JSONObject {
        val (available, hasHardware) = runtimePermissionManager.isVibrationAvailable()
        return JSONObject().apply {
            put("available", available)
            put("hasHardware", hasHardware)
        }
    }

    @JavascriptInterface
    fun getAllPermissionsStatusJson(): String {
        if (!isTrustedOrigin()) return "{}"
        val perms = JSONObject().apply {
            put("notifications", buildNotificationsEntry())
            put("camera", buildCameraEntry())
            put("photos_videos", buildPhotosVideosEntry())
            put("files_documents", buildFilesDocumentsEntry())
            put("bluetooth", buildBluetoothEntry())
            put("microphone", buildMicrophoneEntry())
            put("exact_alarm", buildExactAlarmEntry())
            put(
                "location",
                JSONObject().apply {
                    put("status", "Not Required")
                    put("canRequest", false)
                    put("requiresSettings", false)
                }
            )
        }
        return JSONObject().apply {
            put("sdkInt", Build.VERSION.SDK_INT)
            put("vibration", buildVibrationEntry())
            put("permissions", perms)
        }.toString()
    }

    @JavascriptInterface
    fun requestPermission(permissionId: String): Boolean {
        if (!isTrustedOrigin()) return false
        if (permissionId == "location" || permissionId == "vibration") return false

        if (permissionId == "exact_alarm") {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                markRequested(listOf("exact_alarm"))
                activity.runOnUiThread { onLaunchExactAlarmSettings() }
                return true
            }
            return false
        }

        if (permissionId == "notifications" && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return openNotificationSettings()
        }

        val manifestPerms = runtimePermissionManager
            .manifestPermissionsForLogicalId(permissionId)
            .filter { !runtimePermissionManager.hasManifestPermission(it) }
            .distinct()

        if (manifestPerms.isEmpty()) {
            pushStatusToWebView()
            return false
        }

        activity.runOnUiThread {
            if (manifestPerms.size == 1) {
                runtimePermissionManager.requestSingleRuntimePermission(
                    logicalId = permissionId,
                    permission = manifestPerms.first(),
                    onGranted = {},
                    onDenied = {}
                )
            } else {
                runtimePermissionManager.requestMultipleLogicalPermissions(listOf(permissionId))
            }
        }
        return true
    }

    @JavascriptInterface
    fun requestPermissionsBatchJson(permissionIdsJson: String): Boolean {
        if (!isTrustedOrigin()) return false
        val logicalIds = mutableListOf<String>()
        runCatching {
            val arr = JSONArray(permissionIdsJson)
            for (i in 0 until arr.length()) {
                val id = arr.optString(i).trim()
                if (id.isNotEmpty() && id != "location" && id != "exact_alarm" && id != "vibration") {
                    logicalIds.add(id)
                }
            }
        }
        if (logicalIds.isEmpty()) return false

        val needed = logicalIds.any { id ->
            runtimePermissionManager
                .manifestPermissionsForLogicalId(id)
                .any { !runtimePermissionManager.hasManifestPermission(it) }
        }
        if (!needed) {
            pushStatusToWebView()
            return false
        }

        activity.runOnUiThread {
            runtimePermissionManager.requestMultipleLogicalPermissions(logicalIds)
        }
        return true
    }

    @JavascriptInterface
    fun openAppSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            runtimePermissionManager.openAppSettings()
        }
        return true
    }

    @JavascriptInterface
    fun openNotificationSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            runtimePermissionManager.openNotificationSettings()
        }
        return true
    }

    @JavascriptInterface
    fun openExactAlarmSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            markRequested(listOf("exact_alarm"))
            activity.runOnUiThread { onLaunchExactAlarmSettings() }
            return true
        }
        return openAppSettings()
    }

    @JavascriptInterface
    fun isFirstLaunchCompleted(): Boolean {
        if (!isTrustedOrigin()) return false
        return runtimePermissionManager.isFirstLaunchCompleted()
    }

    @JavascriptInterface
    fun setFirstLaunchCompleted(completed: Boolean) {
        if (!isTrustedOrigin()) return
        runtimePermissionManager.setFirstLaunchCompleted(completed)
    }

    fun pushStatusToWebView() {
        val wv = webViewProvider() ?: return
        val json = getAllPermissionsStatusJson()
        val quoted = JSONObject.quote(json)
        wv.post {
            wv.evaluateJavascript(
                "if (window.onAndroidPermissionsUpdated) { window.onAndroidPermissionsUpdated(JSON.parse($quoted)); }",
                null
            )
        }
    }

    fun notifyFlowCompletedToWebView() {
        val wv = webViewProvider() ?: return
        val json = getAllPermissionsStatusJson()
        val quoted = JSONObject.quote(json)
        wv.post {
            wv.evaluateJavascript(
                "if (window.onAndroidPermissionFlowCompleted) { window.onAndroidPermissionFlowCompleted(JSON.parse($quoted)); }",
                null
            )
        }
    }
}
