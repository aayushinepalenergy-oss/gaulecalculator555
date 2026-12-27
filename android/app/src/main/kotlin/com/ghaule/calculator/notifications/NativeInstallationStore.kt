package com.ghaule.calculator.notifications

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

object NativeInstallationStore {
    private const val PREFS_NAME = "gaule_installation_prefs"
    private const val KEY_INSTALLATION_ID = "installation_id"
    private const val KEY_LOCAL_CREATED_AT_MS = "local_created_at_ms"
    private const val KEY_PENDING_REG_JSON = "pending_registration_json"
    private const val KEY_REGISTERED_AT_SERVER_MS = "registered_at_server_ms"
    private const val KEY_LAST_CONFIRMED_SYNC_MS = "last_confirmed_sync_at_ms"
    private const val KEY_CONFIRMED_STATUS = "confirmed_server_status"
    private const val KEY_UID = "bound_uid"
    private const val KEY_USER_TYPE = "user_type"
    private const val KEY_LAST_SYNC_ERROR = "last_sync_error"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun getOrCreateInstallationId(context: Context): String {
        val p = prefs(context)
        val existing = p.getString(KEY_INSTALLATION_ID, null)?.trim().orEmpty()
        if (existing.length >= 16) return existing

        // Cryptographic random UUID once per installation (never hardware/IMEI/MAC fingerprint)
        val generated = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        p.edit()
            .putString(KEY_INSTALLATION_ID, generated)
            .putLong(KEY_LOCAL_CREATED_AT_MS, now)
            .putString(KEY_CONFIRMED_STATUS, "pending")
            .apply()
        return generated
    }

    fun getLocalCreatedAtMs(context: Context): Long {
        getOrCreateInstallationId(context)
        return prefs(context).getLong(KEY_LOCAL_CREATED_AT_MS, 0L)
    }

    fun savePendingRegistrationJson(context: Context, json: String) {
        prefs(context).edit()
            .putString(KEY_PENDING_REG_JSON, json)
            .apply()
    }

    fun clearPendingRegistration(context: Context) {
        prefs(context).edit().remove(KEY_PENDING_REG_JSON).apply()
    }

    fun markServerRegistered(
        context: Context,
        registeredAtMs: Long,
        confirmedAtMs: Long,
        uid: String,
        userType: String
    ) {
        val p = prefs(context)
        val existingRegisteredAt = p.getLong(KEY_REGISTERED_AT_SERVER_MS, 0L)
        // Preserve the earliest authoritative server registration timestamp on this installation
        val finalRegisteredAt = when {
            existingRegisteredAt > 0L -> existingRegisteredAt
            registeredAtMs > 0L -> registeredAtMs
            else -> System.currentTimeMillis()
        }
        p.edit()
            .putLong(KEY_REGISTERED_AT_SERVER_MS, finalRegisteredAt)
            .putLong(KEY_LAST_CONFIRMED_SYNC_MS, if (confirmedAtMs > 0L) confirmedAtMs else System.currentTimeMillis())
            .putString(KEY_CONFIRMED_STATUS, "registered")
            .putString(KEY_UID, uid)
            .putString(KEY_USER_TYPE, if (userType == "google") "google" else "guest")
            .remove(KEY_LAST_SYNC_ERROR)
            .remove(KEY_PENDING_REG_JSON)
            .apply()
    }

    fun markRegistrationError(context: Context, errorMessage: String) {
        val p = prefs(context)
        val prevStatus = p.getString(KEY_CONFIRMED_STATUS, "pending")
        // Do not wipe a previously confirmed registration status just for a transient heartbeat error
        val nextStatus = if (prevStatus == "registered") "registered" else "error"
        p.edit()
            .putString(KEY_CONFIRMED_STATUS, nextStatus)
            .putString(KEY_LAST_SYNC_ERROR, errorMessage.take(300))
            .apply()
    }

    fun getStateObj(context: Context): JSONObject {
        val id = getOrCreateInstallationId(context)
        val p = prefs(context)
        return JSONObject().apply {
            put("installationId", id)
            put("localCreatedAtMs", p.getLong(KEY_LOCAL_CREATED_AT_MS, 0L))
            put("registeredAtServerMs", p.getLong(KEY_REGISTERED_AT_SERVER_MS, 0L))
            put("lastConfirmedSyncAtMs", p.getLong(KEY_LAST_CONFIRMED_SYNC_MS, 0L))
            put("confirmedServerStatus", p.getString(KEY_CONFIRMED_STATUS, "pending") ?: "pending")
            put("uid", p.getString(KEY_UID, "") ?: "")
            put("userType", p.getString(KEY_USER_TYPE, "guest") ?: "guest")
            put("pendingRegistrationJson", p.getString(KEY_PENDING_REG_JSON, "") ?: "")
            put("lastSyncError", p.getString(KEY_LAST_SYNC_ERROR, "") ?: "")
            put("manufacturerKey", detectManufacturerKey())
        }
    }

    fun detectManufacturerKey(): String {
        val raw = "${Build.MANUFACTURER} ${Build.BRAND}".lowercase(Locale.ROOT)
        return when {
            raw.contains("xiaomi") || raw.contains("redmi") || raw.contains("poco") -> "xiaomi"
            raw.contains("realme") -> "realme"
            raw.contains("oppo") -> "oppo"
            raw.contains("vivo") || raw.contains("iqoo") -> "vivo"
            raw.contains("samsung") -> "samsung"
            raw.contains("oneplus") -> "oneplus"
            else -> "other"
        }
    }
}
