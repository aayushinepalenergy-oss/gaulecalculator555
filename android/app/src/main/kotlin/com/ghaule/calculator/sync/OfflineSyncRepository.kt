package com.ghaule.calculator.sync

import android.content.Context
import android.util.Base64
import com.ghaule.calculator.error.GauleErrorManager
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import com.google.firebase.storage.FirebaseStorage
import com.google.firebase.storage.StorageMetadata
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject

enum class SyncRunOutcome {
    SYNCED,
    PAUSED_AUTH,
    RETRY
}

data class SyncCountsSummary(
    val uid: String,
    val pending: Int,
    val syncing: Int,
    val synced: Int,
    val failed: Int,
    val total: Int,
    val drivePermissionState: String = DrivePermissionState.AUTHORIZED.jsValue,
    val backupSizeBytes: Long = 0L
) {
    fun toJson(): String {
        return JSONObject().apply {
            put("uid", uid)
            put("pending", pending)
            put("syncing", syncing)
            put("synced", synced)
            put("failed", failed)
            put("total", total)
            put("drivePermissionState", drivePermissionState)
            put("backupSizeBytes", backupSizeBytes)
        }.toString()
    }
}

object SyncEventBus {
    @Volatile
    private var listener: ((uid: String, summaryJson: String) -> Unit)? = null

    fun setListener(cb: ((uid: String, summaryJson: String) -> Unit)?) {
        listener = cb
    }

    fun notify(uid: String, summaryJson: String) {
        runCatching { listener?.invoke(uid, summaryJson) }
    }
}

/**
 * Offline-First Repository coordinating local Android Room persistence (`PENDING_UPLOAD` -> `SYNCED`)
 * with MY Firebase Central Cloud Firestore (`users/{uid}/{module}/{recordId}`) and
 * Firebase Storage (`users/{uid}/attachments/...`).
 *
 * Architecture Guarantees:
 * - Firebase Authentication is the ONLY authentication provider.
 * - Cloud Firestore is the PRIMARY cloud database, strictly isolated per authenticated UID.
 * - Never deletes pending local Room data before confirmed Firestore upload.
 */
class OfflineSyncRepository(context: Context) {

    private val appContext = context.applicationContext
    private val db = GauleOfflineDatabase.getInstance(appContext)
    private val dao = db.syncRecordDao()
    private val jaapDao = db.jaapDao()
    private val crypto = UserDriveCrypto(appContext)

    companion object {
        private val SYNC_MODULES = listOf(
            "recycle_bin",
            "profile",
            "notes",
            "history",
            "calculations",
            "savedRecords",
            "customers",
            "transactions",
            "khata",
            "dairy",
            "milkDiary",
            "milkRecords",
            "byaj",
            "byajLedger",
            "gold_silver",
            "shop",
            "hamroPasal",
            "bank",
            "milkManagement",
            "bankInvestment",
            "income_expense",
            "tractor",
            "ramNaamJaap",
            "sharedHisabIndex",
            "savedSharedHisab",
            "documents",
            "settings",
            "branding",
            "privateProfile"
        )

        fun makeLocalKey(uid: String, module: String, recordId: String): String =
            "$uid:$module:$recordId"

        private fun sanitizePathPart(v: String): String =
            v.ifBlank { "item" }.replace(Regex("[^a-zA-Z0-9._-]"), "_").take(128)
    }

