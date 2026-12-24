package com.ghaule.calculator.sync

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

@Dao
interface SyncRecordDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertRecord(record: SyncRecordEntity)

    @Query("SELECT * FROM offline_sync_records WHERE local_key = :localKey LIMIT 1")
    suspend fun getByLocalKey(localKey: String): SyncRecordEntity?

    @Query("SELECT * FROM offline_sync_records WHERE owner_uid = :uid ORDER BY updated_at DESC")
    suspend fun getRecordsForUid(uid: String): List<SyncRecordEntity>

    @Query("SELECT * FROM offline_sync_records WHERE owner_uid = :uid AND module = :module ORDER BY updated_at DESC")
    suspend fun getRecordsForModule(uid: String, module: String): List<SyncRecordEntity>

    @Query(
        "SELECT * FROM offline_sync_records " +
            "WHERE owner_uid = :uid AND (sync_state = 'PENDING_UPLOAD' OR sync_state = 'FAILED') " +
            "ORDER BY updated_at ASC"
    )
    suspend fun getPendingAndFailedForUid(uid: String): List<SyncRecordEntity>

    @Query("SELECT DISTINCT owner_uid FROM offline_sync_records WHERE sync_state = 'PENDING_UPLOAD' OR sync_state = 'FAILED'")
    suspend fun getUidsWithPendingRecords(): List<String>

    @Query("UPDATE offline_sync_records SET sync_state = 'PENDING_UPLOAD' WHERE owner_uid = :uid AND sync_state = 'SYNCING'")
    suspend fun recoverStuckSyncingRecords(uid: String): Int

    @Query("UPDATE offline_sync_records SET sync_state = 'SYNCING' WHERE local_key = :localKey AND owner_uid = :uid")
    suspend fun markSyncing(uid: String, localKey: String)

    @Query(
        "UPDATE offline_sync_records " +
            "SET sync_state = 'SYNCED', synced_at = :syncedAt, retry_count = 0, last_error = NULL, payload_json = :payloadJson " +
            "WHERE local_key = :localKey AND owner_uid = :uid"
    )
    suspend fun markSynced(uid: String, localKey: String, syncedAt: Long, payloadJson: String)

    @Query(
        "UPDATE offline_sync_records " +
            "SET sync_state = 'FAILED', retry_count = retry_count + 1, last_error = :error " +
            "WHERE local_key = :localKey AND owner_uid = :uid"
    )
    suspend fun markFailed(uid: String, localKey: String, error: String)

    @Query("SELECT COUNT(*) FROM offline_sync_records WHERE owner_uid = :uid AND sync_state = :state")
    suspend fun countByState(uid: String, state: SyncState): Int

    @Query("SELECT COUNT(*) FROM offline_sync_records WHERE owner_uid = :uid")
    suspend fun countTotalForUid(uid: String): Int

    @Query("SELECT * FROM sync_checkpoints WHERE owner_uid = :uid LIMIT 1")
    suspend fun getCheckpoint(uid: String): SyncCheckpointEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertCheckpoint(checkpoint: SyncCheckpointEntity)

    @Query("DELETE FROM offline_sync_records WHERE owner_uid = :uid")
    suspend fun deleteAllForUid(uid: String)

    @Query("DELETE FROM offline_sync_records WHERE local_key = :localKey AND owner_uid = :uid")
    suspend fun deleteByLocalKey(uid: String, localKey: String)

    @Query("DELETE FROM sync_checkpoints WHERE owner_uid = :uid")
    suspend fun deleteCheckpointForUid(uid: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun enqueueOperation(op: SyncQueueEntity)

    @Query(
        "SELECT * FROM sync_queue WHERE owner_uid = :uid AND status IN ('PENDING', 'FAILED', 'SYNCING') ORDER BY created_at ASC"
    )
    suspend fun getPendingQueueForUid(uid: String): List<SyncQueueEntity>

    @Query("UPDATE sync_queue SET status = :status, last_error = :lastError, retry_count = retry_count + :retryInc WHERE operation_id = :operationId AND owner_uid = :uid")
    suspend fun updateQueueStatus(uid: String, operationId: String, status: String, lastError: String?, retryInc: Int)

    @Query("DELETE FROM sync_queue WHERE operation_id = :operationId AND owner_uid = :uid")
    suspend fun removeQueueOperation(uid: String, operationId: String)

    @Query("DELETE FROM sync_queue WHERE owner_uid = :uid")
    suspend fun deleteQueueForUid(uid: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertTombstone(tombstone: DeletionTombstoneEntity)

    @Query("SELECT * FROM deletion_tombstones WHERE owner_uid = :uid")
    suspend fun getTombstonesForUid(uid: String): List<DeletionTombstoneEntity>

    @Query("SELECT COUNT(*) FROM deletion_tombstones WHERE owner_uid = :uid AND record_id = :recordId")
    suspend fun hasTombstoneForRecord(uid: String, recordId: String): Int

    @Query("DELETE FROM deletion_tombstones WHERE owner_uid = :uid")
    suspend fun deleteTombstonesForUid(uid: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertVersionSnapshot(version: VersionHistoryEntity)

    @Query("DELETE FROM version_history WHERE owner_uid = :uid AND record_id = :recordId")
    suspend fun purgeVersionHistoryForRecord(uid: String, recordId: String)

    @Query("DELETE FROM version_history WHERE owner_uid = :uid")
    suspend fun deleteVersionHistoryForUid(uid: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertDevice(device: DeviceRegistrationEntity)

    @Query("DELETE FROM devices WHERE owner_uid = :uid")
    suspend fun deleteDevicesForUid(uid: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAccountDeletionRequest(req: AccountDeletionRequestEntity)

    @Query("SELECT * FROM account_deletion_requests WHERE owner_uid = :uid ORDER BY updated_at DESC LIMIT 1")
    suspend fun getLatestAccountDeletionRequest(uid: String): AccountDeletionRequestEntity?
}
