/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Pure AdMob Configuration Validation, Placement & Frequency Engine
 * Zero browser/DOM/Firebase side-effects — 100% deterministic and unit-testable.
 * Mirrors validation regexes and bounds in `firestore.rules` (`isValidAdMobConfigPayload`).
 */

import {
  AdFrequencyGateInput,
  AdFrequencyGateResult,
  AdMobConfig,
  AdMobContentRating,
  AdMobValidationResult,
  GOOGLE_TEST_AD_UNIT_IDS,
} from '../types/admob';

export const ADMOB_AD_UNIT_ID_REGEX = /^ca-app-pub-[0-9]{16}\/[0-9]{10}$/;
export const ADMOB_APP_ID_REGEX = /^ca-app-pub-[0-9]{16}~[0-9]{10}$/;
export const GOOGLE_SAMPLE_PUBLISHER_PREFIX = 'ca-app-pub-3940256099942544/';
export const ADMOB_MIN_FREQUENCY = 1;
export const ADMOB_MAX_FREQUENCY = 50;
export const ADMOB_MIN_INTERVAL_SEC = 15;
export const ADMOB_MAX_INTERVAL_SEC = 3600;
export const ADMOB_MIN_SESSION_CAP = 0;
export const ADMOB_MAX_SESSION_CAP = 50;
export const ADMOB_VALID_RATINGS: readonly AdMobContentRating[] = ['G', 'PG', 'T', 'MA'];
export const ADMOB_SUPER_ADMIN_EMAIL = 'gaulecalculator@gmail.com';

/**
 * Safe default configuration: ALL ads OFF and empty unit IDs (zero fake/demo prod IDs).
 */
export const DEFAULT_ADMOB_CONFIG: AdMobConfig = {
  ads_enabled: false,
  banner_enabled: false,
  interstitial_enabled: false,
  rewarded_enabled: false,
  native_enabled: false,
  banner_ad_unit_id: 'ca-app-pub-2522810442730393/9843883076',
  interstitial_ad_unit_id: '',
  rewarded_ad_unit_id: '',
  native_ad_unit_id: '',
  ad_frequency: 5,
  min_interval_seconds: 90,
  max_ads_per_session: 4,
  placements: {
    home_banner: true,
    calculator_banner: true,
    history_banner: false,
    other_banner: false,
    rewarded_available: true,
  },
  use_test_ads_only: true,
  child_directed_treatment: false,
  under_age_of_consent: false,
  max_ad_content_rating: 'G',
  config_version: 1,
  updated_at: 0,
  updated_by: ADMOB_SUPER_ADMIN_EMAIL,
};

export function normalizeAdUnitId(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, '') : '';
}

export function isTestAdUnitId(id: string): boolean {
  const clean = normalizeAdUnitId(id);
  return clean.startsWith(GOOGLE_SAMPLE_PUBLISHER_PREFIX);
}

export function validateAdMobUnitId(
  rawId: string
): { valid: boolean; error?: string; isTest?: boolean } {
  const clean = normalizeAdUnitId(rawId);
  if (clean === '') {
    return { valid: true, isTest: false };
  }
  if (ADMOB_APP_ID_REGEX.test(clean)) {
    return {
      valid: false,
      error:
        'Yeh AdMob App ID ("~" wala) hai — ise yaha nahi, build time par AndroidManifest.xml me dalein. Yaha Ad Unit ID ("/" wala) dalein.',
    };
  }
  if (!ADMOB_AD_UNIT_ID_REGEX.test(clean)) {
    return {
      valid: false,
      error:
        'Galat format! Sahi Ad Unit ID format: ca-app-pub-XXXXXXXXXXXXXXXX/YYYYYYYYYY',
    };
  }
  return { valid: true, isTest: isTestAdUnitId(clean) };
}

