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

    @Query("DELETE FROM sync_checkpoints WHERE owner_uid = :uid")
    suspend fun deleteCheckpointForUid(uid: String)
}
