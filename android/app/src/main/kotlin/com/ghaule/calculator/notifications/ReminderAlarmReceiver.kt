package com.ghaule.calculator.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject

class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(NativeNotificationScheduler.EXTRA_REMINDER_ID) ?: return
        val jsonStr = intent.getStringExtra(NativeNotificationScheduler.EXTRA_REMINDER_JSON) ?: return
        val item = runCatching { JSONObject(jsonStr) }.getOrNull() ?: return

        if (!NativeNotificationPrefs.shouldPostDeduplicated(context, "rem_$id")) return

        val title = item.optString("title", "GAULE Reminder")
        val message = item.optString("message", "Scheduled reminder is due.")
        val type = item.optString("type", "hisab_reminder")
        val module = item.optString("relatedModule", "reminders")
        val recordId = item.optString("relatedRecordId", id)

        NativeNotificationScheduler.showLocalNotification(
            context = context,
            notificationId = "native_rem_$id",
            title = title,
            message = message,
            rawType = type,
            relatedModule = module,
            relatedRecordId = recordId,
            reminderIdForActions = id
        )

        val repeat = item.optString("repeat", "none")
        val nextTrigger = computeNextRepeatMs(item.optLong("triggerAtMs", System.currentTimeMillis()), repeat)
        if (nextTrigger != null) {
            item.put("triggerAtMs", nextTrigger)
            NativeNotificationScheduler.scheduleReminder(context, item)
        }
    }

    companion object {
        fun computeNextRepeatMs(currentMs: Long, repeat: String): Long? {
            return when (repeat) {
                "daily" -> currentMs + 24L * 60L * 60L * 1000L
                "weekly" -> currentMs + 7L * 24L * 60L * 60L * 1000L
                "monthly" -> currentMs + 30L * 24L * 60L * 60L * 1000L
                "yearly" -> currentMs + 365L * 24L * 60L * 60L * 1000L
                else -> null
            }
        }
    }
}