    suspend fun saveRecordOffline(
        uid: String,
        module: String,
        recordId: String,
        collectionPath: String,
        action: RecordAction,
        payloadJson: String,
        updatedAt: Long
    ): SyncRecordEntity? {
        if (uid.isBlank() || recordId.isBlank()) return null
        val isGuestUid = uid.startsWith("guest_")

        return try {
            val localKey = makeLocalKey(uid, module, recordId)
            val existing = dao.getByLocalKey(localKey)
            val now = if (updatedAt > 0L) updatedAt else System.currentTimeMillis()
            val nextVersion = (existing?.version ?: 0) + 1

            val resolvedPath = if (collectionPath.isBlank() || collectionPath.startsWith("drive://")) {
                "users/$uid/$module/$recordId"
            } else {
                collectionPath
            }

            val securedPayload = crypto.encryptRoomPayloadIfPossible(ensureOwnerUidInJson(payloadJson, uid))

            val entity = SyncRecordEntity(
                localKey = localKey,
                ownerUid = uid,
                module = module,
                recordId = recordId,
                collectionPath = resolvedPath,
                action = action,
                payloadJson = securedPayload,
                syncState = if (isGuestUid) SyncState.LOCAL_SAVED else SyncState.PENDING_UPLOAD,
                retryCount = 0,
                lastError = null,
                createdAt = existing?.createdAt ?: now,
                updatedAt = now,
                syncedAt = existing?.syncedAt,
                version = nextVersion,
                deletedTombstone = (action == RecordAction.DELETE)
            )
            dao.upsertRecord(entity)
            entity
        } catch (t: Throwable) {
            GauleErrorManager.recordPrivateDiagnostic(appContext, "room_save_offline", t)
            null
        }
    }

    suspend fun markRecordSyncedFromJs(uid: String, module: String, recordId: String, syncedAt: Long) {
        if (uid.isBlank() || recordId.isBlank()) return
        val localKey = makeLocalKey(uid, module, recordId)
        val existing = dao.getByLocalKey(localKey) ?: return
        dao.markSynced(uid, localKey, syncedAt, existing.payloadJson)
    }

    /**
     * Permanently deletes all local Room sync records, checkpoints, Jaap sessions/summaries,
     * and sync metadata strictly for [uid]. Never touches any other UID.
     */
    suspend fun purgeUserLocalData(uid: String) {
        if (uid.isBlank()) return
        dao.deleteAllForUid(uid)
        dao.deleteCheckpointForUid(uid)
        jaapDao.deleteAllSessionsForUid(uid)
        jaapDao.deleteSummaryForUid(uid)
        val radheUid = "${uid}__radhe_radhe"
        jaapDao.deleteAllSessionsForUid(radheUid)
        jaapDao.deleteSummaryForUid(radheUid)
        appContext.getSharedPreferences("gaule_sync_meta", Context.MODE_PRIVATE)
            .edit()
            .remove("backup_size_$uid")
            .apply()
    }

    suspend fun getStatusSummary(uid: String): SyncCountsSummary {
        if (uid.isBlank() || uid.startsWith("guest_")) {
            return SyncCountsSummary(uid, 0, 0, 0, 0, 0, DrivePermissionState.NEEDS_CONSENT.jsValue, 0L)
        }
        val pending = dao.countByState(uid, SyncState.PENDING_UPLOAD)
        val syncing = dao.countByState(uid, SyncState.SYNCING)
        val synced = dao.countByState(uid, SyncState.SYNCED)
        val failed = dao.countByState(uid, SyncState.FAILED)
        val total = dao.countTotalForUid(uid)
        val cachedSize = appContext.getSharedPreferences("gaule_sync_meta", Context.MODE_PRIVATE)
            .getLong("backup_size_$uid", 0L)
        return SyncCountsSummary(
            uid = uid,
            pending = pending,
            syncing = syncing,
            synced = synced,
            failed = failed,
            total = total,
            drivePermissionState = DrivePermissionState.AUTHORIZED.jsValue,
            backupSizeBytes = cachedSize
        )
    }

    suspend fun getPendingRecordsJson(uid: String): String {
        if (uid.isBlank() || uid.startsWith("guest_")) return "[]"
        val pending = dao.getPendingAndFailedForUid(uid)
        val arr = JSONArray()
        pending.forEach { rec ->
            arr.put(
                JSONObject().apply {
                    put("localKey", rec.localKey)
                    put("ownerUid", rec.ownerUid)
                    put("module", rec.module)
                    put("recordId", rec.recordId)
                    put("collectionPath", rec.collectionPath)
                    put("action", rec.action.name)
                    put("syncState", rec.syncState.name)
                    put("retryCount", rec.retryCount)
                    put("lastError", rec.lastError ?: JSONObject.NULL)
                    put("updatedAt", rec.updatedAt)
                }
            )
        }
        return arr.toString()
    }

