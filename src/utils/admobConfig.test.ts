import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ADMOB_CONFIG,
  evaluateAdFrequencyGate,
  isTestAdUnitId,
  maskAdUnitId,
  sanitizeAdMobConfig,
  shouldShowBannerForScreen,
  validateAdMobConfig,
  validateAdMobUnitId,
} from './admobConfigEngine';
import { GOOGLE_TEST_AD_UNIT_IDS } from '../types/admob';

test('validateAdMobUnitId accepts empty string and valid ca-app-pub IDs, rejects App ID (~) and junk', () => {
  assert.equal(validateAdMobUnitId('').valid, true);
  assert.equal(validateAdMobUnitId(GOOGLE_TEST_AD_UNIT_IDS.banner).valid, true);
  assert.equal(validateAdMobUnitId(GOOGLE_TEST_AD_UNIT_IDS.banner).isTest, true);
  assert.equal(validateAdMobUnitId('ca-app-pub-1234567890123456/0987654321').valid, true);
  assert.equal(validateAdMobUnitId('ca-app-pub-1234567890123456/0987654321').isTest, false);

  // Reject App ID pasted into Ad Unit field
  const appIdCheck = validateAdMobUnitId('ca-app-pub-3940256099942544~3347511713');
  assert.equal(appIdCheck.valid, false);
  assert.ok(appIdCheck.error?.includes('AndroidManifest.xml'));

  // Reject malformed / XSS / partial strings
  assert.equal(validateAdMobUnitId('javascript:alert(1)').valid, false);
  assert.equal(validateAdMobUnitId('ca-app-pub-123/456').valid, false);
  assert.equal(validateAdMobUnitId('random-id').valid, false);
});

test('DEFAULT_ADMOB_CONFIG keeps all ads OFF with configured real Banner ID, test mode ON, and passes validation', () => {
  assert.equal(DEFAULT_ADMOB_CONFIG.ads_enabled, false);
  assert.equal(DEFAULT_ADMOB_CONFIG.banner_enabled, false);
  assert.equal(DEFAULT_ADMOB_CONFIG.interstitial_enabled, false);
  assert.equal(DEFAULT_ADMOB_CONFIG.rewarded_enabled, false);
  assert.equal(DEFAULT_ADMOB_CONFIG.native_enabled, false);
  assert.equal(DEFAULT_ADMOB_CONFIG.use_test_ads_only, true);
  assert.equal(DEFAULT_ADMOB_CONFIG.banner_ad_unit_id, 'ca-app-pub-2522810442730393/9843883076');
  assert.equal(DEFAULT_ADMOB_CONFIG.interstitial_ad_unit_id, '');
  assert.equal(DEFAULT_ADMOB_CONFIG.rewarded_ad_unit_id, '');
  assert.equal(DEFAULT_ADMOB_CONFIG.native_ad_unit_id, '');
  assert.equal(validateAdMobConfig(DEFAULT_ADMOB_CONFIG).valid, true);
});

test('sanitizeAdMobConfig clamps numeric bounds, normalizes IDs, and bumps version safely', () => {
  const cleaned = sanitizeAdMobConfig(
    {
      ads_enabled: true,
      banner_ad_unit_id: '  ca-app-pub-1234567890123456/1111111111  ',
      ad_frequency: 999,
      min_interval_seconds: 1,
      max_ads_per_session: -5,
      max_ad_content_rating: 'INVALID' as any,
    },
    { updatedBy: 'gaulecalculator@gmail.com', nowMs: 1700000000000, bumpVersionFrom: 3 }
  );

  assert.equal(cleaned.banner_ad_unit_id, 'ca-app-pub-1234567890123456/1111111111');
  assert.equal(cleaned.ad_frequency, 50);
  assert.equal(cleaned.min_interval_seconds, 15);
  assert.equal(cleaned.max_ads_per_session, 0);
  assert.equal(cleaned.max_ad_content_rating, 'G');
  assert.equal(cleaned.config_version, 4);
  assert.equal(cleaned.updated_at, 1700000000000);
});

test('shouldShowBannerForScreen strictly respects toggles, unit ID presence, and blocks Admin/Settings/RecycleBin', () => {
  const cfg = sanitizeAdMobConfig({
    ...DEFAULT_ADMOB_CONFIG,
    ads_enabled: true,
    banner_enabled: true,
    use_test_ads_only: false,
    banner_ad_unit_id: 'ca-app-pub-1234567890123456/1111111111',
    placements: {
      home_banner: true,
      calculator_banner: true,
      history_banner: false,
      other_banner: false,
      rewarded_available: true,
    },
  });

  assert.equal(shouldShowBannerForScreen(cfg, 'home'), true);
  assert.equal(shouldShowBannerForScreen(cfg, 'tools'), true);
  assert.equal(shouldShowBannerForScreen(cfg, 'tool_doodh'), true);
  assert.equal(shouldShowBannerForScreen(cfg, 'history'), false);
  assert.equal(shouldShowBannerForScreen(cfg, 'notebook'), false);
  assert.equal(shouldShowBannerForScreen(cfg, 'admin_panel'), false);
  assert.equal(shouldShowBannerForScreen(cfg, 'settings'), false);
  assert.equal(shouldShowBannerForScreen(cfg, 'recycle_bin'), false);

  // Missing production ID blocks banner even if enabled
  const noIdCfg = sanitizeAdMobConfig({ ...cfg, banner_ad_unit_id: '' });
  assert.equal(shouldShowBannerForScreen(noIdCfg, 'home'), false);
});

test('evaluateAdFrequencyGate enforces master switch, session cap, cooldown interval, and action threshold', () => {
  const cfg = sanitizeAdMobConfig({
    ...DEFAULT_ADMOB_CONFIG,
    ads_enabled: true,
    interstitial_enabled: true,
    use_test_ads_only: true,
    ad_frequency: 4,
    min_interval_seconds: 60,
    max_ads_per_session: 2,
  });

  // Blocked by action threshold
  assert.equal(
    evaluateAdFrequencyGate({
      config: cfg,
      sessionAdsShown: 0,
      lastAdShownMs: 0,
      actionsSinceLastAd: 2,
      nowMs: 100_000,
    }).reason,
    'frequency_threshold'
  );

  // Allowed when all guards pass
  assert.equal(
    evaluateAdFrequencyGate({
      config: cfg,
      sessionAdsShown: 0,
      lastAdShownMs: 0,
      actionsSinceLastAd: 4,
      nowMs: 100_000,
    }).allowed,
    true
  );

  // Blocked by cooldown interval
  const cooldown = evaluateAdFrequencyGate({
    config: cfg,
    sessionAdsShown: 1,
    lastAdShownMs: 80_000,
    actionsSinceLastAd: 10,
    nowMs: 100_000,
  });
  assert.equal(cooldown.allowed, false);
  assert.equal(cooldown.reason, 'interval_cooldown');
  assert.equal(cooldown.retryAfterSeconds, 40);

  // Blocked by session cap
  assert.equal(
    evaluateAdFrequencyGate({
      config: cfg,
      sessionAdsShown: 2,
      lastAdShownMs: 0,
      actionsSinceLastAd: 10,
      nowMs: 200_000,
    }).reason,
    'session_cap_reached'
  );

  // Test ID helpers
  assert.equal(isTestAdUnitId(GOOGLE_TEST_AD_UNIT_IDS.rewarded), true);
  assert.ok(maskAdUnitId('ca-app-pub-1234567890123456/0987654321').includes('••••'));
});
