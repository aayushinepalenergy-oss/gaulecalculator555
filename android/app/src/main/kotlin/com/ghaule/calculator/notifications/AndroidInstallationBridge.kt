package com.ghaule.calculator.notifications

import android.webkit.JavascriptInterface
import androidx.appcompat.app.AppCompatActivity

class AndroidInstallationBridge(
    private val activity: AppCompatActivity,
    private val isTrustedOrigin: () -> Boolean
) {

    @JavascriptInterface
    fun getOrCreateInstallationId(): String {
        if (!isTrustedOrigin()) return ""
        return NativeInstallationStore.getOrCreateInstallationId(activity)
    }

    @JavascriptInterface
    fun getInstallationStateJson(): String {
        if (!isTrustedOrigin()) return "{}"
        return NativeInstallationStore.getStateObj(activity).toString()
    }

    @JavascriptInterface
    fun savePendingRegistrationJson(json: String): Boolean {
        if (!isTrustedOrigin()) return false
        NativeInstallationStore.savePendingRegistrationJson(activity, json)
        return true
    }

    @JavascriptInterface
    fun clearPendingRegistration(): Boolean {
        if (!isTrustedOrigin()) return false
        NativeInstallationStore.clearPendingRegistration(activity)
        return true
    }

    @JavascriptInterface
    fun markServerRegistered(
        registeredAtMs: Long,
        confirmedAtMs: Long,
        uid: String,
        userType: String
    ): Boolean {
        if (!isTrustedOrigin()) return false
        NativeInstallationStore.markServerRegistered(
            context = activity,
            registeredAtMs = registeredAtMs,
            confirmedAtMs = confirmedAtMs,
            uid = uid,
            userType = userType
        )
        return true
    }

    @JavascriptInterface
    fun markRegistrationError(errorMessage: String): Boolean {
        if (!isTrustedOrigin()) return false
        NativeInstallationStore.markRegistrationError(activity, errorMessage)
        return true
    }
}
