/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Protected Application Configuration Manager
 * Manages Super-Admin-only settings separated cleanly from personal user data:
 *  - App Branding (Title, Subtitle, Logo URL)
 *  - Feature Availability (Disabled Categories / Tools / Business Suites)
 *  - Security Policy (Inactivity timeout, Failed attempt threshold, Lockout duration, Biometric)
 *  - Backup & Restore Policy (Auto-backup, User Export & Cloud Sync permissions)
 *  - Maintenance Mode & App Updates (Banner/Lock, Version notice)
 *
 * Read path works 100% offline from local cache + live Firestore /app_config/global.
 * Write path is strictly blocked unless adminRoleManager.isSuperAdmin() is verified.
 */

import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import {
  db,
  checkFirestoreDatabaseAvailability,
  isFirestoreNetworkDisabled,
  markFirestoreDatabaseUnavailable,
  OperationType,
  handleFirestoreError,
} from '../firebase/config';
import { isDatabaseNotFoundError } from '../firebase/databaseStatus';
import { adminRoleManager } from './adminRoleManager';
import { securityLogManager } from './securityLogManager';
import {
  ProtectedAppConfig,
  AppBrandingConfig,
  FeatureAvailabilityConfig,
  SuperAdminSecurityPolicy,
  BackupPolicyConfig,
  MaintenanceUpdateConfig,
  PrivacyPolicyConfig,
  ToolCategory,
} from '../types';
import {
  DEFAULT_PRIVACY_POLICY,
  normalizePrivacyPolicyConfig,
} from '../data/defaultPrivacyPolicy';

const CONFIG_STORAGE_KEY = 'ghaule_protected_app_config_v1';
export const DEFAULT_APP_LOGO = '/gaule-logo-192.webp';
export const CURRENT_APP_VERSION = '2.5.0';

export const DEFAULT_PROTECTED_CONFIG: ProtectedAppConfig = {
  branding: {
    appTitle: '',
    appSubtitle: '',
    logoUrl: DEFAULT_APP_LOGO,
    updatedAt: 0,
    updatedBy: 'system',
  },
  features: {
    disabledToolIds: [],
    disabledCategories: [],
    testingToolIds: [],
    remoteConfigFlags: {
      enableWebpOptimization: true,
      enableLazyImageLoading: true,
      enableCursorPagination: true,
      paginationPageSize: 20,
      enablePerfTelemetry: true,
    },
    auditHistory: [],
    disableHamroPasal: false,
    disableBankInvestment: false,
    updatedAt: 0,
    updatedBy: 'system',
  },
  securityPolicy: {
    inactivityTimeoutMinutes: 5,
    maxFailedAttempts: 5,
    lockoutDurationSeconds: 300,
    requireBiometric: false,
    allowOfflineUnlock: true,
    updatedAt: 0,
    updatedBy: 'system',
  },
  backupPolicy: {
    autoBackupEnabled: true,
    backupIntervalHours: 24,
    allowUserExport: true,
    allowCloudSync: true,
    updatedAt: 0,
    updatedBy: 'system',
  },
  maintenance: {
    maintenanceMode: false,
    maintenanceMessage:
      'Scheduled maintenance is underway to improve Gaule Calculator. Please check back shortly.',
    minAppVersion: '2.0.0',
    latestAppVersion: CURRENT_APP_VERSION,
    updateNotes: '',
    forceUpdate: false,
    updatedAt: 0,
    updatedBy: 'system',
  },
  privacyPolicy: normalizePrivacyPolicyConfig(DEFAULT_PRIVACY_POLICY),
  configVersion: 1,
  updatedAt: 0,
  updatedBy: 'system',
};

type ConfigListener = (config: ProtectedAppConfig) => void;

class AppConfigManager {
  private config: ProtectedAppConfig = this.cloneDefault();
  private cachedSnapshot: ProtectedAppConfig = this.cloneConfig(this.config);
  private listeners: Set<ConfigListener> = new Set();

  constructor() {
    this.restoreLocalCache();
  }

  private cloneDefault(): ProtectedAppConfig {
    return JSON.parse(JSON.stringify(DEFAULT_PROTECTED_CONFIG));
  }