    suspend fun getAllRecordsJson(uid: String): String {
        if (uid.isBlank()) return "[]"
        val records = dao.getRecordsForUid(uid)
        val arr = JSONArray()
        records.forEach { rec ->
            arr.put(
                JSONObject().apply {
                    put("localKey", rec.localKey)
                    put("ownerUid", rec.ownerUid)
                    put("module", rec.module)
                    put("recordId", rec.recordId)
                    put("collectionPath", rec.collectionPath)
                    put("action", rec.action.name.lowercase())
                    put("deleted", rec.deletedTombstone || rec.action == RecordAction.DELETE)
                    put("version", rec.version)
                    put("syncState", rec.syncState.name)
                    put("retryCount", rec.retryCount)
                    put("lastError", rec.lastError ?: JSONObject.NULL)
                    put("createdAt", rec.createdAt)
                    put("updatedAt", rec.updatedAt)
                    put("syncedAt", rec.syncedAt ?: JSONObject.NULL)
                    val decryptedPayload = crypto.decryptRoomPayloadIfNeeded(rec.payloadJson)
                    put("payload", parseJsonObjectSafe(decryptedPayload))
                }
            )
        }
        return arr.toString()
    }

    suspend fun syncPendingForCurrentUser(requestedUid: String? = null): Boolean {
        return syncPendingForCurrentUserOutcome(requestedUid) == SyncRunOutcome.SYNCED
    }

