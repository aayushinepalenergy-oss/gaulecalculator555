package com.ghaule.calculator.error

import android.content.Context
import android.database.sqlite.SQLiteException
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.google.firebase.FirebaseNetworkException
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.auth.FirebaseAuthInvalidCredentialsException
import com.google.firebase.auth.FirebaseAuthInvalidUserException
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

enum class NativeErrorCategory {
    NETWORK_OFFLINE,
    CLOUD_SYNC_FAILED,
    GOOGLE_LOGIN_FAILED,
    SESSION_EXPIRED,
    DATABASE_UNAVAILABLE,
    PDF_GENERATION_FAILED,
    BLUETOOTH_PRINTER_UNAVAILABLE,
    PERMISSION_DENIED,
    CAMERA_FILE_UNAVAILABLE,
    ROOM_STORAGE_ERROR,
    UNKNOWN
}

data class ClassifiedNativeError(
    val category: NativeErrorCategory,
    val userMessageHi: String,
    val userMessageEn: String,
    val retryable: Boolean,
    val isPermanentAuthOrPermission: Boolean
)

/**
 * Centralized Android Native Error Manager for GAULE Calculator:
 * - Never exposes raw exceptions, stack traces, SQLite/Room, or Firebase errors to users.
 * - Classifies retryable vs permanent auth/permission failures so WorkManager never retries endlessly.
 * - Redacts Gmail, phone numbers, tokens, passwords, and private records from all diagnostic entries.
 * - Encrypts diagnostic logs with Android Keystore AES-256-GCM and enforces retention limits
 *   (max 60 records, max 7 days) locally without ever uploading user data.
 */
object GauleErrorManager {

    private const val PREFS_NAME = "gaule_encrypted_diag_logs_v1"
    private const val KEY_LOGS_BLOB = "logs_gcm_v1"
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "gaule_diag_aes_key_v1"
    private const val MAX_LOG_ENTRIES = 60
    private const val MAX_LOG_AGE_MS = 7L * 24L * 60L * 60L * 1000L

    private val EMAIL_REGEX = Regex("""\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b""")
    private val JWT_REGEX = Regex("""\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b""")
    private val BEARER_REGEX = Regex("""Bearer\s+[A-Za-z0-9._~+/=-]{8,}""", RegexOption.IGNORE_CASE)
    private val SECRET_KV_REGEX = Regex(
        """\b(password|passcode|pin|secret|apikey|api_key|access_token|refresh_token|id_token)\s*[:=]\s*[^\s,;}"']+""",
        RegexOption.IGNORE_CASE
    )
    private val PHONE_REGEX = Regex("""(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,4}\)?[\s-]?){2}\d{3,4}\b""")
    private val UID_PATH_REGEX = Regex("""users/[A-Za-z0-9_-]{6,}""")

    @Volatile
    private var globalHandlerInstalled = false

