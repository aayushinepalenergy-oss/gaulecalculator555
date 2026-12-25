/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Single Admin Access Controller
 *
 * Security Architecture:
 * - Single authorized Google Account ONLY: `gaulecalculator@gmail.com`.
 * - Role: `admin` ONLY (Super Admin tier completely removed).
 * - Requires:
 *   1. Non-guest authenticated Google Sign-In session (`signInProvider === 'google.com'`)
 *   2. `emailVerified === true`
 *   3. `email === 'gaulecalculator@gmail.com'`
 *   4. Backend `/api/v1/admin/auth/verify-token` confirmation (when online on Web)
 * - Zero secondary Admin/Manager sub-roles. Zero client-side elevation for other emails.
 */

import { auth } from '../firebase/config';
import { UserProfile, UserRole, SuperAdminSession } from '../types';
import { isAdminAccessEnabledInCurrentPlatform } from './androidBridge';

export const ADMIN_EMAIL = 'gaulecalculator@gmail.com';
export const ADMIN_ROLE: UserRole = 'admin';

// Backward-compatible aliases so existing imports keep working cleanly
export const SUPER_ADMIN_EMAIL = ADMIN_EMAIL;
export const SUPER_ADMIN_CLAIM_ROLE = 'admin';

const LEGACY_ROLE_STORAGE_KEY = 'ghaule_rbac_active_role';
const LEGACY_ADMIN_LIST_KEY = 'ghaule_known_admins';

type RoleChangeListener = (role: UserRole, user: UserProfile | null) => void;

export interface RoleDiagnosticInfo {
  status:
    | 'idle'
    | 'verified'
    | 'permission_denied'
    | 'not_found'
    | 'not_admin'
    | 'missing_claim'
    | 'email_mismatch'
    | 'provider_mismatch'
    | 'unverified_email'
    | 'offline'
    | 'guest';
  checkedEmail?: string;
  message?: string;
}

export interface SuperAdminClaimEvaluationInput {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  signInProvider?: string | null;
  claimRole?: unknown;
}

export interface SuperAdminClaimEvaluationResult {
  authorized: boolean;
  status:
    | 'authorized'
    | 'not_admin'
    | 'missing_claim'
    | 'email_mismatch'
    | 'provider_mismatch'
    | 'unverified_email';
  email: string;
  hasSuperAdminClaim: boolean;
  reason: string;
}

/**
 * Pure evaluator for verified Admin Google identity + Firebase custom claim.
 * Requires `gaulecalculator@gmail.com`, `emailVerified: true`, `signInProvider === 'google.com'`,
 * AND Firebase custom claim `role === 'admin'`.
 */
export function evaluateSuperAdminClaimsSnapshot(
  input: SuperAdminClaimEvaluationInput
): SuperAdminClaimEvaluationResult {
  const uid = String(input.uid || '').trim();
  const email = String(input.email || '').trim().toLowerCase();
  const emailVerified = Boolean(input.emailVerified);
  const provider = String(input.signInProvider || '').trim();
  const hasSuperAdminClaim = input.claimRole === SUPER_ADMIN_CLAIM_ROLE;

  if (!uid || uid.startsWith('guest_')) {
    return {
      authorized: false,
      status: 'not_admin',
      email,
      hasSuperAdminClaim: false,
      reason: 'Authenticated non-guest session required.',
    };
  }

  // Foreign email carrying admin claim -> security alert
  if (hasSuperAdminClaim && email !== ADMIN_EMAIL) {
    return {
      authorized: false,
      status: 'email_mismatch',
      email,
      hasSuperAdminClaim: true,
      reason: `Security alert: role=admin claim detected on unauthorized email (${email || 'unknown'}).`,
    };
  }

  if (!emailVerified) {
    return {
      authorized: false,
      status: hasSuperAdminClaim ? 'email_mismatch' : 'unverified_email',
      email,
      hasSuperAdminClaim,
      reason: 'Verified Google email is required for Super Admin access.',
    };
  }

  if (provider && provider !== 'google.com') {
    return {
      authorized: false,
      status: hasSuperAdminClaim ? 'email_mismatch' : 'provider_mismatch',
      email,
      hasSuperAdminClaim,
      reason: 'Google Sign-In authentication is required for Super Admin access.',
    };
  }

  if (email !== ADMIN_EMAIL) {
    return {
      authorized: false,
      status: 'not_admin',
      email,
      hasSuperAdminClaim: false,
      reason: 'Standard user account.',
    };
  }

  if (!hasSuperAdminClaim) {
    return {
      authorized: false,
      status: 'missing_claim',
      email,
      hasSuperAdminClaim: false,
      reason: "Missing required Firebase Custom Claim role='admin'.",
    };
  }

  return {
    authorized: true,
    status: 'authorized',
    email,
    hasSuperAdminClaim: true,
    reason: 'Verified Google Admin account with admin custom claim.',
  };
}

