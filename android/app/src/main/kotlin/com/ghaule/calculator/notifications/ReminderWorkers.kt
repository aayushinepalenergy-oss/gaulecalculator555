package com.ghaule.calculator.notifications

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import org.json.JSONObject

class ReminderFallbackWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        val id = inputData.getString(NativeNotificationScheduler.EXTRA_REMINDER_ID) ?: return Result.success()
        val jsonStr = inputData.getString(NativeNotificationScheduler.EXTRA_REMINDER_JSON) ?: return Result.success()
        val item = runCatching { JSONObject(jsonStr) }.getOrNull() ?: return Result.success()

        if (!NativeNotificationPrefs.shouldPostDeduplicated(applicationContext, "rem_$id")) {
            return Result.success()
        }

        NativeNotificationScheduler.showLocalNotification(
            context = applicationContext,
            notificationId = "native_rem_$id",
            title = item.optString("title", "GAULE Reminder"),
            message = item.optString("message", "Scheduled reminder is due."),
            rawType = item.optString("type", "hisab_reminder"),
            relatedModule = item.optString("relatedModule", "reminders"),
            relatedRecordId = item.optString("relatedRecordId", id),
            reminderIdForActions = id
        )

        val repeat = item.optString("repeat", "none")
        val nextTrigger = ReminderAlarmReceiver.computeNextRepeatMs(
            item.optLong("triggerAtMs", System.currentTimeMillis()),
            repeat
        )
        if (nextTrigger != null) {
            item.put("triggerAtMs", nextTrigger)
            NativeNotificationScheduler.scheduleReminder(applicationContext, item)
        }
        return Result.success()
    }
}

class DailySummaryWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        if (!NativeNotificationPrefs.isDailySummaryEnabled(applicationContext)) {
            return Result.success()
        }
        if (NativeNotificationPrefs.isTypeAllowed(applicationContext, "daily_summary")) {
            NativeNotificationScheduler.showLocalNotification(
                context = applicationContext,
                notificationId = "daily_summary_worker_${System.currentTimeMillis() / 86_400_000L}",
                title = "Daily Hisab Summary",
                message = "Tap to view today's transactions, verified pending dues, and active reminders.",
                rawType = "daily_summary",
                relatedModule = "notebook"
            )
        }
        // Reschedule for tomorrow at configured time
        NativeNotificationScheduler.scheduleDailySummary(
            applicationContext,
            enabled = true,
            timeHhMm = NativeNotificationPrefs.getDailySummaryTime(applicationContext)
        )
        return Result.success()
    }
}
