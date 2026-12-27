package com.ghaule.calculator.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build

object NotificationChannels {
    const val CHANNEL_SUPPORT_CHAT = "gaule_support_chat"
    const val CHANNEL_HISAB_REMINDERS = "gaule_hisab_reminders"
    const val CHANNEL_PAYMENT_REMINDERS = "gaule_payment_reminders"
    const val CHANNEL_INVOICE_REMINDERS = "gaule_invoice_reminders"
    const val CHANNEL_DAILY_SUMMARY = "gaule_daily_summary"
    const val CHANNEL_APP_UPDATES = "gaule_app_updates"
    const val CHANNEL_ANNOUNCEMENTS = "gaule_announcements"

    fun canonicalizeType(rawType: String?): String? {
        return when (rawType?.trim()) {
            "admin_support_reply", "support_reply", "support_resolved", "support_status" ->
                "admin_support_reply"
            "support_chat_message", "support_message_received", "support_conversation_updated" ->
                "support_chat_message"
            "hisab_reminder" ->
                "hisab_reminder"
            "payment_due_reminder", "payment_reminder", "due_date_reminder", "pending_payment_reminder" ->
                "payment_due_reminder"
            "invoice_reminder" ->
                "invoice_reminder"
            "new_app_update", "new_version", "app_update" ->
                "new_app_update"
            "new_features", "new_feature", "new_calculator" ->
                "new_features"
            "official_announcement", "announcement", "maintenance" ->
                "official_announcement"
            "admin_important_message", "important_notice", "service_info", "account_notice" ->
                "admin_important_message"
            "daily_summary" ->
                "daily_summary"
            else -> null
        }
    }

    fun channelForCanonicalType(canonicalType: String): String {
        return when (canonicalType) {
            "admin_support_reply", "support_chat_message" -> CHANNEL_SUPPORT_CHAT
            "hisab_reminder" -> CHANNEL_HISAB_REMINDERS
            "payment_due_reminder" -> CHANNEL_PAYMENT_REMINDERS
            "invoice_reminder" -> CHANNEL_INVOICE_REMINDERS
            "daily_summary" -> CHANNEL_DAILY_SUMMARY
            "new_app_update", "new_features" -> CHANNEL_APP_UPDATES
            "official_announcement", "admin_important_message" -> CHANNEL_ANNOUNCEMENTS
            else -> CHANNEL_ANNOUNCEMENTS
        }
    }

    fun ensureChannelsCreated(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val defaultSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttr = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val channels = listOf(
            NotificationChannel(
                CHANNEL_SUPPORT_CHAT,
                "Support & Replies",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Admin support replies and support chat messages"
                enableVibration(true)
                setSound(defaultSound, audioAttr)
            },
            NotificationChannel(
                CHANNEL_HISAB_REMINDERS,
                "Hisab Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Scheduled ledger and hisab reminders"
                enableVibration(true)
                setSound(defaultSound, audioAttr)
            },
            NotificationChannel(
                CHANNEL_PAYMENT_REMINDERS,
                "Payment Due Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Pending customer payment due reminders"
                enableVibration(true)
                setSound(defaultSound, audioAttr)
            },
            NotificationChannel(
                CHANNEL_INVOICE_REMINDERS,
                "Invoice Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Due invoice payment reminders"
                enableVibration(true)
                setSound(defaultSound, audioAttr)
            },
            NotificationChannel(
                CHANNEL_DAILY_SUMMARY,
                "Daily Hisab Summary",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Optional daily summary of transactions and pending dues"
            },
            NotificationChannel(
                CHANNEL_APP_UPDATES,
                "App Updates & New Features",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "New GAULE Calculator versions and feature announcements"
            },
            NotificationChannel(
                CHANNEL_ANNOUNCEMENTS,
                "Official Announcements",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Official GAULE Calculator announcements and important notices"
            }
        )

        manager.createNotificationChannels(channels)
    }
}
