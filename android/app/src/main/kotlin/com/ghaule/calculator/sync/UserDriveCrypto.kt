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
        require(parts.size >= 4 && (parts[0] == "GHAULE-KEY-V2" || parts[0] == "GHAULE-KEY-V3")) {
            "Invalid Recovery Key format."
        }
        val keyUid = parts[1]
        val expectedFp = parts[2]
        val dekB64 = parts[3]
        val epoch = parts.getOrNull(4)?.toIntOrNull()?.coerceAtLeast(1) ?: 1
        require(keyUid == uid) { "Recovery Key belongs to a different account UID." }

        val dek = Base64.decode(dekB64, Base64.NO_WRAP)
        require(dek.size == 32) { "Invalid 256-bit key length." }

        val actualFp = computeSha256Hex(dek).take(16)
        if (expectedFp.isNotBlank() && actualFp != expectedFp) {
            throw SecurityException("Recovery Key fingerprint verification failed.")
        }

        saveStoredDek(uid, dek)
        saveEpochKey(uid, epoch, dekB64, actualFp)
        return actualFp
    }

    private fun canonicalAadString(pairs: List<Pair<String, Any>>): String {
        val sorted = pairs.sortedBy { it.first }
        val sb = StringBuilder("{")
        sorted.forEachIndexed { idx, (k, v) ->
            if (idx > 0) sb.append(",")
            sb.append(JSONObject.quote(k)).append(":")
            when (v) {
                is Number, is Boolean -> sb.append(v.toString())
                else -> sb.append(JSONObject.quote(v.toString()))
            }
        }
        sb.append("}")
        return sb.toString()
    }

    private fun getActiveEpoch(uid: String): Int =
        prefs.getInt("dek_epoch_$uid", 1).coerceAtLeast(1)

    private fun saveEpochKey(uid: String, epoch: Int, dekB64: String, fp: String) {
        val raw = prefs.getString("dek_ring_$uid", null)
        val obj = runCatching { if (raw != null) JSONObject(unprotectWithKeystore(raw) ?: "{}") else JSONObject() }
            .getOrDefault(JSONObject())
        obj.put(epoch.toString(), JSONObject().apply {
            put("epoch", epoch)
            put("dekBase64", dekB64)
            put("fingerprint", fp)
        })
        prefs.edit()
            .putString("dek_ring_$uid", protectWithKeystore(obj.toString()))
            .putInt("dek_epoch_$uid", maxOf(getActiveEpoch(uid), epoch))
            .apply()
    }

    private fun resolveDekForEpoch(uid: String, requestedEpoch: Int, requestedFp: String): ByteArray? {
        val activeDek = readStoredDek(uid) ?: return null
        val activeFp = computeSha256Hex(activeDek).take(16)
        if (requestedFp.isBlank() || requestedFp == activeFp) {
            return activeDek
        }
        val raw = prefs.getString("dek_ring_$uid", null) ?: return null
        val ringJson = unprotectWithKeystore(raw) ?: return null
        val ringObj = runCatching { JSONObject(ringJson) }.getOrNull() ?: return null
        val byEpoch = ringObj.optJSONObject(requestedEpoch.toString())
        if (byEpoch != null && (requestedFp.isBlank() || byEpoch.optString("fingerprint") == requestedFp)) {
            return runCatching { Base64.decode(byEpoch.getString("dekBase64"), Base64.NO_WRAP) }.getOrNull()
        }
        val keys = ringObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val item = ringObj.optJSONObject(k) ?: continue
            if (item.optString("fingerprint") == requestedFp) {
                return runCatching { Base64.decode(item.getString("dekBase64"), Base64.NO_WRAP) }.getOrNull()
            }
        }
        return null
    }

    fun isE2eeEnvelope(obj: JSONObject?): Boolean {
        if (obj == null) return false
        if (obj.optBoolean("__e2ee", false) && obj.optString("alg") == "AES-256-GCM" && obj.has("iv") && obj.has("ciphertext")) {
            return true
        }
        return obj.optInt("v", 0) == 2 && obj.optString("alg") == "AES-256-GCM" &&
            obj.optString("iv").isNotBlank() && obj.optString("ciphertext").isNotBlank() &&
            obj.optString("ownerUid").isNotBlank()
    }

    /**
     * Encrypts a JSON record payload into a canonical v3 E2EE envelope with AAD binding
     * and ciphertext SHA-256 hash verified before decryption.
     */
    fun encryptRecordEnvelopeV3(
        uid: String,
        module: String,
        recordId: String,
        version: Int,
        payload: JSONObject
    ): JSONObject {
        val dek = ensureUserVaultKey(uid)
        val keyEpoch = getActiveEpoch(uid)
        val keyFp = computeSha256Hex(dek).take(16)
        val safeVersion = version.coerceAtLeast(1)

        val aadCanonical = canonicalAadString(
            listOf(
                "v" to 3,
                "ownerUid" to uid,
                "module" to module,
                "recordId" to recordId,
                "version" to safeVersion,
                "keyEpoch" to keyEpoch,
                "keyFingerprint" to keyFp
            )
        )
        val aadBytes = aadCanonical.toByteArray(StandardCharsets.UTF_8)
        val aadHash = computeSha256Hex(aadBytes)

        val plaintext = payload.toString()
        val plaintextHash = computeSha256Hex(plaintext)
        val iv = ByteArray(GCM_IV_BYTES).also { secureRandom.nextBytes(it) }

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aadBytes)
        val cipherBytes = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        val ciphertextHash = computeSha256Hex(cipherBytes)

        return JSONObject().apply {
            put("__e2ee", true)
            put("v", 3)
            put("alg", "AES-256-GCM")
            put("ownerUid", uid)
            put("module", module)
            put("recordId", recordId)
            put("version", safeVersion)
            put("keyEpoch", keyEpoch)
            put("keyFingerprint", keyFp)
            put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("aadHash", aadHash)
            put("ciphertextHash", ciphertextHash)
            put("plaintextHash", plaintextHash)
            put("ciphertext", Base64.encodeToString(cipherBytes, Base64.NO_WRAP))
            put("encryptedAt", System.currentTimeMillis())
        }
    }

    /**
     * Decrypts a v3 (AAD + pre-decrypt ciphertext hash) or v2 E2EE envelope.
     */
    fun decryptRecordEnvelope(uid: String, envelope: JSONObject): JSONObject {
        if (!envelope.optBoolean("__e2ee", false) && envelope.optInt("v", 0) == 2) {
            return JSONObject(decryptJsonString(uid, envelope.toString()))
        }

        val ownerUid = envelope.optString("ownerUid", "")
        if (ownerUid != uid) {
            throw SecurityException("UID isolation violation: encrypted record belongs to a different account.")
        }
        val ivB64 = envelope.optString("iv", "")
        val cipherB64 = envelope.optString("ciphertext", "")
        val expectedCipherHash = envelope.optString("ciphertextHash", "")
        val expectedAadHash = envelope.optString("aadHash", "")
        require(ivB64.isNotBlank() && cipherB64.isNotBlank() && expectedCipherHash.isNotBlank() && expectedAadHash.isNotBlank()) {
            "Malformed v3 encrypted envelope."
        }

        val cipherBytes = Base64.decode(cipherB64, Base64.NO_WRAP)
        val actualCipherHash = computeSha256Hex(cipherBytes)
        if (!actualCipherHash.equals(expectedCipherHash, ignoreCase = true)) {
            throw SecurityException("E2EE integrity check failed: ciphertext hash mismatch before decryption.")
        }

        val keyEpoch = envelope.optInt("keyEpoch", 1).coerceAtLeast(1)
        val keyFp = envelope.optString("keyFingerprint", "")
        val aadCanonical = canonicalAadString(
            listOf(
                "v" to 3,
                "ownerUid" to ownerUid,
                "module" to envelope.optString("module", ""),
                "recordId" to envelope.optString("recordId", ""),
                "version" to envelope.optInt("version", 1).coerceAtLeast(1),
                "keyEpoch" to keyEpoch,
                "keyFingerprint" to keyFp
            )
        )
        val aadBytes = aadCanonical.toByteArray(StandardCharsets.UTF_8)
        val actualAadHash = computeSha256Hex(aadBytes)
        if (!actualAadHash.equals(expectedAadHash, ignoreCase = true)) {
            throw SecurityException("E2EE metadata integrity failed: AAD hash mismatch.")
        }

        val dek = resolveDekForEpoch(uid, keyEpoch, keyFp)
            ?: throw IllegalStateException("E2EE_KEY_LOCKED: Encryption key not unlocked on this device.")

        val iv = Base64.decode(ivB64, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aadBytes)
        val plainBytes = cipher.doFinal(cipherBytes)
        val plaintext = String(plainBytes, StandardCharsets.UTF_8)

        val expectedPlainHash = envelope.optString("plaintextHash", "")
        if (expectedPlainHash.isNotBlank()) {
            val actualPlainHash = computeSha256Hex(plaintext)
            if (!actualPlainHash.equals(expectedPlainHash, ignoreCase = true)) {
                throw SecurityException("SHA-256 plaintext integrity check failed after decryption.")
            }
        }
        return JSONObject(plaintext)
    }

    /**
     * Encrypts attachment bytes into wire-compatible GENC3\0 packet.
     */
    fun encryptAttachmentBytes(
        uid: String,
        plainBytes: ByteArray,
        storagePath: String,
        mimeType: String
    ): ByteArray {
        val dek = ensureUserVaultKey(uid)
        val keyEpoch = getActiveEpoch(uid)
        val keyFp = computeSha256Hex(dek).take(16)
        val aadCanonical = canonicalAadString(
            listOf(
                "v" to 3,
                "ownerUid" to uid,
                "purpose" to "attachment",
                "storagePath" to storagePath,
                "mimeType" to mimeType,
                "keyEpoch" to keyEpoch,
                "keyFingerprint" to keyFp
            )
        )
        val aadBytes = aadCanonical.toByteArray(StandardCharsets.UTF_8)
        val aadHash = computeSha256Hex(aadBytes)
        val iv = ByteArray(GCM_IV_BYTES).also { secureRandom.nextBytes(it) }

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(dek, "AES"), GCMParameterSpec(GCM_TAG_BITS, iv))
        cipher.updateAAD(aadBytes)
        val cipherBytes = cipher.doFinal(plainBytes)
        val ciphertextHash = computeSha256Hex(cipherBytes)

        val headerBytes = JSONObject().apply {
            put("v", 3)
            put("alg", "AES-256-GCM")
            put("ownerUid", uid)
            put("storagePath", storagePath)
            put("mimeType", mimeType)
            put("keyEpoch", keyEpoch)
            put("keyFingerprint", keyFp)
            put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
            put("aadHash", aadHash)
            put("ciphertextHash", ciphertextHash)
            put("encryptedAt", System.currentTimeMillis())
        }.toString().toByteArray(StandardCharsets.UTF_8)

        val magic = byteArrayOf(0x47, 0x45, 0x4E, 0x43, 0x33, 0x00) // "GENC3\0"
        val out = ByteArray(magic.size + 4 + headerBytes.size + cipherBytes.size)
        System.arraycopy(magic, 0, out, 0, magic.size)
        val len = headerBytes.size
        out[magic.size] = ((len ushr 24) and 0xFF).toByte()
        out[magic.size + 1] = ((len ushr 16) and 0xFF).toByte()
        out[magic.size + 2] = ((len ushr 8) and 0xFF).toByte()
        out[magic.size + 3] = (len and 0xFF).toByte()
        System.arraycopy(headerBytes, 0, out, magic.size + 4, headerBytes.size)
        System.arraycopy(cipherBytes, 0, out, magic.size + 4 + headerBytes.size, cipherBytes.size)
        return out
    }
}

