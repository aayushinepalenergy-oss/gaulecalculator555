package com.ghaule.calculator.notifications

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED ||
            action == Intent.ACTION_TIMEZONE_CHANGED ||
            action == Intent.ACTION_TIME_CHANGED
        ) {
            NotificationChannels.ensureChannelsCreated(context)
            NativeNotificationScheduler.reconcileMissedAndActiveSchedules(context)
            if (NativeNotificationPrefs.isDailySummaryEnabled(context)) {
                NativeNotificationScheduler.scheduleDailySummary(
                    context,
                    enabled = true,
                    timeHhMm = NativeNotificationPrefs.getDailySummaryTime(context)
                )
            }
        }
    }
}
