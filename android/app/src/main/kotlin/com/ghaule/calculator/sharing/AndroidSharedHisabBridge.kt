package com.ghaule.calculator.sharing

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.webkit.JavascriptInterface
import com.ghaule.calculator.sync.GauleOfflineDatabase
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

/**
 * WebView JavascriptInterface ("window.AndroidSharedHisab") providing:
 * - Hardware-backed CSPRNG (`java.security.SecureRandom`) Share ID generation
 * - UID-isolated Android Room persistence for owner shares & offline Share Pending queue
 * - Real Android ConnectivityManager network status verification
 */
class AndroidSharedHisabBridge(
    context: Context,
    private val isTrustedOrigin: () -> Boolean = { true }
) {

    private val appContext = context.applicationContext
    private val dao = GauleOfflineDatabase.getInstance(appContext).sharedHisabDao()
    private val secureRandom = SecureRandom()

    companion object {
        private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        private val SHARE_ID_PATTERN = Regex("^[A-Z]{2,4}(-[A-HJ-NP-Z2-9]{4}){2,4}$")
        private val PREFIX_PATTERN = Regex("^[A-Z]{2,4}$")
    }

    private fun resolveAuthorizedUid(requestedUid: String): String? {
        if (!isTrustedOrigin()) return null
        val clean = requestedUid.trim()
        if (clean.isBlank() || clean.length > 160) return null
        val liveUid = if (FirebaseApp.getApps(appContext).isNotEmpty()) {
            FirebaseAuth.getInstance().currentUser?.uid
        } else null
        // Never allow client-supplied UID spoofing when a real Firebase Auth session is active
        if (!liveUid.isNullOrBlank() && liveUid != clean) {
            return null
        }
        return clean
    }

    @JavascriptInterface
    fun generateSecureShareId(prefix: String): String {
        if (!isTrustedOrigin()) return ""
        val safePrefix = prefix.trim().uppercase().let {
            if (PREFIX_PATTERN.matches(it)) it else "HSB"
        }
        val bytes = ByteArray(12)
        secureRandom.nextBytes(bytes)
        val sb = StringBuilder(12)
        for (i in 0 until 12) {
            sb.append(ALPHABET[bytes[i].toInt() and 31])
        }
        val chars = sb.toString()
        return "$safePrefix-${chars.substring(0, 4)}-${chars.substring(4, 8)}-${chars.substring(8, 12)}"
    }

    @JavascriptInterface
    fun saveOwnerShareJson(uid: String, shareJson: String): Boolean {
        val authorizedUid = resolveAuthorizedUid(uid) ?: return false
        return runCatching {
            val obj = JSONObject(shareJson)
            val shareId = obj.optString("shareId", "").trim().uppercase()
            if (!SHARE_ID_PATTERN.matches(shareId)) return false
            val payloadOwner = obj.optString("ownerUid", "").trim()
            if (payloadOwner != authorizedUid) return false

            val entity = SharedHisabEntity(
                shareId = shareId,
                ownerUid = authorizedUid,
                originalRecordId = obj.optString("originalRecordId", "").take(160),
                moduleType = obj.optString("moduleType", "other_hisab").take(40),
                status = obj.optString("status", "active").take(24),
                syncState = obj.optString("syncState", "share_pending").take(32),
                expiresAt = if (obj.isNull("expiresAtMs")) null else obj.optLong("expiresAtMs", 0L).takeIf { it > 0L },
                payloadJson = shareJson,
                updatedAt = obj.optLong("updatedAtMs", System.currentTimeMillis())
            )
            runBlocking(Dispatchers.IO) {
                dao.upsertShare(entity)
            }
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun getOwnerSharesJson(uid: String): String {
        val authorizedUid = resolveAuthorizedUid(uid) ?: return "[]"
        return runCatching {
            val rows = runBlocking(Dispatchers.IO) {
                dao.getSharesForOwner(authorizedUid)
            }
            val arr = JSONArray()
            for (row in rows) {
                runCatching {
                    arr.put(JSONObject(row.payloadJson))
                }
            }
            arr.toString()
        }.getOrDefault("[]")
    }

    @JavascriptInterface
    fun updateShareStatus(uid: String, shareId: String, status: String, updatedAt: Long): Boolean {
        val authorizedUid = resolveAuthorizedUid(uid) ?: return false
        val cleanId = shareId.trim().uppercase()
        if (!SHARE_ID_PATTERN.matches(cleanId)) return false
        if (status !in setOf("active", "disabled", "revoked")) return false

        return runCatching {
            runBlocking(Dispatchers.IO) {
                val existing = dao.getShareForOwnerById(authorizedUid, cleanId) ?: return@runBlocking
                if (existing.status == "revoked") return@runBlocking
                val updatedPayload = runCatching {
                    JSONObject(existing.payloadJson).apply {
                        put("status", status)
                        put("updatedAtMs", updatedAt)
                    }.toString()
                }.getOrDefault(existing.payloadJson)
                dao.upsertShare(
                    existing.copy(
                        status = status,
                        payloadJson = updatedPayload,
                        updatedAt = updatedAt
                    )
                )
            }
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun deleteOwnerShare(uid: String, shareId: String): Boolean {
        val authorizedUid = resolveAuthorizedUid(uid) ?: return false
        val cleanId = shareId.trim().uppercase()
        if (!SHARE_ID_PATTERN.matches(cleanId)) return false
        return runCatching {
            runBlocking(Dispatchers.IO) {
                dao.deleteShare(authorizedUid, cleanId)
            }
            true
        }.getOrDefault(false)
    }

    @JavascriptInterface
    fun isNetworkConnected(): Boolean {
        return runCatching {
            val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return@runCatching false
            val active = cm.activeNetwork ?: return@runCatching false
            val caps = cm.getNetworkCapabilities(active) ?: return@runCatching false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
        }.getOrDefault(false)
    }
}
