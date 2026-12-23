package com.ghaule.calculator.ads

import android.app.Activity
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.FrameLayout
import com.ghaule.calculator.sync.GauleFirebaseProvider
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdLoader
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.RequestConfiguration
import com.google.android.gms.ads.interstitial.InterstitialAd
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback
import com.google.android.gms.ads.nativead.NativeAd
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import com.google.firebase.firestore.ListenerRegistration
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Native Google Mobile Ads SDK + UMP Consent Manager for GAULE CALCULATOR APK.
 *
 * Guarantees:
 * - Reads `/app_config/admob` dynamically via Firestore listener + SharedPreferences offline cache.
 * - Banner renders ONLY inside a collapsible FrameLayout stacked BELOW WebView (never overlaps buttons).
 * - Collapses cleanly to `View.GONE` when disabled, disallowed on screen, offline, or failed to load.
 * - Enforces Google official test ad units in debug builds, `use_test_ads_only`, and preview mode.
 * - Zero crashes or blocking errors if offline, missing consent, or Firestore unavailable.
 */
class AdMobManager(
    private val activity: Activity,
    private val webView: WebView,
    private val bannerContainer: FrameLayout,
    private val isTrustedOrigin: () -> Boolean = { true }
) {
    private val sdkInitialized = AtomicBoolean(false)
    private val consentInformation: ConsentInformation? = runCatching {
        UserMessagingPlatform.getConsentInformation(activity)
    }.getOrNull()

    @Volatile
    private var config: AdMobConfig = AdMobConfig.loadCached(activity)

    @Volatile
    private var currentScreen: String = "home"

    @Volatile
    private var canRequestAds: Boolean = false

    @Volatile
    private var lastLoadedBannerUnitId: String = ""

    private var activeAdView: AdView? = null
    private var interstitialAd: InterstitialAd? = null
    private var rewardedAd: RewardedAd? = null
    private var cachedNativeAd: NativeAd? = null
    private var firestoreListener: ListenerRegistration? = null

    private var sessionAdsShown: Int = 0
    private var lastAdShownMs: Long = 0L
    private var actionsSinceLastAd: Int = 0

    fun initialize() {
        activity.runOnUiThread {
            bannerContainer.visibility = View.GONE
            applyRequestConfiguration()
            initConsentAndMobileAds()
        }
        startCloudConfigListener()
    }

    private fun initConsentAndMobileAds() {
        val info = consentInformation
        if (info == null) {
            initializeMobileAdsSdkIfNeeded()
            return
        }

        val params = ConsentRequestParameters.Builder()
            .setTagForUnderAgeOfConsent(config.underAgeOfConsent)
            .build()

        runCatching {
            info.requestConsentInfoUpdate(
                activity,
                params,
                {
                    UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) {
                        canRequestAds = info.canRequestAds()
                        if (canRequestAds) {
                            initializeMobileAdsSdkIfNeeded()
                        } else {
                            collapseBanner()
                        }
                    }
                },
                {
                    // On offline/UMP error, safely continue only if prior consent permits ads
                    canRequestAds = runCatching { info.canRequestAds() }.getOrDefault(false)
                    if (canRequestAds) {
                        initializeMobileAdsSdkIfNeeded()
                    }
                }
            )
            if (runCatching { info.canRequestAds() }.getOrDefault(false)) {
                canRequestAds = true
                initializeMobileAdsSdkIfNeeded()
            }
        }.onFailure {
            // Never crash calculator launch on UMP errors
        }
    }

    private fun initializeMobileAdsSdkIfNeeded() {
        if (sdkInitialized.compareAndSet(false, true)) {
            runCatching {
                applyRequestConfiguration()
                MobileAds.initialize(activity) {
                    activity.runOnUiThread {
                        refreshBannerForCurrentScreen()
                        preloadInterstitialIfNeeded()
                        preloadRewardedIfNeeded()
                    }
                }
            }.onFailure {
                sdkInitialized.set(false)
            }
        } else {
            activity.runOnUiThread {
                refreshBannerForCurrentScreen()
            }
        }
    }

    private fun applyRequestConfiguration() {
        runCatching {
            val childTag = if (config.childDirectedTreatment) {
                RequestConfiguration.TAG_FOR_CHILD_DIRECTED_TREATMENT_TRUE
            } else {
                RequestConfiguration.TAG_FOR_CHILD_DIRECTED_TREATMENT_UNSPECIFIED
            }
            val underAgeTag = if (config.underAgeOfConsent) {
                RequestConfiguration.TAG_FOR_UNDER_AGE_OF_CONSENT_TRUE
            } else {
                RequestConfiguration.TAG_FOR_UNDER_AGE_OF_CONSENT_UNSPECIFIED
            }
            val rating = when (config.maxAdContentRating.uppercase()) {
                "PG" -> RequestConfiguration.MAX_AD_CONTENT_RATING_PG
                "T" -> RequestConfiguration.MAX_AD_CONTENT_RATING_T
                "MA" -> RequestConfiguration.MAX_AD_CONTENT_RATING_MA
                else -> RequestConfiguration.MAX_AD_CONTENT_RATING_G
            }
            val reqConfig = MobileAds.getRequestConfiguration().toBuilder()
                .setTagForChildDirectedTreatment(childTag)
                .setTagForUnderAgeOfConsent(underAgeTag)
                .setMaxAdContentRating(rating)
                .build()
            MobileAds.setRequestConfiguration(reqConfig)
        }
    }

    private fun startCloudConfigListener() {
        if (firestoreListener != null) return
        runCatching {
            val db = GauleFirebaseProvider.getFirestore()
            firestoreListener = db.collection("app_config")
                .document("admob")
                .addSnapshotListener { snapshot, error ->
                    if (error != null) {
                        val msg = error.message?.lowercase().orEmpty()
                        if (msg.contains("not_found") || msg.contains("not found") || msg.contains("does not exist")) {
                            firestoreListener?.remove()
                            firestoreListener = null
                        }
                        return@addSnapshotListener
                    }
                    if (snapshot == null || !snapshot.exists()) return@addSnapshotListener
                    val next = AdMobConfig.fromMap(snapshot.data)
                    applyNewConfig(next)
                }
        }
    }

    private fun fetchCloudConfigOnce() {
        runCatching {
            val db = GauleFirebaseProvider.getFirestore()
            db.collection("app_config")
                .document("admob")
                .get()
                .addOnSuccessListener { snapshot ->
                    if (snapshot != null && snapshot.exists()) {
                        applyNewConfig(AdMobConfig.fromMap(snapshot.data))
                    }
                }
        }
    }

    private fun applyNewConfig(next: AdMobConfig) {
        val prev = config
        config = next
        AdMobConfig.saveCached(activity, next)
        activity.runOnUiThread {
            applyRequestConfiguration()
            if (!next.adsEnabled) {
                collapseBanner()
                interstitialAd = null
                rewardedAd = null
                cachedNativeAd?.destroy()
                cachedNativeAd = null
                return@runOnUiThread
            }
            val bannerUnitChanged = prev.resolveUnitId("banner") != next.resolveUnitId("banner")
            if (bannerUnitChanged) {
                destroyBanner()
            }
            refreshBannerForCurrentScreen()
            if (prev.resolveUnitId("interstitial") != next.resolveUnitId("interstitial") ||
                (!prev.interstitialEnabled && next.interstitialEnabled)
            ) {
                interstitialAd = null
                preloadInterstitialIfNeeded()
            }
            if (prev.resolveUnitId("rewarded") != next.resolveUnitId("rewarded") ||
                (!prev.rewardedEnabled && next.rewardedEnabled)
            ) {
                rewardedAd = null
                preloadRewardedIfNeeded()
            }
        }
    }

    private fun collapseBanner() {
        activity.runOnUiThread {
            bannerContainer.visibility = View.GONE
        }
    }

    private fun destroyBanner() {
        runCatching {
            activeAdView?.destroy()
        }
        activeAdView = null
        lastLoadedBannerUnitId = ""
        bannerContainer.removeAllViews()
        bannerContainer.visibility = View.GONE
    }

    private fun getAdaptiveBannerSize(): AdSize {
        val metrics = activity.resources.displayMetrics
        val density = if (metrics.density > 0f) metrics.density else 1f
        val widthPx = if (bannerContainer.width > 0) bannerContainer.width else metrics.widthPixels
        val adWidthDp = (widthPx / density).toInt().coerceAtLeast(320)
        return AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, adWidthDp)
    }

    private fun refreshBannerForCurrentScreen() {
        if (!canRequestAds || !sdkInitialized.get()) {
            collapseBanner()
            return
        }
        if (!config.shouldShowBannerOnScreen(currentScreen)) {
            collapseBanner()
            return
        }
        val unitId = config.resolveUnitId("banner")
        if (unitId.isEmpty()) {
            collapseBanner()
            return
        }
        if (activeAdView != null && lastLoadedBannerUnitId == unitId) {
            bannerContainer.visibility = View.VISIBLE
            return
        }
        loadBanner(unitId)
    }

    private fun loadBanner(unitId: String) {
        destroyBanner()
        runCatching {
            val adView = AdView(activity).apply {
                adUnitId = unitId
                setAdSize(getAdaptiveBannerSize())
                adListener = object : AdListener() {
                    override fun onAdLoaded() {
                        if (config.shouldShowBannerOnScreen(currentScreen)) {
                            bannerContainer.visibility = View.VISIBLE
                        } else {
                            bannerContainer.visibility = View.GONE
                        }
                    }

                    override fun onAdFailedToLoad(loadAdError: LoadAdError) {
                        bannerContainer.visibility = View.GONE
                    }
                }
            }
            val lp = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_HORIZONTAL
            )
            bannerContainer.addView(adView, lp)
            bannerContainer.visibility = View.GONE
            activeAdView = adView
            lastLoadedBannerUnitId = unitId
            adView.loadAd(AdRequest.Builder().build())
        }.onFailure {
            bannerContainer.visibility = View.GONE
        }
    }

    private fun preloadInterstitialIfNeeded() {
        if (!canRequestAds || !sdkInitialized.get() || !config.adsEnabled || !config.interstitialEnabled) return
        if (interstitialAd != null) return
        val unitId = config.resolveUnitId("interstitial")
        if (unitId.isEmpty()) return

        runCatching {
            InterstitialAd.load(
                activity,
                unitId,
                AdRequest.Builder().build(),
                object : InterstitialAdLoadCallback() {
                    override fun onAdLoaded(ad: InterstitialAd) {
                        interstitialAd = ad
                    }

                    override fun onAdFailedToLoad(error: LoadAdError) {
                        interstitialAd = null
                    }
                }
            )
        }
    }

    private fun preloadRewardedIfNeeded() {
        if (
            !canRequestAds ||
            !sdkInitialized.get() ||
            !config.adsEnabled ||
            !config.rewardedEnabled ||
            !config.placements.rewardedAvailable
        ) return
        if (rewardedAd != null) return
        val unitId = config.resolveUnitId("rewarded")
        if (unitId.isEmpty()) return

        runCatching {
            RewardedAd.load(
                activity,
                unitId,
                AdRequest.Builder().build(),
                object : RewardedAdLoadCallback() {
                    override fun onAdLoaded(ad: RewardedAd) {
                        rewardedAd = ad
                    }

                    override fun onAdFailedToLoad(error: LoadAdError) {
                        rewardedAd = null
                    }
                }
            )
        }
    }

    private fun isInterstitialEligible(): Boolean {
        if (!canRequestAds || !config.adsEnabled || !config.interstitialEnabled) return false
        if (config.resolveUnitId("interstitial").isEmpty()) return false
        if (config.maxAdsPerSession == 0 || sessionAdsShown >= config.maxAdsPerSession) return false
        val now = System.currentTimeMillis()
        if (lastAdShownMs > 0L && now - lastAdShownMs < config.minIntervalSeconds * 1000L) return false
        return actionsSinceLastAd >= config.adFrequency
    }

    private fun emitRewardedResult(rewarded: Boolean, tag: String, error: String? = null) {
        val payload = JSONObject().apply {
            put("rewarded", rewarded)
            put("tag", tag)
            if (error != null) put("error", error)
        }.toString()
        webView.post {
            webView.evaluateJavascript(
                "if (window.onAndroidRewardedAdResult) { window.onAndroidRewardedAdResult($payload); }",
                null
            )
        }
    }

    fun onResume() {
        runCatching { activeAdView?.resume() }
        // Respect 15-minute fetch interval for automatic background refresh
        val elapsed = System.currentTimeMillis() - AdMobConfig.getLastFetchMs(activity)
        if (elapsed >= 15 * 60 * 1000L) {
            fetchCloudConfigOnce()
        }
    }

    fun onPause() {
        runCatching { activeAdView?.pause() }
    }

    fun onDestroy() {
        firestoreListener?.remove()
        firestoreListener = null
        destroyBanner()
        interstitialAd = null
        rewardedAd = null
        runCatching { cachedNativeAd?.destroy() }
        cachedNativeAd = null
    }

    // -------------------------------------------------------------------------
    // JavascriptInterface (`window.AndroidAds`)
    // -------------------------------------------------------------------------

    @JavascriptInterface
    fun isAvailable(): Boolean = isTrustedOrigin()

    @JavascriptInterface
    fun getConfigJson(): String {
        if (!isTrustedOrigin()) return "{}"
        return config.toJsonString()
    }

    @JavascriptInterface
    fun applyConfigJson(configJson: String?): Boolean {
        if (!isTrustedOrigin() || configJson.isNullOrBlank()) return false
        val parsed = AdMobConfig.fromJsonString(configJson)
        applyNewConfig(parsed)
        return true
    }

    @JavascriptInterface
    fun refreshConfigFromCloud(): Boolean {
        if (!isTrustedOrigin()) return false
        fetchCloudConfigOnce()
        return true
    }

    @JavascriptInterface
    fun setScreen(screenView: String?) {
        if (!isTrustedOrigin()) return
        currentScreen = screenView?.trim().orEmpty().ifEmpty { "home" }
        activity.runOnUiThread {
            refreshBannerForCurrentScreen()
        }
    }

    @JavascriptInterface
    fun notifyAction() {
        if (!isTrustedOrigin()) return
        actionsSinceLastAd += 1
        if (isInterstitialEligible()) {
            showInterstitialInternal(forceTest = false)
        }
    }

    @JavascriptInterface
    fun showInterstitialIfEligible(): Boolean {
        if (!isTrustedOrigin()) return false
        if (!isInterstitialEligible()) return false
        showInterstitialInternal(forceTest = false)
        return true
    }

    private fun showInterstitialInternal(forceTest: Boolean) {
        activity.runOnUiThread {
            val ad = interstitialAd
            if (ad == null) {
                if (forceTest) {
                    loadAndShowTestInterstitial()
                } else {
                    preloadInterstitialIfNeeded()
                }
                return@runOnUiThread
            }
            ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                override fun onAdDismissedFullScreenContent() {
                    interstitialAd = null
                    preloadInterstitialIfNeeded()
                }

                override fun onAdFailedToShowFullScreenContent(error: AdError) {
                    interstitialAd = null
                    preloadInterstitialIfNeeded()
                }
            }
            sessionAdsShown += 1
            lastAdShownMs = System.currentTimeMillis()
            actionsSinceLastAd = 0
            ad.show(activity)
        }
    }

    private fun loadAndShowTestInterstitial() {
        runCatching {
            InterstitialAd.load(
                activity,
                AdMobConfig.GOOGLE_TEST_INTERSTITIAL_ID,
                AdRequest.Builder().build(),
                object : InterstitialAdLoadCallback() {
                    override fun onAdLoaded(ad: InterstitialAd) {
                        ad.show(activity)
                    }
                }
            )
        }
    }

    @JavascriptInterface
    fun showRewardedAd(rewardTag: String?): Boolean {
        if (!isTrustedOrigin()) return false
        val tag = rewardTag?.trim().orEmpty().ifEmpty { "default" }
        if (!canRequestAds || !config.adsEnabled || !config.rewardedEnabled || !config.placements.rewardedAvailable) {
            emitRewardedResult(false, tag, "rewarded_disabled")
            return false
        }
        val ad = rewardedAd
        if (ad == null) {
            preloadRewardedIfNeeded()
            emitRewardedResult(false, tag, "rewarded_not_ready")
            return false
        }
        activity.runOnUiThread {
            ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                override fun onAdDismissedFullScreenContent() {
                    rewardedAd = null
                    preloadRewardedIfNeeded()
                }

                override fun onAdFailedToShowFullScreenContent(error: AdError) {
                    rewardedAd = null
                    emitRewardedResult(false, tag, error.message)
                    preloadRewardedIfNeeded()
                }
            }
            ad.show(activity) {
                emitRewardedResult(true, tag)
            }
        }
        return true
    }

    /**
     * Plays a Google Official Test Ad ONLY (never uses live production unit IDs).
     */
    @JavascriptInterface
    fun showTestAd(format: String?): Boolean {
        if (!isTrustedOrigin()) return false
        if (!sdkInitialized.get()) {
            initializeMobileAdsSdkIfNeeded()
        }
        return when (format?.lowercase()?.trim()) {
            "banner" -> {
                activity.runOnUiThread { loadBanner(AdMobConfig.GOOGLE_TEST_BANNER_ID) }
                true
            }
            "interstitial" -> {
                activity.runOnUiThread { loadAndShowTestInterstitial() }
                true
            }
            "rewarded" -> {
                activity.runOnUiThread {
                    runCatching {
                        RewardedAd.load(
                            activity,
                            AdMobConfig.GOOGLE_TEST_REWARDED_ID,
                            AdRequest.Builder().build(),
                            object : RewardedAdLoadCallback() {
                                override fun onAdLoaded(ad: RewardedAd) {
                                    ad.show(activity) {
                                        emitRewardedResult(true, "admin_test_preview")
                                    }
                                }
                            }
                        )
                    }
                }
                true
            }
            "native" -> {
                activity.runOnUiThread {
                    runCatching {
                        val loader = AdLoader.Builder(activity, AdMobConfig.GOOGLE_TEST_NATIVE_ID)
                            .forNativeAd { nativeAd ->
                                cachedNativeAd?.destroy()
                                cachedNativeAd = nativeAd
                            }
                            .build()
                        loader.loadAd(AdRequest.Builder().build())
                    }
                }
                true
            }
            else -> false
        }
    }

    @JavascriptInterface
    fun getConsentStatus(): String {
        if (!isTrustedOrigin()) return "UNKNOWN"
        val info = consentInformation ?: return "UNAVAILABLE"
        return when (runCatching { info.consentStatus }.getOrDefault(ConsentInformation.ConsentStatus.UNKNOWN)) {
            ConsentInformation.ConsentStatus.OBTAINED -> "OBTAINED"
            ConsentInformation.ConsentStatus.NOT_REQUIRED -> "NOT_REQUIRED"
            ConsentInformation.ConsentStatus.REQUIRED -> "REQUIRED"
            else -> "UNKNOWN"
        }
    }

    @JavascriptInterface
    fun showPrivacyOptionsForm(): Boolean {
        if (!isTrustedOrigin()) return false
        activity.runOnUiThread {
            runCatching {
                UserMessagingPlatform.showPrivacyOptionsForm(activity) {
                    canRequestAds = consentInformation?.canRequestAds() ?: false
                    refreshBannerForCurrentScreen()
                }
            }
        }
        return true
    }
}
