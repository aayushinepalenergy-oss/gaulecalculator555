package com.ghaule.calculator.notifications

import android.Manifest
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.ghaule.calculator.MainActivity
import com.ghaule.calculator.R
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.concurrent.TimeUnit
import kotlin.math.abs

object NativeNotificationScheduler {
    const val EXTRA_NOTIF_ID = "ghaule_notif_id"
    const val EXTRA_NOTIF_TYPE = "ghaule_notif_type"
    const val EXTRA_NOTIF_MODULE = "ghaule_notif_module"
    const val EXTRA_NOTIF_RECORD_ID = "ghaule_notif_record_id"
    const val EXTRA_NOTIF_CONVERSATION_ID = "ghaule_notif_conversation_id"
    const val EXTRA_NOTIF_TITLE = "ghaule_notif_title"
    const val EXTRA_NOTIF_MESSAGE = "ghaule_notif_message"

    const val ACTION_SHOW_REMINDER = "com.ghaule.calculator.ACTION_SHOW_REMINDER"
    const val EXTRA_REMINDER_ID = "reminder_id"
    const val EXTRA_REMINDER_JSON = "reminder_json"

    private const val WORK_REMINDER_PREFIX = "gaule_rem_work_"
    private const val WORK_DAILY_SUMMARY = "gaule_daily_summary_work"

