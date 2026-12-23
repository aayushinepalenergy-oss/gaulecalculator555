/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Dynamic AdMob Configuration Manager
 * Manages the `/app_config/admob` Firestore document, offline local cache,
 * Super Admin audited writes, and native Android APK bridge synchronization.
 *
 * Strict Guarantees:
 * - Zero fake save success: Firestore permission/offline errors surface honestly.
 * - Zero fake analytics: `getReportingStats()` explicitly reports `connected: false`.
 * - AdMob App ID (`~` format) is never stored or mutated here (build-time AndroidManifest.xml only).
 * - Web/PWA cleanly ignores native AdMob SDK calls.
 */

import { doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import {
  db,
  isFirestoreNetworkDisabled,
  markFirestoreDatabaseUnavailable,
} from '../firebase/config';
import { isDatabaseNotFoundError } from '../firebase/databaseStatus';
import { adminRoleManager } from './adminRoleManager';
import { securityLogManager } from './securityLogManager';
import {
  AdMobConfig,
  AdMobReportingStats,
  AdMobSaveResult,
  AdMobUnitFormat,
} from '../types/admob';
import {
  DEFAULT_ADMOB_CONFIG,
  sanitizeAdMobConfig,
  validateAdMobConfig,
} from './admobConfigEngine';

const ADMOB_CACHE_STORAGE_KEY = 'ghaule_admob_config_cache_v1';
const ADMOB_COLLECTION = 'app_config';
const ADMOB_DOC_ID = 'admob';
const MIN_MANUAL_REFRESH_GAP_MS = 3000;

export interface AdMobSyncMeta {
  source: 'default' | 'cache' | 'cloud';
  lastSyncedAt: number | null;
  lastError: string | null;
  isSyncing: boolean;
  hasCloudDoc: boolean;
}

type ConfigListener = (config: AdMobConfig, meta: AdMobSyncMeta) => void;

class AdMobConfigManager {
  private config: AdMobConfig = this.clone(DEFAULT_ADMOB_CONFIG);
  private meta: AdMobSyncMeta = {
    source: 'default',
    lastSyncedAt: null,
    lastError: null,
    isSyncing: false,
    hasCloudDoc: false,
  };
  private listeners: Set<ConfigListener> = new Set();
  private unsubSnapshot: (() => void) | null = null;
  private lastRefreshAttemptAt = 0;

  constructor() {
    this.restoreCache();
  }

  private clone(cfg: AdMobConfig): AdMobConfig {
    return JSON.parse(JSON.stringify(cfg));
  }

  private isBrowserOnline(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    try {
      if ((window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) return false;
    } catch {
      // ignore bridge read error
    }
    return true;
  }

  private restoreCache() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(ADMOB_CACHE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.config = sanitizeAdMobConfig(parsed.config || parsed);
        this.meta = {
          ...this.meta,
          source: 'cache',
          lastSyncedAt: typeof parsed.cachedAt === 'number' ? parsed.cachedAt : null,
          hasCloudDoc: Boolean(parsed.hasCloudDoc),
        };
      }
    } catch {
      this.config = this.clone(DEFAULT_ADMOB_CONFIG);
    }
  }

  private persistCache(hasCloudDoc: boolean) {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        ADMOB_CACHE_STORAGE_KEY,
        JSON.stringify({
          config: this.config,
          cachedAt: Date.now(),
          hasCloudDoc,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }

  private emit() {
    const snap = this.getConfig();
    const metaSnap = this.getSyncMeta();
    this.listeners.forEach((fn) => fn(snap, metaSnap));
  }

  private pushToNativeBridge(cfg: AdMobConfig) {
    if (typeof window === 'undefined') return;
    try {
      window.AndroidAds?.applyConfigJson?.(JSON.stringify(cfg));
    } catch {
      // Non-blocking: calculator continues working normally if bridge fails
    }
  }

  public getConfig(): AdMobConfig {
    return this.clone(this.config);
  }

  public getSyncMeta(): AdMobSyncMeta {
    return { ...this.meta };
  }

  private onlineHookRegistered = false;

  public startCloudSync(): void {
    this.ensureRealtimeListener();
  }

  public subscribe(listener: ConfigListener): () => void {
    this.listeners.add(listener);
    listener(this.getConfig(), this.getSyncMeta());
    this.ensureRealtimeListener();
    return () => {
      this.listeners.delete(listener);
    };
  }

  private ensureRealtimeListener() {
    if (
      typeof window === 'undefined' ||
      this.unsubSnapshot ||
      (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
      isFirestoreNetworkDisabled()
    ) {
      return;
    }
    if (!this.isBrowserOnline()) {
      if (!this.onlineHookRegistered) {
        this.onlineHookRegistered = true;
        const onOnline = () => {
          this.onlineHookRegistered = false;
          window.removeEventListener('online', onOnline);
          this.ensureRealtimeListener();
          void this.refreshFromCloud(false);
        };
        window.addEventListener('online', onOnline, { once: true });
      }
      return;
    }
    try {
      const ref = doc(db, ADMOB_COLLECTION, ADMOB_DOC_ID);
      this.unsubSnapshot = onSnapshot(
        ref,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Partial<AdMobConfig>;
            this.config = sanitizeAdMobConfig(data);
            this.meta = {
              source: 'cloud',
              lastSyncedAt: Date.now(),
              lastError: null,
              isSyncing: false,
              hasCloudDoc: true,
            };
            this.persistCache(true);
            this.pushToNativeBridge(this.config);
            this.emit();
          } else {
            this.meta = {
              ...this.meta,
              lastError: null,
              isSyncing: false,
              hasCloudDoc: false,
            };
            this.emit();
          }
        },
        (err: any) => {
          const code = String(err?.code || '');
          if (code === 'not-found' || isDatabaseNotFoundError(err)) {
            if (this.unsubSnapshot) {
              this.unsubSnapshot();
              this.unsubSnapshot = null;
            }
            void markFirestoreDatabaseUnavailable(err);
          }
          const message =
            code === 'permission-denied'
              ? 'Firestore read permission blocked. Review /app_config/admob security rules.'
              : 'Cloud sync unavailable — using cached settings.';
          this.meta = {
            ...this.meta,
            isSyncing: false,
            lastError: message,
          };
          this.emit();
        }
      );
    } catch {
      // Safe no-op if Firestore is unavailable
    }
  }

  public async refreshFromCloud(force = false): Promise<{
    success: boolean;
    exists: boolean;
    error?: string;
  }> {
    if (typeof window === 'undefined') {
      return { success: false, exists: false, error: 'Browser environment required.' };
    }
    if (!this.isBrowserOnline()) {
      const msg = 'Internet offline hai — cached AdMob settings dikhayi ja rahi hain.';
      this.meta = { ...this.meta, isSyncing: false, lastError: msg };
      this.emit();
      return { success: false, exists: this.meta.hasCloudDoc, error: msg };
    }

    const now = Date.now();
    if (!force && now - this.lastRefreshAttemptAt < MIN_MANUAL_REFRESH_GAP_MS) {
      return { success: true, exists: this.meta.hasCloudDoc };
    }
    this.lastRefreshAttemptAt = now;

    this.meta = { ...this.meta, isSyncing: true, lastError: null };
    this.emit();

    try {
      const ref = doc(db, ADMOB_COLLECTION, ADMOB_DOC_ID);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        this.config = sanitizeAdMobConfig(snap.data() as Partial<AdMobConfig>);
        this.meta = {
          source: 'cloud',
          lastSyncedAt: Date.now(),
          lastError: null,
          isSyncing: false,
          hasCloudDoc: true,
        };
        this.persistCache(true);
        this.pushToNativeBridge(this.config);
        this.emit();
        try {
          window.AndroidAds?.refreshConfigFromCloud?.();
        } catch {
          // ignore native bridge error
        }
        return { success: true, exists: true };
      }

      this.meta = {
        ...this.meta,
        source: this.meta.source === 'cache' ? 'cache' : 'default',
        lastSyncedAt: Date.now(),
        lastError: null,
        isSyncing: false,
        hasCloudDoc: false,
      };
      this.emit();
      return { success: true, exists: false };
    } catch (err: any) {
      const msg =
        err?.code === 'permission-denied'
          ? 'Firestore permission denied while reading /app_config/admob.'
          : err?.message || 'Could not refresh AdMob settings from cloud.';
      this.meta = { ...this.meta, isSyncing: false, lastError: msg };
      this.emit();
      return { success: false, exists: this.meta.hasCloudDoc, error: msg };
    }
  }

  public async saveConfig(nextDraft: AdMobConfig): Promise<AdMobSaveResult> {
    if (!adminRoleManager.isAdmin()) {
      return {
        success: false,
        error: 'Access Denied: Only the verified Admin can update AdMob settings.',
      };
    }

    const activeEmail = adminRoleManager.getActiveSession()?.email || '';
    const candidate = sanitizeAdMobConfig(nextDraft, {
      updatedBy: activeEmail || 'gaulecalculator@gmail.com',
      nowMs: Date.now(),
      bumpVersionFrom: this.config.config_version,
    });

    const validation = validateAdMobConfig(candidate);
    if (!validation.valid) {
      const firstErr = Object.values(validation.errors)[0] || 'Invalid AdMob configuration.';
      return { success: false, error: firstErr };
    }

    if (!this.isBrowserOnline()) {
      return {
        success: false,
        error: 'Internet offline hai — Cloud par save karne ke liye online hona zaroori hai.',
      };
    }

    this.meta = { ...this.meta, isSyncing: true, lastError: null };
    this.emit();

    try {
      const ref = doc(db, ADMOB_COLLECTION, ADMOB_DOC_ID);
      await setDoc(ref, candidate, { merge: false });

      this.config = this.clone(candidate);
      this.meta = {
        source: 'cloud',
        lastSyncedAt: Date.now(),
        lastError: null,
        isSyncing: false,
        hasCloudDoc: true,
      };
      this.persistCache(true);
      this.pushToNativeBridge(this.config);
      this.emit();

      void securityLogManager.recordEvent(
        'CONFIG_UPDATED',
        `AdMob config v${candidate.config_version} saved (ads=${candidate.ads_enabled ? 'ON' : 'OFF'}, testOnly=${candidate.use_test_ads_only ? 'YES' : 'NO'})`,
        activeEmail,
        adminRoleManager.getActiveSession()?.uid,
        'web'
      );

      return { success: true, config: this.getConfig() };
    } catch (err: any) {
      const code = String(err?.code || '');
      const msg =
        code === 'permission-denied'
          ? 'Save failed (permission-denied). Ensure you are signed in with the verified Admin Google account (gaulecalculator@gmail.com) and firestore.rules are deployed.'
          : err?.message || 'Failed to save AdMob settings to Firestore.';
      this.meta = { ...this.meta, isSyncing: false, lastError: msg };
      this.emit();
      return { success: false, error: msg };
    }
  }

  /**
   * Notifies the native Android AdMob controller about the active screen.
   * Strict no-op on Web/PWA browsers.
   */
  public notifyScreen(currentView: string): void {
    if (typeof window === 'undefined') return;
    try {
      if (window.AndroidAds?.setScreen) {
        window.AndroidAds.setScreen(String(currentView || 'home'));
      }
    } catch {
      // Never interrupt navigation due to ad bridge issues
    }
  }

  /**
   * Notifies the native Android AdMob controller about a user action (e.g., calculation completed).
   * Strict no-op on Web/PWA browsers.
   */
  public notifyUserAction(): void {
    if (typeof window === 'undefined') return;
    try {
      if (window.AndroidAds?.notifyAction) {
        window.AndroidAds.notifyAction();
      }
    } catch {
      // Never interrupt calculations due to ad bridge issues
    }
  }

  /**
   * Triggers a native Test Ad preview inside Android APK (Google Official Test Unit IDs only).
   */
  public triggerNativeTestAd(format: AdMobUnitFormat): {
    launched: boolean;
    message: string;
  } {
    if (typeof window === 'undefined' || !window.AndroidAds?.showTestAd) {
      return {
        launched: false,
        message:
          'Native Google Mobile Ads SDK sirf Android APK me chalta hai. Web/PWA me real test ad playback available nahi hai.',
      };
    }
    try {
      const ok = Boolean(window.AndroidAds.showTestAd(format));
      return ok
        ? {
            launched: true,
            message: `Google official test ${format} ad request Android SDK ko bhej di gayi hai.`,
          }
        : {
            launched: false,
            message: `Test ${format} ad abhi trigger nahi ho saka (network ya SDK init check karein).`,
          };
    } catch (err: any) {
      return {
        launched: false,
        message: err?.message || `Native test ${format} ad call failed.`,
      };
    }
  }

  /**
   * Honest Reporting API status — returns `connected: false` with null metrics
   * until a server-side OAuth AdMob Reporting API integration is configured.
   */
  public getReportingStats(): AdMobReportingStats {
    return {
      connected: false,
      adRequests: null,
      matchedRequests: null,
      impressions: null,
      estimatedEarnings: null,
      matchRate: null,
      showRate: null,
      note: 'AdMob Reporting API connected nahi hai. Live earnings, requests aur impressions dekhne ke liye server-side Google AdMob API OAuth setup ya official AdMob Dashboard use karein.',
    };
  }
}

export const admobConfigManager = new AdMobConfigManager();
