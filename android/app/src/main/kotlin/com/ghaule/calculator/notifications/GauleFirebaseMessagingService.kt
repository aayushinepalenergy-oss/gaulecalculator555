package com.ghaule.calculator.notifications

import android.content.Intent
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class GauleFirebaseMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        NativeNotificationPrefs.saveFcmToken(applicationContext, token)
        sendBroadcast(
            Intent("com.ghaule.calculator.FCM_TOKEN_REFRESHED").apply {
                setPackage(packageName)
                putExtra("token", token)
            }
        )
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        super.onMessageReceived(remoteMessage)
        val data = remoteMessage.data
        val rawType = data["type"] ?: "official_announcement"
        val canonicalType = NotificationChannels.canonicalizeType(rawType) ?: return

        val installState = NativeInstallationStore.getStateObj(applicationContext)
        val registeredAtMs = installState.optLong("registeredAtServerMs", 0L)
        val cutoffMs = data["eligibleInstallationCutoff"]?.toLongOrNull() ?: 0L
        if (cutoffMs > 0L && (registeredAtMs <= 0L || registeredAtMs >= cutoffMs)) {
            return
        }
        val expiresAtMs = data["expiresAt"]?.toLongOrNull() ?: 0L
        if (expiresAtMs > 0L && System.currentTimeMillis() >= expiresAtMs) {
            return
        }
        val targetInstallId = data["targetInstallationId"]?.trim().orEmpty()
        if (targetInstallId.isNotEmpty() && targetInstallId != installState.optString("installationId", "")) {
            return
        }
        val requiredBoundUid = data["boundUid"]?.trim().orEmpty()
        if (requiredBoundUid.isNotEmpty() && requiredBoundUid != installState.optString("uid", "")) {
            return
        }

        val title = remoteMessage.notification?.title
            ?: data["title"]
            ?: "GAULE Calculator"
        val body = remoteMessage.notification?.body
            ?: data["message"]
            ?: data["body"]
            ?: ""
        if (body.isBlank()) return

        val announcementId = data["announcementId"]?.trim().orEmpty()
        val notificationId = data["notificationId"]
            ?: (if (announcementId.isNotEmpty()) "ann_$announcementId" else null)
            ?: remoteMessage.messageId
            ?: "fcm_${System.currentTimeMillis()}"
        val relatedModule = data["relatedModule"] ?: "notifications"
        val relatedRecordId = data["relatedRecordId"] ?: ""
        val conversationId = data["conversationId"] ?: ""

        NativeNotificationScheduler.showLocalNotification(
            context = applicationContext,
            notificationId = notificationId,
            title = title,
            message = body,
            rawType = canonicalType,
            relatedModule = relatedModule,
            relatedRecordId = relatedRecordId,
            conversationId = conversationId
        )

        sendBroadcast(Intent("com.ghaule.calculator.FCM_MESSAGE_RECEIVED"))
    }
}