    fun hasNotificationPostPermission(context: Context): Boolean {
        val compatEnabled = runCatching {
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        }.getOrDefault(true)
        if (!compatEnabled) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        }
        return true
    }

    fun showLocalNotification(
        context: Context,
        notificationId: String,
        title: String,
        message: String,
        rawType: String,
        relatedModule: String = "home",
        relatedRecordId: String = "",
        conversationId: String = "",
        reminderIdForActions: String = ""
    ): Boolean {
        val canonicalType = NotificationChannels.canonicalizeType(rawType) ?: return false
        if (!NativeNotificationPrefs.isTypeAllowed(context, canonicalType)) return false
        if (!hasNotificationPostPermission(context)) return false

        NotificationChannels.ensureChannelsCreated(context)

        val channelId = NotificationChannels.channelForCanonicalType(canonicalType)
        val quiet = NativeNotificationPrefs.isWithinQuietHours(context)
        val previewOn = NativeNotificationPrefs.isPreviewEnabled(context)
        val displayTitle = title.ifBlank { "GAULE Calculator" }
        val displayMessage = if (previewOn) {
            message.ifBlank { "Tap to view details." }
        } else {
            "You have a new notification in GAULE Calculator."
        }

        val intId = abs((notificationId.ifBlank { displayTitle }).hashCode())

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_NOTIF_ID, notificationId)
            putExtra(EXTRA_NOTIF_TYPE, canonicalType)
            putExtra(EXTRA_NOTIF_MODULE, relatedModule)
            putExtra(EXTRA_NOTIF_RECORD_ID, relatedRecordId)
            putExtra(EXTRA_NOTIF_CONVERSATION_ID, conversationId)
            putExtra(EXTRA_NOTIF_TITLE, displayTitle)
            putExtra(EXTRA_NOTIF_MESSAGE, displayMessage)
        }
        val contentPending = PendingIntent.getActivity(
            context,
            intId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(displayTitle)
            .setContentText(displayMessage)
            .setStyle(NotificationCompat.BigTextStyle().bigText(displayMessage))
            .setAutoCancel(true)
            .setContentIntent(contentPending)
            .setPriority(
                if (channelId == NotificationChannels.CHANNEL_ANNOUNCEMENTS ||
                    channelId == NotificationChannels.CHANNEL_APP_UPDATES ||
                    channelId == NotificationChannels.CHANNEL_DAILY_SUMMARY
                ) NotificationCompat.PRIORITY_DEFAULT
                else NotificationCompat.PRIORITY_HIGH
            )
            .setVisibility(
                if (previewOn) NotificationCompat.VISIBILITY_PRIVATE
                else NotificationCompat.VISIBILITY_SECRET
            )

        if (quiet || (!NativeNotificationPrefs.isSoundEnabled(context) && !NativeNotificationPrefs.isVibrationEnabled(context))) {
            builder.setSilent(true)
        }

        if (reminderIdForActions.isNotBlank()) {
            val snoozeIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                action = NotificationActionReceiver.ACTION_SNOOZE_REMINDER
                putExtra(NotificationActionReceiver.EXTRA_REMINDER_ID, reminderIdForActions)
                putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION_INT_ID, intId)
            }
            val snoozePending = PendingIntent.getBroadcast(
                context,
                intId + 10001,
                snoozeIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder.addAction(0, "Snooze 1h", snoozePending)

            val doneIntent = Intent(context, NotificationActionReceiver::class.java).apply {
                action = NotificationActionReceiver.ACTION_COMPLETE_REMINDER
                putExtra(NotificationActionReceiver.EXTRA_REMINDER_ID, reminderIdForActions)
                putExtra(NotificationActionReceiver.EXTRA_NOTIFICATION_INT_ID, intId)
            }
            val donePending = PendingIntent.getBroadcast(
                context,
                intId + 20002,
                doneIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder.addAction(0, "Mark Done", donePending)
        }

        return runCatching {
            NotificationManagerCompat.from(context).notify(intId, builder.build())
            true
        }.getOrDefault(false)
    }

    fun scheduleReminder(context: Context, item: JSONObject) {
        val id = item.optString("id").trim()
        val triggerAtMs = item.optLong("triggerAtMs", 0L)
        if (id.isEmpty() || triggerAtMs <= System.currentTimeMillis() - 60_000L) return

        val safeTriggerMs = triggerAtMs.coerceAtLeast(System.currentTimeMillis() + 1_000L)
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val pending = buildReminderPendingIntent(context, id, item.toString())

        val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            runCatching { alarmManager?.canScheduleExactAlarms() == true }.getOrDefault(false)
        } else {
            true
        }

        if (alarmManager != null) {
            runCatching {
                if (canExact) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, safeTriggerMs, pending)
                } else {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, safeTriggerMs, pending)
                }
            }
        }

        // Fallback / supplemental WorkManager schedule when Exact Alarm permission is unavailable
        if (!canExact) {
            val delayMs = (safeTriggerMs - System.currentTimeMillis()).coerceAtLeast(1_000L)
            val workReq = OneTimeWorkRequestBuilder<ReminderFallbackWorker>()
                .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
                .setInputData(
                    Data.Builder()
                        .putString(EXTRA_REMINDER_ID, id)
                        .putString(EXTRA_REMINDER_JSON, item.toString())
                        .build()
                )
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "$WORK_REMINDER_PREFIX$id",
                ExistingWorkPolicy.REPLACE,
                workReq
            )
        } else {
            WorkManager.getInstance(context).cancelUniqueWork("$WORK_REMINDER_PREFIX$id")
        }
    }

    fun cancelReminder(context: Context, reminderId: String) {
        if (reminderId.isBlank()) return
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val pending = buildReminderPendingIntent(context, reminderId, "{}")
        alarmManager?.cancel(pending)
        WorkManager.getInstance(context).cancelUniqueWork("$WORK_REMINDER_PREFIX$reminderId")
    }

    fun syncAllReminders(context: Context, remindersArrayJson: String) {
        val oldArr = NativeNotificationPrefs.getRemindersArray(context)
        for (i in 0 until oldArr.length()) {
            val oldId = oldArr.optJSONObject(i)?.optString("id")?.trim().orEmpty()
            if (oldId.isNotEmpty()) {
                cancelReminder(context, oldId)
            }
        }

        NativeNotificationPrefs.saveRemindersJson(context, remindersArrayJson)
        val newArr = NativeNotificationPrefs.getRemindersArray(context)
        for (i in 0 until newArr.length()) {
            newArr.optJSONObject(i)?.let { scheduleReminder(context, it) }
        }
    }

    fun rescheduleAllStoredReminders(context: Context) {
        reconcileMissedAndActiveSchedules(context)
    }

    /**
     * Reconciles locally stored reminders on boot, time/timezone change, package update,
     * and app reopen:
     * - Prevents duplicate notifications via per-occurrence deduplication keys
     * - Skips expired non-repeating reminders (> 24h overdue) without flooding old blasts
     * - Advances overdue repeating schedules cleanly to their next future occurrence
     * - Re-registers upcoming eligible reminders with AlarmManager / WorkManager
     */
    @Synchronized
    fun reconcileMissedAndActiveSchedules(context: Context): JSONObject {
        val now = System.currentTimeMillis()
        val arr = NativeNotificationPrefs.getRemindersArray(context)
        val updatedArr = JSONArray()
        var rescheduledCount = 0
        var catchUpCount = 0
        var expiredSkippedCount = 0
        var changed = false

        val maxCatchUpWindowMs = 24L * 60L * 60L * 1000L

        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            val id = item.optString("id").trim()
            if (id.isEmpty()) continue

            val status = item.optString("status", "pending").lowercase()
            if (status == "completed" || status == "cancelled" || status == "dismissed") {
                cancelReminder(context, id)
                updatedArr.put(item)
                continue
            }

            var triggerAtMs = item.optLong("triggerAtMs", 0L)
            val repeat = item.optString("repeat", "none").trim().lowercase()
            if (triggerAtMs <= 0L) {
                updatedArr.put(item)
                continue
            }

            if (triggerAtMs < now - 60_000L) {
                val ageMs = now - triggerAtMs
                if (ageMs <= maxCatchUpWindowMs) {
                    val dedupKey = "rem_catchup_${id}_${triggerAtMs}"
                    if (NativeNotificationPrefs.shouldPostDeduplicated(context, dedupKey, 12L * 3600_000L)) {
                        val shown = showLocalNotification(
                            context = context,
                            notificationId = "native_rem_${id}_${triggerAtMs}",
                            title = item.optString("title", "GAULE Reminder"),
                            message = item.optString("message", "Scheduled reminder is due."),
                            rawType = item.optString("type", "hisab_reminder"),
                            relatedModule = item.optString("relatedModule", "reminders"),
                            relatedRecordId = item.optString("relatedRecordId", id),
                            reminderIdForActions = id
                        )
                        if (shown) catchUpCount++
                    }
                } else {
                    expiredSkippedCount++
                }

                // If repeating, advance cleanly to the next future occurrence without firing a storm
                var nextMs = ReminderAlarmReceiver.computeNextRepeatMs(triggerAtMs, repeat)
                var guard = 0
                while (nextMs != null && nextMs <= now + 5_000L && guard < 400) {
                    nextMs = ReminderAlarmReceiver.computeNextRepeatMs(nextMs, repeat)
                    guard++
                }
                if (nextMs != null && nextMs > now) {
                    item.put("triggerAtMs", nextMs)
                    triggerAtMs = nextMs
                    changed = true
                }
            }

            if (triggerAtMs >= now - 60_000L) {
                scheduleReminder(context, item)
                rescheduledCount++
            }
            updatedArr.put(item)
        }

        if (changed) {
            NativeNotificationPrefs.saveRemindersJson(context, updatedArr.toString())
        }

        return JSONObject().apply {
            put("rescheduledCount", rescheduledCount)
            put("catchUpCount", catchUpCount)
            put("expiredSkippedCount", expiredSkippedCount)
            put("checkedAt", now)
        }
    }

    fun getNotificationHealthJson(context: Context): String {
        NotificationChannels.ensureChannelsCreated(context)

        val appNotificationsEnabled = runCatching {
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        }.getOrDefault(false)

        val postNotificationsGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        val notificationPermissionStatus =
            if (appNotificationsEnabled && postNotificationsGranted) "granted" else "denied"

        val channelsJson = JSONArray()
        var channelsEnabledStatus = "not_applicable"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            val nativeChannels = runCatching { nm?.notificationChannels }.getOrNull().orEmpty()
            if (nativeChannels.isEmpty()) {
                channelsEnabledStatus = if (appNotificationsEnabled) "enabled" else "disabled"
            } else {
                var anyDisabled = false
                for (ch in nativeChannels) {
                    val chEnabled = appNotificationsEnabled && ch.importance != NotificationManager.IMPORTANCE_NONE
                    if (!chEnabled) anyDisabled = true
                    channelsJson.put(
                        JSONObject().apply {
                            put("id", ch.id)
                            put("name", ch.name?.toString() ?: ch.id)
                            put("enabled", chEnabled)
                            put("importance", ch.importance)
                        }
                    )
                }
                channelsEnabledStatus = if (appNotificationsEnabled && !anyDisabled) "enabled" else "disabled"
            }
        } else {
            channelsEnabledStatus = if (appNotificationsEnabled) "enabled" else "disabled"
        }

        val batteryOptimizationStatus = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            when (runCatching { pm?.isIgnoringBatteryOptimizations(context.packageName) }.getOrNull()) {
                true -> "unrestricted"
                false -> "optimized"
                null -> "unknown"
            }
        } else {
            "unknown"
        }

        val exactAlarmStatus = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            when (runCatching { am?.canScheduleExactAlarms() }.getOrNull()) {
                true -> "allowed"
                false -> "not_allowed"
                null -> "not_required"
            }
        } else {
            "not_required"
        }

        val backgroundRestrictionStatus = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val actMgr = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            when (runCatching { actMgr?.isBackgroundRestricted }.getOrNull()) {
                true -> "restricted"
                false -> "not_restricted"
                null -> "unknown"
            }
        } else {
            "unknown"
        }

        val fcmToken = NativeNotificationPrefs.getFcmToken(context)
        val installState = NativeInstallationStore.getStateObj(context)
        val serverStatus = installState.optString("confirmedServerStatus", "pending")
        val firebaseDeviceRegistrationStatus = when {
            fcmToken.isNotBlank() && serverStatus == "registered" -> "registered"
            fcmToken.isBlank() || serverStatus == "error" -> "not_registered"
            else -> "unknown"
        }

        val manufacturerKey = NativeInstallationStore.detectManufacturerKey()

        return JSONObject().apply {
            put("platform", "android")
            put("notificationPermissionStatus", notificationPermissionStatus)
            put("postNotificationsGranted", postNotificationsGranted)
            put("appNotificationsEnabled", appNotificationsEnabled)
            put("channelsEnabledStatus", channelsEnabledStatus)
            put("channels", channelsJson)
            put("batteryOptimizationStatus", batteryOptimizationStatus)
            put("exactAlarmStatus", exactAlarmStatus)
            put("backgroundRestrictionStatus", backgroundRestrictionStatus)
            put("firebaseDeviceRegistrationStatus", firebaseDeviceRegistrationStatus)
            put("fcmTokenPresent", fcmToken.isNotBlank())
            put("serverInstallationRegistered", serverStatus == "registered")
            put("installationId", installState.optString("installationId", ""))
            put("registeredAtServerMs", installState.optLong("registeredAtServerMs", 0L))
            put("lastConfirmedSyncAtMs", installState.optLong("lastConfirmedSyncAtMs", 0L))
            put("manufacturerKey", manufacturerKey)
            put("manufacturerDisplay", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            put("sdkInt", Build.VERSION.SDK_INT)
            put("checkedAt", System.currentTimeMillis())
        }.toString()
    }

    fun openBatteryOptimizationSettings(context: Context): Boolean {
        val candidates = mutableListOf<Intent>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            candidates.add(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
        candidates.add(
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)
            )
        )
        return launchFirstResolvableIntent(context, candidates)
    }

    fun openAppBatteryUsageSettings(context: Context): Boolean {
        val fallback = Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", context.packageName, null)
        )
        return launchFirstResolvableIntent(context, listOf(fallback))
    }

    fun openManufacturerBackgroundSettings(context: Context, manufacturerKey: String): Boolean {
        val key = manufacturerKey.trim().lowercase().ifBlank {
            NativeInstallationStore.detectManufacturerKey()
        }
        val candidates = mutableListOf<Intent>()
        when (key) {
            "xiaomi" -> {
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.miui.securitycenter",
                            "com.miui.permcenter.autostart.AutoStartManagementActivity"
                        )
                    )
                )
            }
            "oppo", "realme" -> {
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.coloros.safecenter",
                            "com.coloros.safecenter.permission.startup.StartupAppListActivity"
                        )
                    )
                )
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.oplus.battery",
                            "com.oplus.powermanager.fuelgaue.PowerConsumptionActivity"
                        )
                    )
                )
            }
            "vivo" -> {
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.iqoo.secure",
                            "com.iqoo.secure.ui.phoneoptimize.BgStartUpManagerActivity"
                        )
                    )
                )
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.vivo.permissionmanager",
                            "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"
                        )
                    )
                )
            }
            "oneplus" -> {
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.oneplus.security",
                            "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"
                        )
                    )
                )
            }
            "samsung" -> {
                candidates.add(
                    Intent().setComponent(
                        ComponentName(
                            "com.samsung.android.lool",
                            "com.samsung.android.sm.battery.ui.BatteryActivity"
                        )
                    )
                )
            }
        }
        // Standard App Info screen is always the safe fallback across all Android versions
        candidates.add(
            Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)
            )
        )
        return launchFirstResolvableIntent(context, candidates)
    }

    private fun launchFirstResolvableIntent(context: Context, intents: List<Intent>): Boolean {
        val pm = context.packageManager
        for (rawIntent in intents) {
            val intent = Intent(rawIntent).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            val resolved = runCatching { intent.resolveActivity(pm) != null }.getOrDefault(false)
            if (resolved) {
                val started = runCatching {
                    context.startActivity(intent)
                    true
                }.getOrDefault(false)
                if (started) return true
            }
        }
        return false
    }

    fun scheduleDailySummary(context: Context, enabled: Boolean, timeHhMm: String) {
        NativeNotificationPrefs.saveDailySummaryConfig(context, enabled, timeHhMm)
        val wm = WorkManager.getInstance(context)
        if (!enabled) {
            wm.cancelUniqueWork(WORK_DAILY_SUMMARY)
            return
        }
        val parts = timeHhMm.trim().split(":")
        val h = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 20
        val m = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
        val now = Calendar.getInstance()
        val target = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, h)
            set(Calendar.MINUTE, m)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            if (timeInMillis <= now.timeInMillis) {
                add(Calendar.DAY_OF_YEAR, 1)
            }
        }
        val delayMs = (target.timeInMillis - now.timeInMillis).coerceAtLeast(60_000L)
        val req = OneTimeWorkRequestBuilder<DailySummaryWorker>()
            .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
            .build()
        wm.enqueueUniqueWork(WORK_DAILY_SUMMARY, ExistingWorkPolicy.REPLACE, req)
    }

    fun clearAllTrayNotifications(context: Context) {
        NotificationManagerCompat.from(context).cancelAll()
    }

    fun intentToPayloadJson(intent: Intent?): String? {
        if (intent == null) return null
        val id = intent.getStringExtra(EXTRA_NOTIF_ID) ?: return null
        val obj = JSONObject().apply {
            put("notificationId", id)
            put("type", intent.getStringExtra(EXTRA_NOTIF_TYPE) ?: "official_announcement")
            put("relatedModule", intent.getStringExtra(EXTRA_NOTIF_MODULE) ?: "notifications")
            put("relatedRecordId", intent.getStringExtra(EXTRA_NOTIF_RECORD_ID) ?: "")
            put("conversationId", intent.getStringExtra(EXTRA_NOTIF_CONVERSATION_ID) ?: "")
            put("title", intent.getStringExtra(EXTRA_NOTIF_TITLE) ?: "")
            put("message", intent.getStringExtra(EXTRA_NOTIF_MESSAGE) ?: "")
        }
        return obj.toString()
    }

    private fun buildReminderPendingIntent(
        context: Context,
        reminderId: String,
        reminderJson: String
    ): PendingIntent {
        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_SHOW_REMINDER
            putExtra(EXTRA_REMINDER_ID, reminderId)
            putExtra(EXTRA_REMINDER_JSON, reminderJson)
        }
        return PendingIntent.getBroadcast(
            context,
            abs(reminderId.hashCode()),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