    /**
     * Uploads all PENDING_UPLOAD and FAILED records belonging STRICTLY to the currently
     * authenticated Firebase UID directly into Cloud Firestore (`users/{uid}/{module}/{recordId}`),
     * while keeping Room as offline source of truth.
     */
    suspend fun syncPendingForCurrentUserOutcome(requestedUid: String? = null): SyncRunOutcome {
        if (FirebaseApp.getApps(appContext).isEmpty()) return SyncRunOutcome.SYNCED
        val currentUser = FirebaseAuth.getInstance().currentUser ?: return SyncRunOutcome.SYNCED
        val currentUid = currentUser.uid
        if (currentUid.isBlank() || currentUid.startsWith("guest_") || currentUser.isAnonymous) return SyncRunOutcome.SYNCED
        if (!requestedUid.isNullOrBlank() && requestedUid != currentUid) {
            return SyncRunOutcome.SYNCED
        }

        dao.recoverStuckSyncingRecords(currentUid)
        val firestore = GauleFirebaseProvider.getFirestore()
        val storage = FirebaseStorage.getInstance()

        val pendingList = dao.getPendingAndFailedForUid(currentUid)
        if (pendingList.isEmpty()) {
            return pullRemoteChangesForUidOutcome(currentUid)
        }

        var transientFailure = false
        var authPaused = false

        for (batch in pendingList.chunked(3)) {
            val liveUid = FirebaseAuth.getInstance().currentUser?.uid
            if (liveUid != currentUid) {
                transientFailure = true
                break
            }

            val outcomes = coroutineScope {
                batch.map { record ->
                    async {
                        if (record.ownerUid != currentUid || FirebaseAuth.getInstance().currentUser?.uid != currentUid) {
                            return@async SyncRunOutcome.RETRY
                        }
                        try {
                            dao.markSyncing(currentUid, record.localKey)
                            val nowSynced = System.currentTimeMillis()
                            val safeId = sanitizePathPart(record.recordId)
                            val docRef = firestore.collection("users")
                                .document(currentUid)
                                .collection(record.module)
                                .document(safeId)

                            if (record.action == RecordAction.DELETE || record.deletedTombstone) {
                                val decryptedPayload = crypto.decryptRoomPayloadIfNeeded(record.payloadJson)
                                val rawJson = parseJsonObjectSafe(decryptedPayload)
                                val isPermanent = record.module == "recycle_bin" || rawJson.optBoolean("permanentlyDeleted", false)
                                val existingDoc = runCatching { docRef.get().await() }.getOrNull()

                                if (existingDoc != null && existingDoc.exists()) {
                                    val remoteOwner = existingDoc.getString("ownerUid") ?: ""
                                    if (remoteOwner.isNotBlank() && remoteOwner != currentUid) {
                                        throw SecurityException("Account ownership mismatch.")
                                    }
                                    val remoteUpdatedAt = existingDoc.getLong("updatedAt") ?: 0L
                                    val remoteVersion = (existingDoc.getLong("version") ?: 1L).toInt().coerceAtLeast(1)
                                    val remoteIsDelete = (existingDoc.getBoolean("deleted") == true) ||
                                        existingDoc.getString("action").equals("delete", ignoreCase = true)

                                    // If cloud has a strictly newer non-delete edit from another device, preserve newer remote record
                                    if (!isPermanent && !remoteIsDelete &&
                                        (remoteUpdatedAt > record.updatedAt ||
                                            (remoteUpdatedAt == record.updatedAt && remoteVersion > record.version))
                                    ) {
                                        @Suppress("UNCHECKED_CAST")
                                        val remoteData = existingDoc.get("data") as? Map<String, Any?>
                                        val adoptedPayload = if (remoteData != null) mapToJsonObject(remoteData) else JSONObject().apply { put("id", record.recordId) }
                                        adoptedPayload.put("ownerUid", currentUid)
                                        dao.upsertRecord(
                                            record.copy(
                                                action = RecordAction.SET,
                                                payloadJson = crypto.encryptRoomPayloadIfPossible(adoptedPayload.toString()),
                                                syncState = SyncState.SYNCED,
                                                retryCount = 0,
                                                lastError = null,
                                                updatedAt = remoteUpdatedAt,
                                                syncedAt = nowSynced,
                                                version = remoteVersion,
                                                deletedTombstone = false
                                            )
                                        )
                                        return@async SyncRunOutcome.SYNCED
                                    }
                                }

                                if (isPermanent) {
                                    if (existingDoc != null && existingDoc.exists()) {
                                        docRef.delete().await()
                                    }
                                } else {
                                    val tombstoneEnvelope = hashMapOf<String, Any?>(
                                        "id" to safeId,
                                        "ownerUid" to currentUid,
                                        "module" to record.module,
                                        "action" to "delete",
                                        "deleted" to true,
                                        "version" to record.version.coerceAtLeast(1),
                                        "updatedAt" to record.updatedAt,
                                        "syncedAt" to nowSynced,
                                        "data" to hashMapOf<String, Any?>(
                                            "id" to record.recordId,
                                            "ownerUid" to currentUid,
                                            "deleted" to true
                                        )
                                    )
                                    docRef.set(tombstoneEnvelope, SetOptions.merge()).await()
                                }
                                dao.markSynced(currentUid, record.localKey, nowSynced, record.payloadJson)
                            } else {
                                val existingDoc = runCatching { docRef.get().await() }.getOrNull()
                                if (existingDoc != null && existingDoc.exists()) {
                                    val remoteOwner = existingDoc.getString("ownerUid") ?: ""
                                    if (remoteOwner.isNotBlank() && remoteOwner != currentUid) {
                                        throw SecurityException("Account ownership mismatch.")
                                    }
                                    val remoteUpdatedAt = existingDoc.getLong("updatedAt") ?: 0L
                                    val remoteVersion = (existingDoc.getLong("version") ?: 1L).toInt().coerceAtLeast(1)
                                    val remoteIsDelete = (existingDoc.getBoolean("deleted") == true) ||
                                        existingDoc.getString("action").equals("delete", ignoreCase = true)

                                    if (record.module != "recycle_bin" &&
                                        (remoteUpdatedAt > record.updatedAt ||
                                            (remoteUpdatedAt == record.updatedAt && remoteVersion > record.version))
                                    ) {
                                        @Suppress("UNCHECKED_CAST")
                                        val remoteData = existingDoc.get("data") as? Map<String, Any?>
                                        val adoptedPayload = if (remoteData != null) mapToJsonObject(remoteData) else JSONObject().apply { put("id", record.recordId) }
                                        adoptedPayload.put("ownerUid", currentUid)
                                        dao.upsertRecord(
                                            record.copy(
                                                action = if (remoteIsDelete) RecordAction.DELETE else RecordAction.SET,
                                                payloadJson = crypto.encryptRoomPayloadIfPossible(adoptedPayload.toString()),
                                                syncState = SyncState.SYNCED,
                                                retryCount = 0,
                                                lastError = null,
                                                updatedAt = remoteUpdatedAt,
                                                syncedAt = nowSynced,
                                                version = remoteVersion,
                                                deletedTombstone = remoteIsDelete
                                            )
                                        )
                                        return@async SyncRunOutcome.SYNCED
                                    }
                                }

                                val decryptedPayload = crypto.decryptRoomPayloadIfNeeded(record.payloadJson)
                                val rawJson = parseJsonObjectSafe(decryptedPayload)
                                val withStorageUrls = runCatching {
                                    resolveAndUploadStorageAttachments(
                                        storage = storage,
                                        uid = currentUid,
                                        module = record.module,
                                        recordId = record.recordId,
                                        obj = rawJson
                                    )
                                }.getOrDefault(rawJson)

                                // If a large attachment still hasn't uploaded to Storage, wait for retry instead of blowing Firestore 1MB limit
                                val serializedCheck = withStorageUrls.toString()
                                if (serializedCheck.contains("data:image/") && serializedCheck.length > 450_000) {
                                    throw IllegalStateException("Attachment upload pending retry.")
                                }

                                withStorageUrls.put("ownerUid", currentUid)
                                withStorageUrls.put("_syncedAt", nowSynced)

                                val isRecycleBin = record.module == "recycle_bin"
                                val envelope = hashMapOf<String, Any?>(
                                    "id" to safeId,
                                    "ownerUid" to currentUid,
                                    "module" to record.module,
                                    "action" to "set",
                                    "deleted" to false,
                                    "version" to record.version.coerceAtLeast(1),
                                    "updatedAt" to record.updatedAt,
                                    "syncedAt" to nowSynced,
                                    "data" to jsonObjectToMap(withStorageUrls)
                                )
                                if (isRecycleBin) {
                                    envelope["deletionStatus"] = withStorageUrls.optString("deletionStatus", "active")
                                        .ifBlank { "active" }
                                    envelope["deletedAt"] = FieldValue.serverTimestamp()
                                    val expMs = withStorageUrls.optLong("expiresAt", 0L)
                                    if (expMs > 0L) {
                                        envelope["expiresAtMs"] = expMs
                                    }
                                }
                                docRef.set(envelope, SetOptions.merge()).await()
                                dao.markSynced(
                                    currentUid,
                                    record.localKey,
                                    nowSynced,
                                    crypto.encryptRoomPayloadIfPossible(withStorageUrls.toString())
                                )
                            }
                            SyncRunOutcome.SYNCED
                        } catch (t: Throwable) {
                            val classified = GauleErrorManager.classify(t, "firestore_sync_push")
                            GauleErrorManager.recordPrivateDiagnostic(appContext, "firestore_sync_push", t, classified)
                            runCatching {
                                dao.markFailed(currentUid, record.localKey, classified.userMessageHi)
                            }
                            if (classified.isPermanentAuthOrPermission) {
                                SyncRunOutcome.PAUSED_AUTH
                            } else {
                                SyncRunOutcome.RETRY
                            }
                        }
                    }
                }.awaitAll()
            }

            if (outcomes.any { it == SyncRunOutcome.PAUSED_AUTH }) {
                authPaused = true
                break
            }
            if (outcomes.any { it == SyncRunOutcome.RETRY }) {
                transientFailure = true
            }
        }

        if (authPaused) {
            runCatching {
                SyncEventBus.notify(currentUid, getStatusSummary(currentUid).toJson())
            }
            return SyncRunOutcome.PAUSED_AUTH
        }

        runCatching {
            dao.upsertCheckpoint(
                SyncCheckpointEntity(
                    ownerUid = currentUid,
                    lastPullAt = dao.getCheckpoint(currentUid)?.lastPullAt ?: 0L,
                    lastPushAt = System.currentTimeMillis()
                )
            )
        }

        val pullOutcome = pullRemoteChangesForUidOutcome(currentUid)
        runCatching {
            SyncEventBus.notify(currentUid, getStatusSummary(currentUid).toJson())
        }
        return when {
            pullOutcome == SyncRunOutcome.PAUSED_AUTH -> SyncRunOutcome.PAUSED_AUTH
            transientFailure || pullOutcome == SyncRunOutcome.RETRY -> SyncRunOutcome.RETRY
            else -> SyncRunOutcome.SYNCED
        }
    }

