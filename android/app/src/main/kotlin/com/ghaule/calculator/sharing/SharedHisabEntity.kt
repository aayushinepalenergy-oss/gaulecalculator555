package com.ghaule.calculator.sharing

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query

@Entity(
    tableName = "shared_hisab_shares",
    indices = [
        Index(value = ["owner_uid"]),
        Index(value = ["owner_uid", "original_record_id"])
    ]
)
data class SharedHisabEntity(
    @PrimaryKey
    @ColumnInfo(name = "share_id")
    val shareId: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "original_record_id")
    val originalRecordId: String,

    @ColumnInfo(name = "module_type")
    val moduleType: String,

    @ColumnInfo(name = "status")
    val status: String,

    @ColumnInfo(name = "sync_state")
    val syncState: String,

    @ColumnInfo(name = "expires_at")
    val expiresAt: Long?,

    @ColumnInfo(name = "payload_json")
    val payloadJson: String,

    @ColumnInfo(name = "updated_at")
    val updatedAt: Long
)

@Dao
interface SharedHisabDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertShare(entity: SharedHisabEntity)

    @Query("SELECT * FROM shared_hisab_shares WHERE owner_uid = :ownerUid ORDER BY updated_at DESC")
    suspend fun getSharesForOwner(ownerUid: String): List<SharedHisabEntity>

    @Query("SELECT * FROM shared_hisab_shares WHERE owner_uid = :ownerUid AND share_id = :shareId LIMIT 1")
    suspend fun getShareForOwnerById(ownerUid: String, shareId: String): SharedHisabEntity?

    @Query("UPDATE shared_hisab_shares SET status = :status, updated_at = :updatedAt WHERE owner_uid = :ownerUid AND share_id = :shareId")
    suspend fun updateShareStatus(ownerUid: String, shareId: String, status: String, updatedAt: Long)

    @Query("DELETE FROM shared_hisab_shares WHERE owner_uid = :ownerUid AND share_id = :shareId")
    suspend fun deleteShare(ownerUid: String, shareId: String)

    @Query("DELETE FROM shared_hisab_shares WHERE owner_uid = :ownerUid")
    suspend fun clearOwnerShares(ownerUid: String)
}
