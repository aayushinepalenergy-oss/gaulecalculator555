package com.ghaule.calculator.jaap

import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Entity
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query

@Entity(
    tableName = "ram_naam_jaap_sessions",
    indices = [
        Index(value = ["owner_uid"]),
        Index(value = ["owner_uid", "date_key"])
    ]
)
data class JaapSessionEntity(
    @PrimaryKey
    @ColumnInfo(name = "session_id")
    val sessionId: String,

    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "mantra")
    val mantra: String = SitaramMantraMatcher.TARGET_MANTRA,

    @ColumnInfo(name = "date_key")
    val dateKey: String,

    @ColumnInfo(name = "start_time")
    val startTime: Long,

    @ColumnInfo(name = "end_time")
    val endTime: Long,

    @ColumnInfo(name = "recognized_count")
    val recognizedCount: Int,

    @ColumnInfo(name = "duration_seconds")
    val durationSeconds: Int,

    @ColumnInfo(name = "is_active")
    val isActive: Boolean = false,

    @ColumnInfo(name = "updated_at")
    val updatedAt: Long
)

@Entity(tableName = "ram_naam_jaap_summary")
data class JaapSummaryEntity(
    @PrimaryKey
    @ColumnInfo(name = "owner_uid")
    val ownerUid: String,

    @ColumnInfo(name = "daily_target")
    val dailyTarget: Int = 108,

    @ColumnInfo(name = "updated_at")
    val updatedAt: Long
)

@Dao
interface JaapDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSession(session: JaapSessionEntity)

    @Query("SELECT * FROM ram_naam_jaap_sessions WHERE owner_uid = :uid ORDER BY start_time DESC")
    suspend fun getSessionsForUid(uid: String): List<JaapSessionEntity>

    @Query("SELECT * FROM ram_naam_jaap_sessions WHERE owner_uid = :uid AND is_active = 1 ORDER BY start_time DESC LIMIT 1")
    suspend fun getActiveSessionForUid(uid: String): JaapSessionEntity?

    @Query("SELECT * FROM ram_naam_jaap_sessions WHERE session_id = :sessionId AND owner_uid = :uid LIMIT 1")
    suspend fun getSessionById(uid: String, sessionId: String): JaapSessionEntity?

    @Query("SELECT COALESCE(SUM(recognized_count), 0) FROM ram_naam_jaap_sessions WHERE owner_uid = :uid")
    suspend fun getTotalJaapForUid(uid: String): Int

    @Query("SELECT COALESCE(SUM(recognized_count), 0) FROM ram_naam_jaap_sessions WHERE owner_uid = :uid AND date_key = :dateKey")
    suspend fun getTodayJaapForUid(uid: String, dateKey: String): Int

    @Query("SELECT COALESCE(SUM(recognized_count), 0) FROM ram_naam_jaap_sessions WHERE owner_uid = :uid AND date_key LIKE :monthPrefix")
    suspend fun getMonthJaapForUid(uid: String, monthPrefix: String): Int

    @Query("SELECT * FROM ram_naam_jaap_sessions WHERE owner_uid = :uid AND date_key = :dateKey")
    suspend fun getTodaySessionsForUid(uid: String, dateKey: String): List<JaapSessionEntity>

    @Query("UPDATE ram_naam_jaap_sessions SET is_active = 0, updated_at = :now WHERE owner_uid = :uid AND is_active = 1")
    suspend fun finalizeStaleActiveSessions(uid: String, now: Long)

    @Query("DELETE FROM ram_naam_jaap_sessions WHERE owner_uid = :uid AND date_key = :dateKey")
    suspend fun deleteTodaySessionsForUid(uid: String, dateKey: String)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertSummary(summary: JaapSummaryEntity)

    @Query("SELECT * FROM ram_naam_jaap_summary WHERE owner_uid = :uid LIMIT 1")
    suspend fun getSummaryForUid(uid: String): JaapSummaryEntity?

    @Query("DELETE FROM ram_naam_jaap_sessions WHERE owner_uid = :uid")
    suspend fun deleteAllSessionsForUid(uid: String)

    @Query("DELETE FROM ram_naam_jaap_summary WHERE owner_uid = :uid")
    suspend fun deleteSummaryForUid(uid: String)
}
