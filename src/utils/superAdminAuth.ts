/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Single Admin Session Engine
 *
 * Security Guarantees:
 * - Exclusively uses verified Google Sign-In (`gaulecalculator@gmail.com`) and backend session verification.
 * - Zero hardcoded passwords, PINs, offline vaults, or client-side role elevation.
 * - Automatic inactivity session lock and strict logout cleanup.
 */

import { signOut as firebaseSignOut } from 'firebase/auth';
import { auth } from '../firebase/config';
import { adminRoleManager } from './adminRoleManager';
import { appConfigManager } from './appConfigManager';
import { securityLogManager } from './securityLogManager';
import { isAdminAccessEnabledInCurrentPlatform, isAndroidNativeApp } from './androidBridge';
import { clearNavigationSession } from './navigationSession';
import { SuperAdminSession } from '../types';

const LOCKOUT_STORAGE_KEY = 'ghaule_sa_lockout_v2';

interface LockoutState {
  failedAttempts: number;
  lockoutUntil: number;
  lockCount: number;
}

export interface SuperAdminAuthResult {
  success: boolean;
  session?: SuperAdminSession;
  error?: string;
  remainingAttempts?: number;
  lockoutSeconds?: number;
}

type SessionListener = (session: SuperAdminSession | null, reason?: string) => void;

class SuperAdminAuthService {
  private lockout: LockoutState = { failedAttempts: 0, lockoutUntil: 0, lockCount: 0 };
  private listeners: Set<SessionListener> = new Set();
  private inactivityTimer: ReturnType<typeof setInterval> | null = null;
  private isTouchBound = false;

