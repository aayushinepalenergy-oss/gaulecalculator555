package com.ghaule.calculator.sync

import android.content.Context
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

enum class DrivePermissionState(val jsValue: String) {
    AUTHORIZED("authorized"),
    NEEDS_CONSENT("needs_consent"),
    REVOKED("revoked"),
    EXPIRED("expired")
}

class DriveAuthRevokedException(
    val isRevoked: Boolean,
    message: String
) : Exception(message)

class DriveTransientException(message: String) : Exception(message)

data class DriveFileMeta(
    val id: String,
    val name: String,
    val modifiedTime: String?,
    val sizeBytes: Long = 0L,
    val appProperties: Map<String, String>
)

data class DriveSilentAuthOutcome(
    val authorized: Boolean,
    val accessToken: String? = null,
    val scopes: List<String> = emptyList(),
    val permissionState: DrivePermissionState = DrivePermissionState.NEEDS_CONSENT,
    val pendingAuthResult: AuthorizationResult? = null
)

/**
 * User-owned Google Drive REST v3 + One-Time Play Services AuthorizationClient manager.
 *
 * Architecture Guarantees:
 * - Requests minimum `https://www.googleapis.com/auth/drive.appdata` scope during first Google login.
 * - Requests `https://www.googleapis.com/auth/drive.file` only when optional visible folder export is chosen.
 * - Never calls Google Drive without UID verification (Account A records strictly to Account A Drive).
 * - Encrypts cached short-lived OAuth tokens via AndroidKeyStore ([UserDriveCrypto]).
 * - On HTTP 401/403 token expiration/revocation, pauses sync cleanly and marks permission REVOKED/EXPIRED
 *   so local Room Database records remain intact as PENDING_UPLOAD.
 */
class GoogleDriveSyncClient(context: Context) {

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val crypto = UserDriveCrypto(appContext)
    private val fileIdCache = HashMap<String, String>()

    companion object {
        const val DRIVE_APP_DATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"
        const val DRIVE_VISIBLE_EXPORT_SCOPE = "https://www.googleapis.com/auth/drive.file"
        const val DOCS_SCOPE = "https://www.googleapis.com/auth/documents"
        const val DRIVE_ACTIVITY_SCOPE = "https://www.googleapis.com/auth/drive.activity.readonly"
        private const val PREFS_NAME = "gaule_drive_oauth_keystore_v2"
        private const val DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
        private const val DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
    }

    fun getPermissionState(uid: String): DrivePermissionState {
        if (uid.isBlank() || uid.startsWith("guest_")) return DrivePermissionState.NEEDS_CONSENT
        val raw = prefs.getString("perm_state_$uid", null)
        return when (raw) {
            "AUTHORIZED" -> {
                val expiresAt = prefs.getLong("token_exp_$uid", 0L)
                if (expiresAt > System.currentTimeMillis() + 30_000L && getDecryptedAccessToken(uid) != null) {
                    DrivePermissionState.AUTHORIZED
                } else {
                    DrivePermissionState.EXPIRED
                }
            }
            "REVOKED" -> DrivePermissionState.REVOKED
            "EXPIRED" -> DrivePermissionState.EXPIRED
            else -> DrivePermissionState.NEEDS_CONSENT
        }
    }

    fun hasCompletedInitialConsent(uid: String): Boolean =
        prefs.getBoolean("consent_done_$uid", false)

    fun getBoundEmail(uid: String): String? =
        prefs.getString("drive_email_$uid", null)

    fun getGrantedScopes(uid: String): List<String> {
        val raw = prefs.getString("scopes_$uid", null) ?: return emptyList()
        return raw.split(" ").map { it.trim() }.filter { it.isNotEmpty() }
    }

    fun markPermissionState(uid: String, state: DrivePermissionState) {
        if (uid.isBlank() || uid.startsWith("guest_")) return
        val editor = prefs.edit().putString("perm_state_$uid", state.name)
        if (state != DrivePermissionState.AUTHORIZED) {
            editor.remove("token_enc_$uid")
            editor.remove("token_exp_$uid")
        }
        editor.apply()
    }

