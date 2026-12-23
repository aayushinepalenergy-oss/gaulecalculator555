package com.ghaule.calculator.sync

import com.ghaule.calculator.BuildConfig
import com.google.firebase.FirebaseApp
import com.google.firebase.firestore.FirebaseFirestore

/**
 * Centralized Firestore provider for GAULE CALCULATOR.
 * Uses the named Firestore database ID configured in `firebase-applet-config.json`
 * (`BuildConfig.FIREBASE_DATABASE_ID`) when present, matching the web client SDK.
 */
object GauleFirebaseProvider {
    fun getFirestore(): FirebaseFirestore {
        val dbId = BuildConfig.FIREBASE_DATABASE_ID.trim()
        val app = FirebaseApp.getInstance()
        return if (dbId.isNotEmpty() && dbId != "(default)") {
            FirebaseFirestore.getInstance(app, dbId)
        } else {
            FirebaseFirestore.getInstance(app)
        }
    }
}
