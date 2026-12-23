package com.ghaule.calculator.auth

import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Native Android BiometricPrompt bridge strictly for user App Lock.
 * Contains zero Admin Panel or Super Admin functionality.
 */
class BiometricAppLockManager(
    private val activity: AppCompatActivity,
    private val webView: WebView,
    private val isTrustedOrigin: () -> Boolean = { true }
) {
    @JavascriptInterface
    fun isBiometricAvailable(): Boolean {
        if (!isTrustedOrigin()) return false
        val manager = BiometricManager.from(activity)
        val authenticators = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.BIOMETRIC_WEAK
        } else {
            BiometricManager.Authenticators.BIOMETRIC_WEAK
        }
        return manager.canAuthenticate(authenticators) == BiometricManager.BIOMETRIC_SUCCESS
    }

    @JavascriptInterface
    fun authenticateAppLockWithBiometric(title: String, subtitle: String) {
        if (!isTrustedOrigin()) return
        activity.runOnUiThread {
            val manager = BiometricManager.from(activity)
            val canAuth = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                manager.canAuthenticate(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG or
                        BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                ) == BiometricManager.BIOMETRIC_SUCCESS
            } else {
                isBiometricAvailable()
            }

            if (!canAuth) {
                dispatchAppLockBiometricResult(false, "Biometric hardware not enrolled or unavailable.")
                return@runOnUiThread
            }

            val executor = ContextCompat.getMainExecutor(activity)
            val prompt = BiometricPrompt(
                activity,
                executor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        dispatchAppLockBiometricResult(true, null)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        dispatchAppLockBiometricResult(false, errString.toString())
                    }

                    override fun onAuthenticationFailed() {}
                }
            )

            val builder = BiometricPrompt.PromptInfo.Builder()
                .setTitle(title.ifBlank { "Unlock App" })
                .setSubtitle(subtitle.ifBlank { "Verify fingerprint or device lock" })

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG or
                        BiometricManager.Authenticators.BIOMETRIC_WEAK or
                        BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
            } else {
                builder.setNegativeButtonText("Use PIN")
            }

            prompt.authenticate(builder.build())
        }
    }

    private fun dispatchAppLockBiometricResult(success: Boolean, error: String?) {
        val json = JSONObject().apply {
            put("success", success)
            if (error != null) put("error", error)
        }
        val quoted = JSONObject.quote(json.toString())
        webView.post {
            webView.evaluateJavascript(
                "if (window.onAndroidAppLockBiometricResult) { window.onAndroidAppLockBiometricResult(JSON.parse($quoted)); }",
                null
            )
        }
    }
}