    fun saveAuthorizedTokenSession(
        uid: String,
        email: String?,
        accessToken: String,
        grantedScopes: List<String> = listOf(DRIVE_APP_DATA_SCOPE),
        expiresAtMs: Long = System.currentTimeMillis() + 3_300_000L
    ) {
        if (uid.isBlank() || uid.startsWith("guest_") || accessToken.isBlank()) return
        val cleanEmail = email?.trim()?.lowercase()
        val existingScopes = getGrantedScopes(uid)
        val mergedScopes = (existingScopes + grantedScopes).distinct().ifEmpty { listOf(DRIVE_APP_DATA_SCOPE) }

        val encryptedToken = crypto.protectWithKeystore(accessToken)
        val editor = prefs.edit()
            .putString("token_enc_$uid", encryptedToken)
            .putLong("token_exp_$uid", expiresAtMs)
            .putString("perm_state_$uid", DrivePermissionState.AUTHORIZED.name)
            .putBoolean("consent_done_$uid", true)
            .putString("scopes_$uid", mergedScopes.joinToString(" "))
        if (!cleanEmail.isNullOrBlank()) {
            editor.putString("drive_email_$uid", cleanEmail)
        }
        editor.apply()
    }

    fun clearSessionForUid(uid: String) {
        if (uid.isBlank()) return
        prefs.edit()
            .remove("token_enc_$uid")
            .remove("token_exp_$uid")
            .apply()
    }

    private fun getDecryptedAccessToken(uid: String): String? {
        val exp = prefs.getLong("token_exp_$uid", 0L)
        if (exp <= System.currentTimeMillis() + 30_000L) return null
        val enc = prefs.getString("token_enc_$uid", null) ?: return null
        return crypto.unprotectWithKeystore(enc)?.takeIf { it.isNotBlank() }
    }

    fun buildAuthorizationRequest(
        includeVisibleExportScope: Boolean = false
    ): AuthorizationRequest {
        val scopes = mutableListOf(DRIVE_APP_DATA_SCOPE)
        if (includeVisibleExportScope) {
            scopes.add(DRIVE_VISIBLE_EXPORT_SCOPE)
        }
        return buildAuthorizationRequest(scopes)
    }

    fun buildAuthorizationRequest(
        requestedScopes: List<String>
    ): AuthorizationRequest {
        val normalized = (listOf(DRIVE_APP_DATA_SCOPE) + requestedScopes)
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
        return AuthorizationRequest.Builder()
            .setRequestedScopes(normalized.map { Scope(it) })
            .build()
    }

    /**
     * Checks Play Services authorization state cleanly.
     * When user has ALREADY granted Drive scope previously, `!hasResolution()` succeeds silently
     * with a fresh OAuth access token (zero UI popups during normal app usage / WorkManager sync).
     */
    suspend fun attemptAuthorization(
        uid: String,
        email: String?,
        includeVisibleExportScope: Boolean = false
    ): DriveSilentAuthOutcome {
        val scopes = mutableListOf(DRIVE_APP_DATA_SCOPE)
        if (includeVisibleExportScope) {
            scopes.add(DRIVE_VISIBLE_EXPORT_SCOPE)
        }
        return attemptAuthorization(uid = uid, email = email, requestedScopes = scopes)
    }

    suspend fun attemptAuthorization(
        uid: String,
        email: String?,
        requestedScopes: List<String>
    ): DriveSilentAuthOutcome = withContext(Dispatchers.IO) {
        try {
            val normalizedScopes = (listOf(DRIVE_APP_DATA_SCOPE) + requestedScopes)
                .map { it.trim() }
                .filter { it.isNotEmpty() }
                .distinct()
            val req = buildAuthorizationRequest(normalizedScopes)
            val result = Identity.getAuthorizationClient(appContext).authorize(req).await()
            if (!result.hasResolution() && !result.accessToken.isNullOrBlank()) {
                val granted = result.grantedScopes.ifEmpty { normalizedScopes }
                saveAuthorizedTokenSession(
                    uid = uid,
                    email = email ?: getBoundEmail(uid),
                    accessToken = result.accessToken!!,
                    grantedScopes = granted
                )
                return@withContext DriveSilentAuthOutcome(
                    authorized = true,
                    accessToken = result.accessToken,
                    scopes = granted,
                    permissionState = DrivePermissionState.AUTHORIZED
                )
            }
            val nextState = if (hasCompletedInitialConsent(uid)) {
                DrivePermissionState.REVOKED
            } else {
                DrivePermissionState.NEEDS_CONSENT
            }
            markPermissionState(uid, nextState)
            DriveSilentAuthOutcome(
                authorized = false,
                permissionState = nextState,
                pendingAuthResult = result
            )
        } catch (_: Throwable) {
            val state = getPermissionState(uid)
            DriveSilentAuthOutcome(authorized = false, permissionState = state)
        }
    }

