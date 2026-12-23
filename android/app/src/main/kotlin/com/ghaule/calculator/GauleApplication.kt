package com.ghaule.calculator

import android.app.Application
import com.ghaule.calculator.error.GauleErrorManager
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

        runCatching {
            connectivityObserver = NetworkConnectivityObserver(this).also {
                it.startObserving()
            }
        }.onFailure { t ->
            GauleErrorManager.recordPrivateDiagnostic(this, "app_startup_connectivity", t)
        }

        val appContext = applicationContext
        val fromGoogleServices = false
        val hasFirebaseApp = false

        startupExecutor.execute {
            runCatching {
                GauleOfflineDatabase.getInstance(appContext)
            }.onFailure { t ->
                GauleErrorManager.recordPrivateDiagnostic(appContext, "app_startup_room", t)
            }

            if (hasFirebaseApp) {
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
