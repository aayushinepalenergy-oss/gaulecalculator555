package com.ghaule.calculator.sync

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverters
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.ghaule.calculator.jaap.JaapDao
import com.ghaule.calculator.jaap.JaapSessionEntity
import com.ghaule.calculator.jaap.JaapSummaryEntity
import com.ghaule.calculator.sharing.SharedHisabDao
import com.ghaule.calculator.sharing.SharedHisabEntity

@Database(
    entities = [
        SyncRecordEntity::class,
        SyncCheckpointEntity::class,
        JaapSessionEntity::class,
        JaapSummaryEntity::class,
        SharedHisabEntity::class
    ],
    version = 4,
    exportSchema = false
)
@TypeConverters(SyncTypeConverters::class)
abstract class GauleOfflineDatabase : RoomDatabase() {

    abstract fun syncRecordDao(): SyncRecordDao
    abstract fun jaapDao(): JaapDao
    abstract fun sharedHisabDao(): SharedHisabDao

    companion object {
        @Volatile
        private var INSTANCE: GauleOfflineDatabase? = null

        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "ALTER TABLE offline_sync_records ADD COLUMN version INTEGER NOT NULL DEFAULT 1"
                )
                db.execSQL(
                    "ALTER TABLE offline_sync_records ADD COLUMN deleted_tombstone INTEGER NOT NULL DEFAULT 0"
                )
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `ram_naam_jaap_sessions` (
                        `session_id` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `mantra` TEXT NOT NULL,
                        `date_key` TEXT NOT NULL,
                        `start_time` INTEGER NOT NULL,
                        `end_time` INTEGER NOT NULL,
                        `recognized_count` INTEGER NOT NULL,
                        `duration_seconds` INTEGER NOT NULL,
                        `is_active` INTEGER NOT NULL,
                        `updated_at` INTEGER NOT NULL,
                        PRIMARY KEY(`session_id`)
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_ram_naam_jaap_sessions_owner_uid` ON `ram_naam_jaap_sessions` (`owner_uid`)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_ram_naam_jaap_sessions_owner_uid_date_key` ON `ram_naam_jaap_sessions` (`owner_uid`, `date_key`)"
                )
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `ram_naam_jaap_summary` (
                        `owner_uid` TEXT NOT NULL,
                        `daily_target` INTEGER NOT NULL,
                        `updated_at` INTEGER NOT NULL,
                        PRIMARY KEY(`owner_uid`)
                    )
                    """.trimIndent()
                )
            }
        }

        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `shared_hisab_shares` (
                        `share_id` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `original_record_id` TEXT NOT NULL,
                        `module_type` TEXT NOT NULL,
                        `status` TEXT NOT NULL,
                        `sync_state` TEXT NOT NULL,
                        `expires_at` INTEGER,
                        `payload_json` TEXT NOT NULL,
                        `updated_at` INTEGER NOT NULL,
                        PRIMARY KEY(`share_id`)
                    )
                    """.trimIndent()
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_shared_hisab_shares_owner_uid` ON `shared_hisab_shares` (`owner_uid`)"
                )
                db.execSQL(
                    "CREATE INDEX IF NOT EXISTS `index_shared_hisab_shares_owner_uid_original_record_id` ON `shared_hisab_shares` (`owner_uid`, `original_record_id`)"
                )
            }
        }

        fun getInstance(context: Context): GauleOfflineDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    GauleOfflineDatabase::class.java,
                    "gaule_offline_sync.db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4)
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
