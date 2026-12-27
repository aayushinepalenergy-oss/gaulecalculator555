package com.ghaule.calculator.notifications

import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.appcompat.app.AppCompatActivity
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject

class AndroidNotificationsBridge(
    private val activity: AppCompatActivity,
    private val isTrustedOrigin: () -> Boolean,
    private val initialDeepLinkProvider: () -> String?
) {

    @JavascriptInterface
    fun showNotification(
        title: String,
        body: String,
        notificationId: String,
        relatedModule: String
    ): Boolean {
        if (!isTrustedOrigin()) return false
        return NativeNotificationScheduler.showLocalNotification(
            context = activity,
            notificationId = notificationId,
            title = title,
            message = body,
            rawType = if (relatedModule == "support_chat") "admin_support_reply" else "official_announcement",
            relatedModule = relatedModule
        )
    }

    @JavascriptInterface
    fun showRichNotification(jsonPayload: String): Boolean {
        if (!isTrustedOrigin()) return false
        val obj = runCatching { JSONObject(jsonPayload) }.getOrNull() ?: return false
        return NativeNotificationScheduler.showLocalNotification(
            context = activity,
            notificationId = obj.optString("notificationId", "notif_${System.currentTimeMillis()}"),
            title = obj.optString("title", "GAULE Calculator"),
            message = obj.optString("body", ""),
            rawType = obj.optString("type", "official_announcement"),
            relatedModule = obj.optString("relatedModule", "home"),
            relatedRecordId = obj.optString("relatedRecordId", ""),
            conversationId = obj.optString("conversationId", "")
        )
    }

    @JavascriptInterface
    fun scheduleReminderJson(reminderJson: String): Boolean {
        if (!isTrustedOrigin()) return false
        val obj = runCatching { JSONObject(reminderJson) }.getOrNull() ?: return false
        NativeNotificationScheduler.scheduleReminder(activity, obj)
        return true
    }

    @JavascriptInterface
    fun cancelReminder(reminderId: String): Boolean {
        if (!isTrustedOrigin()) return false
        NativeNotificationScheduler.cancelReminder(activity, reminderId)
        return true
    }

    @JavascriptInterface
    fun syncAllRemindersJson(remindersArrayJson: String): Boolean {
        if (!isTrustedOrigin()) return false
        NativeNotificationScheduler.syncAllReminders(activity, remindersArrayJson)
        return true
    }

    @JavascriptInterface
    fun syncSettingsJson(settingsJson: String): Boolean {
        if (!isTrustedOrigin()) return false
        NativeNotificationPrefs.saveSettingsJson(activity, settingsJson)
        return true
    }

    @JavascriptInterface
    fun syncDailySummarySchedule(enabled: Boolean, timeHhMm: String): Boolean {
        if (!isTrustedOrigin()) return false
        NativeNotificationScheduler.scheduleDailySummary(activity, enabled, timeHhMm)
        return true
    }

    @JavascriptInterface
    fun clearTrayNotifications(): Boolean {
        if (!isTrustedOrigin()) return false
        NativeNotificationScheduler.clearAllTrayNotifications(activity)
        return true
    }

    @JavascriptInterface
    fun consumePendingActionsJson(): String {
        if (!isTrustedOrigin()) return "[]"
        return NativeNotificationPrefs.consumePendingActionsJson(activity)
    }

    @JavascriptInterface
    fun getInitialNotificationIntentJson(): String {
        if (!isTrustedOrigin()) return ""
        return initialDeepLinkProvider() ?: ""
    }

    @JavascriptInterface
    fun getFcmToken(): String {
        if (!isTrustedOrigin()) return ""
        runCatching {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    NativeNotificationPrefs.saveFcmToken(activity, token)
                }
            }
        }
        return NativeNotificationPrefs.getFcmToken(activity)
    }

    @JavascriptInterface
    fun subscribeToAnnouncementTopic(): Boolean {
        if (!isTrustedOrigin()) return false
        return runCatching {
            FirebaseMessaging.getInstance().subscribeToTopic("gaule_announcements")
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun openNotificationChannelSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            runCatching {
                val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                        putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                    }
                } else {
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                        data = android.net.Uri.fromParts("package", activity.packageName, null)
                    }
                }.apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                activity.startActivity(intent)
            }
        }
        return true
    }

    @JavascriptInterface
    fun getNotificationHealthJson(): String {
        if (!isTrustedOrigin()) return "{}"
        return NativeNotificationScheduler.getNotificationHealthJson(activity)
    }

    @JavascriptInterface
    fun openBatteryOptimizationSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            NativeNotificationScheduler.openBatteryOptimizationSettings(activity)
        }
        return true
    }

    @JavascriptInterface
    fun openAppBatteryUsageSettings(): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            NativeNotificationScheduler.openAppBatteryUsageSettings(activity)
        }
        return true
    }

    @JavascriptInterface
    fun openManufacturerBackgroundSettings(manufacturerKey: String): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            NativeNotificationScheduler.openManufacturerBackgroundSettings(activity, manufacturerKey)
        }
        return true
    }

    @JavascriptInterface
    fun reconcileRemindersNow(): String {
        if (!isTrustedOrigin()) return "{}"
        return NativeNotificationScheduler.reconcileMissedAndActiveSchedules(activity).toString()
    }
}