    suspend fun getValidAccessToken(uid: String, expectedEmail: String?): String {
        val cached = getDecryptedAccessToken(uid)
        if (!cached.isNullOrBlank()) return cached

        val existingScopes = getGrantedScopes(uid).ifEmpty { listOf(DRIVE_APP_DATA_SCOPE) }
        val silent = attemptAuthorization(uid, expectedEmail, requestedScopes = existingScopes)
        if (silent.authorized && !silent.accessToken.isNullOrBlank()) {
            return silent.accessToken
        }

        val state = getPermissionState(uid)
        throw DriveAuthRevokedException(
            isRevoked = state == DrivePermissionState.REVOKED,
            message = if (state == DrivePermissionState.REVOKED) {
                "Google Drive access was revoked or needs consent. Sync paused safely."
            } else {
                "Google Drive authorization expired or pending one-time consent. Sync paused safely."
            }
        )
    }

    private fun formatIsoUtc(epochMs: Long): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date(epochMs))
    }

    suspend fun listAppDataRecords(
        uid: String,
        expectedEmail: String?,
        modifiedAfterMs: Long = 0L
    ): List<DriveFileMeta> =
        withContext(Dispatchers.IO) {
            val token = getValidAccessToken(uid, expectedEmail)
            val results = mutableListOf<DriveFileMeta>()
            var pageToken: String? = null
            val rawQuery = buildString {
                append("trashed = false and name contains 'ghaule_rec_'")
                if (modifiedAfterMs > 0L) {
                    // 30s overlap window avoids missing boundary writes
                    val safeSince = (modifiedAfterMs - 30_000L).coerceAtLeast(0L)
                    append(" and modifiedTime > '").append(formatIsoUtc(safeSince)).append("'")
                }
            }
            do {
                val query = URLEncoder.encode(rawQuery, "UTF-8")
                val fields = URLEncoder.encode(
                    "nextPageToken,files(id,name,modifiedTime,size,appProperties)",
                    "UTF-8"
                )
                val sb = StringBuilder(
                    "$DRIVE_FILES_URL?spaces=appDataFolder&pageSize=1000&q=$query&fields=$fields"
                )
                if (!pageToken.isNullOrBlank()) {
                    sb.append("&pageToken=").append(URLEncoder.encode(pageToken, "UTF-8"))
                }

                val body = executeAuthorizedRequest(uid, sb.toString(), "GET", token, null, "application/json")
                val json = JSONObject(body)
                val files = json.optJSONArray("files")
                if (files != null) {
                    for (i in 0 until files.length()) {
                        val f = files.optJSONObject(i) ?: continue
                        val id = f.optString("id", "")
                        val name = f.optString("name", "")
                        if (id.isBlank() || name.isBlank()) continue
                        val propsObj = f.optJSONObject("appProperties")
                        val props = mutableMapOf<String, String>()
                        if (propsObj != null) {
                            val keys = propsObj.keys()
                            while (keys.hasNext()) {
                                val k = keys.next()
                                props[k] = propsObj.optString(k, "")
                            }
                        }
                        fileIdCache["$uid:$name"] = id
                        val sizeBytes = f.optString("size", "0").toLongOrNull() ?: 0L
                        results.add(
                            DriveFileMeta(
                                id = id,
                                name = name,
                                modifiedTime = f.optString("modifiedTime", null),
                                sizeBytes = sizeBytes,
                                appProperties = props
                            )
                        )
                    }
                }
                pageToken = json.optString("nextPageToken", "").takeIf { it.isNotBlank() }
            } while (pageToken != null)

            results
        }

    suspend fun inspectAppDataSummary(uid: String, expectedEmail: String?): Pair<Long, Int> =
        withContext(Dispatchers.IO) {
            val token = getValidAccessToken(uid, expectedEmail)
            var totalBytes = 0L
            var fileCount = 0
            var pageToken: String? = null
            do {
                val q = URLEncoder.encode("trashed = false", "UTF-8")
                val fields = URLEncoder.encode("nextPageToken,files(id,size)", "UTF-8")
                val sb = StringBuilder(
                    "$DRIVE_FILES_URL?spaces=appDataFolder&pageSize=1000&q=$q&fields=$fields"
                )
                if (!pageToken.isNullOrBlank()) {
                    sb.append("&pageToken=").append(URLEncoder.encode(pageToken, "UTF-8"))
                }
                val body = executeAuthorizedRequest(uid, sb.toString(), "GET", token, null, "application/json")
                val json = JSONObject(body)
                val files = json.optJSONArray("files")
                if (files != null) {
                    for (i in 0 until files.length()) {
                        val f = files.optJSONObject(i) ?: continue
                        fileCount += 1
                        totalBytes += f.optString("size", "0").toLongOrNull() ?: 0L
                    }
                }
                pageToken = json.optString("nextPageToken", "").takeIf { it.isNotBlank() }
            } while (pageToken != null)
            totalBytes to fileCount
        }

    suspend fun downloadAppDataFileText(uid: String, expectedEmail: String?, fileId: String): String =
        withContext(Dispatchers.IO) {
            val token = getValidAccessToken(uid, expectedEmail)
            executeAuthorizedRequest(
                uid = uid,
                urlStr = "$DRIVE_FILES_URL/$fileId?alt=media",
                method = "GET",
                accessToken = token,
                bodyBytes = null,
                contentType = "application/json"
            )
        }

    suspend fun upsertEncryptedAppDataFile(
        uid: String,
        expectedEmail: String?,
        fileName: String,
        encryptedEnvelopeJson: String,
        appProperties: Map<String, String>
    ): String = withContext(Dispatchers.IO) {
        val token = getValidAccessToken(uid, expectedEmail)
        val cacheKey = "$uid:$fileName"
        var existingId = fileIdCache[cacheKey]
        if (existingId.isNullOrBlank()) {
            existingId = findAppDataFileIdByName(uid, token, fileName)
        }

        val metadata = JSONObject().apply {
            put("name", fileName)
            put("mimeType", "application/json")
            if (existingId == null) {
                put("parents", JSONArray().put("appDataFolder"))
            }
            if (appProperties.isNotEmpty()) {
                val propsJson = JSONObject()
                appProperties.forEach { (k, v) -> propsJson.put(k, v) }
                put("appProperties", propsJson)
            }
        }

        val boundary = "ghaule_drv_${System.currentTimeMillis()}"
        val multipartBody = StringBuilder()
            .append("--").append(boundary).append("\r\n")
            .append("Content-Type: application/json; charset=UTF-8\r\n\r\n")
            .append(metadata.toString()).append("\r\n")
            .append("--").append(boundary).append("\r\n")
            .append("Content-Type: application/json; charset=UTF-8\r\n\r\n")
            .append(encryptedEnvelopeJson).append("\r\n")
            .append("--").append(boundary).append("--")
            .toString()
            .toByteArray(StandardCharsets.UTF_8)

        val targetUrl = if (existingId != null) {
            "$DRIVE_UPLOAD_URL/$existingId?uploadType=multipart&fields=id"
        } else {
            "$DRIVE_UPLOAD_URL?uploadType=multipart&fields=id"
        }
        val method = if (existingId != null) "PATCH" else "POST"

        val respText = executeAuthorizedRequest(
            uid = uid,
            urlStr = targetUrl,
            method = method,
            accessToken = token,
            bodyBytes = multipartBody,
            contentType = "multipart/related; boundary=$boundary"
        )
        val savedId = JSONObject(respText).optString("id", existingId ?: "")
        if (savedId.isNotBlank()) {
            fileIdCache[cacheKey] = savedId
        }
        savedId
    }

    suspend fun deleteAppDataFileByName(uid: String, expectedEmail: String?, fileName: String) =
        withContext(Dispatchers.IO) {
            val token = getValidAccessToken(uid, expectedEmail)
            val cacheKey = "$uid:$fileName"
            val existingId = fileIdCache[cacheKey] ?: findAppDataFileIdByName(uid, token, fileName)
            if (existingId.isNullOrBlank()) return@withContext
            try {
                executeAuthorizedRequest(
                    uid = uid,
                    urlStr = "$DRIVE_FILES_URL/$existingId",
                    method = "DELETE",
                    accessToken = token,
                    bodyBytes = null,
                    contentType = "application/json",
                    allowNotFound = true
                )
            } finally {
                fileIdCache.remove(cacheKey)
            }
        }

    private fun findAppDataFileIdByName(uid: String, token: String, fileName: String): String? {
        val safeQuery = fileName.replace("'", "\\'")
        val q = URLEncoder.encode("name = '$safeQuery' and trashed = false", "UTF-8")
        val url = "$DRIVE_FILES_URL?spaces=appDataFolder&pageSize=5&fields=files(id,name)&q=$q"
        val body = executeAuthorizedRequest(uid, url, "GET", token, null, "application/json")
        val files = JSONObject(body).optJSONArray("files") ?: return null
        if (files.length() == 0) return null
        val id = files.optJSONObject(0)?.optString("id", "")
        if (!id.isNullOrBlank()) {
            fileIdCache["$uid:$fileName"] = id
            return id
        }
        return null
    }

    private fun executeAuthorizedRequest(
        uid: String,
        urlStr: String,
        method: String,
        accessToken: String,
        bodyBytes: ByteArray?,
        contentType: String,
        allowNotFound: Boolean = false
    ): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = if (method == "PATCH") "POST" else method
            if (method == "PATCH") {
                setRequestProperty("X-HTTP-Method-Override", "PATCH")
            }
            connectTimeout = 20_000
            readTimeout = 30_000
            setRequestProperty("Authorization", "Bearer $accessToken")
            setRequestProperty("Content-Type", contentType)
            if (bodyBytes != null) {
                doOutput = true
            }
        }

        try {
            if (bodyBytes != null) {
                conn.outputStream.use { out ->
                    out.write(bodyBytes)
                    out.flush()
                }
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val respText = if (stream != null) {
                BufferedReader(InputStreamReader(stream, StandardCharsets.UTF_8)).use { it.readText() }
            } else {
                ""
            }

            if (code in 200..299 || (allowNotFound && code == 404)) {
                return respText
            }

            val lower = respText.lowercase()
            if (code == 401 || lower.contains("invalid_token") || lower.contains("unauthenticated")) {
                markPermissionState(uid, DrivePermissionState.EXPIRED)
                throw DriveAuthRevokedException(
                    isRevoked = false,
                    message = "Google Drive OAuth token expired (HTTP $code). Cloud sync paused safely."
                )
            }
            if (code == 403 && (
                    lower.contains("insufficient") ||
                        lower.contains("permission") ||
                        lower.contains("invalid_grant") ||
                        lower.contains("revoked") ||
                        lower.contains("scope") ||
                        lower.contains("accessnotconfigured") ||
                        lower.isBlank()
                    )
            ) {
                markPermissionState(uid, DrivePermissionState.REVOKED)
                throw DriveAuthRevokedException(
                    isRevoked = true,
                    message = "Google Drive permission was revoked or denied (HTTP 403). Cloud sync paused safely."
                )
            }

            if (code == 408 || code == 429 || code in 500..504) {
                throw DriveTransientException("Temporary Google Drive server error (HTTP $code)")
            }

            throw IllegalStateException("Google Drive request failed with HTTP $code")
        } finally {
            conn.disconnect()
        }
    }
}
