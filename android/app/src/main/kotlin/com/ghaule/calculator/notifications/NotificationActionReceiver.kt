package com.ghaule.calculator.notifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject

class NotificationActionReceiver : BroadcastReceiver() {
    companion object {
        const val ACTION_SNOOZE_REMINDER = "com.ghaule.calculator.ACTION_SNOOZE_REMINDER"
        const val ACTION_COMPLETE_REMINDER = "com.ghaule.calculator.ACTION_COMPLETE_REMINDER"
        const val EXTRA_REMINDER_ID = "reminder_id"
        const val EXTRA_NOTIFICATION_INT_ID = "notification_int_id"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val reminderId = intent.getStringExtra(EXTRA_REMINDER_ID) ?: return
        val intId = intent.getIntExtra(EXTRA_NOTIFICATION_INT_ID, -1)
        if (intId >= 0) {
            NotificationManagerCompat.from(context).cancel(intId)
        }

        when (intent.action) {
            ACTION_SNOOZE_REMINDER -> {
                NativeNotificationPrefs.enqueuePendingAction(context, reminderId, "snooze", 60)
                // Reschedule local alarm for +60 minutes immediately
                val stored = NativeNotificationPrefs.getRemindersArray(context)
                for (i in 0 until stored.length()) {
                    val obj = stored.optJSONObject(i) ?: continue
                    if (obj.optString("id") == reminderId) {
                        val copy = JSONObject(obj.toString())
                        copy.put("triggerAtMs", System.currentTimeMillis() + 60L * 60L * 1000L)
                        NativeNotificationScheduler.scheduleReminder(context, copy)
                        break
                    }
                }
            }
            ACTION_COMPLETE_REMINDER -> {
                NativeNotificationPrefs.enqueuePendingAction(context, reminderId, "complete", 0)
                NativeNotificationScheduler.cancelReminder(context, reminderId)
            }
        }
    }
}