    fun installGlobalHandler(appContext: Context) {
        if (globalHandlerInstalled) return
        globalHandlerInstalled = true
        val ctx = appContext.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching {
                val classified = classify(throwable, "uncaught_${thread.name}")
                recordPrivateDiagnostic(ctx, "uncaught_exception", throwable, classified)
            }
            previous?.uncaughtException(thread, throwable)
        }
    }

    fun isPermanentAuthOrPermission(throwable: Throwable?, httpStatus: Int? = null): Boolean {
        if (httpStatus == 401 || httpStatus == 403) return true
        if (throwable == null) return false
        if (throwable is SecurityException) return true
        if (throwable is FirebaseAuthInvalidCredentialsException || throwable is FirebaseAuthInvalidUserException) {
            return true
        }
        val msg = "${throwable.javaClass.simpleName} ${throwable.message.orEmpty()}".lowercase()
        return msg.contains("permission") ||
            msg.contains("unauthorized") ||
            msg.contains("invalid jwt") ||
            msg.contains("token expired")
    }

    fun classify(
        throwable: Throwable?,
        contextHint: String = "",
        httpStatus: Int? = null
    ): ClassifiedNativeError {
        val ctx = contextHint.lowercase()
        val msg = "${throwable?.javaClass?.simpleName.orEmpty()} ${throwable?.message.orEmpty()}".lowercase()

        val category = when {
            httpStatus == 401 || msg.contains("token expired") || msg.contains("session expired") ->
                NativeErrorCategory.SESSION_EXPIRED

            throwable is SecurityException || msg.contains("permission") || ctx.contains("permission") ->
                NativeErrorCategory.PERMISSION_DENIED

            ctx.contains("bluetooth") || ctx.contains("printer") || msg.contains("bluetooth") || msg.contains("rfcomm") ->
                NativeErrorCategory.BLUETOOTH_PRINTER_UNAVAILABLE

            ctx.contains("pdf") || msg.contains("pdf") ->
                NativeErrorCategory.PDF_GENERATION_FAILED

            ctx.contains("camera") || ctx.contains("file") ->
                NativeErrorCategory.CAMERA_FILE_UNAVAILABLE

            throwable is SQLiteException || ctx.contains("room") || msg.contains("sqlite") || msg.contains("room") ->
                NativeErrorCategory.ROOM_STORAGE_ERROR

            throwable is UnknownHostException ||
                throwable is ConnectException ||
                throwable is SocketTimeoutException ||
                throwable is FirebaseNetworkException ||
                msg.contains("network") ||
                msg.contains("offline") ||
                msg.contains("timeout") ->
                if (ctx.contains("sync")) NativeErrorCategory.CLOUD_SYNC_FAILED else NativeErrorCategory.NETWORK_OFFLINE

            throwable is FirebaseAuthException || ctx.contains("auth") || ctx.contains("login") ->
                NativeErrorCategory.GOOGLE_LOGIN_FAILED

            (httpStatus != null && httpStatus >= 500) || httpStatus == 403 || ctx.contains("firestore") || msg.contains("firestore") ->
                if (ctx.contains("sync")) NativeErrorCategory.CLOUD_SYNC_FAILED else NativeErrorCategory.DATABASE_UNAVAILABLE

            throwable is IOException && ctx.contains("sync") ->
                NativeErrorCategory.CLOUD_SYNC_FAILED

            else -> NativeErrorCategory.UNKNOWN
        }

        val permanent = isPermanentAuthOrPermission(throwable, httpStatus) ||
            category == NativeErrorCategory.SESSION_EXPIRED ||
            category == NativeErrorCategory.PERMISSION_DENIED ||
            category == NativeErrorCategory.GOOGLE_LOGIN_FAILED

        val retryable = !permanent && category in setOf(
            NativeErrorCategory.NETWORK_OFFLINE,
            NativeErrorCategory.CLOUD_SYNC_FAILED,
            NativeErrorCategory.DATABASE_UNAVAILABLE,
            NativeErrorCategory.BLUETOOTH_PRINTER_UNAVAILABLE,
            NativeErrorCategory.PDF_GENERATION_FAILED,
            NativeErrorCategory.ROOM_STORAGE_ERROR
        )

        return ClassifiedNativeError(
            category = category,
            userMessageHi = friendlyMessageHi(category),
            userMessageEn = friendlyMessageEn(category),
            retryable = retryable,
            isPermanentAuthOrPermission = permanent
        )
    }

    fun friendlyMessageHi(category: NativeErrorCategory): String = when (category) {
        NativeErrorCategory.NETWORK_OFFLINE ->
            "इंटरनेट उपलब्ध नहीं है। इंटरनेट आने पर अपने आप सिंक होगा।"
        NativeErrorCategory.CLOUD_SYNC_FAILED ->
            "सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है।"
        NativeErrorCategory.GOOGLE_LOGIN_FAILED ->
            "लॉगिन पूरा नहीं हो पाया। कृपया दोबारा कोशिश करें।"
        NativeErrorCategory.SESSION_EXPIRED ->
            "आपका सेशन समाप्त हो गया है। कृपया दोबारा लॉगिन करें।"
        NativeErrorCategory.DATABASE_UNAVAILABLE ->
            "सेवा अस्थायी रूप से उपलब्ध नहीं है। आपका डेटा सुरक्षित रूप से सेव हो गया है।"
        NativeErrorCategory.PDF_GENERATION_FAILED ->
            "PDF तैयार नहीं हो सकी। कृपया दोबारा कोशिश करें।"
        NativeErrorCategory.BLUETOOTH_PRINTER_UNAVAILABLE ->
            "प्रिंटर से कनेक्शन नहीं हो पाया। Bluetooth और प्रिंटर जांचें।"
        NativeErrorCategory.PERMISSION_DENIED ->
            "इस सुविधा के लिए आवश्यक अनुमति दें।"
        NativeErrorCategory.CAMERA_FILE_UNAVAILABLE ->
            "फ़ाइल या कैमरा खोलने में समस्या आई। कृपया अनुमति जांचें और दोबारा कोशिश करें।"
        NativeErrorCategory.ROOM_STORAGE_ERROR ->
            "फ़ोन स्टोरेज में सेव करने में अस्थायी समस्या आई। कृपया फ़ोन स्टोरेज जांचें और दोबारा कोशिश करें।"
        NativeErrorCategory.UNKNOWN ->
            "अभी यह काम पूरा नहीं हो पाया। कृपया थोड़ी देर बाद दोबारा कोशिश करें।"
    }

    fun friendlyMessageEn(category: NativeErrorCategory): String = when (category) {
        NativeErrorCategory.NETWORK_OFFLINE ->
            "Internet is unavailable. Will sync automatically when internet returns."
        NativeErrorCategory.CLOUD_SYNC_FAILED ->
            "Sync could not be completed. Retrying automatically."
        NativeErrorCategory.GOOGLE_LOGIN_FAILED ->
            "Sign-in could not be completed. Please try again."
        NativeErrorCategory.SESSION_EXPIRED ->
            "Your session has expired. Please sign in again."
        NativeErrorCategory.DATABASE_UNAVAILABLE ->
            "Service is temporarily unavailable. Your records are safely saved."
        NativeErrorCategory.PDF_GENERATION_FAILED ->
            "Could not generate the PDF. Please try again."
        NativeErrorCategory.BLUETOOTH_PRINTER_UNAVAILABLE ->
            "Could not connect to the printer. Please check Bluetooth and the printer."
        NativeErrorCategory.PERMISSION_DENIED ->
            "Please grant the required permission to use this feature."
        NativeErrorCategory.CAMERA_FILE_UNAVAILABLE ->
            "Could not access the camera or file. Please check permissions and try again."
        NativeErrorCategory.ROOM_STORAGE_ERROR ->
            "Temporary storage issue on this phone. Please check free storage and try again."
        NativeErrorCategory.UNKNOWN ->
            "Something went wrong. Please try again in a moment."
    }

    fun redactSensitive(raw: String?): String {
        var text = raw.orEmpty()
        text = JWT_REGEX.replace(text, "[REDACTED_JWT]")
        text = BEARER_REGEX.replace(text, "Bearer [REDACTED_TOKEN]")
        text = SECRET_KV_REGEX.replace(text) { m -> "${m.groupValues[1]}=[REDACTED]" }
        text = EMAIL_REGEX.replace(text, "[REDACTED_EMAIL]")
        text = PHONE_REGEX.replace(text) { m ->
            val digits = m.value.filter { it.isDigit() }
            if (digits.length >= 9) "[REDACTED_PHONE]" else m.value
        }
        text = UID_PATH_REGEX.replace(text, "users/[REDACTED_UID]")
        return text.take(260)
    }

    @Synchronized
    fun recordPrivateDiagnostic(
        context: Context,
        contextTag: String,
        throwable: Throwable?,
        classified: ClassifiedNativeError = classify(throwable, contextTag)
    ) {
        runCatching {
            val now = System.currentTimeMillis()
            val cutoff = now - MAX_LOG_AGE_MS
            val existing = readDecryptedEntries(context)
            val pruned = JSONArray()
            for (i in 0 until existing.length()) {
                val item = existing.optJSONObject(i) ?: continue
                if (item.optLong("ts", 0L) >= cutoff) {
                    pruned.put(item)
                }
            }

            pruned.put(
                JSONObject().apply {
                    put("ts", now)
                    put("category", classified.category.name)
                    put("context", redactSensitive(contextTag).take(64))
                    put("retryable", classified.retryable)
                    put("errorType", throwable?.javaClass?.simpleName ?: "Unknown")
                    put("summary", redactSensitive(throwable?.message ?: classified.category.name))
                }
            )

            // Enforce max retention cap
            val trimmed = JSONArray()
            val startIdx = (pruned.length() - MAX_LOG_ENTRIES).coerceAtLeast(0)
            for (i in startIdx until pruned.length()) {
                trimmed.put(pruned.getJSONObject(i))
            }

            val encrypted = encryptWithKeystore(trimmed.toString()) ?: return
            context.applicationContext
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_LOGS_BLOB, encrypted)
                .apply()
        }
    }

    private fun readDecryptedEntries(context: Context): JSONArray {
        val blob = context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_LOGS_BLOB, null)
            ?: return JSONArray()
        val json = decryptWithKeystore(blob) ?: return JSONArray()
        return runCatching { JSONArray(json) }.getOrDefault(JSONArray())
    }

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }

        val keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGen.init(spec)
        return keyGen.generateKey()
    }

    private fun encryptWithKeystore(plaintext: String): String? {
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            val encrypted = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
            val combined = ByteArray(iv.size + encrypted.size)
            System.arraycopy(iv, 0, combined, 0, iv.size)
            System.arraycopy(encrypted, 0, combined, iv.size, encrypted.size)
            "gcm1:" + Base64.encodeToString(combined, Base64.NO_WRAP)
        }.getOrNull()
    }

    private fun decryptWithKeystore(blob: String): String? {
        if (!blob.startsWith("gcm1:")) return null
        return runCatching {
            val combined = Base64.decode(blob.removePrefix("gcm1:"), Base64.NO_WRAP)
            if (combined.size < 13) return null
            val iv = combined.copyOfRange(0, 12)
            val body = combined.copyOfRange(12, combined.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(body), Charsets.UTF_8)
        }.getOrNull()
    }
}
