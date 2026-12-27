package com.ghaule.calculator

import android.app.Application
import com.ghaule.calculator.error.GauleErrorManager
import com.ghaule.calculator.notifications.NotificationChannels
import com.ghaule.calculator.sync.GauleFirebaseProvider
import com.ghaule.calculator.sync.GauleOfflineDatabase
import com.ghaule.calculator.sync.NetworkConnectivityObserver
import com.ghaule.calculator.sync.OfflineCloudSyncWorker
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory
import com.google.firebase.firestore.FirebaseFirestoreSettings
import com.google.firebase.firestore.PersistentCacheSettings

import java.util.concurrent.Executors

/**
 * Application bootstrap for GAULE CALCULATOR:
 * - Initializes Firebase from google-services.json, or falls back safely to BuildConfig project options.
 * - Enables Firestore offline persistent cache (unlimited local storage).
 * - Initializes Room Database, WorkManager sync & Firebase App Check asynchronously off the UI thread for instant cold start.
 */
class GauleApplication : Application() {

    @Volatile
    var connectivityObserver: NetworkConnectivityObserver? = null
        private set

    private val startupExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate() {
        super.onCreate()

        GauleErrorManager.installGlobalHandler(this)
        runCatching { NotificationChannels.ensureChannelsCreated(this) }

        runCatching {
            connectivityObserver = NetworkConnectivityObserver(this).also {
                it.startObserving()
            }
        }.onFailure { t ->
            GauleErrorManager.recordPrivateDiagnostic(this, "app_startup_connectivity", t)
        }

        val appContext = applicationContext

        startupExecutor.execute {
            runCatching {
                GauleOfflineDatabase.getInstance(appContext)
            }.onFailure { t ->
                GauleErrorManager.recordPrivateDiagnostic(appContext, "app_startup_room", t)
            }

            val fromGoogleServices = FirebaseApp.getApps(appContext).isNotEmpty()
            val hasFirebaseApp = if (fromGoogleServices) {
                true
            } else if (
                BuildConfig.FIREBASE_API_KEY.isNotBlank() &&
                BuildConfig.FIREBASE_APP_ID.isNotBlank() &&
                BuildConfig.FIREBASE_PROJECT_ID.isNotBlank()
            ) {
                runCatching {
                    val options = FirebaseOptions.Builder()
                        .setApiKey(BuildConfig.FIREBASE_API_KEY)
                        .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                        .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                        .apply {
                            if (BuildConfig.FIREBASE_STORAGE_BUCKET.isNotBlank()) {
                                setStorageBucket(BuildConfig.FIREBASE_STORAGE_BUCKET)
                            }
                            if (BuildConfig.FIREBASE_SENDER_ID.isNotBlank()) {
                                setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                            }
                        }
                        .build()
                    FirebaseApp.initializeApp(appContext, options)
                    true
                }.onFailure { t ->
                    GauleErrorManager.recordPrivateDiagnostic(appContext, "firebase_init_fallback", t)
                }.getOrDefault(false)
            } else {
                false
            }

            if (hasFirebaseApp) {
                runCatching {
                    val firestore = GauleFirebaseProvider.getFirestore()
                    val cacheSettings = PersistentCacheSettings.newBuilder()
                        .setSizeBytes(FirebaseFirestoreSettings.CACHE_SIZE_UNLIMITED)
                        .build()
                    firestore.firestoreSettings = FirebaseFirestoreSettings.Builder()
                        .setLocalCacheSettings(cacheSettings)
                        .build()
                }.onFailure { t ->
                    GauleErrorManager.recordPrivateDiagnostic(appContext, "firestore_cache_settings", t)
                }

                runCatching {
                    OfflineCloudSyncWorker.schedulePeriodicSync(appContext)
                }.onFailure { t ->
                    GauleErrorManager.recordPrivateDiagnostic(appContext, "workmanager_schedule", t)
                }

                if (fromGoogleServices && !BuildConfig.DEBUG) {
                    runCatching {
                        val appCheck = FirebaseAppCheck.getInstance()
                        appCheck.installAppCheckProviderFactory(
                            PlayIntegrityAppCheckProviderFactory.getInstance()
                        )
                    }.onFailure { t ->
                        GauleErrorManager.recordPrivateDiagnostic(appContext, "app_check_init", t)
                    }
                }
            }
        }
    }
}
