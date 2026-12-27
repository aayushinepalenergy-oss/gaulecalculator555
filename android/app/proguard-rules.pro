# GAULE CALCULATOR R8 / ProGuard Release Rules

# Preserve JavascriptInterface classes and methods called from the WebView JS runtime
-keepattributes *Annotation*
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.ghaule.calculator.GauleApplication { *; }
-keep class com.ghaule.calculator.MainActivity { *; }
-keep class com.ghaule.calculator.MainActivity$** { *; }
-keep class com.ghaule.calculator.auth.** { *; }
-keep class com.ghaule.calculator.printer.** { *; }
-keep class com.ghaule.calculator.sync.** { *; }
-keep class com.ghaule.calculator.sharing.** { *; }
-keep class com.ghaule.calculator.scanner.** { *; }
-keep class com.ghaule.calculator.jaap.** { *; }
-keep class com.ghaule.calculator.error.** { *; }
-keep class com.ghaule.calculator.permissions.** { *; }
-keep class com.ghaule.calculator.notifications.** { *; }
-keep class com.ghaule.calculator.ads.** { *; }
-keep class com.google.android.gms.ads.** { *; }
-keep class com.google.android.ump.** { *; }
-keep class androidx.webkit.** { *; }
-keep class * extends androidx.room.RoomDatabase { *; }

# Keep Google Credential Manager & Google Identity Services & Legacy GoogleSignIn
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class com.google.android.gms.auth.api.** { *; }
-keep class com.google.android.gms.common.api.** { *; }
-dontwarn androidx.credentials.**

# Keep Firebase Auth, Firestore, App Check, and Play Integrity
-keep class com.google.firebase.appcheck.** { *; }
-keep class com.google.android.play.core.integrity.** { *; }
-keep class com.ghaule.calculator.BuildConfig { *; }
-keepattributes RuntimeVisibleAnnotations,RuntimeVisibleParameterAnnotations,Signature,InnerClasses,EnclosingMethod

# Keep WorkManager ListenableWorker subclasses (OfflineCloudSyncWorker)
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class com.ghaule.calculator.sync.OfflineCloudSyncWorker { *; }
-keep class com.ghaule.calculator.notifications.ReminderFallbackWorker { *; }
-keep class com.ghaule.calculator.notifications.DailySummaryWorker { *; }

# Keep CameraX & Guava ListenableFuture under R8 fullMode
-keep class androidx.camera.** { *; }
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn java.lang.invoke.StringConcatFactory

# Keep Kotlin Coroutines
-keepnames class kotlinx.coroutines.internal.MainDispatcherFactory {}
-keepnames class kotlinx.coroutines.CoroutineExceptionHandler {}
-dontwarn kotlinx.coroutines.**

