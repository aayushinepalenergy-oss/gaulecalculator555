/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Admin Panel: AdMob Ads Manager
 * Full remote management for `/app_config/admob`:
 *  A. Main Advertisement Control (Master + 4 format toggles)
 *  B. AdMob Ad Unit ID Configuration (Add, Edit, Update, Delete, Save Settings)
 *  C. Display Placements, Frequency, Interval, Session Cap & Policy/Safety Controls
 *  D. Reporting Statistics (honestly shows "Not Connected" — zero fake numbers)
 *  E. Admin Test Ad Preview (Google Official Test Unit IDs ONLY)
 *
 * App ID (`~` format) is explicitly build-time in `AndroidManifest.xml` ONLY.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Cloud,
  CloudOff,
  Edit3,
  Eye,
  Info,
  Megaphone,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Sliders,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { Language, UserProfile } from '../../types';
import {
  AdMobConfig,
  AdMobContentRating,
  AdMobUnitFormat,
  GOOGLE_TEST_AD_UNIT_IDS,
} from '../../types/admob';
import {
  ADMOB_MAX_FREQUENCY,
  ADMOB_MAX_INTERVAL_SEC,
  ADMOB_MAX_SESSION_CAP,
  ADMOB_MIN_FREQUENCY,
  ADMOB_MIN_INTERVAL_SEC,
  ADMOB_MIN_SESSION_CAP,
  ADMOB_VALID_RATINGS,
  isTestAdUnitId,
  maskAdUnitId,
  normalizeAdUnitId,
  validateAdMobConfig,
  validateAdMobUnitId,
} from '../../utils/admobConfigEngine';
import { admobConfigManager, AdMobSyncMeta } from '../../utils/admobConfigManager';
import { isAndroidNativeApp } from '../../utils/androidBridge';
import { playSuccessSound, playTapSound } from '../../utils/audio';

interface AdMobAdsManagerTabProps {
  language: Language;
  user: UserProfile;
  showToast: (msg: string) => void;
}

type UnitFieldKey =
  | 'banner_ad_unit_id'
  | 'interstitial_ad_unit_id'
  | 'rewarded_ad_unit_id'
  | 'native_ad_unit_id';

const UNIT_META: Array<{
  key: UnitFieldKey;
  format: AdMobUnitFormat;
  label: string;
  helper: string;
  testId: string;
}> = [
  {
    key: 'banner_ad_unit_id',
    format: 'banner',
    label: 'Banner Ad Unit ID',
    helper: 'Anchored adaptive banner (WebView ke neeche alag native space me)',
    testId: GOOGLE_TEST_AD_UNIT_IDS.banner,
  },
  {
    key: 'interstitial_ad_unit_id',
    format: 'interstitial',
    label: 'Interstitial Ad Unit ID',
    helper: 'Full-screen ad (frequency + interval + session cap protected)',
    testId: GOOGLE_TEST_AD_UNIT_IDS.interstitial,
  },
  {
    key: 'rewarded_ad_unit_id',
    format: 'rewarded',
    label: 'Rewarded Ad Unit ID',
    helper: 'User-initiated opt-in reward ad',
    testId: GOOGLE_TEST_AD_UNIT_IDS.rewarded,
  },
  {
    key: 'native_ad_unit_id',
    format: 'native',
    label: 'Native Ad Unit ID',
    helper: 'Non-intrusive native ad slot (Android SDK)',
    testId: GOOGLE_TEST_AD_UNIT_IDS.native,
  },
];

interface ToggleRowProps {
  label: string;
  sublabel?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({ label, sublabel, checked, disabled, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => {
      playTapSound();
      onChange(!checked);
    }}
    className={`w-full flex items-center justify-between gap-3 p-3 rounded-xl text-left transition-colors cursor-pointer ${
      disabled ? 'opacity-50 cursor-not-allowed' : ''
    } bg-white/45 dark:bg-slate-800/45 border border-slate-200/70 dark:border-slate-700/60`}
  >
    <div className="min-w-0">
      <div className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">{label}</div>
      {sublabel && (
        <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8] mt-0.5 leading-snug">
          {sublabel}
        </div>
      )}
    </div>
    <span
      className={`shrink-0 inline-flex items-center px-2.5 h-7 rounded-full text-[10px] font-extrabold tracking-wide transition-colors ${
        checked
          ? 'bg-emerald-600 text-white'
          : 'bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
      }`}
    >
      {checked ? 'ON' : 'OFF'}
    </span>
  </button>
);