    /**
     * Incrementally pulls records belonging ONLY to [uid] from Cloud Firestore
     * (`users/{uid}/{module}`) where `updatedAt > lastPullAt`,
     * merging into Android Room without overwriting newer unsynced local offline edits.
     */
    suspend fun pullRemoteChangesForUidOutcome(uid: String, @Suppress("UNUSED_PARAMETER") expectedEmail: String? = null): SyncRunOutcome {
        if (FirebaseApp.getApps(appContext).isEmpty()) return SyncRunOutcome.SYNCED
        val currentUser = FirebaseAuth.getInstance().currentUser ?: return SyncRunOutcome.SYNCED
        if (currentUser.uid != uid || uid.startsWith("guest_") || currentUser.isAnonymous) return SyncRunOutcome.SYNCED

        return try {
            val firestore = GauleFirebaseProvider.getFirestore()
            val cp = dao.getCheckpoint(uid)
            val lastPullAt = cp?.lastPullAt ?: 0L
            var totalBytesEstimate = 0L

            for (moduleName in SYNC_MODULES) {
                val colRef = firestore.collection("users").document(uid).collection(moduleName)
                val pageSize = 400L
                var lastDoc: DocumentSnapshot? = null
                var usedUnorderedFallback = false
                while (true) {
                    if (FirebaseAuth.getInstance().currentUser?.uid != uid) {
                        return SyncRunOutcome.RETRY
                    }
                    val snap = try {
                        var pageQuery: Query = if (usedUnorderedFallback) {
                            colRef
                        } else if (lastPullAt > 0L) {
                            colRef.whereGreaterThan("updatedAt", lastPullAt).orderBy("updatedAt", Query.Direction.ASCENDING)
                        } else {
                            colRef.orderBy("updatedAt", Query.Direction.ASCENDING)
                        }
                        if (lastDoc != null) {
                            pageQuery = pageQuery.startAfter(lastDoc)
                        }
                        pageQuery.limit(pageSize).get().await()
                    } catch (queryErr: Throwable) {
                        if (!usedUnorderedFallback && lastDoc == null) {
                            usedUnorderedFallback = true
                            colRef.limit(pageSize).get().await()
                        } else {
                            throw queryErr
                        }
                    }
                    if (snap.isEmpty) break

                    for (doc in snap.documents) {
                        val rowOwner = doc.getString("ownerUid") ?: ""
                        if (rowOwner.isNotBlank() && rowOwner != uid) continue

                        val recordId = doc.getString("id") ?: doc.id
                        if (recordId.isBlank()) continue

                        val actionStr = doc.getString("action") ?: "set"
                        val isDelete = actionStr.equals("delete", ignoreCase = true) ||
                            (doc.getBoolean("deleted") == true)
                        val remoteUpdatedAt = doc.getLong("updatedAt") ?: System.currentTimeMillis()
                        if (usedUnorderedFallback && lastPullAt > 0L && remoteUpdatedAt <= lastPullAt) {
                            continue
                        }
                        val remoteVersion = (doc.getLong("version") ?: 1L).toInt().coerceAtLeast(1)

                        val localKey = makeLocalKey(uid, moduleName, recordId)
                        val existing = dao.getByLocalKey(localKey)
                        val localIsNewerOrEqual = existing != null && (
                            existing.updatedAt > remoteUpdatedAt ||
                                (existing.updatedAt == remoteUpdatedAt && existing.version >= remoteVersion)
                            )
                        val hasUnsyncedLocal = existing != null && existing.syncState != SyncState.SYNCED
                        if (hasUnsyncedLocal || localIsNewerOrEqual) {
                            continue
                        }

                        @Suppress("UNCHECKED_CAST")
                        val rawDataMap = doc.get("data") as? Map<String, Any?>
                        val payloadObj = if (rawDataMap != null) {
                            mapToJsonObject(rawDataMap)
                        } else {
                            JSONObject().apply { put("id", recordId) }
                        }
                        payloadObj.put("ownerUid", uid)
                        val payloadStr = payloadObj.toString()
                        totalBytesEstimate += payloadStr.length.toLong()

                        val action = if (isDelete) RecordAction.DELETE else RecordAction.SET
                        val now = System.currentTimeMillis()
                        dao.upsertRecord(
                            SyncRecordEntity(
                                localKey = localKey,
                                ownerUid = uid,
                                module = moduleName,
                                recordId = recordId,
                                collectionPath = "users/$uid/$moduleName/$recordId",
                                action = action,
                                payloadJson = crypto.encryptRoomPayloadIfPossible(payloadStr),
                                syncState = SyncState.SYNCED,
                                retryCount = 0,
                                lastError = null,
                                createdAt = existing?.createdAt ?: remoteUpdatedAt,
                                updatedAt = remoteUpdatedAt,
                                syncedAt = now,
                                version = remoteVersion,
                                deletedTombstone = isDelete
                            )
                        )
                    }

                    if (snap.size() < pageSize.toInt()) break
                    lastDoc = snap.documents.lastOrNull() ?: break
                }
            }

            if (totalBytesEstimate > 0L) {
                appContext.getSharedPreferences("gaule_sync_meta", Context.MODE_PRIVATE)
                    .edit()
                    .putLong("backup_size_$uid", totalBytesEstimate)
                    .apply()
            }

            dao.upsertCheckpoint(
                SyncCheckpointEntity(
                    ownerUid = uid,
                    lastPullAt = System.currentTimeMillis(),
                    lastPushAt = cp?.lastPushAt ?: 0L
                )
            )
            runCatching {
                SyncEventBus.notify(uid, getStatusSummary(uid).toJson())
            }
            SyncRunOutcome.SYNCED
        } catch (t: Throwable) {
            val classified = GauleErrorManager.classify(t, "firestore_sync_pull")
            GauleErrorManager.recordPrivateDiagnostic(appContext, "firestore_sync_pull", t, classified)
            if (classified.isPermanentAuthOrPermission) {
                SyncRunOutcome.PAUSED_AUTH
            } else {
                SyncRunOutcome.RETRY
            }
        }
    }

