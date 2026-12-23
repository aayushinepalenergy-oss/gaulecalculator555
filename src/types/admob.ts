/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Dynamic AdMob Ads Management Types
 * Single source of truth mirroring `/app_config/admob` in Firestore & Android Kotlin models.
 * Note: AdMob App ID (`ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY`) is strictly build-time in
 * `AndroidManifest.xml` and is NEVER stored in or editable via Firestore/Remote Config.
 */

export type AdMobContentRating = 'G' | 'PG' | 'T' | 'MA';

export type AdMobUnitFormat = 'banner' | 'interstitial' | 'rewarded' | 'native';

export interface AdMobPlacements {
  home_banner: boolean;
  calculator_banner: boolean;
  history_banner: boolean;
  other_banner: boolean;
  rewarded_available: boolean;
}

export interface AdMobConfig {
  ads_enabled: boolean;
  banner_enabled: boolean;
  interstitial_enabled: boolean;
  rewarded_enabled: boolean;
  native_enabled: boolean;
  banner_ad_unit_id: string;
  interstitial_ad_unit_id: string;
  rewarded_ad_unit_id: string;
  native_ad_unit_id: string;
  ad_frequency: number;
  min_interval_seconds: number;
  max_ads_per_session: number;
  placements: AdMobPlacements;
  use_test_ads_only: boolean;
  child_directed_treatment: boolean;
  under_age_of_consent: boolean;
  max_ad_content_rating: AdMobContentRating;
  config_version: number;
  updated_at: number;
  updated_by: string;
}

export interface AdMobValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface AdFrequencyGateInput {
  config: AdMobConfig;
  sessionAdsShown: number;
  lastAdShownMs: number;
  actionsSinceLastAd: number;
  nowMs?: number;
}

export interface AdFrequencyGateResult {
  allowed: boolean;
  reason:
    | 'allowed'
    | 'ads_disabled'
    | 'interstitial_disabled'
    | 'missing_unit_id'
    | 'session_cap_reached'
    | 'interval_cooldown'
    | 'frequency_threshold';
  retryAfterSeconds: number;
}

export interface AdMobReportingStats {
  connected: boolean;
  adRequests: number | null;
  matchedRequests: number | null;
  impressions: number | null;
  estimatedEarnings: string | null;
  matchRate: number | null;
  showRate: number | null;
  note: string;
}

export interface AdMobSaveResult {
  success: boolean;
  config?: AdMobConfig;
  error?: string;
}

/**
 * Official Google AdMob Sample / Test Ad Unit IDs (Android).
 * Safe exclusively for development, QA, and Super Admin Preview.
 * Publisher ID `3940256099942544` is Google's official sample publisher.
 */
export const GOOGLE_TEST_AD_UNIT_IDS = {
  appIdPlaceholder: 'ca-app-pub-3940256099942544~3347511713',
  banner: 'ca-app-pub-3940256099942544/6300978111',
  interstitial: 'ca-app-pub-3940256099942544/1033173712',
  rewarded: 'ca-app-pub-3940256099942544/5224354917',
  native: 'ca-app-pub-3940256099942544/2247696110',
} as const;
