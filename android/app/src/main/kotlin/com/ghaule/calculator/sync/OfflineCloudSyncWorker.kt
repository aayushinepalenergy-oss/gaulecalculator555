package com.ghaule.calculator.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.ghaule.calculator.error.GauleErrorManager
import com.google.firebase.FirebaseApp
import com.google.firebase.auth.FirebaseAuth
import java.util.concurrent.TimeUnit

/**
 * WorkManager background worker enforcing NetworkType.CONNECTED constraints.
 * Automatically wakes up upon connectivity restoration or app restart, reads pending local Room
 * records, uploads them strictly to the signed-in user's private space in MY Firebase
 * (`users/{uid}/...`), and retries with exponential backoff on transient network failures.
 */
class OfflineCloudSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    override suspend fun doWork(): Result {
        if (FirebaseApp.getApps(applicationContext).isEmpty()) return Result.success()
        val requestedUid = inputData.getString(KEY_OWNER_UID)
        val liveUid = FirebaseAuth.getInstance().currentUser?.uid ?: return Result.success()

        if (!requestedUid.isNullOrBlank() && requestedUid != liveUid) {
            // Account changed before worker ran — strict per-UID isolation
            return Result.success()
        }

        return try {
            val repo = OfflineSyncRepository(applicationContext)
            when (repo.syncPendingForCurrentUserOutcome(liveUid)) {
                SyncRunOutcome.SYNCED -> Result.success()
                SyncRunOutcome.PAUSED_AUTH -> Result.success() // Never retry permanent auth/RLS errors endlessly
                SyncRunOutcome.RETRY -> {
                    if (runAttemptCount >= MAX_WORK_RETRIES) {
                        // Preserve all unsynced records safely in Room; next periodic/connectivity trigger will resume
                        Result.failure()
                    } else {
                        Result.retry()
                    }
                }
            }
        } catch (t: Throwable) {
            val classified = GauleErrorManager.classify(t, "workmanager_sync")
            GauleErrorManager.recordPrivateDiagnostic(applicationContext, "workmanager_sync", t, classified)
            if (classified.isPermanentAuthOrPermission || runAttemptCount >= MAX_WORK_RETRIES) {
                Result.failure()
            } else {
                Result.retry()
            }
        }
    }

    companion object {
        private const val MAX_WORK_RETRIES = 5
        private const val UNIQUE_IMMEDIATE_WORK = "gaule_offline_cloud_sync_immediate"
        private const val UNIQUE_PERIODIC_WORK = "gaule_offline_cloud_sync_periodic"
        private const val TAG_SYNC_WORK = "gaule_offline_sync_job"
        private const val KEY_OWNER_UID = "owner_uid"

        private fun connectedConstraints(): Constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        private fun periodicConstraints(): Constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .build()

        fun cancelImmediateSync(context: Context) {
            val wm = WorkManager.getInstance(context.applicationContext)
            wm.cancelUniqueWork(UNIQUE_IMMEDIATE_WORK)
            wm.cancelAllWorkByTag(TAG_SYNC_WORK)
        }

        fun enqueueImmediateSync(context: Context, ownerUid: String? = null) {
            val dataBuilder = Data.Builder()
            if (!ownerUid.isNullOrBlank()) {
                dataBuilder.putString(KEY_OWNER_UID, ownerUid)
            }

            val req = OneTimeWorkRequestBuilder<OfflineCloudSyncWorker>()
                .setConstraints(connectedConstraints())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .addTag(TAG_SYNC_WORK)
                .setInputData(dataBuilder.build())
                .build()

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniqueWork(UNIQUE_IMMEDIATE_WORK, ExistingWorkPolicy.REPLACE, req)
        }

        fun schedulePeriodicSync(context: Context) {
            val req = PeriodicWorkRequestBuilder<OfflineCloudSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(periodicConstraints())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()

            WorkManager.getInstance(context.applicationContext)
                .enqueueUniquePeriodicWork(UNIQUE_PERIODIC_WORK, ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}
