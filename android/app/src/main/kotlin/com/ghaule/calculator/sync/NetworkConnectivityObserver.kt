package com.ghaule.calculator.sync

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.webkit.WebView
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import java.lang.ref.WeakReference

/**
 * Observes OS network availability in real time via [ConnectivityManager.NetworkCallback].
 * When internet becomes available:
 * 1. Enqueues [OfflineCloudSyncWorker] with NetworkType.CONNECTED constraints.
 * 2. Notifies the WebView JS [window.onAndroidConnectivityChanged] callback immediately.
 */
class NetworkConnectivityObserver(context: Context) {

    private val appContext = context.applicationContext
    private val connectivityManager =
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    @Volatile
    private var webViewRef: WeakReference<WebView>? = null

    @Volatile
    private var isRegistered = false

    private fun safeCurrentUid(): String? = runCatching {
        if (FirebaseApp.getApps(appContext).isNotEmpty()) FirebaseAuth.getInstance().currentUser?.uid else null
    }.getOrNull()

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            val online = isNetworkAvailable()
            if (online) {
                safeCurrentUid()?.let { uid ->
                    runCatching { OfflineCloudSyncWorker.enqueueImmediateSync(appContext, uid) }
                }
            }
            notifyWebView(online)
        }

        override fun onLost(network: Network) {
            notifyWebView(isNetworkAvailable())
        }

        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            val hasNet = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            notifyWebView(hasNet)
        }
    }

    fun attachWebView(webView: WebView) {
        webViewRef = WeakReference(webView)
        notifyWebView(isNetworkAvailable())
    }

    fun startObserving() {
        if (isRegistered) return
        runCatching {
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            connectivityManager.registerNetworkCallback(req, networkCallback)
            isRegistered = true
        }.onFailure {
            isRegistered = false
        }
    }

    fun isNetworkAvailable(): Boolean {
        return runCatching {
            val active = connectivityManager.activeNetwork ?: return@runCatching false
            val caps = connectivityManager.getNetworkCapabilities(active) ?: return@runCatching false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
        }.getOrDefault(false)
    }

    private fun notifyWebView(isOnline: Boolean) {
        val wv = webViewRef?.get() ?: return
        wv.post {
            wv.evaluateJavascript(
                "if (window.onAndroidConnectivityChanged) { window.onAndroidConnectivityChanged($isOnline); }",
                null
            )
        }
    }
}