    private suspend fun resolveAndUploadStorageAttachments(
        storage: FirebaseStorage,
        uid: String,
        module: String,
        recordId: String,
        obj: JSONObject
    ): JSONObject {
        val imageFields = listOf(
            "photoURL",
            "photoUrl",
            "logoUrl",
            "logoDataUrl",
            "billPhoto",
            "customerPhoto",
            "avatarUrl",
            "attachmentDataUri"
        )
        for (field in imageFields) {
            val valStr = obj.optString(field, "")
            if (valStr.startsWith("data:image/") && valStr.contains("base64,")) {
                val downloadUrl = uploadDataUriToFirebaseStorage(
                    storage = storage,
                    uid = uid,
                    module = module,
                    recordId = recordId,
                    field = field,
                    dataUri = valStr
                )
                if (!downloadUrl.isNullOrBlank()) {
                    obj.put(field, downloadUrl)
                }
            }
        }
        val payments = obj.optJSONArray("payments")
        if (payments != null) {
            for (i in 0 until payments.length()) {
                val p = payments.optJSONObject(i) ?: continue
                val billPhoto = p.optString("billPhoto", "")
                if (billPhoto.startsWith("data:image/") && billPhoto.contains("base64,")) {
                    val payId = p.optString("id", "pay_$i")
                    val downloadUrl = uploadDataUriToFirebaseStorage(
                        storage = storage,
                        uid = uid,
                        module = module,
                        recordId = recordId,
                        field = "pay_$payId",
                        dataUri = billPhoto
                    )
                    if (!downloadUrl.isNullOrBlank()) {
                        p.put("billPhoto", downloadUrl)
                    }
                }
            }
        }
        return obj
    }