  private cloneConfig(cfg: ProtectedAppConfig): ProtectedAppConfig {
    return JSON.parse(JSON.stringify(cfg));
  }

  private refreshSnapshot() {
    this.cachedSnapshot = this.cloneConfig(this.config);
  }

  private mergeConfig(raw: Partial<ProtectedAppConfig>): ProtectedAppConfig {
    const base = this.cloneDefault();
    const rawBranding: Partial<AppBrandingConfig> = raw.branding || {};
    const normalizedLogoUrl =
      !rawBranding.logoUrl ||
      rawBranding.logoUrl.includes('IMG_20261113_104800_d465bc78.png')
        ? base.branding.logoUrl
        : rawBranding.logoUrl;
    return {
      branding: { ...base.branding, ...rawBranding, logoUrl: normalizedLogoUrl },
      features: {
        ...base.features,
        ...(raw.features || {}),
        disabledToolIds: Array.isArray(raw.features?.disabledToolIds)
          ? raw.features.disabledToolIds
          : base.features.disabledToolIds,
        disabledCategories: Array.isArray(raw.features?.disabledCategories)
          ? raw.features.disabledCategories
          : base.features.disabledCategories,
        testingToolIds: Array.isArray(raw.features?.testingToolIds)
          ? raw.features.testingToolIds
          : base.features.testingToolIds,
        remoteConfigFlags: {
          ...(base.features.remoteConfigFlags || {}),
          ...((raw.features?.remoteConfigFlags && typeof raw.features.remoteConfigFlags === 'object')
            ? raw.features.remoteConfigFlags
            : {}),
        },
        auditHistory: Array.isArray(raw.features?.auditHistory)
          ? raw.features.auditHistory.slice(0, 50)
          : base.features.auditHistory,
      },
      securityPolicy: { ...base.securityPolicy, ...(raw.securityPolicy || {}) },
      backupPolicy: { ...base.backupPolicy, ...(raw.backupPolicy || {}) },
      maintenance: { ...base.maintenance, ...(raw.maintenance || {}) },
      privacyPolicy: normalizePrivacyPolicyConfig(raw.privacyPolicy),
      configVersion: Number(raw.configVersion) || 1,
      updatedAt: Number(raw.updatedAt) || Date.now(),
      updatedBy: raw.updatedBy || 'system',
    };
  }

