package com.ghaule.calculator.notifications

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

object NativeNotificationPrefs {
    private const val PREFS_NAME = "gaule_native_notifications"
    private const val KEY_SETTINGS_JSON = "settings_json"
    private const val KEY_REMINDERS_JSON = "reminders_json"
    private const val KEY_PENDING_ACTIONS_JSON = "pending_actions_json"
    private const val KEY_FCM_TOKEN = "fcm_token"
    private const val KEY_DAILY_SUMMARY_ENABLED = "daily_summary_enabled"
    private const val KEY_DAILY_SUMMARY_TIME = "daily_summary_time"
    private const val KEY_LAST_POSTED_PREFIX = "last_posted_"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveSettingsJson(context: Context, json: String) {
        prefs(context).edit().putString(KEY_SETTINGS_JSON, json).apply()
    }

    fun getSettingsObj(context: Context): JSONObject {
        val raw = prefs(context).getString(KEY_SETTINGS_JSON, null)
        return if (raw.isNullOrBlank()) JSONObject()
        else runCatching { JSONObject(raw) }.getOrElse { JSONObject() }
    }

    fun isTypeAllowed(context: Context, rawType: String?): Boolean {
        val canonical = NotificationChannels.canonicalizeType(rawType) ?: return false
        val s = getSettingsObj(context)
        if (!s.optBoolean("masterEnabled", true)) return false
        return when (canonical) {
            "admin_support_reply" -> s.optBoolean("adminSupportReplyEnabled", true)
            "support_chat_message" -> s.optBoolean("supportChatMessageEnabled", true)
            "hisab_reminder" -> s.optBoolean("hisabRemindersEnabled", true)
            "payment_due_reminder" -> s.optBoolean("paymentDueRemindersEnabled", true)
            "invoice_reminder" -> s.optBoolean("invoiceRemindersEnabled", true)
            "new_app_update" -> s.optBoolean("newAppUpdateEnabled", true)
            "new_features" -> s.optBoolean("newFeaturesEnabled", true)
            "official_announcement" -> s.optBoolean("officialAnnouncementEnabled", true)
            "admin_important_message" -> s.optBoolean("adminImportantMessageEnabled", true)
            "daily_summary" -> s.optBoolean("dailySummaryEnabled", false)
            else -> false
        }
    }

    fun isSoundEnabled(context: Context): Boolean =
        getSettingsObj(context).optBoolean("soundEnabled", true)

    fun isVibrationEnabled(context: Context): Boolean =
        getSettingsObj(context).optBoolean("vibrationEnabled", true)

    fun isPreviewEnabled(context: Context): Boolean =
        getSettingsObj(context).optBoolean("previewEnabled", true)

    fun isWithinQuietHours(context: Context): Boolean {
        val s = getSettingsObj(context)
        if (!s.optBoolean("quietHoursEnabled", false)) return false
        val start = parseMinutes(s.optString("quietHoursStart", "22:00"))
        val end = parseMinutes(s.optString("quietHoursEnd", "07:00"))
        if (start == end) return false
        val cal = Calendar.getInstance()
        val nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        return if (start < end) {
            nowMin in start until end
        } else {
            nowMin >= start || nowMin < end
        }
    }

    private fun parseMinutes(hhmm: String): Int {
        val parts = hhmm.trim().split(":")
        val h = parts.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 0
        val m = parts.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
        return h * 60 + m
    }

    fun saveRemindersJson(context: Context, jsonArrayStr: String) {
        prefs(context).edit().putString(KEY_REMINDERS_JSON, jsonArrayStr).apply()
    }

    fun getRemindersArray(context: Context): JSONArray {
        val raw = prefs(context).getString(KEY_REMINDERS_JSON, "[]") ?: "[]"
        return runCatching { JSONArray(raw) }.getOrElse { JSONArray() }
    }

    fun enqueuePendingAction(context: Context, reminderId: String, action: String, minutes: Int = 0) {
        val current = runCatching {
            JSONArray(prefs(context).getString(KEY_PENDING_ACTIONS_JSON, "[]") ?: "[]")
        }.getOrElse { JSONArray() }
        val entry = JSONObject().apply {
            put("reminderId", reminderId)
            put("action", action)
            put("minutes", minutes)
            put("timestamp", System.currentTimeMillis())
        }
        current.put(entry)
        prefs(context).edit().putString(KEY_PENDING_ACTIONS_JSON, current.toString()).apply()
    }

    fun consumePendingActionsJson(context: Context): String {
        val p = prefs(context)
        val raw = p.getString(KEY_PENDING_ACTIONS_JSON, "[]") ?: "[]"
        if (raw != "[]") {
            p.edit().putString(KEY_PENDING_ACTIONS_JSON, "[]").apply()
        }
        return raw
    }

    fun saveFcmToken(context: Context, token: String) {
        prefs(context).edit().putString(KEY_FCM_TOKEN, token).apply()
    }

    fun getFcmToken(context: Context): String {
        return prefs(context).getString(KEY_FCM_TOKEN, "") ?: ""
    }

    fun saveDailySummaryConfig(context: Context, enabled: Boolean, timeHhMm: String) {
        prefs(context).edit()
            .putBoolean(KEY_DAILY_SUMMARY_ENABLED, enabled)
            .putString(KEY_DAILY_SUMMARY_TIME, timeHhMm)
            .apply()
    }

    fun isDailySummaryEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_DAILY_SUMMARY_ENABLED, false)

    fun getDailySummaryTime(context: Context): String =
        prefs(context).getString(KEY_DAILY_SUMMARY_TIME, "20:00") ?: "20:00"

    fun shouldPostDeduplicated(context: Context, key: String, windowMs: Long = 120_000L): Boolean {
        val p = prefs(context)
        val now = System.currentTimeMillis()
        val prev = p.getLong("$KEY_LAST_POSTED_PREFIX$key", 0L)
        if (prev > 0L && (now - prev) < windowMs) {
            return false
        }
        p.edit().putLong("$KEY_LAST_POSTED_PREFIX$key", now).apply()
        return true
    }
}