    private suspend fun uploadDataUriToFirebaseStorage(
        storage: FirebaseStorage,
        uid: String,
        module: String,
        recordId: String,
        field: String,
        dataUri: String
    ): String? {
        return try {
            val header = dataUri.substringBefore(",", "")
            val base64Part = dataUri.substringAfter("base64,", "")
            if (base64Part.isBlank()) return null

            val mimeType = header.substringAfter("data:", "image/jpeg").substringBefore(";").ifBlank { "image/jpeg" }
            val ext = when {
                mimeType.contains("png", ignoreCase = true) -> "png"
                mimeType.contains("webp", ignoreCase = true) -> "webp"
                else -> "jpg"
            }

            val bytes = Base64.decode(base64Part, Base64.DEFAULT)
            val safeMod = sanitizePathPart(module)
            val safeRec = sanitizePathPart(recordId)
            val safeField = sanitizePathPart(field)
            val folder = resolveStorageBucketFolder(module, field)
            val path = "users/$uid/$folder/$safeMod/$safeRec/$safeField.$ext"

            val storageRef = storage.reference.child(path)
            val metadata = StorageMetadata.Builder()
                .setContentType(mimeType)
                .build()
            storageRef.putBytes(bytes, metadata).await()
            storageRef.downloadUrl.await().toString()
        } catch (_: Throwable) {
            null
        }
    }

