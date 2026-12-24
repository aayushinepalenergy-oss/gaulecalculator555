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

enum class SyncOperationType {
    CREATE,
    UPDATE,
    SOFT_DELETE,
    RESTORE,
    PERMANENT_DELETE,
    VERSION_RESTORE,
    ACCOUNT_DELETE
}

enum class DeletionStatus {
    ACTIVE,
    RECYCLE_BIN,
    PERMANENTLY_DELETED,
    EXPIRED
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

    @TypeConverter
    fun fromSyncOperationType(op: SyncOperationType): String = op.name

    @TypeConverter
    fun toSyncOperationType(raw: String): SyncOperationType =
        runCatching { SyncOperationType.valueOf(raw) }.getOrDefault(SyncOperationType.UPDATE)

    @TypeConverter
    fun fromDeletionStatus(status: DeletionStatus): String = status.name

    @TypeConverter
    fun toDeletionStatus(raw: String): DeletionStatus =
        runCatching { DeletionStatus.valueOf(raw) }.getOrDefault(DeletionStatus.ACTIVE)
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
    val deletedTombstone: Boolean = false,

    @ColumnInfo(name = "module_name", defaultValue = "")
    val moduleName: String = "",

    @ColumnInfo(name = "sync_status", defaultValue = "Waiting for Internet")
    val syncStatus: String = "Waiting for Internet",

    @ColumnInfo(name = "deletion_status", defaultValue = "active")
    val deletionStatus: String = "active",

    @ColumnInfo(name = "operation_id", defaultValue = "")
    val operationId: String = "",

    @ColumnInfo(name = "deletion_generation", defaultValue = "0")
    val deletionGeneration: Int = 0
)

/**
 * Durable operation queue surviving app restart, phone restart, and network failure.
 */
@Entity(
    tableName = "sync_queue",
    indices = [
        Index(value = ["owner_uid", "status", "created_at"]),
        Index(value = ["owner_uid", "record_id"])
    ]
)
data class SyncQueueEntity(
    @PrimaryKey
    @ColumnInfo(name = "operation_id")
    val operationId: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "record_id")
    val recordId: String,

    @ColumnInfo(name = "module_name")
    val moduleName: String,

    @ColumnInfo(name = "operation_type")
    val operationType: SyncOperationType,

    @ColumnInfo(name = "record_version", defaultValue = "1")
    val recordVersion: Int = 1,

    @ColumnInfo(name = "deletion_generation", defaultValue = "0")
    val deletionGeneration: Int = 0,

    @ColumnInfo(name = "created_at")
    val createdAt: Long,

    @ColumnInfo(name = "retry_count", defaultValue = "0")
    val retryCount: Int = 0,

    @ColumnInfo(name = "status", defaultValue = "PENDING")
    val status: String = "PENDING",

    @ColumnInfo(name = "last_error")
    val lastError: String? = null,

    @ColumnInfo(name = "payload_json", defaultValue = "{}")
    val payloadJson: String = "{}"
)

/**
 * Monotonic permanent deletion tombstones preventing offline or cross-device resurrection.
 */
@Entity(
    tableName = "deletion_tombstones",
    indices = [
        Index(value = ["owner_uid", "record_id"]),
        Index(value = ["owner_uid", "deleted_at"])
    ]
)
data class DeletionTombstoneEntity(
    @PrimaryKey
    @ColumnInfo(name = "tombstone_key")
    val tombstoneKey: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "module_name")
    val moduleName: String,

    @ColumnInfo(name = "record_id")
    val recordId: String,

    @ColumnInfo(name = "operation_id")
    val operationId: String,

    @ColumnInfo(name = "deletion_generation", defaultValue = "0")
    val deletionGeneration: Int = 0,

    @ColumnInfo(name = "deletion_status", defaultValue = "permanently_deleted")
    val deletionStatus: String = "permanently_deleted",

    @ColumnInfo(name = "deleted_at")
    val deletedAt: Long,

    @ColumnInfo(name = "cloud_confirmed", defaultValue = "0")
    val cloudConfirmed: Boolean = false
)

/**
 * Snapshot history per UID and record for Version History and safe rollback.
 */
@Entity(
    tableName = "version_history",
    indices = [
        Index(value = ["owner_uid", "module_name", "record_id"]),
        Index(value = ["owner_uid", "created_at"])
    ]
)
data class VersionHistoryEntity(
    @PrimaryKey
    @ColumnInfo(name = "version_id")
    val versionId: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "module_name")
    val moduleName: String,

    @ColumnInfo(name = "record_id")
    val recordId: String,

    @ColumnInfo(name = "version")
    val version: Int,

    @ColumnInfo(name = "operation_id")
    val operationId: String,

    @ColumnInfo(name = "snapshot_json")
    val snapshotJson: String,

    @ColumnInfo(name = "created_at")
    val createdAt: Long
)

/**
 * Registered device metadata & authorization cache per UID.
 */
@Entity(
    tableName = "devices",
    indices = [Index(value = ["owner_uid", "last_seen_at"])]
)
data class DeviceRegistrationEntity(
    @PrimaryKey
    @ColumnInfo(name = "device_key")
    val deviceKey: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "device_id")
    val deviceId: String,

    @ColumnInfo(name = "platform")
    val platform: String = "android",

    @ColumnInfo(name = "app_version")
    val appVersion: String = "2.5.0",

    @ColumnInfo(name = "authorized", defaultValue = "1")
    val authorized: Boolean = true,

    @ColumnInfo(name = "last_seen_at")
    val lastSeenAt: Long
)

/**
 * Durable offline/online state machine record for Delete All My Data requests.
 */
@Entity(
    tableName = "account_deletion_requests",
    indices = [Index(value = ["owner_uid", "updated_at"])]
)
data class AccountDeletionRequestEntity(
    @PrimaryKey
    @ColumnInfo(name = "request_id")
    val requestId: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "state")
    val state: String,

    @ColumnInfo(name = "deletion_generation", defaultValue = "1")
    val deletionGeneration: Int = 1,

    @ColumnInfo(name = "requested_at")
    val requestedAt: Long,

    @ColumnInfo(name = "updated_at")
    val updatedAt: Long,

    @ColumnInfo(name = "last_error")
    val lastError: String? = null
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
    val lastPushAt: Long = 0L,

    @ColumnInfo(name = "deletion_generation", defaultValue = "0")
    val deletionGeneration: Int = 0
)
