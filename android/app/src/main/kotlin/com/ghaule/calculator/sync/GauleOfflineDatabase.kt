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
        SyncQueueEntity::class,
        DeletionTombstoneEntity::class,
        VersionHistoryEntity::class,
        DeviceRegistrationEntity::class,
        AccountDeletionRequestEntity::class,
        JaapSessionEntity::class,
        JaapSummaryEntity::class,
        SharedHisabEntity::class
    ],
    version = 5,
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

        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE offline_sync_records ADD COLUMN module_name TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE offline_sync_records ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'Waiting for Internet'")
                db.execSQL("ALTER TABLE offline_sync_records ADD COLUMN deletion_status TEXT NOT NULL DEFAULT 'active'")
                db.execSQL("ALTER TABLE offline_sync_records ADD COLUMN operation_id TEXT NOT NULL DEFAULT ''")
                db.execSQL("ALTER TABLE offline_sync_records ADD COLUMN deletion_generation INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE sync_checkpoints ADD COLUMN deletion_generation INTEGER NOT NULL DEFAULT 0")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `sync_queue` (
                        `operation_id` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `record_id` TEXT NOT NULL,
                        `module_name` TEXT NOT NULL,
                        `operation_type` TEXT NOT NULL,
                        `record_version` INTEGER NOT NULL DEFAULT 1,
                        `deletion_generation` INTEGER NOT NULL DEFAULT 0,
                        `created_at` INTEGER NOT NULL,
                        `retry_count` INTEGER NOT NULL DEFAULT 0,
                        `status` TEXT NOT NULL DEFAULT 'PENDING',
                        `last_error` TEXT,
                        `payload_json` TEXT NOT NULL DEFAULT '{}',
                        PRIMARY KEY(`operation_id`)
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_sync_queue_owner_uid_status_created_at` ON `sync_queue` (`owner_uid`, `status`, `created_at`)")
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_sync_queue_owner_uid_record_id` ON `sync_queue` (`owner_uid`, `record_id`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `deletion_tombstones` (
                        `tombstone_key` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `module_name` TEXT NOT NULL,
                        `record_id` TEXT NOT NULL,
                        `operation_id` TEXT NOT NULL,
                        `deletion_generation` INTEGER NOT NULL DEFAULT 0,
                        `deletion_status` TEXT NOT NULL DEFAULT 'permanently_deleted',
                        `deleted_at` INTEGER NOT NULL,
                        `cloud_confirmed` INTEGER NOT NULL DEFAULT 0,
                        PRIMARY KEY(`tombstone_key`)
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_deletion_tombstones_owner_uid_record_id` ON `deletion_tombstones` (`owner_uid`, `record_id`)")
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_deletion_tombstones_owner_uid_deleted_at` ON `deletion_tombstones` (`owner_uid`, `deleted_at`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `version_history` (
                        `version_id` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `module_name` TEXT NOT NULL,
                        `record_id` TEXT NOT NULL,
                        `version` INTEGER NOT NULL,
                        `operation_id` TEXT NOT NULL,
                        `snapshot_json` TEXT NOT NULL,
                        `created_at` INTEGER NOT NULL,
                        PRIMARY KEY(`version_id`)
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_version_history_owner_uid_module_name_record_id` ON `version_history` (`owner_uid`, `module_name`, `record_id`)")
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_version_history_owner_uid_created_at` ON `version_history` (`owner_uid`, `created_at`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `devices` (
                        `device_key` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `device_id` TEXT NOT NULL,
                        `platform` TEXT NOT NULL,
                        `app_version` TEXT NOT NULL,
                        `authorized` INTEGER NOT NULL DEFAULT 1,
                        `last_seen_at` INTEGER NOT NULL,
                        PRIMARY KEY(`device_key`)
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_devices_owner_uid_last_seen_at` ON `devices` (`owner_uid`, `last_seen_at`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `account_deletion_requests` (
                        `request_id` TEXT NOT NULL,
                        `owner_uid` TEXT NOT NULL,
                        `state` TEXT NOT NULL,
                        `deletion_generation` INTEGER NOT NULL DEFAULT 1,
                        `requested_at` INTEGER NOT NULL,
                        `updated_at` INTEGER NOT NULL,
                        `last_error` TEXT,
                        PRIMARY KEY(`request_id`)
                    )
                    """.trimIndent()
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_account_deletion_requests_owner_uid_updated_at` ON `account_deletion_requests` (`owner_uid`, `updated_at`)")
            }
        }

        fun getInstance(context: Context): GauleOfflineDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    GauleOfflineDatabase::class.java,
                    "gaule_offline_sync.db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5)
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