    private fun resolveStorageBucketFolder(module: String, field: String): String {
        val m = module.lowercase()
        val f = field.lowercase()
        return when {
            m == "profile" || m == "privateprofile" || m == "branding" || f.contains("avatar") || f.contains("logo") || f.contains("photourl") -> "profile"
            f.contains("receipt") || f.contains("bill") || f.contains("pay_") -> "receipts"
            m == "documents" || f.contains("pdf") || f.contains("doc") -> "documents"
            m == "backups" || f.contains("backup") -> "backups"
            else -> "attachments"
        }
    }

    suspend fun exportEncryptedPendingBackupJson(uid: String): String {
        if (uid.isBlank() || uid.startsWith("guest_")) return ""
        val allJson = getAllRecordsJson(uid)
        val rawEnvelope = JSONObject().apply {
            put("ownerUid", uid)
            put("exportedAt", System.currentTimeMillis())
            put("source", "android_room_db")
            put("records", JSONArray(allJson))
        }.toString()
        return crypto.encryptRoomPayloadIfPossible(rawEnvelope)
    }


    private fun ensureOwnerUidInJson(payloadJson: String, uid: String): String {
        return try {
            val obj = JSONObject(payloadJson)
            obj.put("ownerUid", uid)
            obj.toString()
        } catch (_: Throwable) {
            payloadJson
        }
    }

    private fun parseJsonObjectSafe(json: String): JSONObject {
        return try {
            JSONObject(json)
        } catch (_: Throwable) {
            JSONObject().apply { put("value", json) }
        }
    }

    private fun jsonObjectToMap(obj: JSONObject): HashMap<String, Any?> {
        val map = HashMap<String, Any?>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            map[k] = jsonValueToKotlin(obj.opt(k))
        }
        return map
    }

    private fun jsonValueToKotlin(v: Any?): Any? = when (v) {
        null, JSONObject.NULL -> null
        is JSONObject -> jsonObjectToMap(v)
        is JSONArray -> (0 until v.length()).map { idx -> jsonValueToKotlin(v.opt(idx)) }
        else -> v
    }

    private fun mapToJsonObject(map: Map<String, Any?>): JSONObject {
        val obj = JSONObject()
        for ((k, v) in map) {
            obj.put(k, kotlinValueToJson(v))
        }
        return obj
    }

    @Suppress("UNCHECKED_CAST")
    private fun kotlinValueToJson(v: Any?): Any? = when (v) {
        null -> JSONObject.NULL
        is Map<*, *> -> mapToJsonObject(v as Map<String, Any?>)
        is List<*> -> JSONArray().apply { v.forEach { put(kotlinValueToJson(it)) } }
        else -> v
    }
}
