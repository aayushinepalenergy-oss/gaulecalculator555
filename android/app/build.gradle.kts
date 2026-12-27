import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.devtools.ksp")
}

// Apply google-services plugin automatically when real android/app/google-services.json is placed
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

val keystoreProps = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

val appletConfigText: String = rootProject.file("../firebase-applet-config.json").let { f ->
    if (f.exists()) f.readText() else ""
}

fun extractAppletJsonField(key: String, fallback: String = ""): String {
    if (appletConfigText.isEmpty()) return fallback
    val regex = Regex("\"$key\"\\s*:\\s*\"([^\"]*)\"")
    return regex.find(appletConfigText)?.groupValues?.getOrNull(1)?.trim() ?: fallback
}

fun resolveConfigValue(propKey: String, jsonKey: String, fallback: String = ""): String {
    val fromProp = localProps.getProperty(propKey)?.trim()
    if (!fromProp.isNullOrEmpty()) return fromProp
    val fromEnv = System.getenv(propKey)?.trim()
    if (!fromEnv.isNullOrEmpty()) return fromEnv
    return extractAppletJsonField(jsonKey, fallback)
}

fun escapeBuildConfig(v: String): String = v.replace("\\", "\\\\").replace("\"", "\\\"")

val configuredWebClientId: String = resolveConfigValue(
    "GOOGLE_WEB_CLIENT_ID",
    "oAuthClientId",
    "170188921418-d6if2gipu13vcpgagtq80r35cuttsmnd.apps.googleusercontent.com"
)
val configuredFirebaseApiKey: String = resolveConfigValue("FIREBASE_API_KEY", "apiKey")
val configuredFirebaseAppId: String = resolveConfigValue("FIREBASE_APP_ID", "appId")
val configuredFirebaseProjectId: String = resolveConfigValue("FIREBASE_PROJECT_ID", "projectId")
val configuredFirebaseBucket: String = resolveConfigValue("FIREBASE_STORAGE_BUCKET", "storageBucket")
val configuredFirebaseSenderId: String = resolveConfigValue("FIREBASE_SENDER_ID", "messagingSenderId")
val configuredFirebaseDatabaseId: String = resolveConfigValue("FIREBASE_DATABASE_ID", "firestoreDatabaseId")
// Build-time AdMob App ID (GAULE Calculator real App ID; override via local.properties ADMOB_APP_ID or env var)
val configuredAdMobAppId: String = resolveConfigValue(
    "ADMOB_APP_ID",
    "admobAppId",
    "ca-app-pub-2522810442730393~6281555356"
)

android {
    namespace = "com.ghaule.calculator"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ghaule.calculator"
        minSdk = 24
        targetSdk = 35
        versionCode = 10
        versionName = "2.5.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"${escapeBuildConfig(configuredWebClientId)}\"")
        buildConfigField("String", "FIREBASE_API_KEY", "\"${escapeBuildConfig(configuredFirebaseApiKey)}\"")
        buildConfigField("String", "FIREBASE_APP_ID", "\"${escapeBuildConfig(configuredFirebaseAppId)}\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"${escapeBuildConfig(configuredFirebaseProjectId)}\"")
        buildConfigField("String", "FIREBASE_STORAGE_BUCKET", "\"${escapeBuildConfig(configuredFirebaseBucket)}\"")
        buildConfigField("String", "FIREBASE_SENDER_ID", "\"${escapeBuildConfig(configuredFirebaseSenderId)}\"")
        buildConfigField("String", "FIREBASE_DATABASE_ID", "\"${escapeBuildConfig(configuredFirebaseDatabaseId)}\"")
        manifestPlaceholders["ADMOB_APP_ID"] = configuredAdMobAppId
    }

    signingConfigs {
        val rawStoreFile = keystoreProps.getProperty("storeFile")?.trim()
            ?: System.getenv("RELEASE_STORE_FILE")?.trim()
        val rawStorePass = keystoreProps.getProperty("storePassword")?.trim()
            ?: System.getenv("RELEASE_KEYSTORE_PASSWORD")?.trim()
        val rawKeyAlias = keystoreProps.getProperty("keyAlias")?.trim()
            ?: System.getenv("RELEASE_KEY_ALIAS")?.trim()
        val rawKeyPass = keystoreProps.getProperty("keyPassword")?.trim()
            ?: System.getenv("RELEASE_KEY_PASSWORD")?.trim()

        val hasPlaceholder = listOf(rawStoreFile, rawStorePass, rawKeyAlias, rawKeyPass)
            .any { it.isNullOrBlank() || it.contains("REPLACE_WITH", ignoreCase = true) }

        val resolvedStoreFile = rawStoreFile
            ?.takeIf { !hasPlaceholder }
            ?.let { path ->
                val f = file(path)
                if (f.exists()) f else rootProject.file(path)
            }

        if (!hasPlaceholder && resolvedStoreFile != null && resolvedStoreFile.exists()) {
            create("release") {
                storeFile = resolvedStoreFile
                storePassword = rawStorePass
                keyAlias = rawKeyAlias
                keyPassword = rawKeyPass
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        } else if (keystoreProps.containsKey("storeFile") && gradle.startParameter.taskNames.any { it.contains("Release", ignoreCase = true) }) {
            logger.warn(
                "GAULE Release Signing skipped: set real passwords & valid keystore path in android/keystore.properties before publishing."
            )
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfigs.findByName("release")?.let {
                signingConfig = it
            }
        }
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE",
                "META-INF/LICENSE.txt",
                "META-INF/NOTICE",
                "META-INF/NOTICE.txt"
            )
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.biometric:biometric:1.1.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.12.1")

    // Google Credential Manager + Sign-In with Google + Play Services Drive AuthorizationClient
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("com.google.android.gms:play-services-auth:21.3.0")

    // Play Integrity API
    implementation("com.google.android.play:integrity:1.4.0")

    // Google Mobile Ads SDK (AdMob) + User Messaging Platform (UMP Consent)
    implementation("com.google.android.gms:play-services-ads:23.6.0")
    implementation("com.google.android.ump:user-messaging-platform:3.1.0")

    // Firebase BoM + Auth + Firestore + Storage + Messaging + App Check (Central per-UID Cloud Storage & FCM)
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-auth-ktx")
    implementation("com.google.firebase:firebase-firestore-ktx")
    implementation("com.google.firebase:firebase-storage-ktx")
    implementation("com.google.firebase:firebase-messaging-ktx")
    implementation("com.google.firebase:firebase-appcheck-playintegrity")
    debugImplementation("com.google.firebase:firebase-appcheck-debug")

    // Room Database (Offline-First Persistence)
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    ksp("androidx.room:room-compiler:2.6.1")

    // WorkManager (Automatic Background Cloud Synchronization with Network Constraints)
    implementation("androidx.work:work-runtime-ktx:2.9.1")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.9.0")

    // Android CameraX (100% Offline Hardware Live Scanner & YUV Document Edge Analysis)
    val cameraxVersion = "1.4.1"
    implementation("androidx.camera:camera-core:$cameraxVersion")
    implementation("androidx.camera:camera-camera2:$cameraxVersion")
    implementation("androidx.camera:camera-lifecycle:$cameraxVersion")
    implementation("androidx.camera:camera-view:$cameraxVersion")
}