class AdminRoleManager {
  private currentRole: UserRole = 'user';
  private activeSession: SuperAdminSession | null = null;
  private lastRoleDiagnostic: RoleDiagnosticInfo = { status: 'idle' };
  private listeners: Set<RoleChangeListener> = new Set();

  constructor() {
    this.scrubLegacyRoleCache();
  }

  private scrubLegacyRoleCache() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem(LEGACY_ROLE_STORAGE_KEY);
      localStorage.removeItem(LEGACY_ADMIN_LIST_KEY);
    } catch {
      // ignore
    }
  }

  public isAuthorizedSuperAdminEmail(email?: string | null): boolean {
    if (!email) return false;
    return email.trim().toLowerCase() === ADMIN_EMAIL;
  }

  /**
   * Strict single-Admin identity check (no secondary admin/manager emails).
   */
  public isAuthorizedAdminIdentity(email?: string | null): boolean {
    return this.isAuthorizedSuperAdminEmail(email);
  }

  public getLastRoleDiagnostic(): RoleDiagnosticInfo {
    return this.lastRoleDiagnostic;
  }

  public subscribe(listener: RoleChangeListener): () => void {
    this.listeners.add(listener);
    const activeUser: UserProfile | null = this.activeSession
      ? ({
          uid: this.activeSession.uid,
          email: this.activeSession.email,
          name: 'Admin',
          role: this.currentRole,
        } as UserProfile)
      : auth?.currentUser
      ? ({
          uid: auth.currentUser.uid,
          email: auth.currentUser.email || '',
          name: auth.currentUser.displayName || 'User',
          role: this.currentRole,
        } as UserProfile)
      : null;

    listener(this.currentRole, activeUser);
    return () => this.listeners.delete(listener);
  }

  private notifyListeners(user: UserProfile | null) {
    this.listeners.forEach((l) => l(this.currentRole, user));
  }

  public getCurrentRole(): UserRole {
    return this.isAdmin() ? 'admin' : 'user';
  }

  public getActiveSession(): SuperAdminSession | null {
    if (!this.isAdmin()) return null;
    return this.activeSession;
  }

  public getSessionToken(): string | undefined {
    if (!this.isAdmin()) return undefined;
    return this.activeSession?.sessionToken;
  }

  public async getFreshAdminAuthToken(): Promise<string | null> {
    if (!this.isAdmin()) return null;
    const fbUser = auth?.currentUser;
    if (!fbUser) return null;
    try {
      return await fbUser.getIdToken(false);
    } catch {
      return null;
    }
  }

  /**
   * Checks strictly in-memory verified session + expiration + exact Super Admin identity.
   */
  public isAdmin(): boolean {
    if (!isAdminAccessEnabledInCurrentPlatform()) {
      return false;
    }
    if (this.currentRole !== 'admin' || !this.activeSession) {
      return false;
    }
    if (!this.isAuthorizedAdminIdentity(this.activeSession.email)) {
      this.clearRole();
      return false;
    }
    if (!this.activeSession.uid || this.activeSession.uid.startsWith('guest_')) {
      this.clearRole();
      return false;
    }
    if (Date.now() > this.activeSession.expiresAt) {
      this.clearRole();
      return false;
    }
    return true;
  }

  public isSuperAdmin(): boolean {
    return this.isAdmin();
  }

  public hasSuperAdminAccess(): boolean {
    return this.isAdmin();
  }

  public canManageCalendar(): boolean {
    return this.isAdmin();
  }

  public canManageProtectedSettings(): boolean {
    return this.isAdmin();
  }

  public canManageSecurityLogs(): boolean {
    return this.isAdmin();
  }

  /**
   * Strictly disabled: Additional Admin/Manager roles cannot be created.
   */
  public canManageUsers(): boolean {
    return false;
  }

  /**
   * Grants an in-memory Admin session ONLY after verified Google Sign-In
   * for `gaulecalculator@gmail.com` on Web.
   */
  public grantVerifiedSuperAdminSession(
    session: SuperAdminSession,
    user?: UserProfile | null
  ): boolean {
    if (!isAdminAccessEnabledInCurrentPlatform()) {
      this.clearRole();
      return false;
    }
    if (!this.isAuthorizedAdminIdentity(session.email)) {
      this.clearRole();
      return false;
    }
    if (session.authMethod !== 'firebase_online') {
      this.clearRole();
      return false;
    }
    if (!session.uid || session.uid.startsWith('guest_') || session.expiresAt <= Date.now()) {
      this.clearRole();
      return false;
    }

    this.activeSession = { ...session };
    this.currentRole = 'admin';
    this.scrubLegacyRoleCache();

    const profile: UserProfile =
      user ||
      ({
        uid: session.uid,
        email: session.email,
        name: 'Admin',
        provider: 'google.com',
        emailVerified: true,
        accountStatus: 'active',
        isGuest: false,
        role: 'admin',
        createdAt: session.unlockedAt,
        lastLogin: session.unlockedAt,
      } as UserProfile);

    this.notifyListeners({ ...profile, role: 'admin' });
    return true;
  }

  public refreshActivityTimestamp(timeoutMs: number): boolean {
    if (!this.isAdmin() || !this.activeSession) return false;
    const now = Date.now();
    this.activeSession.lastActivityAt = now;
    this.activeSession.expiresAt = now + Math.max(60_000, timeoutMs);
    return true;
  }

  private async logSecurityMismatch(eventDetails: string, email: string, uid: string): Promise<void> {
    try {
      const { securityLogManager } = await import('./securityLogManager');
      await securityLogManager.recordEvent('UNAUTHORIZED_ACCESS', eventDetails, email || 'unknown', uid || 'unknown');
    } catch {
      // ignore logging error
    }
    try {
      const { securityAuditLogger } = await import('./securityAuditLogger');
      if (uid && !uid.startsWith('guest_')) {
        await securityAuditLogger.record(uid, 'TAMPER_DETECTED', eventDetails, 'critical');
      }
    } catch {
      // ignore audit log error
    }
  }

  /**
   * Synchronizes user role from verified Firebase Google Sign-In + backend token check:
   * - Never trusts localStorage, Guest/Anonymous profiles, or client-writable Firestore docs.
   * - Verified Google email `gaulecalculator@gmail.com` with custom claim `role === 'admin'` is granted `admin`.
   * - Any other email or missing claim is strictly denied and routed to `'user'`.
   */
  public async verifyAndSyncRole(
    user: UserProfile | null,
    options?: { forceTokenRefresh?: boolean }
  ): Promise<UserRole> {
    this.scrubLegacyRoleCache();

    if (!isAdminAccessEnabledInCurrentPlatform()) {
      if (this.activeSession || this.currentRole !== 'user') {
        this.clearRole();
      }
      this.lastRoleDiagnostic = { status: 'not_admin' };
      return 'user';
    }

    if (!user || user.isGuest || user.isAnonymous || !user.uid) {
      if (this.activeSession || this.currentRole !== 'user') {
        this.clearRole();
      }
      this.lastRoleDiagnostic = { status: 'guest' };
      return 'user';
    }

    if ((globalThis as any).__GHAULE_OFFLINE_TEST__) {
      this.clearRole();
      this.lastRoleDiagnostic = { status: 'offline' };
      return 'user';
    }

    const fbUser = auth?.currentUser;
    if (!fbUser || fbUser.uid !== user.uid) {
      this.clearRole();
      this.lastRoleDiagnostic = {
        status: 'offline',
        checkedEmail: user.email,
        message: 'Verified Firebase session not hydrated.',
      };
      return 'user';
    }

    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const shouldForceRefresh = isOnline && options?.forceTokenRefresh !== false;
    let tokenResult: Awaited<ReturnType<typeof fbUser.getIdTokenResult>> | null = null;
    try {
      tokenResult = await fbUser.getIdTokenResult(shouldForceRefresh);
    } catch {
      try {
        tokenResult = await fbUser.getIdTokenResult(false);
      } catch {
        tokenResult = null;
      }
    }

    if (!tokenResult) {
      this.clearRole();
      this.lastRoleDiagnostic = {
        status: 'offline',
        checkedEmail: fbUser.email || user.email,
        message: 'Unable to verify Firebase ID token.',
      };
      return 'user';
    }

    const fbEmail = (fbUser.email || '').trim().toLowerCase();
    const googleLinked = Boolean(fbUser.providerData?.some((p) => p.providerId === 'google.com'));
    const signInProvider =
      tokenResult.signInProvider ||
      (googleLinked ? 'google.com' : user.provider || 'unknown');

    const evaluation = evaluateSuperAdminClaimsSnapshot({
      uid: fbUser.uid,
      email: fbEmail,
      emailVerified: fbUser.emailVerified,
      signInProvider,
      claimRole: tokenResult.claims?.role,
    });

    if (!evaluation.authorized) {
      this.lastRoleDiagnostic = {
        status: evaluation.status === 'authorized' ? 'verified' : evaluation.status,
        checkedEmail: fbEmail,
        message: evaluation.reason,
      };
      if (evaluation.status === 'email_mismatch') {
        await this.logSecurityMismatch(evaluation.reason, fbEmail, fbUser.uid);
      }
      if (this.activeSession || this.currentRole !== 'user') {
        this.clearRole();
      } else {
        this.notifyListeners({ ...user, role: 'user' });
      }
      return 'user';
    }

    // Backend verification against /api/v1/admin/auth/verify-token
    let serverSessionToken = this.activeSession?.sessionToken;
    if (isOnline && typeof fetch === 'function') {
      try {
        const resp = await fetch('/api/v1/admin/auth/verify-token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenResult.token}`,
          },
          body: JSON.stringify({ idToken: tokenResult.token }),
        });

        const contentType = resp.headers.get('content-type') || '';
        const isJson = contentType.includes('application/json');
        const payload = isJson ? await resp.json().catch(() => null) : null;

        if (!resp.ok || !payload?.verified || payload?.role !== 'admin') {
          this.lastRoleDiagnostic = {
            status: 'permission_denied',
            checkedEmail: fbEmail,
            message: payload?.error || 'Backend Admin authorization denied.',
          };
          await this.logSecurityMismatch(
            `Backend denied Admin verification (${resp.status}): ${payload?.error || 'rejected'}`,
            fbEmail,
            fbUser.uid
          );
          this.clearRole();
          return 'user';
        }
        serverSessionToken = payload.sessionToken;
      } catch (err: any) {
        this.lastRoleDiagnostic = {
          status: 'permission_denied',
          checkedEmail: fbEmail,
          message: err?.message || 'Backend Admin verification unreachable.',
        };
        this.clearRole();
        return 'user';
      }
    } else if (!this.isAdmin() || this.activeSession?.uid !== fbUser.uid) {
      this.lastRoleDiagnostic = {
        status: 'offline',
        checkedEmail: fbEmail,
        message: 'Online verification required before entering Admin Panel.',
      };
      this.clearRole();
      return 'user';
    }

    const now = Date.now();
    const defaultTimeoutMs = 30 * 60_000;
    const session: SuperAdminSession = {
      uid: fbUser.uid,
      email: fbEmail,
      authMethod: 'firebase_online',
      sessionToken: serverSessionToken,
      unlockedAt: this.activeSession?.uid === fbUser.uid ? this.activeSession.unlockedAt : now,
      expiresAt: now + defaultTimeoutMs,
      lastActivityAt: now,
    };

    this.lastRoleDiagnostic = {
      status: 'verified',
      checkedEmail: fbEmail,
      message: 'Verified Admin Google account.',
    };
    this.grantVerifiedSuperAdminSession(session, { ...user, email: fbEmail, role: 'admin' });
    return 'admin';
  }

  /**
   * Immediately terminates and clears all Admin privileges in memory.
   */
  public clearRole(): void {
    this.currentRole = 'user';
    this.activeSession = null;
    this.scrubLegacyRoleCache();
    this.notifyListeners(null);
  }
}

export const adminRoleManager = new AdminRoleManager();
export { AdminRoleManager };
