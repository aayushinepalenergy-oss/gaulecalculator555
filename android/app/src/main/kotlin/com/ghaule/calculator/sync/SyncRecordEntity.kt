package com.ghaule.calculator.sync

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import androidx.room.TypeConverter

enum class SyncState {
    LOCAL_SAVED,
    PENDING_UPLOAD,
    SYNCING,
    SYNCED,
    FAILED
}

enum class RecordAction {
    SET,
    DELETE
}

class SyncTypeConverters {
    @TypeConverter
    fun fromSyncState(state: SyncState): String = state.name

    @TypeConverter
    fun toSyncState(raw: String): SyncState =
        runCatching { SyncState.valueOf(raw) }.getOrDefault(SyncState.PENDING_UPLOAD)

    @TypeConverter
    fun fromRecordAction(action: RecordAction): String = action.name

    @TypeConverter
    fun toRecordAction(raw: String): RecordAction =
        runCatching { RecordAction.valueOf(raw) }.getOrDefault(RecordAction.SET)
}

/**
 * Room Entity storing every module's offline/cloud record partitioned strictly by [ownerUid].
 * Deterministic [localKey] = "$ownerUid:$module:$recordId" prevents duplicates across pulls and restarts.
 */
@Entity(
    tableName = "offline_sync_records",
    indices = [
        Index(value = ["owner_uid", "sync_state"]),
        Index(value = ["owner_uid", "module"]),
        Index(value = ["owner_uid", "updated_at"])
    ]
)
data class SyncRecordEntity(
    @PrimaryKey
    @ColumnInfo(name = "local_key")
    val localKey: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "module")
    val module: String,

    @ColumnInfo(name = "record_id")
    val recordId: String,

    @ColumnInfo(name = "collection_path")
    val collectionPath: String,

    @ColumnInfo(name = "action")
    val action: RecordAction = RecordAction.SET,

    @ColumnInfo(name = "payload_json")
    val payloadJson: String,

    @ColumnInfo(name = "sync_state")
    val syncState: SyncState = SyncState.PENDING_UPLOAD,

    @ColumnInfo(name = "retry_count")
    val retryCount: Int = 0,

    @ColumnInfo(name = "last_error")
    val lastError: String? = null,

    @ColumnInfo(name = "created_at")
    val createdAt: Long,

    @ColumnInfo(name = "updated_at")
    val updatedAt: Long,

    @ColumnInfo(name = "synced_at")
    val syncedAt: Long? = null,

    @ColumnInfo(name = "version", defaultValue = "1")
    val version: Int = 1,

    @ColumnInfo(name = "deleted_tombstone", defaultValue = "0")
    val deletedTombstone: Boolean = false
)

/**
 * Stores per-UID synchronization checkpoint timestamps & active UID pointer across restarts.
 */
@Entity(tableName = "sync_checkpoints")
data class SyncCheckpointEntity(
    @PrimaryKey
    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "last_pull_at")
    val lastPullAt: Long = 0L,

    @ColumnInfo(name = "last_push_at")
    val lastPushAt: Long = 0L
)