  private restoreLocalCache() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.config = this.mergeConfig(parsed);
      }
    } catch {
      this.config = this.cloneDefault();
    }
    this.refreshSnapshot();
  }

  private saveLocalCache() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      // ignore
    }
  }

  private firestoreListenerActive = false;
  private onlineHookRegistered = false;
  private unsubSnapshot: (() => void) | null = null;

  private isDeviceOnline(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    try {
      if ((window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) return false;
    } catch {
      // Ignore bridge check failures
    }
    return true;
  }

  public startCloudSync(): void {
    this.initFirestoreListener();
  }

  public async refreshFromCloud(): Promise<void> {
    if (
      typeof window === 'undefined' ||
      (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
      !this.isDeviceOnline() ||
      isFirestoreNetworkDisabled()
    ) {
      return;
    }
    this.initFirestoreListener();
    try {
      const availability = await checkFirestoreDatabaseAvailability();
      if (!availability.firestoreAvailable || isFirestoreNetworkDisabled()) return;
      const snap = await getDoc(doc(db, 'app_config', 'global'));
      if (snap.exists()) {
        const incoming = this.mergeConfig(snap.data() as Partial<ProtectedAppConfig>);
        this.config = incoming;
        this.refreshSnapshot();
        this.saveLocalCache();
        this.notifyListeners();
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'not-found' || isDatabaseNotFoundError(err)) {
        await markFirestoreDatabaseUnavailable(err);
      } else if (code === 'permission-denied') {
        try {
          handleFirestoreError(err, OperationType.GET, 'app_config/global');
        } catch {
          // Non-fatal fallback to cached config
        }
      }
    }
  }

  private initFirestoreListener() {
    if (typeof window === 'undefined' || (globalThis as any).__GHAULE_OFFLINE_TEST__) {
      return;
    }
    if (this.firestoreListenerActive) return;

    if (!this.isDeviceOnline()) {
      if (!this.onlineHookRegistered) {
        this.onlineHookRegistered = true;
        const attachWhenOnline = () => {
          this.onlineHookRegistered = false;
          window.removeEventListener('online', attachWhenOnline);
          this.initFirestoreListener();
          void this.refreshFromCloud();
        };
        window.addEventListener('online', attachWhenOnline, { once: true });
      }
      return;
    }

    this.firestoreListenerActive = true;
    void checkFirestoreDatabaseAvailability().then((availability) => {
      if (!availability.firestoreAvailable || isFirestoreNetworkDisabled()) {
        this.firestoreListenerActive = false;
        return;
      }
      try {
        const ref = doc(db, 'app_config', 'global');
        this.unsubSnapshot = onSnapshot(
          ref,
          (snap) => {
            if (snap.exists()) {
              const incoming = this.mergeConfig(snap.data() as Partial<ProtectedAppConfig>);
              if (
                this.config.updatedBy === 'system' ||
                incoming.updatedAt >= this.config.updatedAt ||
                incoming.configVersion >= this.config.configVersion
              ) {
                this.config = incoming;
                this.refreshSnapshot();
                this.saveLocalCache();
                this.notifyListeners();
              }
            }
          },
          (err: any) => {
            const code = String(err?.code || '');
            if (code === 'not-found' || isDatabaseNotFoundError(err)) {
              this.unsubSnapshot?.();
              this.unsubSnapshot = null;
              this.firestoreListenerActive = false;
              void markFirestoreDatabaseUnavailable(err);
              return;
            }
            console.warn('[AppConfig] Offline/Firestore read fallback active:', err.message);
          }
        );
      } catch {
        this.firestoreListenerActive = false;
      }
    });
  }

  public subscribe(listener: ConfigListener): () => void {
    this.listeners.add(listener);
    listener(this.getConfig());
    this.initFirestoreListener();
    return () => this.listeners.delete(listener);
  }

  private notifyListeners() {
    const snap = this.getConfig();
    this.listeners.forEach((l) => l(snap));
  }

  public getConfig(): ProtectedAppConfig {
    return this.cachedSnapshot;
  }

  public getSecurityPolicy(): SuperAdminSecurityPolicy {
    return { ...this.config.securityPolicy };
  }

  public getBranding(): AppBrandingConfig {
    return { ...this.config.branding };
  }

  public getPrivacyPolicy(): PrivacyPolicyConfig {
    return normalizePrivacyPolicyConfig(this.config.privacyPolicy);
  }

  public isToolEnabled(toolId: string, category?: ToolCategory): boolean {
    if (this.config.features.disabledToolIds.includes(toolId)) return false;
    if (category && this.config.features.disabledCategories.includes(category)) return false;
    return true;
  }

  public isCategoryEnabled(category: ToolCategory): boolean {
    if (category === 'all') return true;
    return !this.config.features.disabledCategories.includes(category);
  }

  public isMaintenanceActive(): boolean {
    return Boolean(this.config.maintenance.maintenanceMode);
  }

  public isUpdateAvailable(): boolean {
    const latest = (this.config.maintenance.latestAppVersion || '').trim();
    return Boolean(latest && latest !== CURRENT_APP_VERSION && this.compareVersions(latest, CURRENT_APP_VERSION) > 0);
  }

  public isForceUpdateRequired(): boolean {
    const minVer = (this.config.maintenance.minAppVersion || '').trim();
    return Boolean(
      this.config.maintenance.forceUpdate &&
        minVer &&
        this.compareVersions(minVer, CURRENT_APP_VERSION) > 0
    );
  }

  private compareVersions(a: string, b: string): number {
    const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
    const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const diff = (pa[i] || 0) - (pb[i] || 0);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  private async persistUpdate(next: ProtectedAppConfig, logSummary: string): Promise<{ success: boolean; error?: string }> {
    const prevConfig = this.cloneConfig(this.config);
    this.config = next;
    this.refreshSnapshot();
    this.saveLocalCache();
    this.notifyListeners();

    await securityLogManager.recordEvent(
      'CONFIG_UPDATED',
      logSummary,
      adminRoleManager.getActiveSession()?.email,
      adminRoleManager.getActiveSession()?.uid
    );

    if (
      typeof window !== 'undefined' &&
      !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
      this.isDeviceOnline() &&
      !isFirestoreNetworkDisabled()
    ) {
      try {
        await setDoc(doc(db, 'app_config', 'global'), next, { merge: true });
      } catch (err: any) {
        const code = String(err?.code || '');
        if (code === 'permission-denied') {
          try {
            handleFirestoreError(err, OperationType.WRITE, 'app_config/global');
          } catch {
            // Reverted below
          }
          this.config = prevConfig;
          this.refreshSnapshot();
          this.saveLocalCache();
          this.notifyListeners();
          return {
            success: false,
            error: 'Cloud save permission denied. Please re-verify Admin Google Sign-In (gaulecalculator@gmail.com).',
          };
        }
        console.warn('[AppConfig] Firestore sync deferred (offline/network):', err?.message);
        return {
          success: false,
          error: err?.message || 'Unable to sync changes to cloud for all mobiles.',
        };
      }

      const token = adminRoleManager.getSessionToken();
      if (token && typeof fetch === 'function') {
        try {
          await fetch('/api/v1/admin/config', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(next),
          });
        } catch {
          // Non-blocking backend audit mirror
        }
      }
    }

    return { success: true };
  }

  private assertSuperAdmin(actionLabel: string): { ok: true; actorEmail: string } | { ok: false; error: string } {
    if (!adminRoleManager.isSuperAdmin()) {
      void securityLogManager.recordEvent(
        'UNAUTHORIZED_ACCESS',
        `Blocked unauthorized attempt to modify protected config: ${actionLabel}`,
        'unauthorized_user',
        'blocked'
      );
      return {
        ok: false,
        error: 'Unauthorized: Only an authenticated Admin session can modify protected application settings.',
      };
    }
    const session = adminRoleManager.getActiveSession()!;
    return { ok: true, actorEmail: session.email };
  }

  public async updateBranding(
    updates: Partial<AppBrandingConfig>
  ): Promise<{ success: boolean; error?: string }> {
    const authCheck = this.assertSuperAdmin('updateBranding');
    if (authCheck.ok === false) return { success: false, error: authCheck.error };

    const now = Date.now();
    const next = this.cloneConfig(this.config);
    next.branding = {
      appTitle: updates.appTitle !== undefined ? updates.appTitle.trim() : next.branding.appTitle,
      appSubtitle: updates.appSubtitle !== undefined ? updates.appSubtitle.trim() : next.branding.appSubtitle,
      logoUrl:
        updates.logoUrl !== undefined && updates.logoUrl.trim()
          ? updates.logoUrl.trim()
          : DEFAULT_APP_LOGO,
      updatedAt: now,
      updatedBy: authCheck.actorEmail,
    };
    next.configVersion += 1;
    next.updatedAt = now;
    next.updatedBy = authCheck.actorEmail;

    return this.persistUpdate(next, `Updated app branding (title="${next.branding.appTitle || 'default'}")`);
  }

  public async updateFeatureAvailability(
    updates: Partial<FeatureAvailabilityConfig>
  ): Promise<{ success: boolean; error?: string }> {
    const authCheck = this.assertSuperAdmin('updateFeatureAvailability');
    if (authCheck.ok === false) return { success: false, error: authCheck.error };

    const now = Date.now();
    const next = this.cloneConfig(this.config);
    const prevFeatures = next.features;
    const nextDisabledTools = updates.disabledToolIds ?? prevFeatures.disabledToolIds;
    const nextDisabledCategories = updates.disabledCategories ?? prevFeatures.disabledCategories;
    const nextTestingTools = updates.testingToolIds ?? prevFeatures.testingToolIds ?? [];
    const nextRemoteFlags = updates.remoteConfigFlags
      ? { ...(prevFeatures.remoteConfigFlags || {}), ...updates.remoteConfigFlags }
      : prevFeatures.remoteConfigFlags || {};
    const nextDisablePasal = updates.disableHamroPasal ?? prevFeatures.disableHamroPasal;
    const nextDisableBank = updates.disableBankInvestment ?? prevFeatures.disableBankInvestment;

    const changes: string[] = [];
    if (nextDisablePasal !== prevFeatures.disableHamroPasal) {
      changes.push(`Hamro Pasal=${nextDisablePasal ? 'DISABLED' : 'ENABLED'}`);
    }
    if (nextDisabledTools.length !== prevFeatures.disabledToolIds.length) {
      changes.push(`disabledToolIds=${nextDisabledTools.length}`);
    }
    if (nextTestingTools.length !== (prevFeatures.testingToolIds || []).length) {
      changes.push(`testingToolIds=${nextTestingTools.length}`);
    }
    if (updates.remoteConfigFlags) {
      changes.push(`remoteFlags=${Object.keys(updates.remoteConfigFlags).join(',')}`);
    }

    const auditEntry = {
      id: `ff_${now}_${Math.random().toString(36).slice(2, 6)}`,
      changedAt: now,
      changedBy: authCheck.actorEmail,
      summary: changes.length > 0 ? changes.join(' | ') : 'Updated feature availability',
      changes,
    };

    next.features = {
      disabledToolIds: nextDisabledTools,
      disabledCategories: nextDisabledCategories,
      testingToolIds: nextTestingTools,
      remoteConfigFlags: nextRemoteFlags,
      auditHistory: [auditEntry, ...(prevFeatures.auditHistory || [])].slice(0, 50),
      disableHamroPasal: nextDisablePasal,
      disableBankInvestment: nextDisableBank,
      updatedAt: now,
      updatedBy: authCheck.actorEmail,
    };
    next.configVersion += 1;
    next.updatedAt = now;
    next.updatedBy = authCheck.actorEmail;

    return this.persistUpdate(
      next,
      `Updated feature flags (disabledTools=${next.features.disabledToolIds.length}, disabledCategories=${next.features.disabledCategories.length}, testingTools=${nextTestingTools.length})`
    );
  }

  public async updateSecurityPolicy(
    updates: Partial<SuperAdminSecurityPolicy>
  ): Promise<{ success: boolean; error?: string }> {
    const authCheck = this.assertSuperAdmin('updateSecurityPolicy');
    if (authCheck.ok === false) return { success: false, error: authCheck.error };

    const now = Date.now();
    const next = this.cloneConfig(this.config);
    next.securityPolicy = {
      inactivityTimeoutMinutes: Math.max(
        1,
        Math.min(60, Number(updates.inactivityTimeoutMinutes ?? next.securityPolicy.inactivityTimeoutMinutes))
      ),
      maxFailedAttempts: Math.max(
        3,
        Math.min(10, Number(updates.maxFailedAttempts ?? next.securityPolicy.maxFailedAttempts))
      ),
      lockoutDurationSeconds: Math.max(
        30,
        Math.min(3600, Number(updates.lockoutDurationSeconds ?? next.securityPolicy.lockoutDurationSeconds))
      ),
      requireBiometric: updates.requireBiometric ?? next.securityPolicy.requireBiometric,
      allowOfflineUnlock: updates.allowOfflineUnlock ?? next.securityPolicy.allowOfflineUnlock,
      updatedAt: now,
      updatedBy: authCheck.actorEmail,
    };
    next.configVersion += 1;
    next.updatedAt = now;
    next.updatedBy = authCheck.actorEmail;

    return this.persistUpdate(
      next,
      `Updated security policy (inactivity=${next.securityPolicy.inactivityTimeoutMinutes}m, maxAttempts=${next.securityPolicy.maxFailedAttempts}, lockout=${next.securityPolicy.lockoutDurationSeconds}s)`
    );
  }

  public async updateBackupPolicy(
    updates: Partial<BackupPolicyConfig>
  ): Promise<{ success: boolean; error?: string }> {
    const authCheck = this.assertSuperAdmin('updateBackupPolicy');
    if (authCheck.ok === false) return { success: false, error: authCheck.error };

    const now = Date.now();
    const next = this.cloneConfig(this.config);
    next.backupPolicy = {
      autoBackupEnabled: updates.autoBackupEnabled ?? next.backupPolicy.autoBackupEnabled,
      backupIntervalHours: Math.max(
        1,
        Math.min(168, Number(updates.backupIntervalHours ?? next.backupPolicy.backupIntervalHours))
      ),
      allowUserExport: updates.allowUserExport ?? next.backupPolicy.allowUserExport,
      allowCloudSync: updates.allowCloudSync ?? next.backupPolicy.allowCloudSync,
      updatedAt: now,
      updatedBy: authCheck.actorEmail,
    };
    next.configVersion += 1;
    next.updatedAt = now;
    next.updatedBy = authCheck.actorEmail;

    await securityLogManager.recordEvent(
      'BACKUP_POLICY_UPDATED',
      `Backup policy changed (auto=${next.backupPolicy.autoBackupEnabled}, userExport=${next.backupPolicy.allowUserExport}, cloudSync=${next.backupPolicy.allowCloudSync})`,
      authCheck.actorEmail
    );

    return this.persistUpdate(next, `Updated backup & restore policy`);
  }

  public async updateMaintenanceAndUpdates(
    updates: Partial<MaintenanceUpdateConfig>
  ): Promise<{ success: boolean; error?: string }> {
    const authCheck = this.assertSuperAdmin('updateMaintenanceAndUpdates');
    if (authCheck.ok === false) return { success: false, error: authCheck.error };

    const now = Date.now();
    const next = this.cloneConfig(this.config);
    next.maintenance = {
      maintenanceMode: updates.maintenanceMode ?? next.maintenance.maintenanceMode,
      maintenanceMessage:
        updates.maintenanceMessage !== undefined
          ? updates.maintenanceMessage
          : next.maintenance.maintenanceMessage,
      minAppVersion:
        updates.minAppVersion !== undefined ? updates.minAppVersion.trim() : next.maintenance.minAppVersion,
      latestAppVersion:
        updates.latestAppVersion !== undefined
          ? updates.latestAppVersion.trim()
          : next.maintenance.latestAppVersion,
      updateNotes:
        updates.updateNotes !== undefined ? updates.updateNotes : next.maintenance.updateNotes,
      forceUpdate: updates.forceUpdate ?? next.maintenance.forceUpdate,
      updatedAt: now,
      updatedBy: authCheck.actorEmail,
    };
    next.configVersion += 1;
    next.updatedAt = now;
    next.updatedBy = authCheck.actorEmail;

    return this.persistUpdate(
      next,
      `Updated maintenance/updates (maintenanceMode=${next.maintenance.maintenanceMode}, latestVersion=${next.maintenance.latestAppVersion})`
    );
  }

  public async updatePrivacyPolicy(
    updates: Partial<PrivacyPolicyConfig>
  ): Promise<{ success: boolean; error?: string }> {
    const authCheck = this.assertSuperAdmin('updatePrivacyPolicy');
    if (authCheck.ok === false) return { success: false, error: authCheck.error };

    const now = Date.now();
    const next = this.cloneConfig(this.config);
    const mergedPolicy = normalizePrivacyPolicyConfig({
      ...(next.privacyPolicy || DEFAULT_PRIVACY_POLICY),
      ...updates,
      updatedAt: now,
      updatedBy: authCheck.actorEmail,
    });
    next.privacyPolicy = mergedPolicy;
    next.configVersion += 1;
    next.updatedAt = now;
    next.updatedBy = authCheck.actorEmail;

    return this.persistUpdate(
      next,
      `Updated Privacy Policy (${mergedPolicy.sections.length} sections, lastUpdated=${mergedPolicy.lastUpdatedEn})`
    );
  }

  public async resetPrivacyPolicy(): Promise<{ success: boolean; error?: string }> {
    return this.updatePrivacyPolicy({
      ...normalizePrivacyPolicyConfig(DEFAULT_PRIVACY_POLICY),
    });
  }
}

export const appConfigManager = new AppConfigManager();
