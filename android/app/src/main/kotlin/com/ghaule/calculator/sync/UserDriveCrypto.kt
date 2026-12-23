package com.ghaule.calculator.sync

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/**
 * Hardware-backed Android Keystore encryption manager for user-owned Google Drive sync.
 *
 * Security Guarantees:
 * - Each Firebase UID owns a 256-bit Data Encryption Key (DEK) wrapped by AndroidKeyStore AES-GCM.
 * - Encryption keys are stored strictly locally on user device (or passphrase-wrapped inside the user's own Drive).
 * - Never writes keys, passphrases, or plaintext private records to Firebase.
 * - Wire-compatible with Web `userDriveCrypto.ts` (`v: 2`, `AES-256-GCM`, `PBKDF2-SHA256` 150k, SHA-256 checksum).
 */
class UserDriveCrypto(context: Context) {

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val secureRandom = SecureRandom()

    companion object {
        private const val PREFS_NAME = "gaule_drive_keystore_vault_v2"
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val MASTER_KEY_ALIAS = "gaule_drive_vault_master_v2"
        private const val PBKDF2_ITERATIONS = 150_000
        private const val GCM_TAG_BITS = 128
        private const val GCM_IV_BYTES = 12
        private const val ROOM_PAYLOAD_PREFIX = "ENC_AKV1:"
    }

    private fun getOrCreateMasterKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = ks.getKey(MASTER_KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val baseBuilder = KeyGenParameterSpec.Builder(
            MASTER_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val strongBoxSpec = KeyGenParameterSpec.Builder(
                    MASTER_KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setIsStrongBoxBacked(true)
                    .build()
                generator.init(strongBoxSpec)
                return generator.generateKey()
            } catch (_: StrongBoxUnavailableException) {
                // Fallback safely to TEE/standard AndroidKeyStore on devices without StrongBox
            } catch (_: Throwable) {
                // Fallback safely to TEE/standard AndroidKeyStore
            }
        }

        generator.init(baseBuilder.build())
        return generator.generateKey()
    }