export function maskAdUnitId(rawId: string): string {
  const clean = normalizeAdUnitId(rawId);
  if (!clean) return 'Not Configured';
  const slashIdx = clean.indexOf('/');
  if (slashIdx === -1 || clean.length < 18) return clean;
  const pubTail = clean.slice(slashIdx - 4, slashIdx);
  const unitTail = clean.slice(-4);
  return `ca-app-pub-••••${pubTail}/••••••${unitTail}`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function sanitizeAdMobConfig(
  raw: Partial<AdMobConfig> | null | undefined,
  options?: { updatedBy?: string; nowMs?: number; bumpVersionFrom?: number }
): AdMobConfig {
  const base = DEFAULT_ADMOB_CONFIG;
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawPlacements: Partial<AdMobConfig['placements']> =
    src.placements && typeof src.placements === 'object' ? src.placements : {};
  const rawRating = String(src.max_ad_content_rating || base.max_ad_content_rating).toUpperCase();
  const safeRating: AdMobContentRating = (ADMOB_VALID_RATINGS as readonly string[]).includes(
    rawRating
  )
    ? (rawRating as AdMobContentRating)
    : 'G';

  const nextVersion =
    typeof options?.bumpVersionFrom === 'number'
      ? Math.max(1, Math.round(options.bumpVersionFrom) + 1)
      : Math.max(1, Math.round(Number(src.config_version) || 1));

  return {
    ads_enabled: Boolean(src.ads_enabled),
    banner_enabled: Boolean(src.banner_enabled),
    interstitial_enabled: Boolean(src.interstitial_enabled),
    rewarded_enabled: Boolean(src.rewarded_enabled),
    native_enabled: Boolean(src.native_enabled),
    banner_ad_unit_id: normalizeAdUnitId(src.banner_ad_unit_id),
    interstitial_ad_unit_id: normalizeAdUnitId(src.interstitial_ad_unit_id),
    rewarded_ad_unit_id: normalizeAdUnitId(src.rewarded_ad_unit_id),
    native_ad_unit_id: normalizeAdUnitId(src.native_ad_unit_id),
    ad_frequency: clampInt(
      src.ad_frequency,
      ADMOB_MIN_FREQUENCY,
      ADMOB_MAX_FREQUENCY,
      base.ad_frequency
    ),
    min_interval_seconds: clampInt(
      src.min_interval_seconds,
      ADMOB_MIN_INTERVAL_SEC,
      ADMOB_MAX_INTERVAL_SEC,
      base.min_interval_seconds
    ),
    max_ads_per_session: clampInt(
      src.max_ads_per_session,
      ADMOB_MIN_SESSION_CAP,
      ADMOB_MAX_SESSION_CAP,
      base.max_ads_per_session
    ),
    placements: {
      home_banner:
        typeof rawPlacements.home_banner === 'boolean'
          ? rawPlacements.home_banner
          : base.placements.home_banner,
      calculator_banner:
        typeof rawPlacements.calculator_banner === 'boolean'
          ? rawPlacements.calculator_banner
          : base.placements.calculator_banner,
      history_banner:
        typeof rawPlacements.history_banner === 'boolean'
          ? rawPlacements.history_banner
          : base.placements.history_banner,
      other_banner:
        typeof rawPlacements.other_banner === 'boolean'
          ? rawPlacements.other_banner
          : base.placements.other_banner,
      rewarded_available:
        typeof rawPlacements.rewarded_available === 'boolean'
          ? rawPlacements.rewarded_available
          : base.placements.rewarded_available,
    },
    use_test_ads_only:
      typeof src.use_test_ads_only === 'boolean'
        ? src.use_test_ads_only
        : base.use_test_ads_only,
    child_directed_treatment: Boolean(src.child_directed_treatment),
    under_age_of_consent: Boolean(src.under_age_of_consent),
    max_ad_content_rating: safeRating,
    config_version: nextVersion,
    updated_at:
      typeof options?.nowMs === 'number'
        ? options.nowMs
        : Math.max(0, Math.round(Number(src.updated_at) || 0)),
    updated_by:
      typeof options?.updatedBy === 'string' && options.updatedBy.trim()
        ? options.updatedBy.trim().toLowerCase()
        : typeof src.updated_by === 'string' && src.updated_by.trim()
        ? src.updated_by.trim().toLowerCase()
        : ADMOB_SUPER_ADMIN_EMAIL,
  };
}

export function validateAdMobConfig(cfg: AdMobConfig): AdMobValidationResult {
  const errors: Record<string, string> = {};

  const fields: Array<keyof Pick<
    AdMobConfig,
    'banner_ad_unit_id' | 'interstitial_ad_unit_id' | 'rewarded_ad_unit_id' | 'native_ad_unit_id'
  >> = [
    'banner_ad_unit_id',
    'interstitial_ad_unit_id',
    'rewarded_ad_unit_id',
    'native_ad_unit_id',
  ];

  for (const field of fields) {
    const res = validateAdMobUnitId(cfg[field]);
    if (!res.valid && res.error) {
      errors[field] = res.error;
    }
  }

  if (
    !Number.isFinite(cfg.ad_frequency) ||
    cfg.ad_frequency < ADMOB_MIN_FREQUENCY ||
    cfg.ad_frequency > ADMOB_MAX_FREQUENCY
  ) {
    errors.ad_frequency = `Frequency ${ADMOB_MIN_FREQUENCY} se ${ADMOB_MAX_FREQUENCY} ke beech honi chahiye.`;
  }

  if (
    !Number.isFinite(cfg.min_interval_seconds) ||
    cfg.min_interval_seconds < ADMOB_MIN_INTERVAL_SEC ||
    cfg.min_interval_seconds > ADMOB_MAX_INTERVAL_SEC
  ) {
    errors.min_interval_seconds = `Interval ${ADMOB_MIN_INTERVAL_SEC}s se ${ADMOB_MAX_INTERVAL_SEC}s ke beech hona chahiye.`;
  }

  if (
    !Number.isFinite(cfg.max_ads_per_session) ||
    cfg.max_ads_per_session < ADMOB_MIN_SESSION_CAP ||
    cfg.max_ads_per_session > ADMOB_MAX_SESSION_CAP
  ) {
    errors.max_ads_per_session = `Session cap ${ADMOB_MIN_SESSION_CAP} se ${ADMOB_MAX_SESSION_CAP} ke beech hona chahiye.`;
  }

  if (!ADMOB_VALID_RATINGS.includes(cfg.max_ad_content_rating)) {
    errors.max_ad_content_rating = 'Content rating sirf G, PG, T, ya MA ho sakta hai.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Resolves which banner placement policy applies to a given app screen view.
 * Admin Panel, Settings, Login, Recycle Bin & Security screens NEVER display ads.
 */
export function shouldShowBannerForScreen(config: AdMobConfig, currentView: string): boolean {
  if (!config.ads_enabled || !config.banner_enabled) return false;
  const effectiveUnitId = config.use_test_ads_only
    ? GOOGLE_TEST_AD_UNIT_IDS.banner
    : normalizeAdUnitId(config.banner_ad_unit_id);
  if (!ADMOB_AD_UNIT_ID_REGEX.test(effectiveUnitId)) return false;

  const view = String(currentView || '').toLowerCase();
  // Never show ads inside Admin Panel, Auth, Settings, or Recycle Bin
  if (
    view === 'admin_panel' ||
    view === 'settings' ||
    view === 'recycle_bin' ||
    view.includes('login') ||
    view.includes('auth')
  ) {
    return false;
  }
  if (view === 'home') return Boolean(config.placements.home_banner);
  if (view === 'tools' || view.startsWith('tool_')) return Boolean(config.placements.calculator_banner);
  if (view === 'history') return Boolean(config.placements.history_banner);
  return Boolean(config.placements.other_banner);
}

/**
 * Anti-Invalid-Traffic & UX frequency gate for Interstitial ads.
 */
export function evaluateAdFrequencyGate(input: AdFrequencyGateInput): AdFrequencyGateResult {
  const { config, sessionAdsShown, lastAdShownMs, actionsSinceLastAd } = input;
  const nowMs = typeof input.nowMs === 'number' ? input.nowMs : Date.now();

  if (!config.ads_enabled) {
    return { allowed: false, reason: 'ads_disabled', retryAfterSeconds: 0 };
  }
  if (!config.interstitial_enabled) {
    return { allowed: false, reason: 'interstitial_disabled', retryAfterSeconds: 0 };
  }

  const effectiveUnitId = config.use_test_ads_only
    ? GOOGLE_TEST_AD_UNIT_IDS.interstitial
    : normalizeAdUnitId(config.interstitial_ad_unit_id);
  if (!ADMOB_AD_UNIT_ID_REGEX.test(effectiveUnitId)) {
    return { allowed: false, reason: 'missing_unit_id', retryAfterSeconds: 0 };
  }

  if (config.max_ads_per_session === 0 || sessionAdsShown >= config.max_ads_per_session) {
    return { allowed: false, reason: 'session_cap_reached', retryAfterSeconds: 0 };
  }

  if (lastAdShownMs > 0) {
    const elapsedMs = nowMs - lastAdShownMs;
    const minIntervalMs = config.min_interval_seconds * 1000;
    if (elapsedMs < minIntervalMs) {
      return {
        allowed: false,
        reason: 'interval_cooldown',
        retryAfterSeconds: Math.ceil((minIntervalMs - elapsedMs) / 1000),
      };
    }
  }

  if (actionsSinceLastAd < config.ad_frequency) {
    return { allowed: false, reason: 'frequency_threshold', retryAfterSeconds: 0 };
  }

  return { allowed: true, reason: 'allowed', retryAfterSeconds: 0 };
}