  constructor() {
    this.loadLockoutState();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('ghaule-user-logged-out', () => {
        void this.lockSession('logout', false);
      });
    }
  }

  private loadLockoutState() {
    if (typeof window === 'undefined') return;
    try {
      const nativeJson = window.AndroidSuperAdmin?.getLockoutStateJson?.();
      if (nativeJson) {
        const parsed = JSON.parse(nativeJson);
        this.lockout = {
          failedAttempts: Number(parsed.failedAttempts) || 0,
          lockoutUntil: Number(parsed.lockoutUntil) || 0,
          lockCount: Number(parsed.lockCount) || 0,
        };
        return;
      }

      const raw = localStorage.getItem(LOCKOUT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.lockout = {
          failedAttempts: Number(parsed.failedAttempts) || 0,
          lockoutUntil: Number(parsed.lockoutUntil) || 0,
          lockCount: Number(parsed.lockCount) || 0,
        };
      }
    } catch {
      this.lockout = { failedAttempts: 0, lockoutUntil: 0, lockCount: 0 };
    }
  }

  public getLockoutRemainingSeconds(): number {
    this.loadLockoutState();
    const diff = Math.ceil((this.lockout.lockoutUntil - Date.now()) / 1000);
    return diff > 0 ? diff : 0;
  }

  public getFailedAttemptsCount(): number {
    this.loadLockoutState();
    return this.lockout.failedAttempts;
  }

  public getRemainingAttempts(): number {
    const policy = appConfigManager.getSecurityPolicy();
    return Math.max(0, policy.maxFailedAttempts - this.getFailedAttemptsCount());
  }

  public subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    listener(adminRoleManager.getActiveSession());
    return () => this.listeners.delete(listener);
  }

  private notifyListeners(reason?: string) {
    const sess = adminRoleManager.getActiveSession();
    this.listeners.forEach((l) => l(sess, reason));
  }

  public isSessionValid(): boolean {
    if (!isAdminAccessEnabledInCurrentPlatform()) {
      return false;
    }
    if (!adminRoleManager.isSuperAdmin()) {
      return false;
    }
    const sess = adminRoleManager.getActiveSession();
    if (!sess) return false;
    const timeoutMs =
      Math.max(1, appConfigManager.getSecurityPolicy().inactivityTimeoutMinutes) * 60_000;
    if (Date.now() - sess.lastActivityAt >= timeoutMs) {
      void this.lockSession('auto_lock');
      return false;
    }
    return true;
  }

  public getRemainingInactivitySeconds(): number {
    const sess = adminRoleManager.getActiveSession();
    if (!sess || !adminRoleManager.isSuperAdmin()) return 0;
    const timeoutMs =
      Math.max(1, appConfigManager.getSecurityPolicy().inactivityTimeoutMinutes) * 60_000;
    const rem = Math.ceil((sess.lastActivityAt + timeoutMs - Date.now()) / 1000);
    return rem > 0 ? rem : 0;
  }

  public touchActivity(): void {
    if (!adminRoleManager.isSuperAdmin()) return;
    const timeoutMs =
      Math.max(1, appConfigManager.getSecurityPolicy().inactivityTimeoutMinutes) * 60_000;
    adminRoleManager.refreshActivityTimestamp(timeoutMs);
  }

  public startInactivityWatcher(): void {
    if (typeof window === 'undefined') return;

    if (!this.isTouchBound) {
      this.isTouchBound = true;
      const bump = () => this.touchActivity();
      window.addEventListener('pointerdown', bump, { passive: true });
      window.addEventListener('keydown', bump, { passive: true });
      window.addEventListener('scroll', bump, { passive: true });
    }

    if (this.inactivityTimer) {
      clearInterval(this.inactivityTimer);
    }

    this.inactivityTimer = setInterval(() => {
      if (!adminRoleManager.isSuperAdmin()) {
        if (this.inactivityTimer) {
          clearInterval(this.inactivityTimer);
          this.inactivityTimer = null;
        }
        return;
      }
      const rem = this.getRemainingInactivitySeconds();
      if (rem <= 0) {
        void this.lockSession('auto_lock');
      }
    }, 2000);
  }

  /**
   * Synchronizes listeners & inactivity timer after verified Google Sign-In + custom claim check.
   */
  public syncSessionFromRoleManager(): boolean {
    if (!isAdminAccessEnabledInCurrentPlatform()) return false;
    if (!adminRoleManager.isSuperAdmin()) return false;
    const sess = adminRoleManager.getActiveSession();
    if (!sess) return false;
    this.startInactivityWatcher();
    this.notifyListeners('google_admin_verified');
    void securityLogManager.recordEvent(
      'LOGIN_SUCCESS',
      'Admin authenticated via verified Google account.',
      sess.email,
      sess.uid,
      isAndroidNativeApp() ? 'android' : 'web'
    );
    return true;
  }

  /**
   * Legacy password/offline bypass permanently disabled.
   */
  public async authenticateWithCredentials(
    emailInput: string,
    _passwordInput: string
  ): Promise<SuperAdminAuthResult> {
    await securityLogManager.recordEvent(
      'UNAUTHORIZED_ACCESS',
      'Blocked legacy password/offline Admin authentication attempt; verified Google Sign-In required.',
      (emailInput || 'unknown').trim().toLowerCase(),
      'blocked'
    );
    return {
      success: false,
      error: 'Password and offline Admin login is disabled. Sign in with the authorized Google account.',
    };
  }

  /**
   * Immediately locks/terminates the Super Admin session (inactivity lock, manual lock, or logout).
   */
  public async lockSession(
    reason: 'auto_lock' | 'manual' | 'logout' = 'manual',
    signOutFirebaseAdmin = false
  ): Promise<void> {
    const prevSession = adminRoleManager.getActiveSession()
      ? { ...adminRoleManager.getActiveSession()! }
      : null;

    if (this.inactivityTimer) {
      clearInterval(this.inactivityTimer);
      this.inactivityTimer = null;
    }

    // Fail-closed: revoke in-memory privileges SYNCHRONOUSLY before any async network/log calls
    adminRoleManager.clearRole();
    clearNavigationSession();
    this.notifyListeners(reason);

    if (prevSession) {
      void securityLogManager.recordEvent(
        reason === 'auto_lock' ? 'AUTO_LOCK' : 'LOGOUT',
        reason === 'auto_lock'
          ? 'Admin session automatically locked due to inactivity timeout.'
          : reason === 'logout'
          ? 'Admin logged out securely.'
          : 'Admin console manually locked.',
        prevSession.email,
        prevSession.uid
      ).catch(() => {});
    }

    const isAndroidApk =
      typeof window !== 'undefined' &&
      window.location.hostname === 'appassets.androidplatform.net';

    if (
      prevSession?.sessionToken &&
      !isAndroidApk &&
      !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
      typeof fetch === 'function'
    ) {
      void fetch('/api/v1/admin/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${prevSession.sessionToken}`,
        },
      }).catch(() => {
        // ignore network error during lock
      });
    }

    if (signOutFirebaseAdmin && auth?.currentUser) {
      try {
        await Promise.race([
          firebaseSignOut(auth),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // ignore
      }
    }
  }

  public async logoutSuperAdmin(): Promise<void> {
    await this.lockSession('logout', true);
  }
}

export const superAdminAuth = new SuperAdminAuthService();