    /**
     * Protects short-lived local secrets (e.g. Drive OAuth token cache for WorkManager)
     * with the hardware-backed Android Keystore master key.
     */
    fun protectWithKeystore(plaintext: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateMasterKey())
        val iv = cipher.iv
        val ciphertext = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        val packed = ByteArray(iv.size + ciphertext.size)
        System.arraycopy(iv, 0, packed, 0, iv.size)
        System.arraycopy(ciphertext, 0, packed, iv.size, ciphertext.size)
        return Base64.encodeToString(packed, Base64.NO_WRAP)
    }

    fun unprotectWithKeystore(encoded: String): String? {
        return try {
            val packed = Base64.decode(encoded, Base64.NO_WRAP)
            if (packed.size <= GCM_IV_BYTES) return null
            val iv = packed.copyOfRange(0, GCM_IV_BYTES)
            val ciphertext = packed.copyOfRange(GCM_IV_BYTES, packed.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateMasterKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            val plain = cipher.doFinal(ciphertext)
            String(plain, StandardCharsets.UTF_8)
        } catch (_: Throwable) {
            null
        }
    }

    fun encryptRoomPayloadIfPossible(plaintextJson: String): String {
        if (plaintextJson.startsWith(ROOM_PAYLOAD_PREFIX)) return plaintextJson
        return runCatching {
            ROOM_PAYLOAD_PREFIX + protectWithKeystore(plaintextJson)
        }.getOrDefault(plaintextJson)
    }

    fun decryptRoomPayloadIfNeeded(storedPayload: String): String {
        if (!storedPayload.startsWith(ROOM_PAYLOAD_PREFIX)) return storedPayload
        val encoded = storedPayload.removePrefix(ROOM_PAYLOAD_PREFIX)
        return unprotectWithKeystore(encoded) ?: storedPayload
    }

    @Synchronized
    fun ensureUserVaultKey(uid: String): ByteArray {
        require(uid.isNotBlank() && !uid.startsWith("guest_")) {
            "Encryption vault requires a signed-in user UID."
        }
        val existing = readStoredDek(uid)
        if (existing != null && existing.size == 32) {
            return existing
        }
        val dek = ByteArray(32)
        secureRandom.nextBytes(dek)
        saveStoredDek(uid, dek)
        return dek
    }

    fun hasVaultKey(uid: String): Boolean = readStoredDek(uid)?.size == 32

    fun hasRecoveryPassphrase(uid: String): Boolean =
        uid.isNotBlank() && !uid.startsWith("guest_") && prefs.getBoolean("has_recovery_$uid", false)

    fun getKeyFingerprint(uid: String): String? {
        val dek = readStoredDek(uid) ?: return null
        return computeSha256Hex(dek).take(16)
    }

    fun getVaultStatusJson(uid: String): String {
        val ready = hasVaultKey(uid)
        return JSONObject().apply {
            put("ready", ready)
            put("fingerprint", if (ready) getKeyFingerprint(uid) ?: JSONObject.NULL else JSONObject.NULL)
            put("hasRecoveryPassphrase", hasRecoveryPassphrase(uid))
        }.toString()
    }

    private fun readStoredDek(uid: String): ByteArray? {
        val wrapped = prefs.getString("dek_wrapped_$uid", null) ?: return null
        val b64 = unprotectWithKeystore(wrapped) ?: return null
        return try {
            Base64.decode(b64, Base64.NO_WRAP)
        } catch (_: Throwable) {
            null
        }
    }

    private fun saveStoredDek(uid: String, dek: ByteArray) {
        require(dek.size == 32) { "Invalid DEK length" }
        val b64 = Base64.encodeToString(dek, Base64.NO_WRAP)
        val wrapped = protectWithKeystore(b64)
        prefs.edit()
            .putString("dek_wrapped_$uid", wrapped)
            .putString("dek_fp_$uid", computeSha256Hex(dek).take(16))
            .apply()
    }

    fun computeSha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    fun computeSha256Hex(text: String): String =
        computeSha256Hex(text.toByteArray(StandardCharsets.UTF_8))

    /**
     * Encrypts a JSON string into a wire-compatible AES-256-GCM envelope.
     */
    fun encryptJsonString(uid: String, plaintextJson: String): String {
        val dek = ensureUserVaultKey(uid)
        val fingerprint = computeSha256Hex(dek).take(16)
        val checksum = computeSha256Hex(plaintextJson)

        val iv = ByteArray(GCM_IV_BYTES)
        secureRandom.nextBytes(iv)

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(dek, "AES"),
            GCMParameterSpec(GCM_TAG_BITS, iv)
        )
        val ciphertext = cipher.doFinal(plaintextJson.toByteArray(StandardCharsets.UTF_8))

        return JSONObject().apply {
            put("v", 2)
            put("alg", "AES-256-GCM")
            put("ownerUid", uid)
            put("keyFingerprint", fingerprint)
            put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("ciphertext", Base64.encodeToString(ciphertext, Base64.NO_WRAP))
            put("checksum", checksum)
            put("encryptedAt", System.currentTimeMillis())
        }.toString()
    }

    /**
     * Decrypts and integrity-verifies an AES-256-GCM envelope for [uid].
     */
    fun decryptJsonString(uid: String, envelopeJson: String): String {
        val env = JSONObject(envelopeJson)
        val alg = env.optString("alg", "")
        val ownerUid = env.optString("ownerUid", "")
        val ivB64 = env.optString("iv", "")
        val cipherB64 = env.optString("ciphertext", "")
        val expectedChecksum = env.optString("checksum", "")

        require(alg == "AES-256-GCM" && ivB64.isNotBlank() && cipherB64.isNotBlank()) {
            "Invalid encrypted Drive envelope."
        }
        if (ownerUid.isNotBlank() && ownerUid != uid) {
            throw SecurityException("UID isolation violation: encrypted Drive record belongs to a different account.")
        }

        val dek = readStoredDek(uid)
            ?: throw IllegalStateException("Encryption key is not unlocked on this device. Unlock using Recovery Passphrase or Recovery Key.")

        val iv = Base64.decode(ivB64, Base64.NO_WRAP)
        val ciphertext = Base64.decode(cipherB64, Base64.NO_WRAP)

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(dek, "AES"),
            GCMParameterSpec(GCM_TAG_BITS, iv)
        )
        val plainBytes = cipher.doFinal(ciphertext)
        val plaintext = String(plainBytes, StandardCharsets.UTF_8)

        if (expectedChecksum.isNotBlank()) {
            val actual = computeSha256Hex(plaintext)
            if (!actual.equals(expectedChecksum, ignoreCase = true)) {
                throw SecurityException("SHA-256 integrity verification failed for decrypted record.")
            }
        }
        return plaintext
    }

    private fun derivePassphraseAesKey(passphrase: String, salt: ByteArray, iterations: Int): SecretKey {
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256)
        val keyBytes = factory.generateSecret(spec).encoded
        return SecretKeySpec(keyBytes, "AES")
    }

    /**
     * Wraps user's 256-bit DEK using PBKDF2-HMAC-SHA256 (150k iterations) for cross-device
     * recovery via Google Drive appDataFolder (never Firebase).
     */
    fun createRecoveryBundle(uid: String, passphrase: String): String {
        val clean = passphrase.trim()
        require(clean.length >= 6) { "Recovery passphrase must be at least 6 characters." }

        val dek = ensureUserVaultKey(uid)
        val fingerprint = computeSha256Hex(dek).take(16)
        val salt = ByteArray(16).also { secureRandom.nextBytes(it) }
        val iv = ByteArray(GCM_IV_BYTES).also { secureRandom.nextBytes(it) }

        val kek = derivePassphraseAesKey(clean, salt, PBKDF2_ITERATIONS)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, kek, GCMParameterSpec(GCM_TAG_BITS, iv))
        val wrappedCipher = cipher.doFinal(dek)

        val bundleJson = JSONObject().apply {
            put("v", 2)
            put("ownerUid", uid)
            put("kdf", "PBKDF2-SHA256")
            put("iterations", PBKDF2_ITERATIONS)
            put("salt", Base64.encodeToString(salt, Base64.NO_WRAP))
            put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("wrappedKeyCiphertext", Base64.encodeToString(wrappedCipher, Base64.NO_WRAP))
            put("keyFingerprint", fingerprint)
            put("createdAt", System.currentTimeMillis())
        }.toString()

        prefs.edit().putBoolean("has_recovery_$uid", true).apply()
        return bundleJson
    }

    fun unlockWithRecoveryBundle(uid: String, passphrase: String, bundleJson: String): String {
        val bundle = JSONObject(bundleJson)
        val ownerUid = bundle.optString("ownerUid", "")
        require(ownerUid == uid) { "Recovery bundle does not match active account UID." }

        val iterations = bundle.optInt("iterations", PBKDF2_ITERATIONS)
        val salt = Base64.decode(bundle.getString("salt"), Base64.NO_WRAP)
        val iv = Base64.decode(bundle.getString("iv"), Base64.NO_WRAP)
        val wrappedCipher = Base64.decode(bundle.getString("wrappedKeyCiphertext"), Base64.NO_WRAP)
        val expectedFp = bundle.optString("keyFingerprint", "")

        val kek = derivePassphraseAesKey(passphrase.trim(), salt, iterations)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, kek, GCMParameterSpec(GCM_TAG_BITS, iv))
        val dek = cipher.doFinal(wrappedCipher)

        val actualFp = computeSha256Hex(dek).take(16)
        if (expectedFp.isNotBlank() && actualFp != expectedFp) {
            throw SecurityException("Recovered encryption key fingerprint mismatch.")
        }

        saveStoredDek(uid, dek)
        prefs.edit().putBoolean("has_recovery_$uid", true).apply()
        return actualFp
    }

    fun exportRecoveryKeyCode(uid: String): String {
        val dek = ensureUserVaultKey(uid)
        val fp = computeSha256Hex(dek).take(16)
        val b64 = Base64.encodeToString(dek, Base64.NO_WRAP)
        return "GHAULE-KEY-V2:$uid:$fp:$b64"
    }

    fun importRecoveryKeyCode(uid: String, code: String): String {
        val parts = code.trim().split(":")
        require(parts.size == 4 && parts[0] == "GHAULE-KEY-V2") {
            "Invalid Recovery Key format."
        }
        val (_, keyUid, expectedFp, dekB64) = parts
        require(keyUid == uid) { "Recovery Key belongs to a different account UID." }

        val dek = Base64.decode(dekB64, Base64.NO_WRAP)
        require(dek.size == 32) { "Invalid 256-bit key length." }

        val actualFp = computeSha256Hex(dek).take(16)
        if (expectedFp.isNotBlank() && actualFp != expectedFp) {
            throw SecurityException("Recovery Key fingerprint verification failed.")
        }

        saveStoredDek(uid, dek)
        return actualFp
    }
}
