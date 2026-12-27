/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Enterprise App Lock & Screen Security Manager
 * - Optional Biometric (Fingerprint / Device Credential via Android BiometricPrompt) + Salted PIN App Lock
 * - Screenshot / Screen Recording Protection (`FLAG_SECURE` in native Android APK)
 * - Rate-limited unlock failures + user-isolated Security Audit Logging
 */

import { ownerSecurity } from './ownerSecurity';
import { ActionRateLimiter } from './securityHardening';
import { securityAuditLogger } from './securityAuditLogger';
import { emitUnifiedNotification } from './unifiedNotifications';

const APP_LOCK_ENABLED_KEY = 'ghaule_app_lock_enabled_v1';
const SCREEN_SECURE_KEY = 'ghaule_flag_secure_enabled_v1';
const LOCK_IDLE_TIMEOUT_MS = 90_000;

const biometricRateLimiter = new ActionRateLimiter('app_lock_biometric', 5, 30_000);

declare global {
  interface Window {
    onAndroidAppLockBiometricResult?: (res: { success: boolean; error?: string }) => void;
  }
}

export const appLockManager = {
  isBiometricHardwareAvailable(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const bridge = (window as any).AndroidAppLock || (window as any).AndroidSuperAdmin;
      return Boolean(bridge?.isBiometricAvailable?.());
    } catch {
      return false;
    }
  },

  isAppLockEnabled(): boolean {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
    return localStorage.getItem(APP_LOCK_ENABLED_KEY) === 'true';
  },

  setAppLockEnabled(enabled: boolean): { ok: boolean; reason?: string } {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
      return { ok: false, reason: 'Storage unavailable' };
    }
    if (enabled && !this.isBiometricHardwareAvailable() && !ownerSecurity.isPinEnabled()) {
      return {
        ok: false,
        reason: 'Please enable an Owner Security PIN or enroll device Biometrics first.',
      };
    }
    localStorage.setItem(APP_LOCK_ENABLED_KEY, enabled ? 'true' : 'false');
    emitUnifiedNotification({
      title: 'Security Settings Changed',
      message: enabled ? 'App Lock protection has been enabled.' : 'App Lock protection has been turned off.',
      type: 'security_settings_changed',
      relatedModule: 'settings',
      dedupKey: `applock_${enabled}`,
      dedupWindowMs: 5000,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    return { ok: true };
  },

  isScreenSecurityEnabled(): boolean {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SCREEN_SECURE_KEY) === 'true';
  },

  setScreenSecurityEnabled(enabled: boolean): boolean {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
    localStorage.setItem(SCREEN_SECURE_KEY, enabled ? 'true' : 'false');
    try {
      (window as any).AndroidApp?.setScreenSecurity?.(enabled);
    } catch {}
    emitUnifiedNotification({
      title: 'Security Settings Changed',
      message: enabled ? 'Screen capture protection was enabled.' : 'Screen capture protection was disabled.',
      type: 'security_settings_changed',
      relatedModule: 'settings',
      dedupKey: `screensec_${enabled}`,
      dedupWindowMs: 5000,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    return true;
  },

  applyNativeScreenSecurityOnLaunch(): void {
    const enabled = this.isScreenSecurityEnabled();
    try {
      (window as any).AndroidApp?.setScreenSecurity?.(enabled);
    } catch {}
  },

  getIdleLockThresholdMs(): number {
    return LOCK_IDLE_TIMEOUT_MS;
  },

  async authenticateBiometric(
    uid: string | null | undefined,
    title = 'Unlock AAYUSHI Calculator Hub',
    subtitle = 'Verify fingerprint or device lock to continue'
  ): Promise<{ success: boolean; error?: string }> {
    const lock = biometricRateLimiter.isLocked();
    if (lock.locked) {
      return {
        success: false,
        error: `Too many failed biometric attempts. Try again in ${lock.remainingSeconds}s or use your PIN.`,
      };
    }

    const bridge =
      typeof window !== 'undefined'
        ? (window as any).AndroidAppLock || (window as any).AndroidSuperAdmin
        : undefined;
    if (!bridge?.authenticateAppLockWithBiometric && !bridge?.authenticateWithBiometric) {
      return { success: false, error: 'Biometric prompt unavailable in web browser; use PIN.' };
    }

    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve({ success: false, error: 'Biometric verification timed out.' });
      }, 45_000);

      const handleResult = (raw: any) => {
        clearTimeout(timeout);
        const ok = Boolean(raw?.success);
        if (ok) {
          biometricRateLimiter.reset();
          void securityAuditLogger.record(uid, 'BIOMETRIC_UNLOCK', 'App unlocked via biometric/device lock.', 'info');
          resolve({ success: true });
        } else {
          const fail = biometricRateLimiter.recordFailure();
          void securityAuditLogger.record(
            uid,
            'BIOMETRIC_FAILED',
            String(raw?.error || 'Biometric unlock rejected'),
            fail.locked ? 'warning' : 'info'
          );
          resolve({
            success: false,
            error: raw?.error || 'Biometric verification canceled or failed.',
          });
        }
      };

      window.onAndroidAppLockBiometricResult = handleResult;
      if (bridge.authenticateAppLockWithBiometric) {
        bridge.authenticateAppLockWithBiometric(title, subtitle);
      } else {
        (window as any).onAndroidBiometricResult = handleResult;
        bridge.authenticateWithBiometric(title, subtitle);
      }
    });
  },
};