export const AdMobAdsManagerTab: React.FC<AdMobAdsManagerTabProps> = ({ showToast }) => {
  const [savedConfig, setSavedConfig] = useState<AdMobConfig>(() =>
    admobConfigManager.getConfig()
  );
  const [draft, setDraft] = useState<AdMobConfig>(() => admobConfigManager.getConfig());
  const [syncMeta, setSyncMeta] = useState<AdMobSyncMeta>(() => admobConfigManager.getSyncMeta());
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [editingUnitKey, setEditingUnitKey] = useState<UnitFieldKey | null>(null);
  const [editingUnitValue, setEditingUnitValue] = useState('');
  const [editingUnitError, setEditingUnitError] = useState<string | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);
  const savedConfigRef = React.useRef<AdMobConfig>(savedConfig);
  savedConfigRef.current = savedConfig;

  const isNativeApk = useMemo(() => isAndroidNativeApp(), []);
  const reportingStats = useMemo(() => admobConfigManager.getReportingStats(), []);
  const validation = useMemo(() => validateAdMobConfig(draft), [draft]);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedConfig),
    [draft, savedConfig]
  );

  useEffect(() => {
    const unsub = admobConfigManager.subscribe((cloudCfg, meta) => {
      const prevSavedJson = JSON.stringify(savedConfigRef.current);
      savedConfigRef.current = cloudCfg;
      setSavedConfig(cloudCfg);
      setSyncMeta(meta);
      // Avoid overwriting unsaved edits in progress
      setDraft((prev) => (JSON.stringify(prev) === prevSavedJson ? cloudCfg : prev));
    });
    void admobConfigManager.refreshFromCloud(false);
    return unsub;
  }, []);

  const handleRefresh = async () => {
    playTapSound();
    setSaveMessage(null);
    const res = await admobConfigManager.refreshFromCloud(true);
    if (res.success) {
      const fresh = admobConfigManager.getConfig();
      setSavedConfig(fresh);
      setDraft(fresh);
      showToast(
        res.exists
          ? 'Latest AdMob settings cloud se load ho gayi.'
          : 'Cloud me /app_config/admob abhi initialize nahi hai — default safe OFF settings.'
      );
    } else {
      showToast(res.error || 'Refresh failed');
    }
  };

  const handleSaveAll = async () => {
    playTapSound();
    setSaveMessage(null);
    if (!validation.valid) {
      const firstErr = Object.values(validation.errors)[0];
      setSaveMessage({ type: 'err', text: firstErr });
      showToast(firstErr);
      return;
    }

    setIsSaving(true);
    try {
      const res = await admobConfigManager.saveConfig(draft);
      if (res.success && res.config) {
        setSavedConfig(res.config);
        setDraft(res.config);
        playSuccessSound();
        const msg = `Saved v${res.config.config_version} to Firestore /app_config/admob!`;
        setSaveMessage({ type: 'ok', text: msg });
        showToast(msg);
      } else {
        const msg = res.error || 'Save failed.';
        setSaveMessage({ type: 'err', text: msg });
        showToast(msg);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const startEditUnit = (key: UnitFieldKey) => {
    playTapSound();
    setEditingUnitKey(key);
    setEditingUnitValue(draft[key] || '');
    setEditingUnitError(null);
  };

  const applyEditUnit = () => {
    if (!editingUnitKey) return;
    const clean = normalizeAdUnitId(editingUnitValue);
    const check = validateAdMobUnitId(clean);
    if (!check.valid) {
      setEditingUnitError(check.error || 'Invalid Ad Unit ID format');
      return;
    }
    playTapSound();
    setDraft((prev) => ({ ...prev, [editingUnitKey]: clean }));
    setEditingUnitKey(null);
    setEditingUnitValue('');
    setEditingUnitError(null);
    showToast('ID staged — cloud par lagane ke liye "Save Settings" dabayein.');
  };

  const deleteUnit = (key: UnitFieldKey) => {
    playTapSound();
    setDraft((prev) => ({ ...prev, [key]: '' }));
    if (editingUnitKey === key) {
      setEditingUnitKey(null);
      setEditingUnitValue('');
      setEditingUnitError(null);
    }
    showToast('ID cleared — cloud par update karne ke liye "Save Settings" dabayein.');
  };

  const handleTestPreview = (format: AdMobUnitFormat, testId: string) => {
    playTapSound();
    const res = admobConfigManager.triggerNativeTestAd(format);
    const note = `${res.message} (Test Unit: ${testId})`;
    setPreviewNote(note);
    showToast(res.launched ? `Test ${format} ad triggered!` : 'Android APK required for live SDK test');
  };

  const activeLiveUnitsCount = UNIT_META.filter(
    (u) => Boolean(draft[u.key]) && !isTestAdUnitId(draft[u.key])
  ).length;

  return (
    <div data-no-translate="true" className="space-y-4">
      {/* Cloud Sync Header Card */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Megaphone className="w-4 h-4 shrink-0" />
              <span>AdMob Ads Manager</span>
            </h3>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-0.5 leading-snug">
              Firestore path: <span className="font-mono font-bold">/app_config/admob</span> • Version{' '}
              <span className="font-bold">v{savedConfig.config_version}</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                syncMeta.source === 'cloud' && syncMeta.hasCloudDoc
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : syncMeta.source === 'cache'
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {syncMeta.source === 'cloud' ? (
                <Cloud className="w-3 h-3" />
              ) : (
                <CloudOff className="w-3 h-3" />
              )}
              {syncMeta.source === 'cloud' && syncMeta.hasCloudDoc
                ? 'Cloud Synced'
                : syncMeta.source === 'cloud' && !syncMeta.hasCloudDoc
                ? 'Not Saved Yet'
                : syncMeta.source === 'cache'
                ? 'Cached Offline'
                : 'Safe Defaults (OFF)'}
            </span>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={syncMeta.isSyncing}
              className="neu-btn min-h-[34px] px-3 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncMeta.isSyncing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* APK-Only Execution Notice */}
        <div className="rounded-xl p-2.5 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 flex items-start gap-2 text-[11px] text-blue-900 dark:text-blue-200">
          <Smartphone className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="leading-snug">
            <strong>Android APK Only:</strong> Google Mobile Ads SDK sirf Android APK me chalta hai. Web/PWA par koi ad load ya blank ad space nahi dikhta.
            {savedConfig.updated_at > 0 && (
              <span className="block text-[10px] opacity-80 mt-0.5">
                Last cloud update: {new Date(savedConfig.updated_at).toLocaleString()} by{' '}
                {savedConfig.updated_by}
              </span>
            )}
          </div>
        </div>

        {syncMeta.lastError && (
          <div className="rounded-xl p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{syncMeta.lastError}</span>
          </div>
        )}

        {saveMessage && (
          <div
            className={`rounded-xl p-2.5 border flex items-start gap-2 text-[11px] font-semibold ${
              saveMessage.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-900 dark:text-red-200'
            }`}
          >
            {saveMessage.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{saveMessage.text}</span>
          </div>
        )}
      </div>

      {/* SECTION A: MAIN ADVERTISEMENT CONTROL */}
      <div className="neu-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
            A. Main Advertisement Control
          </h4>
          {draft.use_test_ads_only && (
            <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 text-[10px] font-bold">
              TEST MODE
            </span>
          )}
        </div>

        <ToggleRow
          label="Enable All Ads (Master Switch)"
          sublabel="OFF karte hi sabhi Banner, Interstitial, Rewarded aur Native ads turant band ho jayenge."
          checked={draft.ads_enabled}
          onChange={(v) => setDraft((prev) => ({ ...prev, ads_enabled: v }))}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <ToggleRow
            label="Banner Ads"
            sublabel="Native adaptive banner below WebView"
            checked={draft.banner_enabled}
            disabled={!draft.ads_enabled}
            onChange={(v) => setDraft((prev) => ({ ...prev, banner_enabled: v }))}
          />
          <ToggleRow
            label="Interstitial Ads"
            sublabel="Frequency & cooldown capped full-screen"
            checked={draft.interstitial_enabled}
            disabled={!draft.ads_enabled}
            onChange={(v) => setDraft((prev) => ({ ...prev, interstitial_enabled: v }))}
          />
          <ToggleRow
            label="Rewarded Ads"
            sublabel="Optional user-triggered reward video"
            checked={draft.rewarded_enabled}
            disabled={!draft.ads_enabled}
            onChange={(v) => setDraft((prev) => ({ ...prev, rewarded_enabled: v }))}
          />
          <ToggleRow
            label="Native Ads"
            sublabel="Inline native ad format control"
            checked={draft.native_enabled}
            disabled={!draft.ads_enabled}
            onChange={(v) => setDraft((prev) => ({ ...prev, native_enabled: v }))}
          />
        </div>
      </div>

      {/* SECTION B: ADMOB CONFIGURATION (AD UNIT IDS) */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
            B. AdMob Configuration (Ad Unit IDs)
          </h4>
          <span className="text-[10px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
            {activeLiveUnitsCount}/4 Live IDs configured
          </span>
        </div>

        {/* Critical Build-Time App ID Notice */}
        <div className="rounded-xl p-2.5 bg-slate-100 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-700 flex items-start gap-2 text-[11px] text-[#18243A] dark:text-[#E2E8F0]">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#2455C5] dark:text-[#7BA5FF]" />
          <div className="leading-snug">
            <strong>AdMob App ID (&quot;~&quot; format) Build-Time Only:</strong> App ID sirf{' '}
            <code className="font-mono text-[10px] bg-white/80 dark:bg-slate-900 px-1 rounded">
              AndroidManifest.xml
            </code>{' '}
            (<code className="font-mono text-[10px]">ADMOB_APP_ID</code>) me build ke samay set hota hai. Yaha sirf Ad Unit IDs (<code className="font-mono text-[10px]">/</code> format) add karein.
          </div>
        </div>

        <div className="space-y-2.5">
          {UNIT_META.map((item) => {
            const currentVal = draft[item.key];
            const isEditing = editingUnitKey === item.key;
            const isTestId = currentVal ? isTestAdUnitId(currentVal) : false;
            const fieldErr = validation.errors[item.key];

            return (
              <div
                key={item.key}
                className="rounded-xl p-3 bg-white/45 dark:bg-slate-800/45 border border-slate-200/70 dark:border-slate-700/60 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                        {item.label}
                      </span>
                      {currentVal ? (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${
                            isTestId
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                          }`}
                        >
                          {isTestId ? 'TEST ID' : 'LIVE ID'}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                          EMPTY
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] mt-0.5">
                      {item.helper}
                    </p>
                    <p className="font-mono text-[11px] text-[#18243A] dark:text-slate-200 mt-1 break-all">
                      {currentVal ? maskAdUnitId(currentVal) : 'Not configured yet'}
                    </p>
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditUnit(item.key)}
                        className="neu-btn min-h-[34px] px-2.5 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {currentVal ? (
                          <>
                            <Edit3 className="w-3 h-3" /> Edit
                          </>
                        ) : (
                          <>
                            <Plus className="w-3 h-3" /> Add ID
                          </>
                        )}
                      </button>
                      {currentVal && (
                        <button
                          type="button"
                          onClick={() => deleteUnit(item.key)}
                          className="neu-btn min-h-[34px] px-2.5 rounded-lg text-[10px] font-bold text-red-700 dark:text-red-400 flex items-center gap-1 cursor-pointer"
                          title="Delete ID"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isEditing && (
                  <div className="space-y-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/60">
                    <input
                      type="text"
                      value={editingUnitValue}
                      onChange={(e) => {
                        setEditingUnitValue(e.target.value);
                        setEditingUnitError(null);
                      }}
                      placeholder="ca-app-pub-XXXXXXXXXXXXXXXX/YYYYYYYYYY"
                      className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-mono bg-transparent outline-none"
                      autoFocus
                    />
                    {editingUnitError && (
                      <p className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                        {editingUnitError}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={applyEditUnit}
                        className="neu-btn-blue min-h-[34px] px-3 rounded-lg text-[11px] font-bold text-white cursor-pointer"
                      >
                        Update ID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUnitValue(item.testId);
                          setEditingUnitError(null);
                        }}
                        className="neu-btn min-h-[34px] px-3 rounded-lg text-[10px] font-bold cursor-pointer"
                      >
                        Use Google Test ID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingUnitKey(null);
                          setEditingUnitValue('');
                          setEditingUnitError(null);
                        }}
                        className="neu-btn min-h-[34px] px-2.5 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3 h-3" /> Cancel
                      </button>
                    </div>
                  </div>
                )}

                {fieldErr && !isEditing && (
                  <p className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                    {fieldErr}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* SECTION C: ADVERTISEMENT DISPLAY & SAFETY SETTINGS */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
          <Sliders className="w-3.5 h-3.5" />
          C. Advertisement Display Settings
        </h4>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <ToggleRow
            label="Home Screen Banner"
            checked={draft.placements.home_banner}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                placements: { ...prev.placements, home_banner: v },
              }))
            }
          />
          <ToggleRow
            label="Calculator Screen Banner"
            checked={draft.placements.calculator_banner}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                placements: { ...prev.placements, calculator_banner: v },
              }))
            }
          />
          <ToggleRow
            label="History Screen Banner"
            checked={draft.placements.history_banner}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                placements: { ...prev.placements, history_banner: v },
              }))
            }
          />
          <ToggleRow
            label="Other Screen Banner"
            sublabel="Admin, Settings, Login, Recycle Bin hamesha ad-free rehte hain."
            checked={draft.placements.other_banner}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                placements: { ...prev.placements, other_banner: v },
              }))
            }
          />
          <ToggleRow
            label="Rewarded Ad Availability"
            sublabel="Rewarded ads ko optional action ke liye allow karein."
            checked={draft.placements.rewarded_available}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                placements: { ...prev.placements, rewarded_available: v },
              }))
            }
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <label className="space-y-1">
            <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0] block">
              Interstitial Ad Frequency
            </span>
            <input
              type="number"
              min={ADMOB_MIN_FREQUENCY}
              max={ADMOB_MAX_FREQUENCY}
              value={draft.ad_frequency}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  ad_frequency: Number(e.target.value),
                }))
              }
              className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-bold bg-transparent outline-none"
            />
            <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
              Har {draft.ad_frequency} actions ke baad ({ADMOB_MIN_FREQUENCY}–{ADMOB_MAX_FREQUENCY})
            </span>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0] block">
              Min Interval Between Ads (sec)
            </span>
            <input
              type="number"
              min={ADMOB_MIN_INTERVAL_SEC}
              max={ADMOB_MAX_INTERVAL_SEC}
              value={draft.min_interval_seconds}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  min_interval_seconds: Number(e.target.value),
                }))
              }
              className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-bold bg-transparent outline-none"
            />
            <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
              Cooldown ({ADMOB_MIN_INTERVAL_SEC}–{ADMOB_MAX_INTERVAL_SEC}s)
            </span>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0] block">
              Max Ads Per Session
            </span>
            <input
              type="number"
              min={ADMOB_MIN_SESSION_CAP}
              max={ADMOB_MAX_SESSION_CAP}
              value={draft.max_ads_per_session}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  max_ads_per_session: Number(e.target.value),
                }))
              }
              className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-bold bg-transparent outline-none"
            />
            <span className="text-[10px] text-[#68758A] dark:text-[#94A3B8] block">
              0 = blocked ({ADMOB_MIN_SESSION_CAP}–{ADMOB_MAX_SESSION_CAP})
            </span>
          </label>
        </div>

        {/* Policy & Safety Controls */}
        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/60 space-y-2">
          <h5 className="text-[11px] font-extrabold text-[#18243A] dark:text-[#E2E8F0] flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
            Safety, Policy &amp; Test Mode Controls
          </h5>

          <ToggleRow
            label="Use Test Ads Only (Recommended during setup)"
            sublabel="ON hone par release APK bhi sirf Google Official Test Ad Units dikhayega (Invalid Traffic protection)."
            checked={draft.use_test_ads_only}
            onChange={(v) => setDraft((prev) => ({ ...prev, use_test_ads_only: v }))}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <ToggleRow
              label="Child-Directed Treatment (COPPA)"
              checked={draft.child_directed_treatment}
              onChange={(v) => setDraft((prev) => ({ ...prev, child_directed_treatment: v }))}
            />
            <ToggleRow
              label="Under Age of Consent (EEA)"
              checked={draft.under_age_of_consent}
              onChange={(v) => setDraft((prev) => ({ ...prev, under_age_of_consent: v }))}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white/45 dark:bg-slate-800/45 border border-slate-200/70 dark:border-slate-700/60">
            <div>
              <div className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                Max Ad Content Rating
              </div>
              <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                Family/utility calculators ke liye &quot;G&quot; best hai
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {ADMOB_VALID_RATINGS.map((rating: AdMobContentRating) => (
                <button
                  key={rating}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setDraft((prev) => ({ ...prev, max_ad_content_rating: rating }));
                  }}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-extrabold cursor-pointer ${
                    draft.max_ad_content_rating === rating
                      ? 'neu-btn-blue text-white'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {rating}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* SAVE ACTION BAR */}
      <div className="neu-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
          {isDirty ? (
            <span className="text-amber-700 dark:text-amber-300 font-bold">
              Unsaved changes — save karne par sabhi online APKs ko naya config milega.
            </span>
          ) : (
            <span>Sabhi settings latest saved state ke barabar hain.</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setDraft(savedConfig);
                setSaveMessage(null);
              }}
              className="neu-btn min-h-[40px] px-4 rounded-xl text-xs font-bold cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={handleSaveAll}
            disabled={isSaving || !validation.valid}
            className="neu-btn-blue min-h-[40px] px-5 rounded-xl text-xs font-extrabold text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {isSaving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      {/* SECTION D: REPORTING STATISTICS (HONEST NOT CONNECTED) */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
            <BarChart3 className="w-3.5 h-3.5" />
            D. AdMob Statistics
          </h4>
          <span className="px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px] font-extrabold">
            {reportingStats.connected ? 'Connected' : 'Not Connected'}
          </span>
        </div>

        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug">
          {reportingStats.note}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {[
            { label: 'Ad Requests', value: reportingStats.adRequests },
            { label: 'Matched Requests', value: reportingStats.matchedRequests },
            { label: 'Impressions', value: reportingStats.impressions },
            { label: 'Estimated Earnings', value: reportingStats.estimatedEarnings },
            { label: 'Match Rate', value: reportingStats.matchRate },
            { label: 'Show Rate', value: reportingStats.showRate },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl p-3 bg-white/45 dark:bg-slate-800/45 border border-slate-200/70 dark:border-slate-700/60"
            >
              <div className="text-[10px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
                {stat.label}
              </div>
              <div className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] mt-1">
                {stat.value !== null ? stat.value : '—'}
              </div>
              <div className="text-[9px] text-[#68758A] dark:text-[#94A3B8] mt-0.5">
                API not connected
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* SECTION E: ADMIN PREVIEW (GOOGLE OFFICIAL TEST AD UNITS ONLY) */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5" />
            E. Admin Test Ad Preview
          </h4>
          <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 text-[10px] font-bold">
            Google Test IDs Only
          </span>
        </div>

        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug">
          Preview hamesha Google official sample test IDs use karta hai — live ads par click karke invalid traffic risk nahi hota.
          {!isNativeApk && ' (Real SDK playback sirf Android APK ke andar chalta hai.)'}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {UNIT_META.map((item) => (
            <button
              key={`preview_${item.format}`}
              type="button"
              onClick={() => handleTestPreview(item.format, item.testId)}
              className="neu-btn min-h-[42px] px-3 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-0.5 cursor-pointer"
            >
              <span>{item.format === 'banner' ? 'Banner Preview' : item.format === 'native' ? 'Native Preview' : `${item.format[0].toUpperCase()}${item.format.slice(1)} Test`}</span>
              <span className="font-mono text-[9px] opacity-65">/{item.testId.split('/')[1]}</span>
            </button>
          ))}
        </div>

        {previewNote && (
          <div className="rounded-xl p-2.5 bg-slate-100 dark:bg-slate-800/70 border border-slate-300 dark:border-slate-700 text-[11px] text-[#18243A] dark:text-slate-200 leading-snug">
            {previewNote}
          </div>
        )}
      </div>
    </div>
  );
};
