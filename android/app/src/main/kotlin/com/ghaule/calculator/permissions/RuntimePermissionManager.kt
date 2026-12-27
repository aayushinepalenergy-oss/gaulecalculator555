package com.ghaule.calculator.permissions

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Production-grade Kotlin Runtime Permission Manager for GAULE Calculator.
 *
 * Uses lifecycle-safe AndroidX ActivityResultContracts (RequestPermission &
 * RequestMultiplePermissions) registered during Activity initialization:
 *  - CAMERA (QR Scanner & Document Scanner)
 *  - RECORD_AUDIO (Ram Naam Jaap Voice Counting)
 *  - POST_NOTIFICATIONS (Android 13 / API 33+ runtime; NotificationManagerCompat check on API 24-32)
 *  - VIBRATE is handled strictly as a normal install-time permission + hardware check (never runtime)
 *
 * Never fakes granted status and never repeatedly prompts already-granted permissions.
 */
class RuntimePermissionManager(
    private val activity: ComponentActivity,
    private val onStatusUpdated: () -> Unit,
    private val onFlowCompleted: ((Map<String, Boolean>) -> Unit)? = null
) {

    enum class PermissionOutcome {
        GRANTED,
        DENIED,
        PERMANENTLY_DENIED,
        NOT_REQUIRED
    }

    data class RuntimeFlowSummary(
        val cameraGranted: Boolean,
        val microphoneGranted: Boolean,
        val notificationEnabled: Boolean,
        val vibrationAvailable: Boolean,
        val deniedLogicalIds: List<String>,
        val permanentlyDeniedLogicalIds: List<String>
    )

    companion object {
        private const val PREFS_NAME = "gaule_app_permissions"
        private const val PREFIX_REQUESTED = "perm_req_once_"
        private const val KEY_FIRST_LAUNCH_DONE = "first_launch_setup_completed"
    }

    private var pendingSingleCallback: ((granted: Boolean, permanentlyDenied: Boolean) -> Unit)? = null
    private var pendingSingleLogicalId: String? = null
    private var pendingSinglePermission: String? = null

    private var pendingBatchCallback: ((Map<String, Boolean>) -> Unit)? = null
    private var pendingBatchLogicalIds: List<String> = emptyList()

    private val singlePermissionLauncher: ActivityResultLauncher<String> =
        activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { isGranted ->
            val logicalId = pendingSingleLogicalId
            val manifestPerm = pendingSinglePermission
            val cb = pendingSingleCallback
            pendingSingleLogicalId = null
            pendingSinglePermission = null
            pendingSingleCallback = null

            if (!logicalId.isNullOrBlank()) {
                markRequested(listOf(logicalId))
            }

            val actuallyGranted = isGranted || (manifestPerm != null && hasManifestPermission(manifestPerm))
            val permanentlyDenied = !actuallyGranted && manifestPerm != null &&
                !ActivityCompat.shouldShowRequestPermissionRationale(activity, manifestPerm)

            onStatusUpdated()
            cb?.invoke(actuallyGranted, permanentlyDenied)
            if (logicalId != null) {
                onFlowCompleted?.invoke(mapOf(logicalId to actuallyGranted))
            }
        }

    private val multiplePermissionsLauncher: ActivityResultLauncher<Array<String>> =
        activity.registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val logicalIds = pendingBatchLogicalIds
            val cb = pendingBatchCallback
            pendingBatchLogicalIds = emptyList()
            pendingBatchCallback = null

            if (logicalIds.isNotEmpty()) {
                markRequested(logicalIds)
            }

            val logicalOutcomes = linkedMapOf<String, Boolean>()
            logicalIds.forEach { logicalId ->
                val perms = manifestPermissionsForLogicalId(logicalId)
                val granted = if (perms.isEmpty()) {
                    isLogicalPermissionHealthy(logicalId)
                } else {
                    perms.all { p -> results[p] == true || hasManifestPermission(p) }
                }
                logicalOutcomes[logicalId] = granted
            }

            onStatusUpdated()
            cb?.invoke(logicalOutcomes)
            onFlowCompleted?.invoke(logicalOutcomes)
        }

    private fun prefs() = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun markRequested(logicalIds: Iterable<String>) {
        val editor = prefs().edit()
        for (id in logicalIds) {
            editor.putBoolean("$PREFIX_REQUESTED$id", true)
        }
        editor.apply()
    }

    fun wasRequested(logicalId: String): Boolean =
        prefs().getBoolean("$PREFIX_REQUESTED$logicalId", false)

    fun isFirstLaunchCompleted(): Boolean =
        prefs().getBoolean(KEY_FIRST_LAUNCH_DONE, false)

    fun setFirstLaunchCompleted(completed: Boolean) {
        prefs().edit().putBoolean(KEY_FIRST_LAUNCH_DONE, completed).apply()
    }

    fun hasManifestPermission(permission: String): Boolean =
        ContextCompat.checkSelfPermission(activity, permission) == PackageManager.PERMISSION_GRANTED

    fun isCameraGranted(): Boolean =
        hasManifestPermission(Manifest.permission.CAMERA)

    fun isMicrophoneGranted(): Boolean =
        hasManifestPermission(Manifest.permission.RECORD_AUDIO)

    fun isNotificationEnabled(): Boolean {
        val systemEnabled = runCatching {
            NotificationManagerCompat.from(activity).areNotificationsEnabled()
        }.getOrDefault(true)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            hasManifestPermission(Manifest.permission.POST_NOTIFICATIONS) && systemEnabled
        } else {
            systemEnabled
        }
    }

    /**
     * Checks hardware vibrator presence and install-time VIBRATE normal permission.
     * VIBRATE is a normal permission on Android and never requested as a runtime dialog.
     */
    fun isVibrationAvailable(): Pair<Boolean, Boolean> {
        val hasHardware = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = activity.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator?.hasVibrator() == true
            } else {
                @Suppress("DEPRECATION")
                val vibrator = activity.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                vibrator?.hasVibrator() == true
            }
        }.getOrDefault(false)
        val hasNormalPerm = hasManifestPermission(Manifest.permission.VIBRATE)
        return (hasHardware && hasNormalPerm) to hasHardware
    }

    fun shouldShowRationale(permission: String): Boolean =
        ActivityCompat.shouldShowRequestPermissionRationale(activity, permission)

    fun isPermanentlyDenied(logicalId: String, permission: String): Boolean {
        if (hasManifestPermission(permission)) return false
        return wasRequested(logicalId) && !shouldShowRationale(permission)
    }

    fun manifestPermissionsForLogicalId(logicalId: String): List<String> {
        return when (logicalId) {
            "camera" -> listOf(Manifest.permission.CAMERA)
            "microphone" -> listOf(Manifest.permission.RECORD_AUDIO)
            "notifications" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    listOf(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    emptyList()
                }
            "bluetooth" ->
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    listOf(
                        Manifest.permission.BLUETOOTH_CONNECT,
                        Manifest.permission.BLUETOOTH_SCAN
                    )
                } else {
                    emptyList()
                }
            "photos_videos" ->
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    listOf(Manifest.permission.READ_EXTERNAL_STORAGE)
                } else {
                    emptyList()
                }
            "files_documents" ->
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    listOf(
                        Manifest.permission.READ_EXTERNAL_STORAGE,
                        Manifest.permission.WRITE_EXTERNAL_STORAGE
                    )
                } else {
                    emptyList()
                }
            else -> emptyList()
        }
    }

    fun isLogicalPermissionHealthy(logicalId: String): Boolean {
        return when (logicalId) {
            "camera" -> isCameraGranted()
            "microphone" -> isMicrophoneGranted()
            "notifications" -> isNotificationEnabled()
            "vibration" -> isVibrationAvailable().first
            else -> manifestPermissionsForLogicalId(logicalId).all { hasManifestPermission(it) }
        }
    }

    fun requestCameraPermission(
        onGranted: () -> Unit,
        onDenied: (permanentlyDenied: Boolean) -> Unit
    ) {
        if (isCameraGranted()) {
            onStatusUpdated()
            onGranted()
            return
        }
        if (isPermanentlyDenied("camera", Manifest.permission.CAMERA)) {
            onStatusUpdated()
            onDenied(true)
            return
        }
        requestSingleRuntimePermission(
            logicalId = "camera",
            permission = Manifest.permission.CAMERA,
            onGranted = onGranted,
            onDenied = onDenied
        )
    }

    fun requestMicrophonePermission(
        onGranted: () -> Unit,
        onDenied: (permanentlyDenied: Boolean) -> Unit
    ) {
        if (isMicrophoneGranted()) {
            onStatusUpdated()
            onGranted()
            return
        }
        if (isPermanentlyDenied("microphone", Manifest.permission.RECORD_AUDIO)) {
            onStatusUpdated()
            onDenied(true)
            return
        }
        requestSingleRuntimePermission(
            logicalId = "microphone",
            permission = Manifest.permission.RECORD_AUDIO,
            onGranted = onGranted,
            onDenied = onDenied
        )
    }

    fun requestNotificationPermission(
        onGranted: () -> Unit,
        onDenied: (permanentlyDenied: Boolean) -> Unit
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            val enabled = isNotificationEnabled()
            onStatusUpdated()
            if (enabled) {
                onGranted()
            } else {
                onDenied(true)
            }
            return
        }
        if (isNotificationEnabled()) {
            onStatusUpdated()
            onGranted()
            return
        }
        if (isPermanentlyDenied("notifications", Manifest.permission.POST_NOTIFICATIONS)) {
            onStatusUpdated()
            onDenied(true)
            return
        }
        requestSingleRuntimePermission(
            logicalId = "notifications",
            permission = Manifest.permission.POST_NOTIFICATIONS,
            onGranted = onGranted,
            onDenied = onDenied
        )
    }

    fun requestSingleRuntimePermission(
        logicalId: String,
        permission: String,
        onGranted: () -> Unit,
        onDenied: (permanentlyDenied: Boolean) -> Unit
    ): Boolean {
        if (hasManifestPermission(permission)) {
            onStatusUpdated()
            onGranted()
            return false
        }
        pendingSingleLogicalId = logicalId
        pendingSinglePermission = permission
        pendingSingleCallback = { granted, permDenied ->
            if (granted) onGranted() else onDenied(permDenied)
        }
        markRequested(listOf(logicalId))
        singlePermissionLauncher.launch(permission)
        return true
    }

    /**
     * Requests multiple missing runtime permissions in a single ActivityResultContracts flow,
     * automatically skipping any already-granted permissions and ignoring VIBRATE/Location.
     */
    fun requestMultipleLogicalPermissions(
        logicalIds: List<String>,
        onComplete: ((Map<String, Boolean>) -> Unit)? = null
    ): Boolean {
        val pendingLogical = mutableListOf<String>()
        val neededManifestPerms = linkedSetOf<String>()

        for (logicalId in logicalIds) {
            if (logicalId == "location" || logicalId == "exact_alarm" || logicalId == "vibration") {
                continue
            }
            val perms = manifestPermissionsForLogicalId(logicalId)
                .filter { !hasManifestPermission(it) }
            if (perms.isNotEmpty()) {
                pendingLogical.add(logicalId)
                neededManifestPerms.addAll(perms)
            }
        }

        if (neededManifestPerms.isEmpty()) {
            onStatusUpdated()
            val alreadyMap = logicalIds.associateWith { isLogicalPermissionHealthy(it) }
            onComplete?.invoke(alreadyMap)
            return false
        }

        pendingBatchLogicalIds = pendingLogical
        pendingBatchCallback = onComplete
        markRequested(pendingLogical)
        multiplePermissionsLauncher.launch(neededManifestPerms.toTypedArray())
        return true
    }

    fun buildCurrentSummary(): RuntimeFlowSummary {
        val cam = isCameraGranted()
        val mic = isMicrophoneGranted()
        val notif = isNotificationEnabled()
        val vib = isVibrationAvailable().first
        val denied = mutableListOf<String>()
        val permDenied = mutableListOf<String>()

        if (!cam) {
            denied.add("camera")
            if (isPermanentlyDenied("camera", Manifest.permission.CAMERA)) permDenied.add("camera")
        }
        if (!mic) {
            denied.add("microphone")
            if (isPermanentlyDenied("microphone", Manifest.permission.RECORD_AUDIO)) permDenied.add("microphone")
        }
        if (!notif) {
            denied.add("notifications")
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                isPermanentlyDenied("notifications", Manifest.permission.POST_NOTIFICATIONS)
            ) {
                permDenied.add("notifications")
            }
        }

        return RuntimeFlowSummary(
            cameraGranted = cam,
            microphoneGranted = mic,
            notificationEnabled = notif,
            vibrationAvailable = vib,
            deniedLogicalIds = denied,
            permanentlyDeniedLogicalIds = permDenied
        )
    }

    fun refreshStatuses() {
        onStatusUpdated()
    }

    fun openAppSettings(): Boolean {
        return runCatching {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", activity.packageName, null)
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        }.getOrDefault(false)
    }

    fun openNotificationSettings(): Boolean {
        return runCatching {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                }
            } else {
                Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", activity.packageName, null)
                )
            }.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        }.getOrDefault(false)
    }
}
