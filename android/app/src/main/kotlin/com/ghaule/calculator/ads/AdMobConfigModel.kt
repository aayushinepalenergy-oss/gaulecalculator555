package com.ghaule.calculator.ads

import android.content.Context
import com.ghaule.calculator.BuildConfig
import org.json.JSONObject

/**
 * Kotlin model mirroring `/app_config/admob` in Firestore and `src/types/admob.ts`.
 * AdMob App ID (`~` format) is strictly build-time in `AndroidManifest.xml` — never stored here.
 */
data class AdMobPlacements(
    val homeBanner: Boolean = true,
    val calculatorBanner: Boolean = true,
    val historyBanner: Boolean = false,
    val otherBanner: Boolean = false,
    val rewardedAvailable: Boolean = true
)

data class AdMobConfig(
    val adsEnabled: Boolean = false,
    val bannerEnabled: Boolean = false,
    val interstitialEnabled: Boolean = false,
    val rewardedEnabled: Boolean = false,
    val nativeEnabled: Boolean = false,
    val bannerAdUnitId: String = "ca-app-pub-2522810442730393/9843883076",
    val interstitialAdUnitId: String = "",
    val rewardedAdUnitId: String = "",
    val nativeAdUnitId: String = "",
    val adFrequency: Int = 5,
    val minIntervalSeconds: Int = 90,
    val maxAdsPerSession: Int = 4,
    val placements: AdMobPlacements = AdMobPlacements(),
    val useTestAdsOnly: Boolean = true,
    val childDirectedTreatment: Boolean = false,
    val underAgeOfConsent: Boolean = false,
    val maxAdContentRating: String = "G",
    val configVersion: Int = 1,
    val updatedAt: Long = 0L,
    val updatedBy: String = ""
) {
    fun toJsonString(): String {
        val placementsObj = JSONObject().apply {
            put("home_banner", placements.homeBanner)
            put("calculator_banner", placements.calculatorBanner)
            put("history_banner", placements.historyBanner)
            put("other_banner", placements.otherBanner)
            put("rewarded_available", placements.rewardedAvailable)
        }
        return JSONObject().apply {
            put("ads_enabled", adsEnabled)
            put("banner_enabled", bannerEnabled)
            put("interstitial_enabled", interstitialEnabled)
            put("rewarded_enabled", rewardedEnabled)
            put("native_enabled", nativeEnabled)
            put("banner_ad_unit_id", bannerAdUnitId)
            put("interstitial_ad_unit_id", interstitialAdUnitId)
            put("rewarded_ad_unit_id", rewardedAdUnitId)
            put("native_ad_unit_id", nativeAdUnitId)
            put("ad_frequency", adFrequency)
            put("min_interval_seconds", minIntervalSeconds)
            put("max_ads_per_session", maxAdsPerSession)
            put("placements", placementsObj)
            put("use_test_ads_only", useTestAdsOnly)
            put("child_directed_treatment", childDirectedTreatment)
            put("under_age_of_consent", underAgeOfConsent)
            put("max_ad_content_rating", maxAdContentRating)
            put("config_version", configVersion)
            put("updated_at", updatedAt)
            put("updated_by", updatedBy)
        }.toString()
    }

    /**
     * Resolves the effective unit ID for a format.
     * Debug builds and `useTestAdsOnly = true` ALWAYS enforce Google official sample test IDs.
     */
    fun resolveUnitId(format: String, forceTest: Boolean = false): String {
        val testOnly = forceTest || BuildConfig.DEBUG || useTestAdsOnly
        if (testOnly) {
            return when (format.lowercase()) {
                "banner" -> GOOGLE_TEST_BANNER_ID
                "interstitial" -> GOOGLE_TEST_INTERSTITIAL_ID
                "rewarded" -> GOOGLE_TEST_REWARDED_ID
                "native" -> GOOGLE_TEST_NATIVE_ID
                else -> ""
            }
        }
        val raw = when (format.lowercase()) {
            "banner" -> bannerAdUnitId
            "interstitial" -> interstitialAdUnitId
            "rewarded" -> rewardedAdUnitId
            "native" -> nativeAdUnitId
            else -> ""
        }
        return if (isValidUnitId(raw)) raw.trim() else ""
    }

    fun shouldShowBannerOnScreen(currentView: String): Boolean {
        if (!adsEnabled || !bannerEnabled) return false
        if (resolveUnitId("banner").isEmpty()) return false
        val v = currentView.lowercase()
        // Never show ads on Admin, Settings, Recycle Bin, or Login/Auth screens
        if (
            v == "admin_panel" ||
            v == "settings" ||
            v == "recycle_bin" ||
            v.contains("login") ||
            v.contains("auth")
        ) {
            return false
        }
        return when {
            v == "home" -> placements.homeBanner
            v == "tools" || v.startsWith("tool_") -> placements.calculatorBanner
            v == "history" -> placements.historyBanner
            else -> placements.otherBanner
        }
    }

    companion object {
        const val GOOGLE_TEST_BANNER_ID = "ca-app-pub-3940256099942544/6300978111"
        const val GOOGLE_TEST_INTERSTITIAL_ID = "ca-app-pub-3940256099942544/1033173712"
        const val GOOGLE_TEST_REWARDED_ID = "ca-app-pub-3940256099942544/5224354917"
        const val GOOGLE_TEST_NATIVE_ID = "ca-app-pub-3940256099942544/2247696110"

        private val UNIT_ID_REGEX = Regex("^ca-app-pub-[0-9]{16}/[0-9]{10}$")
        private val VALID_RATINGS = setOf("G", "PG", "T", "MA")

        private const val PREFS_NAME = "gaule_admob_config_prefs"
        private const val KEY_CONFIG_JSON = "admob_config_json"
        private const val KEY_LAST_FETCH_MS = "admob_last_fetch_ms"

        fun isValidUnitId(raw: String?): Boolean {
            if (raw.isNullOrBlank()) return false
            return UNIT_ID_REGEX.matches(raw.trim())
        }

        private fun cleanUnitIdOrEmpty(raw: String?): String {
            val trimmed = raw?.trim().orEmpty()
            return if (isValidUnitId(trimmed)) trimmed else ""
        }

        fun fromMap(map: Map<String, Any?>?): AdMobConfig {
            if (map == null) return AdMobConfig()
            val placementsMap = map["placements"] as? Map<*, *>
            val rating = (map["max_ad_content_rating"] as? String)?.uppercase()?.trim()
            return AdMobConfig(
                adsEnabled = map["ads_enabled"] as? Boolean ?: false,
                bannerEnabled = map["banner_enabled"] as? Boolean ?: false,
                interstitialEnabled = map["interstitial_enabled"] as? Boolean ?: false,
                rewardedEnabled = map["rewarded_enabled"] as? Boolean ?: false,
                nativeEnabled = map["native_enabled"] as? Boolean ?: false,
                bannerAdUnitId = cleanUnitIdOrEmpty(map["banner_ad_unit_id"] as? String),
                interstitialAdUnitId = cleanUnitIdOrEmpty(map["interstitial_ad_unit_id"] as? String),
                rewardedAdUnitId = cleanUnitIdOrEmpty(map["rewarded_ad_unit_id"] as? String),
                nativeAdUnitId = cleanUnitIdOrEmpty(map["native_ad_unit_id"] as? String),
                adFrequency = ((map["ad_frequency"] as? Number)?.toInt() ?: 5).coerceIn(1, 50),
                minIntervalSeconds = ((map["min_interval_seconds"] as? Number)?.toInt() ?: 90).coerceIn(15, 3600),
                maxAdsPerSession = ((map["max_ads_per_session"] as? Number)?.toInt() ?: 4).coerceIn(0, 50),
                placements = AdMobPlacements(
                    homeBanner = placementsMap?.get("home_banner") as? Boolean ?: true,
                    calculatorBanner = placementsMap?.get("calculator_banner") as? Boolean ?: true,
                    historyBanner = placementsMap?.get("history_banner") as? Boolean ?: false,
                    otherBanner = placementsMap?.get("other_banner") as? Boolean ?: false,
                    rewardedAvailable = placementsMap?.get("rewarded_available") as? Boolean ?: true
                ),
                useTestAdsOnly = map["use_test_ads_only"] as? Boolean ?: true,
                childDirectedTreatment = map["child_directed_treatment"] as? Boolean ?: false,
                underAgeOfConsent = map["under_age_of_consent"] as? Boolean ?: false,
                maxAdContentRating = if (rating in VALID_RATINGS) rating!! else "G",
                configVersion = ((map["config_version"] as? Number)?.toInt() ?: 1).coerceAtLeast(1),
                updatedAt = ((map["updated_at"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L),
                updatedBy = (map["updated_by"] as? String).orEmpty()
            )
        }

        fun fromJsonString(raw: String?): AdMobConfig {
            if (raw.isNullOrBlank()) return AdMobConfig()
            return try {
                val obj = JSONObject(raw)
                val pObj = obj.optJSONObject("placements")
                val rating = obj.optString("max_ad_content_rating", "G").uppercase().trim()
                AdMobConfig(
                    adsEnabled = obj.optBoolean("ads_enabled", false),
                    bannerEnabled = obj.optBoolean("banner_enabled", false),
                    interstitialEnabled = obj.optBoolean("interstitial_enabled", false),
                    rewardedEnabled = obj.optBoolean("rewarded_enabled", false),
                    nativeEnabled = obj.optBoolean("native_enabled", false),
                    bannerAdUnitId = cleanUnitIdOrEmpty(obj.optString("banner_ad_unit_id", "")),
                    interstitialAdUnitId = cleanUnitIdOrEmpty(obj.optString("interstitial_ad_unit_id", "")),
                    rewardedAdUnitId = cleanUnitIdOrEmpty(obj.optString("rewarded_ad_unit_id", "")),
                    nativeAdUnitId = cleanUnitIdOrEmpty(obj.optString("native_ad_unit_id", "")),
                    adFrequency = obj.optInt("ad_frequency", 5).coerceIn(1, 50),
                    minIntervalSeconds = obj.optInt("min_interval_seconds", 90).coerceIn(15, 3600),
                    maxAdsPerSession = obj.optInt("max_ads_per_session", 4).coerceIn(0, 50),
                    placements = AdMobPlacements(
                        homeBanner = pObj?.optBoolean("home_banner", true) ?: true,
                        calculatorBanner = pObj?.optBoolean("calculator_banner", true) ?: true,
                        historyBanner = pObj?.optBoolean("history_banner", false) ?: false,
                        otherBanner = pObj?.optBoolean("other_banner", false) ?: false,
                        rewardedAvailable = pObj?.optBoolean("rewarded_available", true) ?: true
                    ),
                    useTestAdsOnly = obj.optBoolean("use_test_ads_only", true),
                    childDirectedTreatment = obj.optBoolean("child_directed_treatment", false),
                    underAgeOfConsent = obj.optBoolean("under_age_of_consent", false),
                    maxAdContentRating = if (rating in VALID_RATINGS) rating else "G",
                    configVersion = obj.optInt("config_version", 1).coerceAtLeast(1),
                    updatedAt = obj.optLong("updated_at", 0L).coerceAtLeast(0L),
                    updatedBy = obj.optString("updated_by", "")
                )
            } catch (_: Throwable) {
                AdMobConfig()
            }
        }

        fun loadCached(context: Context): AdMobConfig {
            return try {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                fromJsonString(prefs.getString(KEY_CONFIG_JSON, null))
            } catch (_: Throwable) {
                AdMobConfig()
            }
        }

        fun saveCached(context: Context, config: AdMobConfig) {
            runCatching {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                prefs.edit()
                    .putString(KEY_CONFIG_JSON, config.toJsonString())
                    .putLong(KEY_LAST_FETCH_MS, System.currentTimeMillis())
                    .apply()
            }
        }

        fun getLastFetchMs(context: Context): Long {
            return try {
                val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                prefs.getLong(KEY_LAST_FETCH_MS, 0L)
            } catch (_: Throwable) {
                0L
            }
        }
    }
}
