import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  EmailAuthProvider,
  linkWithPopup,
  linkWithRedirect,
  linkWithCredential,
  linkWithPhoneNumber,
  signInAnonymously,
  signInWithPhoneNumber,
  PhoneAuthProvider,
  RecaptchaVerifier,
  ConfirmationResult,
  deleteUser,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  signOut as firebaseSignOut,
  confirmPasswordReset,
  verifyPasswordResetCode,
  applyActionCode,
  onAuthStateChanged,
  onIdTokenChanged,
  User as FirebaseUser,
  GoogleAuthProvider,
} from 'firebase/auth';
import { deleteDoc, doc, getDoc } from 'firebase/firestore';
import {
  auth,
  db,
  firebaseConfig,
  googleAuthProvider,
} from '../firebase/config';
import { syncEngine } from '../firebase/syncEngine';
import { adminRoleManager } from './adminRoleManager';
import { superAdminAuth } from './superAdminAuth';
import { connectionMonitor } from '../firebase/connectionMonitor';
import { dairyBranding, DEFAULT_DAIRY_PROFILE, isDemoPlaceholderMobile } from './dairyBranding';
import { offlineRoomDb } from './offlineRoomDb';
import { runSafeMdmSchemaMigration } from './schemaMigration';
import { emitUnifiedNotification } from './unifiedNotifications';
import { isMeaningfulName, preloadUserPhotoForCanvas } from './userIdentityHelper';
import { uidMigrationAuditor } from './uidMigrationAuditor';
import { securityAuditLogger } from './securityAuditLogger';
import { userDriveCrypto } from '../security/userDriveCrypto';
import { clearNavigationSession } from './navigationSession';
import {
  subscribeMyAccountGovernance,
  syncUserOperationalHeartbeat,
} from './userGovernanceClient';
import { UserNotificationRecord, UserProfile } from '../types';

const ACTIVE_ACCOUNT_KEY = 'ghaule_active_account';
const ALL_KNOWN_ACCOUNTS_KEY = 'ghaule_known_accounts';
const REMEMBER_ME_KEY = 'ghaule_remember_me';
const REMEMBERED_EMAIL_KEY = 'ghaule_remembered_email';
const SESSION_ALIVE_KEY = 'ghaule_session_alive';
const RATE_LIMIT_KEY = 'ghaule_auth_rate_limit';

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
  checks: {
    minLength: boolean;
    hasLower: boolean;
    hasUpper: boolean;
    hasNumber: boolean;
    hasSymbol: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const checks = {
    minLength: password.length >= 8,
    hasLower: /[a-z]/.test(password),
    hasUpper: /[A-Z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSymbol: /[^A-Za-z0-9]/.test(password),
  };

  if (password.length < 6) {
    return { score: 0, label: 'Weak', checks };
  }

  let points = 1;
  if (checks.minLength) points += 1;
  if (checks.hasLower && checks.hasUpper) points += 1;
  if (checks.hasNumber && checks.hasSymbol) points += 1;
  else if (checks.hasNumber || checks.hasSymbol) points += 0.5;

  const score = Math.min(4, Math.floor(points)) as 0 | 1 | 2 | 3 | 4;
  const label: PasswordStrengthResult['label'] =
    score <= 1 ? 'Weak' : score === 2 ? 'Fair' : score === 3 ? 'Good' : 'Strong';

  return { score, label, checks };
}

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export interface CountryCodeOption {
  code: string;
  country: string;
  dial: string;
  flag: string;
  minDigits: number;
  maxDigits: number;
  sample: string;
}

export const COUNTRY_CODES: CountryCodeOption[] = [
  { code: 'NP', country: 'Nepal', dial: '+977', flag: '🇳🇵', minDigits: 9, maxDigits: 10, sample: '' },
  { code: 'IN', country: 'India', dial: '+91', flag: '🇮🇳', minDigits: 10, maxDigits: 10, sample: '' },
  { code: 'AE', country: 'UAE', dial: '+971', flag: '🇦🇪', minDigits: 9, maxDigits: 9, sample: '' },
  { code: 'QA', country: 'Qatar', dial: '+974', flag: '🇶🇦', minDigits: 8, maxDigits: 8, sample: '' },
  { code: 'SA', country: 'Saudi Arabia', dial: '+966', flag: '🇸🇦', minDigits: 9, maxDigits: 9, sample: '' },
  { code: 'MY', country: 'Malaysia', dial: '+60', flag: '🇲🇾', minDigits: 9, maxDigits: 10, sample: '' },
  { code: 'US', country: 'USA / Canada', dial: '+1', flag: '🇺🇸', minDigits: 10, maxDigits: 10, sample: '' },
  { code: 'GB', country: 'UK', dial: '+44', flag: '🇬🇧', minDigits: 10, maxDigits: 10, sample: '' },
  { code: 'AU', country: 'Australia', dial: '+61', flag: '🇦🇺', minDigits: 9, maxDigits: 9, sample: '' },
  { code: 'JP', country: 'Japan', dial: '+81', flag: '🇯🇵', minDigits: 10, maxDigits: 10, sample: '' },
  { code: 'KR', country: 'South Korea', dial: '+82', flag: '🇰🇷', minDigits: 9, maxDigits: 11, sample: '' },
];

export function normalizePhoneNumber(countryCode: string, localNumber: string): string {
  const trimmed = localNumber.trim();
  // If user pasted full E.164 starting with +
  if (trimmed.startsWith('+')) {
    return `+${trimmed.slice(1).replace(/\D/g, '')}`;
  }
  const dialDigits = countryCode.replace(/\D/g, '');
  let digits = trimmed.replace(/\D/g, '');
  // Strip single leading trunk 0 common in Nepal/India/UK mobile typing
  if (digits.startsWith('0') && digits.length >= 9) {
    digits = digits.replace(/^0+/, '');
  }
  // If user accidentally typed country code at start of local box (e.g. 97798...)
  if (digits.startsWith(dialDigits) && digits.length >= dialDigits.length + 7) {
    digits = digits.slice(dialDigits.length);
  }
  return `+${dialDigits}${digits}`;
}

export function isValidPhoneNumber(e164Phone: string): boolean {
  const clean = e164Phone.trim();
  if (!/^\+[1-9]\d{7,14}$/.test(clean)) return false;
  if (clean.startsWith('+977')) {
    const local = clean.slice(4);
    return local.length === 10 || local.length === 9;
  }
  if (clean.startsWith('+91')) {
    return clean.slice(3).length === 10;
  }
  return true;
}

export function formatPhoneDisplay(e164Phone: string): string {
  const clean = e164Phone.trim();
  if (clean.startsWith('+977') && clean.length === 14) {
    return `+977 ${clean.slice(4, 7)}-${clean.slice(7, 10)}-${clean.slice(10)}`;
  }
  if (clean.startsWith('+91') && clean.length === 13) {
    return `+91 ${clean.slice(3, 8)} ${clean.slice(8)}`;
  }
  return clean;
}

export interface AuthErrorInfo {
  category:
    | 'Developer Configuration Error'
    | 'Sign-In Configuration Notice'
    | 'Google Sign-In Notice'
    | 'Sign-In Unavailable'
    | 'Account Access Required'
    | 'OAuth Client ID Mismatch'
    | 'SHA Fingerprint Mismatch'
    | 'Network Unavailable'
    | 'Firebase Authentication Failure'
    | 'Account Selection Cancelled'
    | 'Firestore Permission Denied'
    | 'Unauthorized Domain'
    | 'Popup Blocked'
    | 'Account Disabled'
    | 'Verification Required'
    | 'Session Expired'
    | 'Rate Limited'
    | 'Authentication Error';
  message: string;
  code: string;
  resolution?: string;
  domain?: string;
  relayAvailable?: boolean;
  consoleUrl?: string;
  settingsUrl?: string;
}

export type AuthListener = (
  user: UserProfile | null,
  isGuest: boolean,
  lastError: AuthErrorInfo | null
) => void;

class AuthManager {
  private activeUser: UserProfile | null = null;
  private isGuest: boolean = false;
  private listeners: Set<AuthListener> = new Set();
  private isInitialized: boolean = false;
  private lastAuthError: AuthErrorInfo | null = null;
  private explicitSignOutPerformed: boolean = false;
  private backgroundSyncedUid: string | null = null;
  private failedAttempts: number = 0;
  private lockoutUntil: number = 0;
  private recaptchaVerifier: RecaptchaVerifier | null = null;
  private phoneConfirmationResult: ConfirmationResult | null = null;
  private androidPhoneVerificationId: string | null = null;
  private pendingPhoneE164: string = '';
  private pendingPhoneLinkMode: boolean = false;
  private phoneResendAllowedAt: number = 0;
  private otpFailedAttempts: number = 0;
  private otpLockoutUntil: number = 0;
  private pendingGuestMigration: { guestSessionId?: string; oldUid: string } | null = null;
  private lastGuestMigrationResult: {
    fromUid: string;
    toUid: string;
    migratedKeys: number;
    migratedRecords: number;
    ok: boolean;
  } | null = null;
  private googlePopupInFlight: Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> | null = null;
  private androidGoogleInFlight: Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> | null = null;
  private migratedAuditUids = new Set<string>();
  private governanceUnsub: (() => void) | null = null;
  private governanceSubscribedUid: string | null = null;

  constructor() {
    this.loadRateLimitState();
    this.restoreStoredSession();
    // Restore Firebase Auth sessions in browser environments while preserving local offline/guest profiles
    if (typeof window !== 'undefined' && !(globalThis as any).__GHAULE_OFFLINE_TEST__) {
      this.initFirebaseAuthListener();
    }
  }

  private loadRateLimitState() {
    if (typeof window === 'undefined') return;
    try {
      const raw = sessionStorage.getItem(RATE_LIMIT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.failedAttempts = Number(parsed.failedAttempts) || 0;
        this.lockoutUntil = Number(parsed.lockoutUntil) || 0;
      }
    } catch {
      // ignore
    }
  }

  private saveRateLimitState() {
    if (typeof window === 'undefined') return;
    try {
      sessionStorage.setItem(
        RATE_LIMIT_KEY,
        JSON.stringify({ failedAttempts: this.failedAttempts, lockoutUntil: this.lockoutUntil })
      );
    } catch {
      // ignore
    }
  }

  public getLoginCooldownRemainingSeconds(): number {
    const remaining = Math.ceil((this.lockoutUntil - Date.now()) / 1000);
    return remaining > 0 ? remaining : 0;
  }

  private recordFailedLoginAttempt() {
    this.failedAttempts += 1;
    if (this.failedAttempts >= 8) {
      this.lockoutUntil = Date.now() + 60 * 1000;
    } else if (this.failedAttempts >= 5) {
      this.lockoutUntil = Date.now() + 30 * 1000;
    }
    this.saveRateLimitState();
  }

  private resetFailedLoginAttempts() {
    this.failedAttempts = 0;
    this.lockoutUntil = 0;
    this.saveRateLimitState();
  }

  public getRememberMePreference(): boolean {
    if (typeof window === 'undefined') return true;
    const raw = localStorage.getItem(REMEMBER_ME_KEY);
    return raw !== 'false';
  }

  public setRememberMePreference(remember: boolean, emailToRemember?: string) {
    if (typeof window === 'undefined') return;
    localStorage.setItem(REMEMBER_ME_KEY, remember ? 'true' : 'false');
    if (remember && emailToRemember?.trim()) {
      localStorage.setItem(REMEMBERED_EMAIL_KEY, emailToRemember.trim());
    } else if (!remember) {
      localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    }
  }

  public getRememberedEmail(): string {
    if (typeof window === 'undefined') return '';
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) || '';
  }

  private isEmailVerificationRequired(fbUser: FirebaseUser): boolean {
    if (fbUser.isAnonymous) return false;
    const providerIds = fbUser.providerData?.map((p) => p.providerId) || [];
    const usesGoogle = providerIds.includes('google.com');
    const usesPhone = providerIds.includes('phone');
    const usesPassword = providerIds.includes('password');
    return usesPassword && !usesGoogle && !usesPhone && !fbUser.emailVerified;
  }

  private restoreStoredSession() {
    if (typeof window === 'undefined') return;
    try {
      const remember = this.getRememberMePreference();
      const sessionAlive = sessionStorage.getItem(SESSION_ALIVE_KEY) === 'true';

      // If user explicitly unchecked "Remember Me" and closed the app/tab, clear cached session
      if (!remember && !sessionAlive) {
        localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
        return;
      }

      sessionStorage.setItem(SESSION_ALIVE_KEY, 'true');
      const stored = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
      if (stored) {
        const parsed: UserProfile = JSON.parse(stored);
        this.activeUser = parsed;
        this.isGuest = !!parsed.isGuest;
        if (parsed.uid && !parsed.isGuest) {
          offlineRoomDb.recoverStuckSyncingRecords(parsed.uid);
          syncEngine.setActiveUserUid(parsed.uid);
        }
      }
    } catch (e) {
      console.warn('Error reading stored active account:', e);
    } finally {
      this.isInitialized = true;
    }
  }

  private getNativeSessionUid(): string {
    try {
      if (typeof window === 'undefined') return '';
      return String((window as any).AndroidAuth?.getActiveUid?.() || '');
    } catch {
      return '';
    }
  }

  private initFirebaseAuthListener() {
    if (typeof window === 'undefined') return;

    // Enforce session-only expiry if Remember Me was disabled in prior browser run
    const remember = this.getRememberMePreference();
    const sessionAlive = sessionStorage.getItem(SESSION_ALIVE_KEY) === 'true';
    const shouldExpireNonRemembered = !remember && !sessionAlive;
    sessionStorage.setItem(SESSION_ALIVE_KEY, 'true');

    if (shouldExpireNonRemembered) {
      firebaseSignOut(auth).catch(() => {});
    }

    // Pure offline protection: never trigger network auth redirects automatically at launch
    try {
      if (!this.isDeviceOffline()) {
        getRedirectResult(auth)
          .then(async (cred) => {
            if (cred && cred.user) {
              console.log('[Firebase Auth] Redirect login succeeded:', cred.user.email);
              try {
                const rawPending = sessionStorage.getItem('ghaule_pending_guest_migration_v1');
                if (rawPending) {
                  sessionStorage.removeItem('ghaule_pending_guest_migration_v1');
                  const pending = JSON.parse(rawPending);
                  if (pending && (pending.oldUid || pending.guestSessionId)) {
                    this.migrateGuestDataToUser(pending.guestSessionId, pending.oldUid || '', cred.user.uid);
                  }
                }
              } catch {
                // ignore session storage error
              }
              await this.consumeDriveCredentialFromResult(cred);
              const profile = this.createProfileFromFirebaseUser(cred.user);
              await this.handleSuccessfulAuth(profile);
            }
          })
          .catch(() => {
            // Silently ignore network/redirect errors in offline-first mode
          });
      }
    } catch {
      // ignore redirect check errors
    }

    // 2. Listen to active Firebase Authentication state with Offline Session Protection
    onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (fbUser) {
        if (this.isEmailVerificationRequired(fbUser)) {
          console.info('[Firebase Auth] Unverified email/password user awaiting verification.');
          this.isInitialized = true;
          this.notifyListeners();
          return;
        }
        connectionMonitor.recordSuccess();
        const profile = this.createProfileFromFirebaseUser(fbUser);
        const alreadySynced = this.backgroundSyncedUid === profile.uid;
        await this.handleSuccessfulAuth(profile);
        if (alreadySynced && !profile.isGuest) {
          try {
            const verifiedRole = await adminRoleManager.verifyAndSyncRole(profile, {
              forceTokenRefresh: true,
            });
            if (this.activeUser?.uid === profile.uid && this.activeUser.role !== verifiedRole) {
              this.setActiveAccount({ ...this.activeUser, role: verifiedRole });
            }
            if (verifiedRole === 'admin') {
              superAdminAuth.syncSessionFromRoleManager();
            }
          } catch {
            // ignore background role re-check failure
          }
        }
        this.isInitialized = true;
        return;
      } else {
        if (this.explicitSignOutPerformed) {
          console.info('[Firebase Auth] Explicit user logout confirmed.');
          this.setActiveAccount(null);
        } else if (this.activeUser) {
          // PURE OFFLINE DATA PROTECTION:
          // Never wipe an existing local active session or cached user profile when offline or without login.
          console.info('[Auth] Preserving active local offline profile.');
        }
      }
      this.isInitialized = true;
      this.notifyListeners();
    });

    // 3. Listen to token refresh events (Firebase SDK refreshes token automatically)
    try {
      onIdTokenChanged(auth, async (fbUser: FirebaseUser | null) => {
        if (fbUser && this.activeUser && this.activeUser.uid === fbUser.uid) {
          try {
            await fbUser.getIdToken();
            this.activeUser.lastLogin = new Date().toISOString();
            this.activeUser.emailVerified = fbUser.emailVerified;
            localStorage.setItem(ACTIVE_ACCOUNT_KEY, JSON.stringify(this.activeUser));
            connectionMonitor.recordSuccess();
            if (!this.activeUser.isGuest) {
              const verifiedRole = await adminRoleManager.verifyAndSyncRole(this.activeUser, {
                forceTokenRefresh: false,
              });
              if (this.activeUser?.uid === fbUser.uid && this.activeUser.role !== verifiedRole) {
                this.setActiveAccount({ ...this.activeUser, role: verifiedRole });
              }
              if (verifiedRole === 'admin') {
                superAdminAuth.syncSessionFromRoleManager();
              }
            }
          } catch (tokenErr: any) {
            const isOffline = this.isDeviceOffline();
            const nativeActiveUid = this.getNativeSessionUid();
            const hasMatchingNativeSession = Boolean(
              nativeActiveUid &&
                this.activeUser &&
                !this.activeUser.isGuest &&
                nativeActiveUid === this.activeUser.uid
            );
            if (isOffline || hasMatchingNativeSession) {
              console.info('[Firebase Auth] Preserving active session during offline/native token check.');
              return;
            }
            const parsed = this.parseAuthError(tokenErr);
            if (
              parsed.code === 'auth/user-disabled' ||
              parsed.code === 'auth/user-token-expired' ||
              parsed.code === 'auth/id-token-expired'
            ) {
              this.lastAuthError = parsed;
              this.setActiveAccount(null);
            }
          }
        }
      });
    } catch (e) {
      console.warn('[Firebase Auth] onIdTokenChanged setup notice:', e);
    }
  }

  private isDeviceOffline(): boolean {
    if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return true;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
    if (typeof window !== 'undefined') {
      try {
        const nativeOnline = (window as any).AndroidSharedHisab?.isNetworkConnected?.();
        if (nativeOnline === false) return true;
      } catch {}
    }
    return false;
  }

  private getIdentityStorageKey(uid: string): string {
    return `ghaule_user_identity_${uid}`;
  }

  private getSavedIdentity(uid: string): Partial<UserProfile> | null {
    if (typeof window === 'undefined' || !uid) return null;
    try {
      const raw = localStorage.getItem(this.getIdentityStorageKey(uid));
      return raw ? (JSON.parse(raw) as Partial<UserProfile>) : null;
    } catch {
      return null;
    }
  }

  private saveIdentityRecord(user: UserProfile): void {
    if (typeof window === 'undefined' || !user?.uid) return;
    try {
      const payload: Partial<UserProfile> = {
        name: user.name,
        phoneNumber: user.phoneNumber || undefined,
        address: user.address || undefined,
        photoURL: user.photoURL || undefined,
        phoneLocked: Boolean(user.phoneLocked || (user.phoneNumber && user.phoneNumber.trim().length >= 7)),
        profileLocked: Boolean(user.profileLocked),
        verifiedAt: user.verifiedAt,
        accountStatus: user.accountStatus,
        accountStatusReason: user.accountStatusReason,
        verificationStatus: user.verificationStatus,
        blueTick: Boolean(user.blueTick === true && user.verificationStatus === 'approved'),
        verificationReason: user.verificationReason,
      };
      localStorage.setItem(this.getIdentityStorageKey(user.uid), JSON.stringify(payload));
      preloadUserPhotoForCanvas(user.photoURL);
    } catch {
      // ignore localStorage quota errors
    }
  }

  private mergeIdentityIntoProfile(base: UserProfile, saved?: Partial<UserProfile> | null): UserProfile {
    const activeSame = this.activeUser && this.activeUser.uid === base.uid ? this.activeUser : null;
    const savedPhone = (saved?.phoneNumber || activeSame?.phoneNumber || '').trim();
    const basePhone = (base.phoneNumber || '').trim();
    const wasPhoneLocked = Boolean(saved?.phoneLocked || activeSame?.phoneLocked || base.phoneLocked || savedPhone || basePhone);
    // Once phone is locked, never overwrite an existing phone number
    const finalPhone = savedPhone || basePhone || undefined;

    const savedName = (saved?.name || activeSame?.name || '').trim();
    const baseName = (base.name || '').trim();
    const finalName =
      (saved?.profileLocked && savedName) || isMeaningfulName(savedName)
        ? savedName
        : baseName || savedName || 'User';

    const finalAddress = (saved?.address || activeSame?.address || base.address || '').trim() || undefined;
    const finalPhoto = (saved?.photoURL || activeSame?.photoURL || base.photoURL || '').trim() || undefined;

    const allFourComplete =
      isMeaningfulName(finalName) &&
      Boolean(finalPhone && finalPhone.length >= 7) &&
      Boolean(finalAddress && finalAddress.length >= 2) &&
      Boolean(finalPhoto && finalPhoto.length > 0);

    const profileLocked = Boolean(saved?.profileLocked || activeSame?.profileLocked || base.profileLocked || allFourComplete);
    const verifiedAt = profileLocked
      ? (saved?.verifiedAt || activeSame?.verifiedAt || base.verifiedAt || Date.now())
      : (saved?.verifiedAt || activeSame?.verifiedAt || base.verifiedAt);

    if (finalPhoto) {
      preloadUserPhotoForCanvas(finalPhoto);
    }

    return {
      ...base,
      name: finalName,
      phoneNumber: finalPhone,
      address: finalAddress,
      photoURL: finalPhoto,
      phoneLocked: wasPhoneLocked || Boolean(finalPhone && finalPhone.length >= 7),
      profileLocked,
      verifiedAt,
      accountStatus: activeSame?.accountStatus || base.accountStatus || saved?.accountStatus,
      accountStatusReason:
        activeSame?.accountStatusReason ?? base.accountStatusReason ?? saved?.accountStatusReason,
      accountStatusUpdatedAt: activeSame?.accountStatusUpdatedAt ?? base.accountStatusUpdatedAt,
      verificationStatus:
        activeSame?.verificationStatus ?? base.verificationStatus ?? saved?.verificationStatus,
      blueTick: Boolean(
        (activeSame?.blueTick ?? base.blueTick ?? saved?.blueTick) === true &&
          (activeSame?.verificationStatus ?? base.verificationStatus ?? saved?.verificationStatus) === 'approved'
      ),
      verificationReason:
        activeSame?.verificationReason ?? base.verificationReason ?? saved?.verificationReason,
      verifiedBy: activeSame?.verifiedBy ?? base.verifiedBy,
    };
  }

  private createProfileFromFirebaseUser(fbUser: FirebaseUser): UserProfile {
    const providerIds = fbUser.providerData?.map((p) => p.providerId).filter((id) => Boolean(id) && id !== 'firebase') || [];
    if (fbUser.isAnonymous && providerIds.length === 0) {
      return {
        uid: fbUser.uid,
        name: fbUser.displayName || 'Guest User (अतिथि)',
        email: '',
        provider: 'anonymous',
        emailVerified: false,
        isAnonymous: true,
        linkedProviders: [],
        createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
        lastLogin: new Date().toISOString(),
        accountStatus: 'guest',
        isGuest: true,
        guestSessionId:
          this.activeUser?.isGuest && this.activeUser.guestSessionId
            ? this.activeUser.guestSessionId
            : fbUser.uid,
      };
    }

    const hasGoogle = providerIds.includes('google.com');
    const hasPhone = providerIds.includes('phone') || Boolean(fbUser.phoneNumber);
    const hasPassword = providerIds.includes('password');
    const primaryProvider: UserProfile['provider'] = hasGoogle
      ? 'google.com'
      : hasPhone
      ? 'phone'
      : hasPassword
      ? 'password'
      : 'google.com';

    const fallbackName =
      fbUser.displayName ||
      (fbUser.email ? fbUser.email.split('@')[0] : '') ||
      (fbUser.phoneNumber ? formatPhoneDisplay(fbUser.phoneNumber) : '') ||
      'User';

    const baseProfile: UserProfile = {
      uid: fbUser.uid,
      name: fallbackName,
      email: fbUser.email || '',
      phoneNumber: fbUser.phoneNumber || undefined,
      photoURL: fbUser.photoURL || undefined,
      phoneLocked: Boolean(fbUser.phoneNumber),
      provider: primaryProvider,
      emailVerified: fbUser.emailVerified || hasGoogle || hasPhone,
      isAnonymous: false,
      linkedProviders: providerIds,
      createdAt: fbUser.metadata.creationTime || new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      accountStatus: 'active',
      isGuest: false,
    };

    return this.mergeIdentityIntoProfile(baseProfile, this.getSavedIdentity(fbUser.uid));
  }

  private async handleSuccessfulAuth(profile: UserProfile): Promise<void> {
    this.explicitSignOutPerformed = false;
    this.lastAuthError = null;
    if (!profile.isGuest) {
      this.migrateLegacyUserDataToUid(profile.email || '', profile.uid, Boolean(profile.emailVerified));
    }
    if (!profile.isGuest) {
      let pendingMig = this.pendingGuestMigration;
      if (!pendingMig && typeof sessionStorage !== 'undefined') {
        try {
          const rawPending = sessionStorage.getItem('ghaule_pending_guest_migration_v1');
          if (rawPending) {
            const parsed = JSON.parse(rawPending);
            if (parsed && (parsed.oldUid || parsed.guestSessionId)) {
              pendingMig = {
                guestSessionId: parsed.guestSessionId,
                oldUid: String(parsed.oldUid || ''),
              };
            }
          }
        } catch {
          // ignore storage read error
        }
      }
      if (pendingMig) {
        this.pendingGuestMigration = null;
        this.migrateGuestDataToUser(pendingMig.guestSessionId, pendingMig.oldUid, profile.uid);
        try {
          if (typeof sessionStorage !== 'undefined') {
            sessionStorage.removeItem('ghaule_pending_guest_migration_v1');
          }
        } catch {}
      }
    }

    const mergedProfile: UserProfile = {
      ...this.mergeIdentityIntoProfile(profile, this.getSavedIdentity(profile.uid)),
      role: 'user',
    };
    if (mergedProfile.photoURL || mergedProfile.address || mergedProfile.phoneLocked || mergedProfile.profileLocked) {
      this.saveIdentityRecord(mergedProfile);
    }

    // Immediately activate account locally so login never hangs on slow/locked Firestore
    const prev = this.activeUser;
    if (prev && prev.uid !== mergedProfile.uid) {
      adminRoleManager.clearRole();
      clearNavigationSession();
    }
    const accountUpdated =
      !prev ||
      prev.uid !== mergedProfile.uid ||
      prev.isGuest !== mergedProfile.isGuest ||
      prev.provider !== mergedProfile.provider ||
      prev.phoneNumber !== mergedProfile.phoneNumber ||
      prev.email !== mergedProfile.email ||
      prev.profileLocked !== mergedProfile.profileLocked ||
      prev.phoneLocked !== mergedProfile.phoneLocked;

    if (accountUpdated) {
      this.setActiveAccount(mergedProfile);
      if (!mergedProfile.isGuest && mergedProfile.provider === 'google.com') {
        emitUnifiedNotification({
          ownerUid: mergedProfile.uid,
          title: 'Google Account Login Alert',
          message: `Signed in as ${mergedProfile.email || mergedProfile.name || 'Google User'}.`,
          type: 'google_login_alert',
          relatedModule: 'security',
          dedupKey: `google_login_${mergedProfile.uid}`,
          dedupWindowMs: 600_000,
          triggerOsPush: false,
          triggerAlertCue: false,
        });
      }
    }
    if (!mergedProfile.isGuest) {
      this.rememberAccount(mergedProfile);
    }

    // Single-flight background sync (role verification + Firestore sync)
    if (this.backgroundSyncedUid === mergedProfile.uid && !mergedProfile.isGuest) {
      return;
    }
    if (!mergedProfile.isGuest) {
      this.backgroundSyncedUid = mergedProfile.uid;
    }

    void (async () => {
      try {
        if (!mergedProfile.isGuest) {
          let activeRef = mergedProfile;
          // Hydrate verified identity / locks from Firestore users/{uid} if Web JS SDK is authenticated & online
          try {
            if (
              (typeof navigator === 'undefined' || navigator.onLine) &&
              auth.currentUser?.uid === mergedProfile.uid
            ) {
              const userSnap = await getDoc(doc(db, 'users', mergedProfile.uid));
              if (userSnap.exists()) {
                const remote = userSnap.data() as Partial<UserProfile>;
                const hydrated = this.mergeIdentityIntoProfile(activeRef, remote);
                activeRef = hydrated;
                this.saveIdentityRecord(hydrated);
                if (this.activeUser?.uid === hydrated.uid) {
                  this.setActiveAccount(hydrated);
                  this.rememberAccount(hydrated);
                }
              }
            }
          } catch {
            // offline or rules fallback: proceed cleanly with local merged identity
          }

          const verifiedRole = await adminRoleManager.verifyAndSyncRole(activeRef);
          if (this.activeUser?.uid === activeRef.uid && this.activeUser.role !== verifiedRole) {
            const updated = { ...this.activeUser, role: verifiedRole };
            this.setActiveAccount(updated);
          }
          if (verifiedRole === 'admin') {
            superAdminAuth.syncSessionFromRoleManager();
          }
          await syncEngine.syncUserProfile(this.activeUser || activeRef);
          const reg = offlineRoomDb.getOrCreateDeviceRegistration(activeRef.uid);
          if (reg) {
            await syncEngine.registerActiveDevice?.(activeRef.uid, reg);
          }
          // Auto-resume any offline Delete All My Data request before pulling cloud data back
          const pendingDel = offlineRoomDb.getAccountDeletionRequest(activeRef.uid);
          if (
            pendingDel &&
            (pendingDel.state === 'Waiting for Internet' ||
              pendingDel.state === 'Request Submitted' ||
              pendingDel.state === 'Deletion in Progress' ||
              pendingDel.state === 'Partial Failure')
          ) {
            const { resumePendingAccountDeletion } = await import('./accountDataDeletion');
            await resumePendingAccountDeletion(activeRef.uid);
            return;
          }
          await this.applyOperationalHeartbeat(this.activeUser || activeRef);
          this.startGovernanceSubscription(activeRef.uid);
          await this.syncUserDataFromCloud(activeRef.uid);
          syncEngine.startLiveMultiDeviceSync(activeRef.uid);
        }
      } catch (err) {
        console.warn('[Auth] Background post-login sync notice:', err);
      }
    })();
  }

  private latestNotifications: UserNotificationRecord[] = [];
  private notificationListeners = new Set<(items: UserNotificationRecord[]) => void>();

  public subscribeNotifications(
    listener: (items: UserNotificationRecord[]) => void
  ): () => void {
    this.notificationListeners.add(listener);
    listener(this.latestNotifications);
    return () => this.notificationListeners.delete(listener);
  }

  public getLatestNotifications(): UserNotificationRecord[] {
    return this.latestNotifications;
  }

  private setNotifications(items: UserNotificationRecord[]): void {
    this.latestNotifications = items;
    this.notificationListeners.forEach((l) => l(this.latestNotifications));
  }

  private stopGovernanceSubscription(): void {
    if (this.governanceUnsub) {
      try {
        this.governanceUnsub();
      } catch {
        // ignore unsubscribe error
      }
      this.governanceUnsub = null;
    }
    this.governanceSubscribedUid = null;
  }

  private startGovernanceSubscription(uid: string): void {
    if (!uid || uid.startsWith('guest_')) {
      this.stopGovernanceSubscription();
      return;
    }
    if (this.governanceSubscribedUid === uid && this.governanceUnsub) {
      return;
    }
    this.stopGovernanceSubscription();
    this.governanceSubscribedUid = uid;
    this.governanceUnsub = subscribeMyAccountGovernance(uid, (gov) => {
      this.applyGovernanceSnapshotToActiveUser(uid, gov);
    });
  }

  public applyGovernanceSnapshotToActiveUser(
    uid: string,
    gov: {
      accountStatus?: UserProfile['accountStatus'];
      accountStatusReason?: string;
      verificationStatus?: UserProfile['verificationStatus'];
      blueTick?: boolean;
      verificationReason?: string;
      verifiedAt?: number | null;
    }
  ): boolean {
    if (!this.activeUser || this.activeUser.uid !== uid || this.activeUser.isGuest) {
      return false;
    }
    const nextStatus = gov.accountStatus || this.activeUser.accountStatus || 'active';
    const nextVerification = gov.verificationStatus || 'not_verified';
    const nextBlueTick = Boolean(gov.blueTick === true && nextVerification === 'approved');
    const nextVerifiedAt =
      typeof gov.verifiedAt === 'number' ? gov.verifiedAt : this.activeUser.verifiedAt;
    const changed =
      this.activeUser.accountStatus !== nextStatus ||
      (this.activeUser.accountStatusReason || '') !== (gov.accountStatusReason || '') ||
      (this.activeUser.verificationStatus || 'not_verified') !== nextVerification ||
      Boolean(this.activeUser.blueTick) !== nextBlueTick ||
      (this.activeUser.verificationReason || '') !== (gov.verificationReason || '') ||
      this.activeUser.verifiedAt !== nextVerifiedAt;

    if (!changed) return false;

    const updatedProfile: UserProfile = {
      ...this.activeUser,
      accountStatus: nextStatus,
      accountStatusReason: gov.accountStatusReason || undefined,
      verificationStatus: nextVerification,
      blueTick: nextBlueTick,
      verificationReason: gov.verificationReason || undefined,
      verifiedAt: nextVerifiedAt,
    };
    this.activeUser = updatedProfile;
    this.saveIdentityRecord(updatedProfile);
    this.rememberAccount(updatedProfile);
    if (typeof window !== 'undefined') {
      localStorage.setItem(ACTIVE_ACCOUNT_KEY, JSON.stringify(updatedProfile));
    }
    this.notifyListeners();
    return true;
  }

  public async applyOperationalHeartbeat(
    targetUser?: UserProfile | null
  ): Promise<UserNotificationRecord[]> {
    const candidate = targetUser || this.activeUser;
    if (!candidate || candidate.isGuest || candidate.isAnonymous) {
      if (this.latestNotifications.length > 0) this.setNotifications([]);
      return [];
    }
    const res = await syncUserOperationalHeartbeat(candidate).catch(() => null);
    if (!res) return this.latestNotifications;

    this.applyGovernanceSnapshotToActiveUser(candidate.uid, {
      accountStatus: res.accountStatus,
      accountStatusReason: res.accountStatusReason,
      verificationStatus: res.verificationStatus,
      blueTick: res.blueTick,
      verificationReason: res.verificationReason,
      verifiedAt: res.verifiedAt,
    });

    this.setNotifications(res.notifications || []);
    return res.notifications || [];
  }

  public subscribe(listener: AuthListener): () => void {
    this.listeners.add(listener);
    listener(this.activeUser, this.isGuest, this.lastAuthError);
    return () => this.listeners.delete(listener);
  }

  private notifyListeners() {
    this.listeners.forEach((l) => l(this.activeUser, this.isGuest, this.lastAuthError));
  }

  public getCurrentUser(): UserProfile | null {
    return this.activeUser;
  }

  public didExplicitSignOut(): boolean {
    return this.explicitSignOutPerformed;
  }

  public ensureGuestSessionOnLaunch(): UserProfile {
    if (this.activeUser) {
      return this.activeUser;
    }
    return this.loginAsGuest();
  }

  public consumeLastGuestMigrationResult(): {
    fromUid: string;
    toUid: string;
    migratedKeys: number;
    migratedRecords: number;
    ok: boolean;
  } | null {
    const res = this.lastGuestMigrationResult;
    this.lastGuestMigrationResult = null;
    return res;
  }

  public isGuestMode(): boolean {
    return this.isGuest;
  }

  public isLoggedIn(): boolean {
    return this.activeUser !== null;
  }

  public wasExplicitlyLoggedOut(): boolean {
    return this.explicitSignOutPerformed;
  }

  public getLastError(): AuthErrorInfo | null {
    return this.lastAuthError;
  }

  public clearLastError(): void {
    this.lastAuthError = null;
    this.notifyListeners();
  }

  public getActiveStoragePrefix(): string {
    if (!this.activeUser) {
      return this.explicitSignOutPerformed ? 'ghaule_logged_out_none_' : 'ghaule_default_';
    }
    if (this.activeUser.isGuest) {
      return `ghaule_gst_${this.activeUser.guestSessionId || 'session'}_`;
    }
    return `ghaule_u_${this.activeUser.uid}_`;
  }

  private clearUiCachesForAccountSwitch(): void {
    dairyBranding.refreshForActiveAccount();
    if (typeof window !== 'undefined') {
      import('../hamroPasal/storage/pasalStorage')
        .then((mod) => mod.pasalStorage.clearMemoryCache())
        .catch(() => {});
    }
  }

  private setActiveAccount(user: UserProfile | null) {
    const prevUid = this.activeUser && !this.activeUser.isGuest ? this.activeUser.uid : null;
    const nextUid = user && !user.isGuest ? user.uid : null;
    const isSwitchingAccounts = Boolean(prevUid && prevUid !== nextUid);
    if (user) {
      this.explicitSignOutPerformed = false;
    }

    if (isSwitchingAccounts) {
      this.stopGovernanceSubscription();
      syncEngine.cancelAndIsolateForAccountSwitch(prevUid);
      if (nextUid) {
        void securityAuditLogger.record(
          nextUid,
          'ACCOUNT_SWITCH',
          `Switched active workspace from previous UID (${prevUid?.slice(0, 6)}...) with isolated storage and sync abort.`,
          'info'
        );
      }
    } else if (!prevUid && nextUid) {
      void securityAuditLogger.record(
        nextUid,
        'LOGIN',
        `Authenticated session started via ${user?.provider || 'firebase'}.`,
        'info'
      );
    }

    if (user && !user.isGuest && !this.migratedAuditUids.has(user.uid)) {
      this.migratedAuditUids.add(user.uid);
      uidMigrationAuditor.inspectAndMigrateVerified(
        user.uid,
        user.email,
        user.emailVerified !== false
      );
      runSafeMdmSchemaMigration(user.uid);
      offlineRoomDb.getOrCreateDeviceRegistration(user.uid);
    }

    this.activeUser = user;
    this.isGuest = user?.isGuest ?? false;
    if (user?.photoURL) {
      preloadUserPhotoForCanvas(user.photoURL);
    }
    if (typeof window !== 'undefined') {
      if (user) {
        localStorage.setItem(ACTIVE_ACCOUNT_KEY, JSON.stringify(user));
      } else {
        localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
      }
    }
    this.clearUiCachesForAccountSwitch();
    syncEngine.setActiveUserUid(nextUid);
    if (nextUid && !nextUid.startsWith('guest_')) {
      void offlineRoomDb.hydrateUidFromIndexedDb(nextUid);
    }
    this.notifyListeners();
  }

  private rememberAccount(user: UserProfile) {
    if (typeof window === 'undefined' || user.isGuest) return;
    try {
      const stored = localStorage.getItem(ALL_KNOWN_ACCOUNTS_KEY);
      const accounts: UserProfile[] = stored ? JSON.parse(stored) : [];
      const updated = [user, ...accounts.filter((a) => a.uid !== user.uid)];
      localStorage.setItem(ALL_KNOWN_ACCOUNTS_KEY, JSON.stringify(updated.slice(0, 5)));
    } catch (e) {
      console.warn('Failed to remember account:', e);
    }
  }

  public getKnownAccounts(): UserProfile[] {
    if (typeof window === 'undefined') return [];
    try {
      const stored = localStorage.getItem(ALL_KNOWN_ACCOUNTS_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  /**
   * Diagnostic Error Parser:
   * Maps Firebase & Android errors to meaningful, actionable error categories.
   */
  public parseAuthError(err: any): AuthErrorInfo {
    const code = String(err?.code || '');
    const message = String(err?.message || err || '');
    const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';

    // 1. Account Selection Cancelled (only explicit user cancellation signals)
    const cancelCheckLower = message.toLowerCase();
    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === '12501' ||
      cancelCheckLower.includes('popup-closed-by-user') ||
      cancelCheckLower.includes('12501') ||
      cancelCheckLower.includes('sign_in_cancelled') ||
      cancelCheckLower.includes('user cancel') ||
      cancelCheckLower.includes('cancelled by user') ||
      cancelCheckLower.includes('canceled by user')
    ) {
      return {
        category: 'Account Selection Cancelled',
        message: 'Google account selection was cancelled by user.',
        code: code || 'auth/popup-closed-by-user',
        resolution: 'Tap "Continue with Google" to select an account and sign in.',
      };
    }

    // 2. Unauthorized Domain in Firebase Console
    const activeProjectId = firebaseConfig.projectId || 'gen-lang-client-0255150793';
    if (
      code === 'auth/unauthorized-domain' ||
      message.includes('unauthorized-domain') ||
      message.toLowerCase().includes('authorized domain')
    ) {
      return {
        category: 'Unauthorized Domain',
        message: 'Google Sign-In is not available on this web address right now.',
        code: code || 'auth/unauthorized-domain',
        domain: currentDomain,
        relayAvailable: true,
        resolution: 'Please open the app from its official address or continue in Offline Guest Mode.',
      };
    }

    // 3. Popup Blocked by Browser
    if (
      code === 'auth/popup-blocked' ||
      message.includes('popup-blocked') ||
      message.toLowerCase().includes('popup blocked')
    ) {
      return {
        category: 'Popup Blocked',
        message: 'Google Sign-In popup was blocked by your browser.',
        code: code || 'auth/popup-blocked',
        resolution: 'Allow popups for this site, or use the "Sign In with Browser Redirect" button.',
      };
    }

    // 4. SHA Fingerprint Mismatch (Android Native Play Services Error 10 / SHA1)
    if (
      code === '10' ||
      message.includes('DEVELOPER_ERROR') ||
      message.includes('10:') ||
      message.includes('SHA1_MISMATCH') ||
      message.includes('API_NOT_CONNECTED')
    ) {
      return {
        category: 'Sign-In Configuration Notice',
        message: 'Google Sign-In could not be completed on this app build.',
        code: code || 'DEVELOPER_ERROR_10',
        resolution: 'Please update the app to the latest official release or sign in with Phone / Email.',
      };
    }

    // 5. OAuth Client ID Mismatch & OAuth 403 Access Denied (Testing Mode / Unverified App)
    const lowerErrMsg = message.toLowerCase();
    if (
      lowerErrMsg.includes('access_denied') ||
      lowerErrMsg.includes('has not completed the google verification') ||
      lowerErrMsg.includes('verification process') ||
      lowerErrMsg.includes('currently being tested') ||
      lowerErrMsg.includes('app_not_verified') ||
      lowerErrMsg.includes('org_internal') ||
      (code === '403' && lowerErrMsg.includes('oauth'))
    ) {
      const normalizedCode =
        !code || code === '403' || code === 'access_denied' || code === 'auth/internal-error'
          ? 'auth/oauth-access-denied'
          : code;
      return {
        category: 'Google Sign-In Notice',
        message: 'Google Sign-In access was declined or is awaiting verification.',
        code: normalizedCode,
        resolution: 'Please retry Google Sign-In, use Phone/Email sign-in, or continue offline in Guest Mode.',
      };
    }

    if (
      code === 'auth/invalid-oauth-client-id' ||
      message.includes('invalid-oauth-client-id') ||
      code === '12500' ||
      message.includes('12500')
    ) {
      return {
        category: 'Sign-In Configuration Notice',
        message: 'Google Sign-In service could not be initialized.',
        code: code || 'auth/invalid-oauth-client-id',
        resolution: 'Please update the app or try Phone / Email sign-in.',
      };
    }

    // 6. Network Unavailable (only when network error explicitly reported, or unknown/internal error while offline)
    const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (
      code === 'auth/network-request-failed' ||
      code === '7' ||
      message.includes('network-request-failed') ||
      message.includes('NETWORK_ERROR') ||
      (isOfflineNow && (!code || code === 'auth/internal-error' || code === 'auth/timeout'))
    ) {
      return {
        category: 'Network Unavailable',
        message: 'No internet connection. Please check your internet and try again.',
        code: code || 'auth/network-request-failed',
        resolution: 'Check your internet connection, or tap "Guest Mode" to use the calculator 100% offline.',
      };
    }

    if (code === 'auth/timeout' || lowerErrMsg.includes('timed out')) {
      return {
        category: 'Network Unavailable',
        message: 'Sign-in request timed out. Please check your connection and try again.',
        code: 'auth/timeout',
        resolution: 'Retry login or continue in Offline Guest Mode.',
      };
    }

    // 7. Developer Configuration Error (Invalid API Key, App ID, or Missing APK Config)
    if (
      code === 'DEVELOPER_CONFIG_MISSING' ||
      code === 'DEVELOPER_ERROR_NO_CLIENT_ID' ||
      code === 'auth/invalid-api-key' ||
      code === 'auth/app-not-authorized' ||
      code === 'auth/configuration-not-found' ||
      message.includes('invalid-api-key') ||
      message.includes('configuration-not-found') ||
      message.includes('google-services.json')
    ) {
      return {
        category: 'Sign-In Configuration Notice',
        message: 'Sign-in service is temporarily unavailable on this app build.',
        code: code || 'auth/developer-config-error',
        resolution: 'Please update the app or continue offline in Guest Mode.',
      };
    }

    if (
      code === 'NO_CREDENTIAL' ||
      code === 'CREDENTIAL_UNSUPPORTED' ||
      code === 'CREDENTIAL_ERROR' ||
      code === 'UNEXPECTED_CREDENTIAL'
    ) {
      return {
        category: 'Authentication Error',
        message:
          code === 'NO_CREDENTIAL'
            ? 'No Google account could be found on this phone. Make sure at least one Google account is signed in on your device.'
            : message || 'Unable to verify your Google account right now. Try Phone or Email sign-in.',
        code,
        resolution: 'Check Android Settings > Accounts (Google) and make sure Google Play Services is updated.',
      };
    }

    if (lowerErrMsg.includes('disallowed_useragent')) {
      return {
        category: 'Google Sign-In Notice',
        message: 'Please tap "Continue with Google" on the main login screen to complete Google Sign-In.',
        code: 'auth/disallowed-useragent',
        resolution: 'Tap "Continue with Google" on the main login screen to sign in with your Google Account.',
      };
    }

    // 8. Firebase SMS Region Policy / Phone OTP & Provider Disabled
    const lowerMessage = message.toLowerCase();
    const isSmsRegionError =
      code === 'auth/sms-region-blocked' ||
      lowerMessage.includes('sms unable to be sent') ||
      lowerMessage.includes('region enabled') ||
      lowerMessage.includes('sms region');
    const isPhoneContext =
      err?.context === 'phone' ||
      lowerMessage.includes('sms') ||
      lowerMessage.includes('phone');

    if (
      isSmsRegionError ||
      (isPhoneContext && (code === 'auth/operation-not-allowed' || lowerMessage.includes('operation-not-allowed')))
    ) {
      return {
        category: 'Sign-In Unavailable',
        message: isSmsRegionError
          ? 'SMS OTP verification is not available in your region right now.'
          : 'Phone SMS sign-in is temporarily unavailable.',
        code: code || 'auth/operation-not-allowed',
        resolution: 'Please sign in with your Google Account or Email instead.',
      };
    }

    if (
      code === 'auth/operation-not-allowed' ||
      lowerMessage.includes('operation-not-allowed')
    ) {
      return {
        category: 'Sign-In Unavailable',
        message: 'This sign-in option is currently unavailable.',
        code: code || 'auth/operation-not-allowed',
        resolution: 'Please use "Continue with Google" or try another sign-in option.',
      };
    }

    // 9. Phone Auth & reCAPTCHA Errors
    if (code === 'auth/invalid-phone-number') {
      return {
        category: 'Authentication Error',
        message: 'Invalid mobile number format. Select country code and enter a valid mobile number.',
        code,
      };
    }

    if (code === 'auth/missing-phone-number') {
      return {
        category: 'Authentication Error',
        message: 'Please enter your mobile number first.',
        code,
      };
    }

    if (code === 'auth/invalid-verification-code') {
      return {
        category: 'Authentication Error',
        message: 'Incorrect 6-digit OTP code. Please check the SMS and try again.',
        code,
      };
    }

    if (code === 'auth/code-expired' || code === 'auth/session-expired') {
      return {
        category: 'Session Expired',
        message: 'OTP code has expired. Please tap "Resend OTP" to receive a new code.',
        code,
      };
    }

    if (code === 'auth/quota-exceeded' || code === 'auth/captcha-check-failed') {
      return {
        category: 'Authentication Error',
        message: code === 'auth/quota-exceeded'
          ? 'SMS verification quota exceeded temporarily. Please try again later or sign in with Google/Email.'
          : 'Security verification failed. Please retry sending OTP.',
        code,
        resolution: 'Please try again in a few moments or use Google Sign-In.',
      };
    }

    if (code === 'auth/credential-already-in-use') {
      return {
        category: 'Authentication Error',
        message: 'This phone number or account is already linked to another existing account.',
        code,
      };
    }

    if (code === 'auth/provider-already-linked') {
      return {
        category: 'Authentication Error',
        message: 'This sign-in method is already linked to your account.',
        code,
      };
    }

    // 10. Cloud Permission Denied
    if (
      code === 'permission-denied' ||
      message.includes('permission-denied') ||
      message.includes('Missing or insufficient permissions')
    ) {
      return {
        category: 'Account Access Required',
        message: 'Please sign in to your Google Account to access your saved cloud records.',
        code: code || 'firestore/permission-denied',
        resolution: 'Sign out and sign in again with your Google Account.',
      };
    }

    // 11. Email/Password, Verification, Session & Security Errors
    if (code === 'auth/user-disabled') {
      return {
        category: 'Account Disabled',
        message: 'This account has been disabled. Please contact support or use another account.',
        code,
      };
    }

    if (
      code === 'auth/user-token-expired' ||
      code === 'auth/id-token-expired' ||
      code === 'auth/requires-recent-login'
    ) {
      return {
        category: 'Session Expired',
        message: 'Your session has expired or requires recent verification. Please sign in again.',
        code,
      };
    }

    if (code === 'auth/email-not-verified') {
      return {
        category: 'Verification Required',
        message: 'Please verify your email address via the link sent to your inbox before signing in.',
        code,
      };
    }

    if (
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/invalid-login-credentials'
    ) {
      return {
        category: 'Authentication Error',
        message: 'Incorrect email or password. Please check your credentials and try again.',
        code,
      };
    }

    if (code === 'auth/user-not-found') {
      return {
        category: 'Authentication Error',
        message: 'No account found with this email address. Please register first.',
        code,
      };
    }

    if (code === 'auth/email-already-in-use') {
      return {
        category: 'Authentication Error',
        message: 'This email is already registered. Please login instead.',
        code,
      };
    }

    if (code === 'auth/account-exists-with-different-credential') {
      return {
        category: 'Authentication Error',
        message: 'An account already exists with this email using a different sign-in method. Please login with your original method.',
        code,
      };
    }

    if (code === 'auth/weak-password') {
      return {
        category: 'Authentication Error',
        message: 'Password is too weak. Please enter at least 6 characters (8+ with letters & numbers recommended).',
        code,
      };
    }

    if (code === 'auth/password-mismatch') {
      return {
        category: 'Authentication Error',
        message: 'Passwords do not match. Please re-enter matching passwords.',
        code,
      };
    }

    if (code === 'auth/invalid-email') {
      return {
        category: 'Authentication Error',
        message: 'Please enter a valid email address.',
        code,
      };
    }

    if (code === 'auth/too-many-requests' || code === 'auth/rate-limited') {
      return {
        category: 'Rate Limited',
        message: 'Too many failed attempts. Please wait a moment before trying again.',
        code,
      };
    }

    if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
      return {
        category: 'Authentication Error',
        message: 'This verification or password reset link has expired or was already used. Please request a new one.',
        code,
      };
    }

    // Default Fallback
    return {
      category: 'Authentication Error',
      message: 'Authentication could not be completed. Please try again.',
      code: code || 'auth/unknown',
      resolution: 'Check your details or use Google, Phone, or Guest Mode.',
    };
  }

  private async consumeDriveCredentialFromResult(_cred: any): Promise<void> {
    // Google Sign-In is strictly authentication-only (no Google Drive scopes requested).
  }

  private async consumeAndroidDriveFields(_uid: string, _res: any, _fallbackProfile?: Partial<UserProfile>): Promise<void> {
    // Google Sign-In is strictly authentication-only (user data syncs to MY Firebase).
  }

  /**
   * Real Google Login Flow (Popup / Android Native Bridge)
   * Requests ONLY identity scopes (`profile` + `email`) to obtain Firebase UID.
   */
  public async loginWithGoogle(_options?: { includeDriveScope?: boolean }): Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    this.lastAuthError = null;
    this.explicitSignOutPerformed = false;

    // Check 1: Android Native WebView Bridge with Asynchronous Callback Handling
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signInWithGoogle) {
      if (this.androidGoogleInFlight) {
        return this.androidGoogleInFlight;
      }

      const runAndroidGoogle = () =>
        new Promise<{
          success: boolean;
          user?: UserProfile;
          error?: string;
          errorInfo?: AuthErrorInfo;
        }>((resolve) => {
          console.log('[Auth] Initiating Google Sign-In via Android Native Bridge...');

          const timeout = setTimeout(() => {
            delete (window as any).onAndroidGoogleSignInResult;
            const errInfo = this.parseAuthError({
              code: 'auth/timeout',
              message: 'Android Google Sign-In request timed out. Please try again.',
            });
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }, 90000);

          (window as any).onAndroidGoogleSignInResult = async (rawResult: any) => {
            clearTimeout(timeout);
            delete (window as any).onAndroidGoogleSignInResult;

            let res: any = rawResult;
            if (typeof rawResult === 'string') {
              try {
                res = JSON.parse(rawResult);
              } catch {
                res = { success: false, code: 'AUTH_FAILED', message: 'Sign-in could not be completed. Please try again.' };
              }
            }

            if (res?.success) {
              try {
                let credUser: FirebaseUser | null = null;
                if (res.idToken) {
                  try {
                    const credential = GoogleAuthProvider.credential(res.idToken);
                    const cred = await signInWithCredential(auth, credential);
                    credUser = cred.user;
                  } catch (webCredErr) {
                    // Native Android FirebaseAuth already succeeded; do NOT abort login if WebView JS credential sync fails
                    console.warn('[Auth] WebView signInWithCredential fallback using native UID:', webCredErr);
                  }
                }

                if (credUser) {
                  await this.consumeAndroidDriveFields(credUser.uid, res, {
                    email: credUser.email || res.email || '',
                    name: credUser.displayName || res.name || 'Google User',
                    photoURL: credUser.photoURL || res.photoUrl || undefined,
                  });
                  const profile = this.createProfileFromFirebaseUser(credUser);
                  await this.handleSuccessfulAuth(profile);
                  resolve({ success: true, user: profile });
                } else if (res.uid) {
                  const profile: UserProfile = {
                    uid: res.uid,
                    name: res.name || 'Google User',
                    email: res.email || '',
                    phoneNumber: res.phoneNumber || undefined,
                    photoURL: res.photoUrl || res.photoURL || undefined,
                    provider: 'google.com',
                    emailVerified: true,
                    isAnonymous: false,
                    linkedProviders: Array.isArray(res.linkedProviders) ? res.linkedProviders : ['google.com'],
                    createdAt: new Date().toISOString(),
                    lastLogin: new Date().toISOString(),
                    accountStatus: 'active',
                    isGuest: false,
                  };
                  await this.consumeAndroidDriveFields(profile.uid, res, profile);
                  await this.handleSuccessfulAuth(profile);
                  resolve({ success: true, user: profile });
                } else {
                  const errInfo = this.parseAuthError({
                    code: 'auth/invalid-credential',
                    message: 'Sign-in could not be completed. Please try again.',
                  });
                  this.lastAuthError = errInfo;
                  resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
                }
              } catch (err: any) {
                const errInfo = this.parseAuthError(err);
                this.lastAuthError = errInfo;
                resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
              }
            } else if (res?.cancelled || res?.code === '12501') {
              const errInfo = this.parseAuthError({ code: '12501', message: res?.message || 'Cancelled by user' });
              this.lastAuthError = errInfo;
              resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
            } else {
              const errInfo = this.parseAuthError({
                code: res?.code || 'AUTH_FAILED',
                message: res?.message || 'Android Google Sign-In failed',
              });
              this.lastAuthError = errInfo;
              resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
            }
          };

          try {
            const directReturn = (window as any).AndroidAuth.signInWithGoogle();
            if (directReturn && typeof directReturn.then === 'function') {
              directReturn
                .then(async (idToken: string) => {
                  clearTimeout(timeout);
                  delete (window as any).onAndroidGoogleSignInResult;
                  if (idToken) {
                    const credential = GoogleAuthProvider.credential(idToken);
                    const cred = await signInWithCredential(auth, credential);
                    const profile = this.createProfileFromFirebaseUser(cred.user);
                    await this.handleSuccessfulAuth(profile);
                    resolve({ success: true, user: profile });
                  }
                })
                .catch((err: any) => {
                  clearTimeout(timeout);
                  delete (window as any).onAndroidGoogleSignInResult;
                  const errInfo = this.parseAuthError(err);
                  this.lastAuthError = errInfo;
                  resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
                });
            }
          } catch (nativeErr: any) {
            clearTimeout(timeout);
            delete (window as any).onAndroidGoogleSignInResult;
            console.error('[Android Native Bridge Invoke Error]:', nativeErr);
            const errInfo = this.parseAuthError(nativeErr);
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        });

      this.androidGoogleInFlight = runAndroidGoogle().finally(() => {
        this.androidGoogleInFlight = null;
      });
      return this.androidGoogleInFlight;
    }

    // Check 2: Web / Browser Firebase signInWithPopup with minimum required Drive appDataFolder scope
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const errInfo = this.parseAuthError({
        code: 'auth/network-request-failed',
        message: 'Internet connection is offline.',
      });
      this.lastAuthError = errInfo;
      this.notifyListeners();
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }

    if (this.googlePopupInFlight) {
      return this.googlePopupInFlight;
    }

    const runPopup = async () => {
      try {
        console.log('[Auth] Initiating Google Sign-In (Firebase Auth: profile + email)...');
        this.setRememberMePreference(true);
        await setPersistence(auth, browserLocalPersistence).catch(() => {});
        const cred = await signInWithPopup(auth, googleAuthProvider);
        const profile = this.createProfileFromFirebaseUser(cred.user);
        await this.handleSuccessfulAuth(profile);
        return { success: true, user: profile };
      } catch (err: any) {
        const code = String(err?.code || '');
        if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
          console.warn('[Firebase Google Sign-In Error]:', err);
        }
        const errInfo = this.parseAuthError(err);
        this.lastAuthError = errInfo;
        this.notifyListeners();
        return { success: false, error: errInfo.message, errorInfo: errInfo };
      } finally {
        this.googlePopupInFlight = null;
      }
    };

    this.googlePopupInFlight = runPopup();
    return this.googlePopupInFlight;
  }

  /**
   * Permanent Domain Auth Relay:
   * Bypasses 'auth/unauthorized-domain' by launching Google Sign-In inside a popup
   * on the authorized domain.
   * Once authenticated, credentials are verified via Firebase Auth signInWithCredential.
   */
  public async loginWithAuthRelay(): Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    this.lastAuthError = null;
    if (typeof window === 'undefined') {
      return { success: false, error: 'Window not available' };
    }

    return new Promise((resolve) => {
      const relayBase = `${window.location.origin}/auth-relay.html`;
      const relayUrl = `${relayBase}?origin=${encodeURIComponent(window.location.origin)}&auto=1`;
      const popupWidth = 480;
      const popupHeight = 600;
      const left = window.screenX + (window.outerWidth - popupWidth) / 2;
      const top = window.screenY + (window.outerHeight - popupHeight) / 2;

      console.log('[Auth Relay] Opening permanent domain auth bridge:', relayUrl);

      const popup = window.open(
        relayUrl,
        'GhauleAuthRelay',
        `width=${popupWidth},height=${popupHeight},left=${left},top=${top},status=no,menubar=no,toolbar=no`
      );

      if (!popup) {
        const errInfo = this.parseAuthError({ code: 'auth/popup-blocked', message: 'Popup blocked by browser' });
        this.lastAuthError = errInfo;
        return resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
      }

      const timer = setInterval(() => {
        if (popup.closed) {
          clearInterval(timer);
          window.removeEventListener('message', messageHandler);
          const errInfo = this.parseAuthError({
            code: 'auth/popup-closed-by-user',
            message: 'Authentication window closed',
          });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      }, 1000);

      const messageHandler = async (event: MessageEvent) => {
        if (event.data?.type === 'GHAULE_AUTH_RELAY_SUCCESS') {
          clearInterval(timer);
          window.removeEventListener('message', messageHandler);
          try {
            popup.close();
          } catch {
            // ignore
          }

          try {
            if (event.data.idToken) {
              const credential = GoogleAuthProvider.credential(event.data.idToken);
              const cred = await signInWithCredential(auth, credential);
              const profile = this.createProfileFromFirebaseUser(cred.user);
              await this.handleSuccessfulAuth(profile);
              resolve({ success: true, user: profile });
            } else {
              const errInfo = this.parseAuthError({
                code: 'auth/invalid-credential',
                message: 'Sign-in could not be completed. Please try again.',
              });
              this.lastAuthError = errInfo;
              resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
            }
          } catch (err: any) {
            console.error('[Auth Relay Token Exchange Error]:', err);
            const errInfo = this.parseAuthError(err);
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        } else if (event.data?.type === 'GHAULE_AUTH_RELAY_ERROR') {
          clearInterval(timer);
          window.removeEventListener('message', messageHandler);
          const errInfo = this.parseAuthError({
            code: event.data.code,
            message: event.data.error,
          });
          this.lastAuthError = errInfo;
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      };

      window.addEventListener('message', messageHandler);
    });
  }

  /**
   * Browser-Based Redirect Google Login Flow
   * Used when popups are blocked or when running inside standalone mobile browsers.
   */
  public async loginWithGoogleRedirect(_options?: { includeDriveScope?: boolean }): Promise<void> {
    this.lastAuthError = null;
    try {
      console.log('[Auth] Initiating Google Sign-In via Firebase Web Redirect (profile + email)...');
      await signInWithRedirect(auth, googleAuthProvider);
    } catch (err: any) {
      console.warn('[Firebase Google Redirect Error]:', err);
      const errInfo = this.parseAuthError(err);
      this.lastAuthError = errInfo;
      this.notifyListeners();
      throw err;
    }
  }

  /**
   * Email & Password Login (Firebase Auth) with Remember Me persistence,
   * brute-force rate limiting, and email verification enforcement.
   */
  public async loginWithEmailPassword(
    email: string,
    password: string,
    rememberMe: boolean = true
  ): Promise<{
    success: boolean;
    user?: UserProfile;
    needsVerification?: boolean;
    email?: string;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    this.lastAuthError = null;
    this.explicitSignOutPerformed = false;

    const cooldown = this.getLoginCooldownRemainingSeconds();
    if (cooldown > 0) {
      const errInfo: AuthErrorInfo = {
        category: 'Rate Limited',
        code: 'auth/rate-limited',
        message: `Too many failed login attempts. Please wait ${cooldown}s before trying again.`,
      };
      this.lastAuthError = errInfo;
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }

    const cleanEmail = email.trim();
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      const errInfo = this.parseAuthError({ code: 'auth/invalid-email' });
      this.lastAuthError = errInfo;
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
    if (!password) {
      return {
        success: false,
        error: 'Please enter your password.',
        errorInfo: { category: 'Authentication Error', code: 'auth/missing-password', message: 'Please enter your password.' },
      };
    }

    const guestSnapshot = this.activeUser?.isGuest
      ? { guestSessionId: this.activeUser.guestSessionId, oldUid: this.activeUser.uid }
      : null;

    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signInWithEmailPassword) {
      this.setRememberMePreference(rememberMe, cleanEmail);
      const nativeEmailRes = await new Promise<{
        success: boolean;
        user?: UserProfile;
        needsVerification?: boolean;
        email?: string;
        error?: string;
        errorInfo?: AuthErrorInfo;
      }>((resolve) => {
        const timeout = setTimeout(() => {
          delete (window as any).onAndroidAuthResult;
          const errInfo = this.parseAuthError({ code: 'auth/timeout' });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }, 35000);

        (window as any).onAndroidAuthResult = async (rawRes: any) => {
          clearTimeout(timeout);
          delete (window as any).onAndroidAuthResult;
          let res: any = rawRes;
          if (typeof rawRes === 'string') {
            try {
              res = JSON.parse(rawRes);
            } catch {
              res = { success: false, code: 'AUTH_FAILED' };
            }
          }
          if (res?.success && res?.uid) {
            this.resetFailedLoginAttempts();
            if (guestSnapshot) {
              this.pendingGuestMigration = guestSnapshot;
            }
            const profile: UserProfile = {
              uid: res.uid,
              name: res.name || cleanEmail.split('@')[0] || 'User',
              email: res.email || cleanEmail,
              phoneNumber: res.phoneNumber || undefined,
              photoURL: res.photoUrl || undefined,
              provider: 'password',
              emailVerified: Boolean(res.emailVerified ?? true),
              isAnonymous: false,
              linkedProviders: Array.isArray(res.linkedProviders) ? res.linkedProviders : ['password'],
              createdAt: new Date().toISOString(),
              lastLogin: new Date().toISOString(),
              accountStatus: 'active',
              isGuest: false,
            };
            await this.handleSuccessfulAuth(profile);
            resolve({ success: true, user: profile });
          } else if (res?.needsVerification) {
            const errInfo = this.parseAuthError({ code: 'auth/email-not-verified' });
            this.lastAuthError = errInfo;
            resolve({
              success: false,
              needsVerification: true,
              email: res.email || cleanEmail,
              error: errInfo.message,
              errorInfo: errInfo,
            });
          } else {
            const code = String(res?.code || '');
            if (
              code === 'auth/wrong-password' ||
              code === 'auth/invalid-credential' ||
              code === 'auth/invalid-login-credentials'
            ) {
              this.recordFailedLoginAttempt();
            }
            const errInfo = this.parseAuthError({ code, message: res?.message });
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        };

        try {
          (window as any).AndroidAuth.signInWithEmailPassword(cleanEmail, password);
        } catch (nativeErr: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidAuthResult;
          const errInfo = this.parseAuthError(nativeErr);
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      });
      this.notifyListeners();
      return nativeEmailRes;
    }

    try {
      this.setRememberMePreference(rememberMe, cleanEmail);
      await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);

      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      this.resetFailedLoginAttempts();

      if (this.isEmailVerificationRequired(cred.user)) {
        const errInfo = this.parseAuthError({ code: 'auth/email-not-verified' });
        this.lastAuthError = errInfo;
        return {
          success: false,
          needsVerification: true,
          email: cred.user.email || cleanEmail,
          error: errInfo.message,
          errorInfo: errInfo,
        };
      }

      if (guestSnapshot) {
        this.pendingGuestMigration = guestSnapshot;
      }
      const profile = this.createProfileFromFirebaseUser(cred.user);
      await this.handleSuccessfulAuth(profile);
      return { success: true, user: profile };
    } catch (err: any) {
      this.pendingGuestMigration = null;
      const code = String(err?.code || '');
      if (
        code === 'auth/wrong-password' ||
        code === 'auth/invalid-credential' ||
        code === 'auth/invalid-login-credentials'
      ) {
        this.recordFailedLoginAttempt();
      }
      const errInfo = this.parseAuthError(err);
      this.lastAuthError = errInfo;
      this.notifyListeners();
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
  }

  /**
   * Email & Password Registration (Firebase Auth) + Verification Email
   */
  public async registerWithEmailPassword(
    fullName: string,
    email: string,
    password: string,
    confirmPassword?: string
  ): Promise<{
    success: boolean;
    user?: UserProfile;
    needsVerification?: boolean;
    email?: string;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    this.lastAuthError = null;
    this.explicitSignOutPerformed = false;

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();

    if (!cleanName || cleanName.length < 2) {
      return { success: false, error: 'Please enter your full name (at least 2 characters).' };
    }
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      const errInfo = this.parseAuthError({ code: 'auth/invalid-email' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
    if (password.length < 6) {
      const errInfo = this.parseAuthError({ code: 'auth/weak-password' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      const errInfo = this.parseAuthError({ code: 'auth/password-mismatch' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }

    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.registerWithEmailPassword) {
      const nativeRegRes = await new Promise<{
        success: boolean;
        user?: UserProfile;
        needsVerification?: boolean;
        email?: string;
        error?: string;
        errorInfo?: AuthErrorInfo;
      }>((resolve) => {
        const timeout = setTimeout(() => {
          delete (window as any).onAndroidAuthResult;
          const errInfo = this.parseAuthError({ code: 'auth/timeout' });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }, 35000);

        (window as any).onAndroidAuthResult = async (rawRes: any) => {
          clearTimeout(timeout);
          delete (window as any).onAndroidAuthResult;
          let res: any = rawRes;
          if (typeof rawRes === 'string') {
            try {
              res = JSON.parse(rawRes);
            } catch {
              res = { success: false, code: 'AUTH_FAILED' };
            }
          }
          if (res?.success) {
            resolve({
              success: true,
              needsVerification: Boolean(res.needsVerification ?? true),
              email: res.email || cleanEmail,
            });
          } else {
            const errInfo = this.parseAuthError({ code: res?.code, message: res?.message });
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        };

        try {
          (window as any).AndroidAuth.registerWithEmailPassword(cleanName, cleanEmail, password);
        } catch (nativeErr: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidAuthResult;
          const errInfo = this.parseAuthError(nativeErr);
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      });
      this.notifyListeners();
      return nativeRegRes;
    }

    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      try {
        await updateProfile(cred.user, { displayName: cleanName });
      } catch (profileErr) {
        console.warn('[Auth] Display name update notice:', profileErr);
      }

      try {
        await sendEmailVerification(cred.user);
      } catch (verErr) {
        console.warn('[Auth] Verification email notice:', verErr);
      }

      return {
        success: true,
        needsVerification: !cred.user.emailVerified,
        email: cleanEmail,
      };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      this.lastAuthError = errInfo;
      this.notifyListeners();
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
  }

  public async resendVerificationEmail(): Promise<{ success: boolean; error?: string }> {
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.resendVerificationEmail) {
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          delete (window as any).onAndroidVerificationResult;
          resolve({ success: false, error: 'Verification request timed out.' });
        }, 25000);
        (window as any).onAndroidVerificationResult = (rawRes: any) => {
          clearTimeout(timeout);
          delete (window as any).onAndroidVerificationResult;
          const res = typeof rawRes === 'string' ? JSON.parse(rawRes) : rawRes;
          if (res?.success) {
            resolve({ success: true });
          } else {
            const errInfo = this.parseAuthError({ code: res?.code, message: res?.message });
            resolve({ success: false, error: errInfo.message });
          }
        };
        try {
          (window as any).AndroidAuth.resendVerificationEmail();
        } catch (e: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidVerificationResult;
          resolve({ success: false, error: this.parseAuthError(e).message });
        }
      });
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      return { success: false, error: 'No pending verification session. Please login again.' };
    }
    try {
      await sendEmailVerification(fbUser);
      return { success: true };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  public async checkEmailVerificationStatus(): Promise<{
    verified: boolean;
    user?: UserProfile;
    error?: string;
  }> {
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.checkEmailVerified) {
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          delete (window as any).onAndroidVerificationResult;
          resolve({ verified: false, error: 'Verification check timed out.' });
        }, 25000);
        (window as any).onAndroidVerificationResult = async (rawRes: any) => {
          clearTimeout(timeout);
          delete (window as any).onAndroidVerificationResult;
          const res = typeof rawRes === 'string' ? JSON.parse(rawRes) : rawRes;
          if (res?.success && res?.verified && res?.uid) {
            const profile: UserProfile = {
              uid: res.uid,
              name: res.name || 'User',
              email: res.email || '',
              phoneNumber: res.phoneNumber || undefined,
              photoURL: res.photoUrl || undefined,
              provider: 'password',
              emailVerified: true,
              isAnonymous: false,
              linkedProviders: Array.isArray(res.linkedProviders) ? res.linkedProviders : ['password'],
              createdAt: new Date().toISOString(),
              lastLogin: new Date().toISOString(),
              accountStatus: 'active',
              isGuest: false,
            };
            await this.handleSuccessfulAuth(profile);
            resolve({ verified: true, user: profile });
          } else {
            resolve({
              verified: false,
              error: res?.error || res?.message || 'Email is not verified yet. Please click the link in your inbox.',
            });
          }
        };
        try {
          (window as any).AndroidAuth.checkEmailVerified();
        } catch (e: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidVerificationResult;
          resolve({ verified: false, error: this.parseAuthError(e).message });
        }
      });
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      return { verified: false, error: 'Session not found. Please login again.' };
    }
    try {
      await fbUser.reload();
      if (fbUser.emailVerified) {
        const profile = this.createProfileFromFirebaseUser(fbUser);
        await this.handleSuccessfulAuth(profile);
        return { verified: true, user: profile };
      }
      return { verified: false, error: 'Email is not verified yet. Please click the link in your inbox.' };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { verified: false, error: errInfo.message };
    }
  }

  public async cancelPendingVerification(): Promise<void> {
    try {
      if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signOut) {
        (window as any).AndroidAuth.signOut();
      }
      if (auth.currentUser && this.isEmailVerificationRequired(auth.currentUser)) {
        await firebaseSignOut(auth);
      }
    } catch {
      // ignore
    }
  }

  /**
   * Send Password Reset Email (Firebase Auth)
   */
  public async sendPasswordReset(
    email: string
  ): Promise<{ success: boolean; error?: string; errorInfo?: AuthErrorInfo }> {
    const cleanEmail = email.trim();
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      const errInfo = this.parseAuthError({ code: 'auth/invalid-email' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }

    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.sendPasswordReset) {
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          delete (window as any).onAndroidPasswordResetResult;
          const errInfo = this.parseAuthError({ code: 'auth/timeout' });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }, 25000);
        (window as any).onAndroidPasswordResetResult = (rawRes: any) => {
          clearTimeout(timeout);
          delete (window as any).onAndroidPasswordResetResult;
          const res = typeof rawRes === 'string' ? JSON.parse(rawRes) : rawRes;
          if (res?.success) {
            resolve({ success: true });
          } else {
            const errInfo = this.parseAuthError({ code: res?.code, message: res?.message });
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        };
        try {
          (window as any).AndroidAuth.sendPasswordReset(cleanEmail);
        } catch (e: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidPasswordResetResult;
          const errInfo = this.parseAuthError(e);
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      });
    }

    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      return { success: true };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
  }

  /**
   * Verify Firebase password-reset action code from URL (?mode=resetPassword&oobCode=...)
   */
  public async verifyPasswordResetOobCode(
    oobCode: string
  ): Promise<{ valid: boolean; email?: string; error?: string }> {
    if (!oobCode.trim()) {
      return { valid: false, error: 'Missing password reset code.' };
    }
    try {
      const email = await verifyPasswordResetCode(auth, oobCode.trim());
      return { valid: true, email };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { valid: false, error: errInfo.message };
    }
  }

  /**
   * Complete password reset inside the app using Firebase oobCode
   */
  public async confirmResetPasswordWithCode(
    oobCode: string,
    newPassword: string,
    confirmPassword: string
  ): Promise<{ success: boolean; error?: string }> {
    if (!oobCode.trim()) {
      return { success: false, error: 'Missing password reset code.' };
    }
    if (newPassword.length < 6) {
      return { success: false, error: this.parseAuthError({ code: 'auth/weak-password' }).message };
    }
    if (newPassword !== confirmPassword) {
      return { success: false, error: this.parseAuthError({ code: 'auth/password-mismatch' }).message };
    }
    try {
      await confirmPasswordReset(auth, oobCode.trim(), newPassword);
      return { success: true };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  /**
   * Verify email address via Firebase oobCode action link (?mode=verifyEmail&oobCode=...)
   */
  public async applyEmailVerificationOobCode(
    oobCode: string
  ): Promise<{ success: boolean; error?: string }> {
    if (!oobCode.trim()) {
      return { success: false, error: 'Missing verification code.' };
    }
    try {
      await applyActionCode(auth, oobCode.trim());
      if (auth.currentUser) {
        await auth.currentUser.reload();
        if (auth.currentUser.emailVerified) {
          const profile = this.createProfileFromFirebaseUser(auth.currentUser);
          await this.handleSuccessfulAuth(profile);
        }
      }
      return { success: true };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  /**
   * Update user display name (Firebase Auth + Local Profile + Firestore)
   * Blocked once profile is 100% verified and locked.
   */
  public async updateUserDisplayName(
    newName: string
  ): Promise<{ success: boolean; user?: UserProfile; error?: string }> {
    const cleanName = newName.trim();
    if (!cleanName || cleanName.length < 2) {
      return { success: false, error: 'Please enter a name with at least 2 characters.' };
    }
    const active = this.activeUser || this.ensureGuestSessionOnLaunch();
    if (!active) {
      return { success: false, error: 'Profile unavailable.' };
    }
    if (active.profileLocked) {
      return { success: false, error: 'Profile is 100% verified and locked. Name cannot be changed.' };
    }
    try {
      if (auth.currentUser && !active.isGuest) {
        await updateProfile(auth.currentUser, { displayName: cleanName }).catch(() => {});
      }
      const updated: UserProfile = { ...active, name: cleanName };
      this.saveIdentityRecord(updated);
      this.setActiveAccount(updated);
      if (!updated.isGuest) {
        this.rememberAccount(updated);
        syncEngine.syncUserProfile(updated).catch(() => {});
      }
      return { success: true, user: updated };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  /**
   * Update user identity fields (Name, Phone, Address, Photo):
   * 1. One-time Phone Number Lock: once phoneNumber is set, it can NEVER be changed.
   * 2. Full 100% Verification Lock: once Name + Phone + Address + Photo are all set,
   *    profileLocked becomes true and none of the 4 fields can be edited afterward.
   */
  public async updateUserProfileIdentity(updates: {
    name?: string;
    phoneNumber?: string;
    address?: string;
    photoURL?: string;
  }): Promise<{ success: boolean; user?: UserProfile; lockedNow?: boolean; error?: string }> {
    const active = this.activeUser;
    if (!active) {
      return { success: false, error: 'No active account found. Please sign in first.' };
    }
    if (active.profileLocked) {
      return {
        success: false,
        error: 'Profile is 100% verified and locked. Details cannot be changed.',
      };
    }

    const existingPhone = (active.phoneNumber || '').trim();
    const isPhoneAlreadyLocked = Boolean(active.phoneLocked || existingPhone.length >= 7);

    // Enforce one-time phone lock
    let finalPhone = existingPhone;
    if (updates.phoneNumber !== undefined) {
      const rawPhone = updates.phoneNumber.trim();
      if (isPhoneAlreadyLocked) {
        const existingDigits = existingPhone.replace(/\D/g, '');
        const incomingDigits = rawPhone.replace(/\D/g, '');
        if (rawPhone && incomingDigits !== existingDigits && rawPhone !== existingPhone) {
          return {
            success: false,
            error: 'Phone number cannot be changed once set.',
          };
        }
      } else if (rawPhone.length > 0) {
        const cleanedE164 = rawPhone.startsWith('+')
          ? `+${rawPhone.slice(1).replace(/\D/g, '')}`
          : '';
        if (cleanedE164) {
          if (!isValidPhoneNumber(cleanedE164)) {
            return {
              success: false,
              error: 'Please enter a valid mobile number with country code.',
            };
          }
          finalPhone = cleanedE164;
        } else {
          const digitsOnly = rawPhone.replace(/\D/g, '');
          if (digitsOnly.length < 7 || digitsOnly.length > 15) {
            return {
              success: false,
              error: 'Please enter a valid mobile number (at least 7 digits).',
            };
          }
          finalPhone = digitsOnly.length === 10 && digitsOnly.startsWith('9')
            ? `+977${digitsOnly}`
            : `+${digitsOnly}`;
        }
      }
    }

    const finalName =
      updates.name !== undefined ? updates.name.trim() : (active.name || '').trim();
    if (updates.name !== undefined && !isMeaningfulName(finalName)) {
      return {
        success: false,
        error: 'Please enter your valid full name (at least 2 characters).',
      };
    }

    const finalAddress =
      updates.address !== undefined ? updates.address.trim() : (active.address || '').trim();
    if (updates.address !== undefined && finalAddress.length > 0 && finalAddress.length < 2) {
      return {
        success: false,
        error: 'Please enter a valid full address.',
      };
    }

    const finalPhoto =
      updates.photoURL !== undefined ? updates.photoURL.trim() : (active.photoURL || '').trim();

    const nextPhoneLocked = Boolean(active.phoneLocked || finalPhone.length >= 7);
    const allFourComplete =
      isMeaningfulName(finalName) &&
      finalPhone.length >= 7 &&
      finalAddress.length >= 2 &&
      finalPhoto.length > 0;
    const nextProfileLocked = Boolean(active.profileLocked || allFourComplete);
    const nextVerifiedAt = nextProfileLocked ? active.verifiedAt || Date.now() : active.verifiedAt;

    const updated: UserProfile = {
      ...active,
      name: finalName || active.name,
      phoneNumber: finalPhone || undefined,
      address: finalAddress || undefined,
      photoURL: finalPhoto || undefined,
      phoneLocked: nextPhoneLocked,
      profileLocked: nextProfileLocked,
      verifiedAt: nextVerifiedAt,
    };

    try {
      this.saveIdentityRecord(updated);
      this.setActiveAccount(updated);
      if (!updated.isGuest) {
        this.rememberAccount(updated);
      }

      // Firebase Auth: sync displayName only (NEVER pass data:image/... to updateProfile photoURL due to 2KB URL limit)
      if (auth.currentUser && !updated.isGuest && isMeaningfulName(updated.name)) {
        await updateProfile(auth.currentUser, { displayName: updated.name }).catch(() => {});
      }

      if (!updated.isGuest) {
        syncEngine.syncUserProfile(updated).catch(() => {});
        syncEngine
          .pushItemChange(
            updated.uid,
            'privateProfile',
            updated.uid,
            {
              ownerUid: updated.uid,
              name: updated.name,
              phoneNumber: updated.phoneNumber || '',
              address: updated.address || '',
              photoURL: updated.photoURL || '',
              phoneLocked: Boolean(updated.phoneLocked),
              profileLocked: Boolean(updated.profileLocked),
              verifiedAt: updated.verifiedAt || null,
              updatedAt: Date.now(),
            },
            'set'
          )
          .catch(() => {});
      }

      // Sync non-customized dairyBranding fields so receipts/slips immediately reflect user identity
      try {
        const currentBrand = dairyBranding.getProfile();
        const patched = { ...currentBrand };
        let brandChanged = false;
        if (isMeaningfulName(updated.name) && currentBrand.proprietorName === DEFAULT_DAIRY_PROFILE.proprietorName) {
          patched.proprietorName = updated.name;
          brandChanged = true;
        }
        if (
          updated.phoneNumber &&
          (!currentBrand.mobile ||
            currentBrand.mobile === DEFAULT_DAIRY_PROFILE.mobile ||
            isDemoPlaceholderMobile(currentBrand.mobile))
        ) {
          patched.mobile = updated.phoneNumber;
          brandChanged = true;
        }
        if (updated.address && currentBrand.address === DEFAULT_DAIRY_PROFILE.address) {
          patched.address = updated.address;
          brandChanged = true;
        }
        if (updated.photoURL && !currentBrand.logoUrl) {
          patched.logoUrl = updated.photoURL;
          brandChanged = true;
        }
        if (brandChanged) {
          dairyBranding.saveProfile(patched);
        }
      } catch {
        // ignore branding sync fallback error
      }

      return {
        success: true,
        user: updated,
        lockedNow: nextProfileLocked,
      };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  /**
   * Secure Change Password (Re-authenticates current password before updating)
   */
  public async changePassword(
    currentPassword: string,
    newPassword: string,
    confirmNewPassword: string
  ): Promise<{ success: boolean; error?: string }> {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.email) {
      return { success: false, error: 'Please sign in again before changing your password.' };
    }
    if (!currentPassword) {
      return { success: false, error: 'Please enter your current password.' };
    }
    if (newPassword.length < 6) {
      return { success: false, error: 'New password must be at least 6 characters.' };
    }
    if (newPassword !== confirmNewPassword) {
      return { success: false, error: 'New password and confirm password do not match.' };
    }
    if (newPassword === currentPassword) {
      return { success: false, error: 'New password must be different from your current password.' };
    }

    try {
      const cred = EmailAuthProvider.credential(fbUser.email, currentPassword);
      await reauthenticateWithCredential(fbUser, cred);
      await updatePassword(fbUser, newPassword);
      return { success: true };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  /**
   * Link Google Sign-In provider to an existing Email/Password, Phone, or Guest Anonymous account
   */
  public async linkGoogleAccount(options?: { includeDriveScope?: boolean }): Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
    migratedFromGuest?: boolean;
  }> {
    if (this.activeUser?.isGuest) {
      return this.upgradeGuestWithGoogle(options);
    }
    const hasNativeUser =
      typeof window !== 'undefined' && Boolean((window as any).AndroidAuth?.getActiveUid?.());
    const fbUser = auth.currentUser;
    if (!fbUser && !hasNativeUser) {
      return { success: false, error: 'No active account found.' };
    }
    try {
      if (typeof window !== 'undefined' && (window as any).AndroidAuth?.linkGoogleAccount) {
        return await this.invokeAndroidAuthResult(() => (window as any).AndroidAuth.linkGoogleAccount());
      }
      if (!fbUser) {
        return { success: false, error: 'No active account found.' };
      }
      const result = await linkWithPopup(fbUser, googleAuthProvider);
      const updatedProfile = this.createProfileFromFirebaseUser(result.user);
      await this.handleSuccessfulAuth(updatedProfile);
      return { success: true, user: updatedProfile };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
  }

  /**
   * Browser-Redirect fallback for linking/upgrading to Google when popups are blocked or unsupported
   */
  public async linkGoogleAccountRedirect(): Promise<void> {
    this.lastAuthError = null;
    const active = this.activeUser;
    if (typeof window !== 'undefined' && active?.isGuest) {
      try {
        sessionStorage.setItem(
          'ghaule_pending_guest_migration_v1',
          JSON.stringify({ guestSessionId: active.guestSessionId, oldUid: active.uid })
        );
      } catch {
        // ignore storage quota errors
      }
    }

    const fbUser = auth.currentUser;
    try {
      if (fbUser && !fbUser.providerData?.some((p) => p.providerId === 'google.com')) {
        await linkWithRedirect(fbUser, googleAuthProvider);
      } else {
        await signInWithRedirect(auth, googleAuthProvider);
      }
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      this.lastAuthError = errInfo;
      this.notifyListeners();
      throw err;
    }
  }

  /**
   * 4. Anonymous Login (Firebase Anonymous UID)
   * Automatically creates a real Firebase Anonymous UID with zero registration required.
   */
  public async loginAsAnonymous(): Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
    offlineFallbackAvailable?: boolean;
  }> {
    this.lastAuthError = null;
    this.explicitSignOutPerformed = false;
    syncEngine.stopLiveMultiDeviceSync();

    // Offline device: return immediate local guest profile cleanly
    if (this.isDeviceOffline()) {
      const localGuest = this.loginAsGuest();
      return { success: true, user: localGuest };
    }

    // Android Native Bridge
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signInAnonymously) {
      const nativeRes = await this.invokeAndroidAuthResult(
        () => (window as any).AndroidAuth.signInAnonymously(),
        true
      );
      if (nativeRes.success) return nativeRes;
      if (this.isDeviceOffline()) {
        const localGuest = this.loginAsGuest();
        return { success: true, user: localGuest };
      }
    }

    try {
      await setPersistence(auth, browserLocalPersistence).catch(() => {});
      const existing = auth.currentUser;
      const fbUser =
        existing && existing.isAnonymous
          ? existing
          : (await signInAnonymously(auth)).user;

      const profile = this.createProfileFromFirebaseUser(fbUser);
      await this.handleSuccessfulAuth(profile);
      return { success: true, user: profile };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      if (
        this.isDeviceOffline() ||
        errInfo.code === 'auth/network-request-failed' ||
        errInfo.code === 'auth/timeout'
      ) {
        this.lastAuthError = null;
        const localGuest = this.loginAsGuest();
        return { success: true, user: localGuest };
      }
      this.lastAuthError = errInfo;
      return {
        success: false,
        error: errInfo.message,
        errorInfo: errInfo,
        offlineFallbackAvailable: true,
      };
    }
  }

  /**
   * 2. Phone Authentication Helpers & State
   */
  public getPhoneResendRemainingSeconds(): number {
    const remaining = Math.ceil((this.phoneResendAllowedAt - Date.now()) / 1000);
    return remaining > 0 ? remaining : 0;
  }

  public getOtpCooldownRemainingSeconds(): number {
    const remaining = Math.ceil((this.otpLockoutUntil - Date.now()) / 1000);
    return remaining > 0 ? remaining : 0;
  }

  public getPendingPhoneNumber(): string {
    return this.pendingPhoneE164;
  }

  public clearPhoneSessionState(): void {
    this.phoneConfirmationResult = null;
    this.androidPhoneVerificationId = null;
    this.pendingPhoneE164 = '';
    this.pendingPhoneLinkMode = false;
    this.phoneResendAllowedAt = 0;
    if (this.recaptchaVerifier) {
      try {
        this.recaptchaVerifier.clear();
      } catch {
        // ignore
      }
      this.recaptchaVerifier = null;
    }
  }

  private ensureRecaptchaVerifier(containerId: string): RecaptchaVerifier {
    if (this.recaptchaVerifier) {
      try {
        this.recaptchaVerifier.clear();
      } catch {
        // ignore
      }
      this.recaptchaVerifier = null;
    }
    const containerEl =
      typeof document !== 'undefined' ? document.getElementById(containerId) : null;
    if (!containerEl) {
      throw Object.assign(new Error('reCAPTCHA container not ready.'), {
        code: 'auth/captcha-check-failed',
      });
    }
    containerEl.innerHTML = '';
    this.recaptchaVerifier = new RecaptchaVerifier(auth, containerId, {
      size: 'invisible',
      callback: () => {},
      'expired-callback': () => {},
    });
    return this.recaptchaVerifier;
  }

  /**
   * Send 6-digit SMS OTP for Phone Sign-In or Guest Account Linking
   */
  public async sendPhoneOtp(
    countryCode: string,
    localNumber: string,
    mode: 'signin' | 'link' = 'signin',
    recaptchaContainerId: string = 'ghaule-recaptcha-container',
    forceResend: boolean = false
  ): Promise<{
    success: boolean;
    e164Phone?: string;
    autoVerifiedUser?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    this.lastAuthError = null;
    this.explicitSignOutPerformed = false;

    const resendWait = this.getPhoneResendRemainingSeconds();
    if (resendWait > 0) {
      return {
        success: false,
        error: `Please wait ${resendWait}s before requesting another OTP.`,
        errorInfo: {
          category: 'Rate Limited',
          code: 'auth/rate-limited',
          message: `Please wait ${resendWait}s before requesting another OTP.`,
        },
      };
    }

    const e164Phone = normalizePhoneNumber(countryCode, localNumber);
    if (!localNumber.trim()) {
      const errInfo = this.parseAuthError({ code: 'auth/missing-phone-number' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
    if (!isValidPhoneNumber(e164Phone)) {
      const errInfo = this.parseAuthError({ code: 'auth/invalid-phone-number' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }

    const hasNativeUser =
      typeof window !== 'undefined' && Boolean((window as any).AndroidAuth?.getActiveUid?.());
    const isLinking = mode === 'link' && Boolean(auth.currentUser || hasNativeUser);
    this.pendingPhoneE164 = e164Phone;
    this.pendingPhoneLinkMode = isLinking;

    // Android Native PhoneAuthProvider Bridge (no Web reCAPTCHA required inside APK)
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.sendPhoneOtp) {
      return new Promise((resolve) => {
        const guestCtx = this.activeUser?.isGuest
          ? { guestSessionId: this.activeUser.guestSessionId, oldUid: this.activeUser.uid }
          : null;

        const timeout = setTimeout(() => {
          delete (window as any).onAndroidPhoneAuthEvent;
          const errInfo = this.parseAuthError({ code: 'auth/timeout', message: 'OTP request timed out.' });
          this.lastAuthError = errInfo;
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }, 60000);

        (window as any).onAndroidPhoneAuthEvent = async (rawEvent: any) => {
          const ev = typeof rawEvent === 'string' ? JSON.parse(rawEvent) : rawEvent;
          if (ev?.type === 'codeSent' && ev?.verificationId) {
            clearTimeout(timeout);
            delete (window as any).onAndroidPhoneAuthEvent;
            this.androidPhoneVerificationId = String(ev.verificationId);
            this.phoneResendAllowedAt = Date.now() + 60 * 1000;
            resolve({ success: true, e164Phone });
          } else if (ev?.type === 'signedIn' && ev?.uid) {
            clearTimeout(timeout);
            delete (window as any).onAndroidPhoneAuthEvent;
            if (guestCtx) {
              this.pendingGuestMigration = guestCtx;
            }
            const profile: UserProfile = {
              uid: ev.uid,
              name: ev.name || formatPhoneDisplay(e164Phone),
              email: ev.email || '',
              phoneNumber: ev.phoneNumber || e164Phone,
              provider: 'phone',
              emailVerified: true,
              isAnonymous: false,
              linkedProviders: Array.isArray(ev.linkedProviders) ? ev.linkedProviders : ['phone'],
              createdAt: new Date().toISOString(),
              lastLogin: new Date().toISOString(),
              accountStatus: 'active',
              isGuest: false,
            };
            await this.handleSuccessfulAuth(profile);
            resolve({ success: true, e164Phone, autoVerifiedUser: profile });
          } else if (ev?.type === 'error' || ev?.success === false) {
            clearTimeout(timeout);
            delete (window as any).onAndroidPhoneAuthEvent;
            const errInfo = this.parseAuthError({
              code: ev?.code || 'auth/phone-verification-failed',
              message: ev?.message,
              context: 'phone',
            });
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        };

        try {
          (window as any).AndroidAuth.sendPhoneOtp(e164Phone, isLinking, forceResend);
        } catch (nativeErr: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidPhoneAuthEvent;
          const errInfo = this.parseAuthError({
            code: nativeErr?.code,
            message: nativeErr?.message || String(nativeErr || ''),
            context: 'phone',
          });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      });
    }

    // Web Firebase Phone Auth with Invisible reCAPTCHA
    try {
      await setPersistence(auth, browserLocalPersistence).catch(() => {});
      const verifier = this.ensureRecaptchaVerifier(recaptchaContainerId);
      const confirmation = isLinking && auth.currentUser
        ? await linkWithPhoneNumber(auth.currentUser, e164Phone, verifier)
        : await signInWithPhoneNumber(auth, e164Phone, verifier);

      this.phoneConfirmationResult = confirmation;
      this.phoneResendAllowedAt = Date.now() + 60 * 1000;
      this.otpFailedAttempts = 0;
      return { success: true, e164Phone };
    } catch (err: any) {
      console.warn('[Firebase Phone OTP Send Error]:', err);
      const errInfo = this.parseAuthError({
        code: err?.code,
        message: err?.message || String(err || ''),
        context: 'phone',
      });
      this.lastAuthError = errInfo;
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
  }

  /**
   * Verify 6-digit SMS OTP and sign in (or upgrade Guest account while preserving all data)
   */
  public async verifyPhoneOtp(
    otpCode: string,
    displayName?: string
  ): Promise<{
    success: boolean;
    user?: UserProfile;
    migratedFromGuest?: boolean;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    const otpWait = this.getOtpCooldownRemainingSeconds();
    if (otpWait > 0) {
      return {
        success: false,
        error: `Too many wrong OTP codes. Please wait ${otpWait}s before trying again.`,
        errorInfo: {
          category: 'Rate Limited',
          code: 'auth/rate-limited',
          message: `Too many wrong OTP codes. Please wait ${otpWait}s.`,
        },
      };
    }

    const cleanCode = otpCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      return {
        success: false,
        error: 'Please enter the 6-digit OTP code sent to your mobile number.',
        errorInfo: {
          category: 'Authentication Error',
          code: 'auth/invalid-verification-code',
          message: 'Please enter a valid 6-digit OTP code.',
        },
      };
    }

    const activeSnapshot = this.activeUser;
    const wasGuest = Boolean(activeSnapshot?.isGuest);
    const guestOldUid = activeSnapshot?.uid || '';
    const guestSessionId = activeSnapshot?.guestSessionId;

    // Android Native Verification
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.verifyPhoneOtp && this.androidPhoneVerificationId) {
      const verificationId = this.androidPhoneVerificationId;
      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          delete (window as any).onAndroidPhoneAuthEvent;
          const errInfo = this.parseAuthError({ code: 'auth/timeout' });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }, 45000);

        (window as any).onAndroidPhoneAuthEvent = async (rawEvent: any) => {
          clearTimeout(timeout);
          delete (window as any).onAndroidPhoneAuthEvent;
          const ev = typeof rawEvent === 'string' ? JSON.parse(rawEvent) : rawEvent;

          if (ev?.success && ev?.uid) {
            this.otpFailedAttempts = 0;
            this.androidPhoneVerificationId = null;
            if (wasGuest) {
              this.migrateGuestDataToUser(guestSessionId, guestOldUid, ev.uid);
            }
            const profile: UserProfile = {
              uid: ev.uid,
              name: displayName?.trim() || ev.name || formatPhoneDisplay(this.pendingPhoneE164),
              email: ev.email || '',
              phoneNumber: ev.phoneNumber || this.pendingPhoneE164,
              provider: 'phone',
              emailVerified: true,
              isAnonymous: false,
              linkedProviders: Array.isArray(ev.linkedProviders) ? ev.linkedProviders : ['phone'],
              createdAt: new Date().toISOString(),
              lastLogin: new Date().toISOString(),
              accountStatus: 'active',
              isGuest: false,
            };
            await this.handleSuccessfulAuth(profile);
            this.clearPhoneSessionState();
            resolve({ success: true, user: profile, migratedFromGuest: wasGuest });
          } else {
            this.otpFailedAttempts += 1;
            if (this.otpFailedAttempts >= 5) {
              this.otpLockoutUntil = Date.now() + 45 * 1000;
            }
            const errInfo = this.parseAuthError({ code: ev?.code || 'auth/invalid-verification-code', message: ev?.message });
            this.lastAuthError = errInfo;
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        };

        try {
          (window as any).AndroidAuth.verifyPhoneOtp(verificationId, cleanCode, this.pendingPhoneLinkMode);
        } catch (err: any) {
          clearTimeout(timeout);
          delete (window as any).onAndroidPhoneAuthEvent;
          const errInfo = this.parseAuthError(err);
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      });
    }

    if (!this.phoneConfirmationResult) {
      return {
        success: false,
        error: 'OTP session expired. Please request a new OTP code.',
        errorInfo: this.parseAuthError({ code: 'auth/code-expired' }),
      };
    }

    try {
      const cred = await this.phoneConfirmationResult.confirm(cleanCode);
      this.otpFailedAttempts = 0;
      if (displayName?.trim() && cred.user && !cred.user.displayName) {
        await updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => {});
      }
      if (wasGuest) {
        this.migrateGuestDataToUser(guestSessionId, guestOldUid, cred.user.uid);
      }
      const profile = this.createProfileFromFirebaseUser(cred.user);
      await this.handleSuccessfulAuth(profile);
      this.clearPhoneSessionState();
      return { success: true, user: profile, migratedFromGuest: wasGuest };
    } catch (err: any) {
      // Handle Guest->Phone link collision (number already registered): sign in to existing phone account & merge guest data
      if (
        wasGuest &&
        this.pendingPhoneLinkMode &&
        (err?.code === 'auth/credential-already-in-use' || err?.code === 'auth/provider-already-linked')
      ) {
        try {
          const verificationId = this.phoneConfirmationResult.verificationId;
          const phoneCred = PhoneAuthProvider.credential(verificationId, cleanCode);
          const signInRes = await signInWithCredential(auth, phoneCred);
          this.migrateGuestDataToUser(guestSessionId, guestOldUid, signInRes.user.uid);
          const profile = this.createProfileFromFirebaseUser(signInRes.user);
          await this.handleSuccessfulAuth(profile);
          this.clearPhoneSessionState();
          return { success: true, user: profile, migratedFromGuest: true };
        } catch (collisionErr: any) {
          const errInfo = this.parseAuthError(collisionErr);
          return { success: false, error: errInfo.message, errorInfo: errInfo };
        }
      }

      if (err?.code === 'auth/invalid-verification-code') {
        this.otpFailedAttempts += 1;
        if (this.otpFailedAttempts >= 5) {
          this.otpLockoutUntil = Date.now() + 45 * 1000;
        }
      }
      const errInfo = this.parseAuthError(err);
      this.lastAuthError = errInfo;
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
  }

  /**
   * Upgrade Guest (Anonymous Firebase or Offline Local) Account -> Google Sign-In
   * Preserves UID (via linkWithPopup) OR preserves all Guest data on existing account switch.
   */
  public async upgradeGuestWithGoogle(_options?: { includeDriveScope?: boolean }): Promise<{
    success: boolean;
    user?: UserProfile;
    migratedFromGuest?: boolean;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    this.lastAuthError = null;
    const guestSnapshot = this.activeUser;
    const guestSessionId = guestSnapshot?.guestSessionId;
    const oldUid = guestSnapshot?.uid || '';

    // Android Native Upgrade
    const hasNativeUser =
      typeof window !== 'undefined' && Boolean((window as any).AndroidAuth?.getActiveUid?.());
    if (
      typeof window !== 'undefined' &&
      (window as any).AndroidAuth?.linkGoogleAccount &&
      (auth.currentUser?.isAnonymous || (hasNativeUser && guestSnapshot?.isGuest))
    ) {
      const res = await this.invokeAndroidAuthResult(() => (window as any).AndroidAuth.linkGoogleAccount());
      if (res.success && res.user) {
        this.migrateGuestDataToUser(guestSessionId, oldUid, res.user.uid);
        return { ...res, migratedFromGuest: true };
      }
      if (res.errorInfo?.code === 'auth/no-current-user') {
        this.pendingGuestMigration = guestSnapshot?.isGuest ? { guestSessionId, oldUid } : null;
        const fallbackRes = await this.loginWithGoogle(_options);
        if (fallbackRes.success && fallbackRes.user && guestSnapshot?.isGuest) {
          this.migrateGuestDataToUser(guestSessionId, oldUid, fallbackRes.user.uid);
          return { ...fallbackRes, migratedFromGuest: true };
        }
        if (!fallbackRes.success) {
          this.pendingGuestMigration = null;
        }
        return fallbackRes;
      }
      return res;
    }

    const fbUser = auth.currentUser;
    if (fbUser && fbUser.isAnonymous) {
      try {
        const linkedRes = await linkWithPopup(fbUser, googleAuthProvider);
        this.migrateGuestDataToUser(guestSessionId, oldUid, linkedRes.user.uid);
        const profile = this.createProfileFromFirebaseUser(linkedRes.user);
        await this.handleSuccessfulAuth(profile);
        return { success: true, user: profile, migratedFromGuest: true };
      } catch (err: any) {
        if (err?.code === 'auth/credential-already-in-use') {
          try {
            const pendingCred = GoogleAuthProvider.credentialFromError(err);
            if (pendingCred) {
              const cred = await signInWithCredential(auth, pendingCred);
              this.migrateGuestDataToUser(guestSessionId, oldUid, cred.user.uid);
              const profile = this.createProfileFromFirebaseUser(cred.user);
              await this.handleSuccessfulAuth(profile);
              return { success: true, user: profile, migratedFromGuest: true };
            }
          } catch {
            // Fall through to standard Google sign-in + guest data migration
          }
          // Modern Firebase SDKs often omit credentialFromError on popup link conflicts;
          // sign into the existing Google account cleanly and preserve 100% of Guest records.
          this.pendingGuestMigration = guestSnapshot?.isGuest ? { guestSessionId, oldUid } : null;
          const fallbackRes = await this.loginWithGoogle(_options);
          if (fallbackRes.success && fallbackRes.user) {
            this.migrateGuestDataToUser(guestSessionId, oldUid, fallbackRes.user.uid);
            return { ...fallbackRes, migratedFromGuest: true };
          }
          this.pendingGuestMigration = null;
          return fallbackRes;
        }
        const errInfo = this.parseAuthError(err);
        this.lastAuthError = errInfo;
        return { success: false, error: errInfo.message, errorInfo: errInfo };
      }
    }

    // Offline local guest -> sign in with Google and copy all local guest records to Google UID
    this.pendingGuestMigration = guestSnapshot?.isGuest ? { guestSessionId, oldUid } : null;
    const googleRes = await this.loginWithGoogle(_options);
    if (googleRes.success && googleRes.user && guestSnapshot?.isGuest) {
      this.migrateGuestDataToUser(guestSessionId, oldUid, googleRes.user.uid);
      return { ...googleRes, migratedFromGuest: true };
    }
    if (!googleRes.success) {
      this.pendingGuestMigration = null;
    }
    return googleRes;
  }

  /**
   * Link or Upgrade Guest Account -> Email & Password
   * Preserves Anonymous Firebase UID via EmailAuthProvider credential linking + migrates 100% of Guest data.
   */
  public async upgradeGuestWithEmailPassword(
    fullName: string,
    email: string,
    password: string,
    confirmPassword?: string
  ): Promise<{
    success: boolean;
    user?: UserProfile;
    needsVerification?: boolean;
    migratedFromGuest?: boolean;
    email?: string;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    const cleanName = fullName.trim();
    const cleanEmail = email.trim();

    if (!cleanName || cleanName.length < 2) {
      return { success: false, error: 'Please enter your full name (at least 2 characters).' };
    }
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      const errInfo = this.parseAuthError({ code: 'auth/invalid-email' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
    if (password.length < 6) {
      const errInfo = this.parseAuthError({ code: 'auth/weak-password' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      const errInfo = this.parseAuthError({ code: 'auth/password-mismatch' });
      return { success: false, error: errInfo.message, errorInfo: errInfo };
    }

    const guestSnapshot = this.activeUser;
    const wasGuest = Boolean(guestSnapshot?.isGuest);
    const guestSessionId = guestSnapshot?.guestSessionId;
    const oldUid = guestSnapshot?.uid || '';

    const fbUser = auth.currentUser;
    if (fbUser && (fbUser.isAnonymous || !fbUser.email)) {
      try {
        const emailCred = EmailAuthProvider.credential(cleanEmail, password);
        const linked = await linkWithCredential(fbUser, emailCred);
        await updateProfile(linked.user, { displayName: cleanName }).catch(() => {});
        await sendEmailVerification(linked.user).catch(() => {});

        if (wasGuest) {
          this.migrateGuestDataToUser(guestSessionId, oldUid, linked.user.uid);
        }

        const profile = this.createProfileFromFirebaseUser(linked.user);
        profile.name = cleanName;
        // Guest who just upgraded keeps working seamlessly with migrated data while verification email sits in inbox
        await this.handleSuccessfulAuth(profile);
        return {
          success: true,
          user: profile,
          migratedFromGuest: wasGuest,
          email: cleanEmail,
        };
      } catch (err: any) {
        const errInfo = this.parseAuthError(err);
        this.lastAuthError = errInfo;
        return { success: false, error: errInfo.message, errorInfo: errInfo };
      }
    }

    // Offline local guest -> register Email/Password & stage guest data migration across verification
    if (wasGuest) {
      const migrationCtx = { guestSessionId, oldUid };
      this.pendingGuestMigration = migrationCtx;
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('ghaule_pending_guest_migration_v1', JSON.stringify(migrationCtx));
        }
      } catch {}
    }
    return this.registerWithEmailPassword(cleanName, cleanEmail, password, confirmPassword);
  }

  /**
   * Migrates ALL user data from Guest/Anonymous partition into a permanent registered UID partition,
   * preserving Notes, Calculation History, Customers, Milk Diary, Byaj Ledger, Branding, Settings,
   * AND all 12 Milk Management module collections, then triggers Firestore cloud upload.
   */
  public migrateGuestDataToUser(
    fromGuestSessionId: string | undefined,
    fromUid: string,
    toUid: string
  ): { migratedKeys: number; migratedRecords: number } {
    if (typeof window === 'undefined' || !toUid) {
      return { migratedKeys: 0, migratedRecords: 0 };
    }

    const targetPrefix = `ghaule_u_${toUid}_`;
    const candidatePrefixes = Array.from(
      new Set(
        [
          fromGuestSessionId ? `ghaule_gst_${fromGuestSessionId}_` : '',
          fromUid ? `ghaule_gst_${fromUid}_` : '',
          fromUid ? `ghaule_u_${fromUid}_` : '',
        ].filter(Boolean)
      )
    );

    const arrayKeys = [
      'notes',
      'calc_history',
      'customers',
      'milk_diary',
      'byaj_ledger',
      'khet_jotai_records',
      'car_booking_records',
      'universal_bills_v2',
      'universal_bills_v1',
      'app_reminders',
      'calendar_reminders_v1',
      'ram_naam_jaap_sessions_v1',
      'radhe_radhe_jaap_sessions_v1',
    ];
    const singleKeys = [
      'currency',
      'lang',
      'pinned_tools',
      'recent_tools',
      'dairy_branding_profile_v1',
      'notification_settings',
      'notification_settings_v1',
      'patro_city',
      'patro_theme',
      'ram_naam_jaap_settings_v1',
      'radhe_radhe_jaap_settings_v1',
    ];
    let migratedKeys = 0;
    let migratedRecords = 0;

    const mergeArrayKey = (srcKey: string, dstKey: string) => {
      try {
        const srcRaw = localStorage.getItem(srcKey);
        if (!srcRaw) return;
        const srcArr = JSON.parse(srcRaw);
        if (!Array.isArray(srcArr) || srcArr.length === 0) return;

        const dstRaw = localStorage.getItem(dstKey);
        const dstArr = dstRaw ? JSON.parse(dstRaw) : [];
        const mergedMap = new Map<string, any>();

        if (Array.isArray(dstArr)) {
          dstArr.forEach((item) => {
            if (item?.id) mergedMap.set(String(item.id), item);
          });
        }
        srcArr.forEach((item) => {
          if (item?.id && !mergedMap.has(String(item.id))) {
            mergedMap.set(String(item.id), item);
            migratedRecords += 1;
          }
        });

        localStorage.setItem(dstKey, JSON.stringify(Array.from(mergedMap.values())));
        migratedKeys += 1;
      } catch {
        // ignore malformed storage item
      }
    };

    candidatePrefixes.forEach((srcPrefix) => {
      if (srcPrefix === targetPrefix) return;

      arrayKeys.forEach((baseKey) => {
        const targetBase =
          baseKey === 'universal_bills_v1'
            ? 'universal_bills_v2'
            : baseKey === 'calendar_reminders_v1'
            ? 'app_reminders'
            : baseKey;
        mergeArrayKey(`${srcPrefix}${baseKey}`, `${targetPrefix}${targetBase}`);
      });

      singleKeys.forEach((baseKey) => {
        const targetBase =
          baseKey === 'notification_settings_v1' ? 'notification_settings' : baseKey;
        const srcVal = localStorage.getItem(`${srcPrefix}${baseKey}`);
        const dstVal = localStorage.getItem(`${targetPrefix}${targetBase}`);
        if (srcVal && !dstVal) {
          localStorage.setItem(`${targetPrefix}${targetBase}`, srcVal);
          migratedKeys += 1;
        }
      });

      // Migrate Bank & Investment DB (v2 & legacy v1)
      try {
        const srcBankRaw =
          localStorage.getItem(`${srcPrefix}bank_investment_db_v2`) ||
          localStorage.getItem(`${srcPrefix}bank_investment_db_v1`);
        if (srcBankRaw) {
          const srcBank = JSON.parse(srcBankRaw);
          if (srcBank && typeof srcBank === 'object') {
            const dstBankKey = `${targetPrefix}bank_investment_db_v2`;
            const dstBankRaw = localStorage.getItem(dstBankKey);
            if (!dstBankRaw) {
              localStorage.setItem(dstBankKey, JSON.stringify({ ...srcBank, updatedAt: Date.now() }));
              migratedKeys += 1;
              migratedRecords += 1;
            } else {
              const dstBank = JSON.parse(dstBankRaw);
              if (dstBank && typeof dstBank === 'object') {
                let bankChanged = false;
                for (const prop of Object.keys(srcBank)) {
                  if (Array.isArray(srcBank[prop])) {
                    const existingArr = Array.isArray(dstBank[prop]) ? dstBank[prop] : [];
                    const map = new Map<string, any>();
                    existingArr.forEach((it: any, idx: number) => {
                      const k = it?.id ? String(it.id) : typeof it === 'string' ? it : `idx_${idx}`;
                      map.set(k, it);
                    });
                    srcBank[prop].forEach((it: any, idx: number) => {
                      const k = it?.id ? String(it.id) : typeof it === 'string' ? it : `src_${idx}`;
                      if (!map.has(k)) {
                        map.set(k, it);
                        migratedRecords += 1;
                        bankChanged = true;
                      }
                    });
                    dstBank[prop] = Array.from(map.values());
                  }
                }
                if (bankChanged) {
                  dstBank.updatedAt = Date.now();
                  localStorage.setItem(dstBankKey, JSON.stringify(dstBank));
                  migratedKeys += 1;
                }
              }
            }
          }
        }
      } catch {
        // ignore malformed bank DB
      }

      // Migrate Hamro Pasal shops and per-shop inventory, orders, customers, payments, expenses
      try {
        const srcShopsRaw = localStorage.getItem(`${srcPrefix}hamro_pasal_shops`);
        if (srcShopsRaw) {
          const srcShops = JSON.parse(srcShopsRaw);
          if (Array.isArray(srcShops) && srcShops.length > 0) {
            const dstShopsKey = `${targetPrefix}hamro_pasal_shops`;
            const dstShopsRaw = localStorage.getItem(dstShopsKey);
            const dstShops = dstShopsRaw ? JSON.parse(dstShopsRaw) : [];
            const shopMap = new Map<string, any>();
            if (Array.isArray(dstShops)) {
              dstShops.forEach((s) => {
                if (s?.id) shopMap.set(String(s.id), s);
              });
            }
            srcShops.forEach((s) => {
              if (s?.id && !shopMap.has(String(s.id))) {
                shopMap.set(String(s.id), { ...s, ownerUid: toUid });
                migratedRecords += 1;
              }
            });
            localStorage.setItem(dstShopsKey, JSON.stringify(Array.from(shopMap.values())));
            migratedKeys += 1;

            const srcActiveShop = localStorage.getItem(`${srcPrefix}hamro_pasal_active_shop_id`);
            const dstActiveShop = localStorage.getItem(`${targetPrefix}hamro_pasal_active_shop_id`);
            if (srcActiveShop && !dstActiveShop) {
              localStorage.setItem(`${targetPrefix}hamro_pasal_active_shop_id`, srcActiveShop);
            }

            const shopSubPrefixes = [
              'hamro_pasal_products_',
              'hamro_pasal_orders_',
              'hamro_pasal_customers_',
              'hamro_pasal_payments_',
              'hamro_pasal_expenses_',
            ];
            srcShops.forEach((shop: any) => {
              if (!shop?.id) return;
              shopSubPrefixes.forEach((sub) => {
                mergeArrayKey(`${srcPrefix}${sub}${shop.id}`, `${targetPrefix}${sub}${shop.id}`);
              });
            });
          }
        }
      } catch {
        // ignore malformed hamro pasal storage
      }
    });

    // Migrate Advanced Milk Management Module keys (baseKey_${fromUid} -> baseKey_${toUid})
    const milkBases = [
      'ghaule_milk_customers_v2',
      'ghaule_milk_daily_records_v2',
      'ghaule_milk_payments_v2',
      'ghaule_milk_payment_allocations_v2',
      'ghaule_milk_notifications_v2',
      'ghaule_milk_dismissed_notifs_v2',
      'ghaule_milk_sent_local_notifs_v2',
      'ghaule_milk_no_milk_days_v2',
      'ghaule_milk_audit_logs_v2',
      'ghaule_milk_rate_history_v2',
      'ghaule_milk_final_bills_v2',
    ];
    const sourceUids = Array.from(new Set([fromUid, fromGuestSessionId].filter(Boolean) as string[]));
    sourceUids.forEach((srcUid) => {
      if (srcUid === toUid) return;
      milkBases.forEach((base) => {
        try {
          const srcRaw = localStorage.getItem(`${base}_${srcUid}`);
          if (!srcRaw) return;
          const srcArr = JSON.parse(srcRaw);
          if (!Array.isArray(srcArr) || srcArr.length === 0) return;

          const dstRaw = localStorage.getItem(`${base}_${toUid}`);
          const dstArr = dstRaw ? JSON.parse(dstRaw) : [];
          const mergedMap = new Map<string, any>();

          if (Array.isArray(dstArr)) {
            dstArr.forEach((item) => {
              const key = item?.id ? String(item.id) : JSON.stringify(item);
              mergedMap.set(key, item);
            });
          }
          srcArr.forEach((item) => {
            const key = item?.id ? String(item.id) : JSON.stringify(item);
            if (!mergedMap.has(key)) {
              mergedMap.set(key, item);
              migratedRecords += 1;
            }
          });

          localStorage.setItem(`${base}_${toUid}`, JSON.stringify(Array.from(mergedMap.values())));
          migratedKeys += 1;
        } catch {
          // ignore
        }
      });
    });

    // Always stage migrated records into Room/local queue even if currently offline, then flush if online
    this.scheduleCloudUploadForMigratedData(toUid);

    this.lastGuestMigrationResult = {
      fromUid,
      toUid,
      migratedKeys,
      migratedRecords,
      ok: true,
    };

    return { migratedKeys, migratedRecords };
  }

  private scheduleCloudUploadForMigratedData(uid: string): void {
    if (typeof window === 'undefined' || !uid || uid.startsWith('guest_')) return;

    try {
      const prefix = `ghaule_u_${uid}_`;
      const enqueueArray = (
        storageKey: string,
        col: 'notes' | 'history' | 'savedRecords' | 'ramNaamJaap',
        extraBuilder?: (item: any) => Record<string, any>
      ) => {
        const raw = localStorage.getItem(`${prefix}${storageKey}`);
        if (!raw) return;
        const items = JSON.parse(raw);
        if (!Array.isArray(items)) return;
        for (const item of items) {
          if (item?.id) {
            const payload = extraBuilder
              ? { ...item, ...extraBuilder(item), ownerUid: uid }
              : { ...item, ownerUid: uid };
            syncEngine.enqueuePendingSync(uid, {
              id: String(item.id),
              action: 'set',
              collection: col,
              data: payload,
              updatedAt: Number(item.updatedAt || item.timestamp || Date.now()),
            });
          }
        }
      };

      enqueueArray('notes', 'notes');
      enqueueArray('calc_history', 'history');
      enqueueArray('customers', 'savedRecords');
      enqueueArray('milk_diary', 'savedRecords');
      enqueueArray('byaj_ledger', 'savedRecords');
      enqueueArray('khet_jotai_records', 'savedRecords');
      enqueueArray('car_booking_records', 'savedRecords');
      enqueueArray('universal_bills_v2', 'savedRecords', () => ({ recordType: 'universal_bill' }));
      enqueueArray('app_reminders', 'savedRecords', () => ({ recordType: 'app_reminder' }));
      enqueueArray('ram_naam_jaap_sessions_v1', 'ramNaamJaap', () => ({ mode: 'sitaram' }));
      enqueueArray('radhe_radhe_jaap_sessions_v1', 'ramNaamJaap', () => ({ mode: 'radhe_radhe' }));

      const brandingRaw = localStorage.getItem(`${prefix}dairy_branding_profile_v1`);
      if (brandingRaw) {
        const branding = JSON.parse(brandingRaw);
        syncEngine.enqueuePendingSync(uid, {
          id: 'branding',
          action: 'set',
          collection: 'settings',
          data: { ...branding, ownerUid: uid },
          updatedAt: Number(branding?.updatedAt || Date.now()),
        });
      }

      const notifRaw = localStorage.getItem(`${prefix}notification_settings`);
      if (notifRaw) {
        const notif = JSON.parse(notifRaw);
        syncEngine.enqueuePendingSync(uid, {
          id: 'notification_settings',
          action: 'set',
          collection: 'settings',
          data: { ...notif, ownerUid: uid },
          updatedAt: Number(notif?.updatedAt || Date.now()),
        });
      }

      const bankRaw = localStorage.getItem(`${prefix}bank_investment_db_v2`);
      if (bankRaw) {
        const bankDb = JSON.parse(bankRaw);
        syncEngine.enqueuePendingSync(uid, {
          id: 'bank_investment',
          action: 'set',
          collection: 'bankInvestment',
          data: { ...bankDb, ownerUid: uid },
          updatedAt: Number(bankDb?.updatedAt || Date.now()),
        });
      }

      const shopsRaw = localStorage.getItem(`${prefix}hamro_pasal_shops`);
      if (shopsRaw) {
        const shops = JSON.parse(shopsRaw);
        if (Array.isArray(shops)) {
          const shopEntityMaps: Array<{ entityType: string; prefix: string }> = [
            { entityType: 'product', prefix: 'hamro_pasal_products_' },
            { entityType: 'order', prefix: 'hamro_pasal_orders_' },
            { entityType: 'customer', prefix: 'hamro_pasal_customers_' },
            { entityType: 'payment', prefix: 'hamro_pasal_payments_' },
            { entityType: 'expense', prefix: 'hamro_pasal_expenses_' },
          ];
          for (const shop of shops) {
            if (!shop?.id) continue;
            syncEngine.enqueuePendingSync(uid, {
              id: `shop_${shop.id}`,
              action: 'set',
              collection: 'hamroPasal',
              data: {
                ...shop,
                ownerUid: uid,
                __pasalEntityType: 'shop',
                __pasalShopId: shop.id,
              },
              updatedAt: Number(shop.updatedAt || Date.now()),
            });
            for (const sub of shopEntityMaps) {
              const subRaw = localStorage.getItem(`${prefix}${sub.prefix}${shop.id}`);
              if (!subRaw) continue;
              const subArr = JSON.parse(subRaw);
              if (!Array.isArray(subArr)) continue;
              for (const item of subArr) {
                if (!item?.id) continue;
                syncEngine.enqueuePendingSync(uid, {
                  id: `${sub.entityType}_${item.id}`,
                  action: 'set',
                  collection: 'hamroPasal',
                  data: {
                    ...item,
                    shopId: item.shopId || shop.id,
                    ownerUid: uid,
                    __pasalEntityType: sub.entityType,
                    __pasalShopId: shop.id,
                  },
                  updatedAt: Number(item.updatedAt || item.timestamp || Date.now()),
                });
              }
            }
          }
        }
      }

      // Stage offline Milk Management module bundle into Room DB even before internet reconnects
      const milkBasesToCheck = [
        'ghaule_milk_customers_v2',
        'ghaule_milk_daily_records_v2',
        'ghaule_milk_payments_v2',
        'ghaule_milk_payment_allocations_v2',
        'ghaule_milk_no_milk_days_v2',
        'ghaule_milk_rate_history_v2',
        'ghaule_milk_final_bills_v2',
      ];
      let hasMilkData = false;
      for (const milkBase of milkBasesToCheck) {
        const milkRaw = localStorage.getItem(`${milkBase}_${uid}`);
        if (milkRaw) {
          try {
            const parsedMilk = JSON.parse(milkRaw);
            if (Array.isArray(parsedMilk) && parsedMilk.length > 0) {
              hasMilkData = true;
              break;
            }
          } catch {}
        }
      }
      if (hasMilkData) {
        syncEngine.enqueuePendingSync(uid, {
          id: 'milk_management',
          action: 'set',
          collection: 'milkManagement',
          data: { ownerUid: uid, updatedAt: Date.now() },
          updatedAt: Date.now(),
        });
      }
    } catch (err) {
      console.warn('[Migration] Room staging notice:', err);
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    void (async () => {
      try {
        await syncEngine.flushPendingQueue(uid);
        const milkMod = await import('./milkManagementStorage');
        await milkMod.syncMilkDataWithCloud();
      } catch (err) {
        console.warn('[Migration] Deferred cloud push notice:', err);
      }
    })();
  }

  private async invokeAndroidAuthResult(
    triggerNativeFn: () => void,
    isAnonymous: boolean = false
  ): Promise<{
    success: boolean;
    user?: UserProfile;
    error?: string;
    errorInfo?: AuthErrorInfo;
  }> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        delete (window as any).onAndroidAuthResult;
        const errInfo = this.parseAuthError({ code: 'auth/timeout', message: 'Android authentication timed out.' });
        resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
      }, 45000);

      (window as any).onAndroidAuthResult = async (rawRes: any) => {
        clearTimeout(timeout);
        delete (window as any).onAndroidAuthResult;
        let res: any = rawRes;
        if (typeof rawRes === 'string') {
          try {
            res = JSON.parse(rawRes);
          } catch {
            res = { success: false, code: 'AUTH_FAILED', message: 'Sign-in could not be completed. Please try again.' };
          }
        }

        if (res?.success && res?.uid) {
          try {
            if (res.idToken && !isAnonymous) {
              const cred = GoogleAuthProvider.credential(res.idToken);
              await signInWithCredential(auth, cred).catch(() => {});
            }
            const profile: UserProfile = {
              uid: res.uid,
              name: res.name || (isAnonymous ? 'Guest User (अतिथि)' : 'User'),
              email: res.email || '',
              phoneNumber: res.phoneNumber || undefined,
              photoURL: res.photoUrl || undefined,
              provider: isAnonymous ? 'anonymous' : (res.provider || 'google.com'),
              emailVerified: Boolean(res.emailVerified),
              isAnonymous: Boolean(res.isAnonymous ?? isAnonymous),
              linkedProviders: Array.isArray(res.linkedProviders) ? res.linkedProviders : [],
              createdAt: new Date().toISOString(),
              lastLogin: new Date().toISOString(),
              accountStatus: isAnonymous ? 'guest' : 'active',
              isGuest: Boolean(res.isAnonymous ?? isAnonymous),
              guestSessionId: isAnonymous ? res.uid : undefined,
            };
            if (!isAnonymous) {
              await this.consumeAndroidDriveFields(res.uid, res, {
                email: res.email || '',
                name: res.name || 'User',
                photoURL: res.photoUrl || undefined,
              });
            }
            await this.handleSuccessfulAuth(profile);
            resolve({ success: true, user: profile });
          } catch (err: any) {
            const errInfo = this.parseAuthError(err);
            resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
          }
        } else if (res?.cancelled) {
          const errInfo = this.parseAuthError({ code: '12501' });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        } else {
          const errInfo = this.parseAuthError({ code: res?.code, message: res?.message });
          resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
        }
      };

      try {
        triggerNativeFn();
      } catch (err: any) {
        clearTimeout(timeout);
        delete (window as any).onAndroidAuthResult;
        const errInfo = this.parseAuthError(err);
        resolve({ success: false, error: errInfo.message, errorInfo: errInfo });
      }
    });
  }

  /**
   * Permanently delete user account (Firestore profile + local cache + Firebase Auth user)
   */
  public async deleteAccount(currentPassword?: string): Promise<{ success: boolean; error?: string }> {
    this.explicitSignOutPerformed = true;
    const active = this.activeUser;
    syncEngine.stopLiveMultiDeviceSync();

    if (active?.isGuest) {
      this.purgeGuestData(active.guestSessionId);
      if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signOut) {
        try {
          (window as any).AndroidAuth.signOut();
        } catch {}
      }
      if (auth.currentUser?.isAnonymous) {
        try {
          await deleteDoc(doc(db, 'users', auth.currentUser.uid)).catch(() => {});
          await deleteUser(auth.currentUser);
        } catch {
          await firebaseSignOut(auth).catch(() => {});
        }
      }
      this.setActiveAccount(null);
      adminRoleManager.clearRole();
      return { success: true };
    }

    const fbUser = auth.currentUser;
    if (!fbUser) {
      return { success: false, error: 'Please sign in online to permanently delete your account.' };
    }

    const uid = fbUser.uid;
    const providerIds = fbUser.providerData?.map((p) => p.providerId) || [];
    const usesPassword = providerIds.includes('password');

    try {
      if (usesPassword) {
        if (!currentPassword) {
          return { success: false, error: 'Please enter your current password to confirm account deletion.' };
        }
        if (fbUser.email) {
          const cred = EmailAuthProvider.credential(fbUser.email, currentPassword);
          await reauthenticateWithCredential(fbUser, cred);
        }
      } else if (providerIds.includes('google.com')) {
        try {
          await reauthenticateWithPopup(fbUser, googleAuthProvider);
        } catch (reauthErr: any) {
          // If popup cancelled by user, abort safely without deleting
          const errInfo = this.parseAuthError(reauthErr);
          return { success: false, error: errInfo.message };
        }
      }

      // Clean up ALL Firestore subcollections, root doc, Storage files, and local Room/cache for THIS UID ONLY while still authenticated
      try {
        await syncEngine.deleteAllUserCloudData(uid);
      } catch (fsErr) {
        console.warn('[Account Delete] Full cloud/local cleanup note:', fsErr);
        try {
          await deleteDoc(doc(db, 'users', uid));
        } catch {}
      }

      // Delete Firebase Auth user record
      await deleteUser(fbUser);

      // Remove this UID from known accounts list (never touch any other UID's stored data)
      if (typeof window !== 'undefined') {
        try {
          const knownRaw = localStorage.getItem(ALL_KNOWN_ACCOUNTS_KEY);
          if (knownRaw) {
            const known: UserProfile[] = JSON.parse(knownRaw);
            localStorage.setItem(
              ALL_KNOWN_ACCOUNTS_KEY,
              JSON.stringify(known.filter((a) => a.uid !== uid))
            );
          }
        } catch {
          // ignore
        }
      }

      if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signOut) {
        try {
          (window as any).AndroidAuth.signOut();
        } catch {}
      }

      this.backgroundSyncedUid = null;
      this.lastAuthError = null;
      this.setActiveAccount(null);
      adminRoleManager.clearRole();
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent('ghaule-user-logged-out'));
      }
      return { success: true };
    } catch (err: any) {
      const errInfo = this.parseAuthError(err);
      return { success: false, error: errInfo.message };
    }
  }

  private migrateLegacyUserDataToUid(email: string, realUid: string, emailVerified = true) {
    if (typeof window === 'undefined') return;
    uidMigrationAuditor.inspectAndMigrateVerified(realUid, email, emailVerified);
  }

  /**
   * Start or continue Guest Mode (Offline fallback / immediate synchronous session)
   */
  public loginAsGuest(): UserProfile {
    // Stop any previously running cloud listeners
    syncEngine.stopLiveMultiDeviceSync();

    const guestSessionId = `guest_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const guestProfile: UserProfile = {
      uid: guestSessionId,
      name: 'Guest User (अतिथि)',
      email: 'offline.guest@ghaule.local',
      provider: 'guest',
      isAnonymous: true,
      createdAt: Date.now(),
      lastLogin: Date.now(),
      accountStatus: 'guest',
      isGuest: true,
      guestSessionId,
    };

    this.explicitSignOutPerformed = false;
    this.lastAuthError = null;
    this.setActiveAccount(guestProfile);
    return guestProfile;
  }

  /**
   * Log out active session:
   * - If Guest/Anonymous: Permanently wipes all guest notes, history, records, and cleans anonymous Firebase session!
   * - If Authenticated: Signs out from Firebase Auth, leaves Firestore cloud and offline data safe for future login.
   */
  public async logout(): Promise<void> {
    this.explicitSignOutPerformed = true;
    const user = this.activeUser;
    const withTimeout = <T,>(promise: Promise<T>, ms = 1500): Promise<T | undefined> =>
      Promise.race([
        promise,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), ms)),
      ]);

    // Terminate Super Admin session immediately (non-blocking for network/log writes)
    void superAdminAuth.lockSession('logout', false).catch(() => {});
    clearNavigationSession();

    // Immediately abort live listeners, in-flight cloud syncs, and clear in-memory caches
    // while keeping previous user's encrypted Room & Firebase cloud records intact.
    if (user && !user.isGuest) {
      void securityAuditLogger
        .record(
          user.uid,
          'LOGOUT',
          'User signed out cleanly; active UI caches and sync workers isolated.',
          'info'
        )
        .catch(() => {});
      syncEngine.cancelAndIsolateForAccountSwitch(user.uid);
      userDriveCrypto.clearMemoryCache(user.uid);
    } else {
      syncEngine.cancelAndIsolateForAccountSwitch(null);
    }
    this.clearPhoneSessionState();

    // Immediately clear native Android session so subsequent opens stay signed out
    if (typeof window !== 'undefined' && (window as any).AndroidAuth?.signOut) {
      try {
        (window as any).AndroidAuth.signOut();
      } catch (e) {
        console.warn('Android native signout note:', e);
      }
    }

    // Clear active UI account & admin privileges synchronously so user sees instant logout
    this.stopGovernanceSubscription();
    this.backgroundSyncedUid = null;
    this.lastAuthError = null;
    this.setNotifications([]);
    if (user?.isGuest) {
      this.purgeGuestData(user.guestSessionId);
    }
    this.setActiveAccount(null);
    adminRoleManager.clearRole();

    if (user?.isGuest) {
      if (auth.currentUser?.isAnonymous) {
        try {
          void deleteDoc(doc(db, 'users', auth.currentUser.uid)).catch(() => {});
          await withTimeout(deleteUser(auth.currentUser), 1500);
        } catch {
          await withTimeout(firebaseSignOut(auth).catch(() => {}), 1500);
        }
      }
    } else if (auth.currentUser) {
      // Authenticated Account logout:
      // DO NOT delete Firestore records or local encrypted cache of this user.
      try {
        await withTimeout(firebaseSignOut(auth), 1500);
      } catch (e) {
        console.warn('Firebase signout note:', e);
      }
    }

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('ghaule-user-logged-out'));
    }
  }

  /**
   * On-demand token refresh (e.g. before sensitive operations or after network reconnect)
   */
  public async refreshSessionToken(): Promise<boolean> {
    if (!auth.currentUser) return false;
    try {
      await auth.currentUser.getIdToken(true);
      console.log('[Firebase Auth] Session token refreshed on-demand.');
      connectionMonitor.recordSuccess();
      return true;
    } catch (err: any) {
      console.warn('[Firebase Auth] On-demand token refresh failed:', err);
      const parsed = this.parseAuthError(err);
      if (
        parsed.code === 'auth/user-disabled' ||
        parsed.code === 'auth/user-token-expired' ||
        parsed.code === 'auth/id-token-expired'
      ) {
        this.lastAuthError = parsed;
        this.setActiveAccount(null);
      }
      connectionMonitor.recordFailure(err.message || 'Token refresh failed');
      return false;
    }
  }

  /**
   * Permanently deletes all guest notes, history, customers, and guest settings
   */
  public purgeGuestData(specificSessionId?: string) {
    if (typeof window === 'undefined') return;
    const prefixToDelete = specificSessionId
      ? `ghaule_gst_${specificSessionId}_`
      : 'ghaule_gst_';

    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith(prefixToDelete) || key.startsWith('ghaule_guest_'))) {
        keysToRemove.push(key);
      }
    }

    keysToRemove.forEach((k) => localStorage.removeItem(k));
    if (specificSessionId && specificSessionId.startsWith('guest_')) {
      void offlineRoomDb.purgeGuestLocalData(specificSessionId);
    }
    console.log(`Purged ${keysToRemove.length} guest records completely from storage.`);
  }

  /**
   * Sync and restore user data from Cloud Firestore on login
   */
  public async syncUserDataFromCloud(uid: string) {
    try {
      offlineRoomDb.recoverStuckSyncingRecords(uid);
      const cloudData = await syncEngine.pullAllUserDataFromCloud(uid);
      const prefix = `ghaule_u_${uid}_`;

      const deletedSetByModule = new Map<string, Set<string>>();
      (cloudData.deletedIds || []).forEach((del) => {
        if (offlineRoomDb.hasUnsyncedLocalRecord(uid, del.module, del.id)) return;
        const modKey = String(del.module);
        if (!deletedSetByModule.has(modKey)) deletedSetByModule.set(modKey, new Set());
        deletedSetByModule.get(modKey)!.add(del.id);
      });
      const allSavedDeleted = deletedSetByModule.get('savedRecords') || new Set<string>();

      // 1. Merge Notes (protect unsynced local mutations)
      const deletedNoteIds = deletedSetByModule.get('notes');
      if (cloudData.notes.length > 0 || (deletedNoteIds && deletedNoteIds.size > 0)) {
        const localRaw = localStorage.getItem(`${prefix}notes`);
        const localNotes = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        localNotes.forEach((n: any) => mergedMap.set(n.id, n));
        cloudData.notes.forEach((cn: any) => {
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'notes', cn.id)) return;
          const existing = mergedMap.get(cn.id);
          if (!existing || (cn.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(cn.id, cn);
          }
        });
        deletedNoteIds?.forEach((delId) => mergedMap.delete(delId));
        localStorage.setItem(`${prefix}notes`, JSON.stringify(Array.from(mergedMap.values())));
      }

      // 2. Merge History
      const deletedHistoryIds = deletedSetByModule.get('history');
      if (cloudData.history.length > 0 || (deletedHistoryIds && deletedHistoryIds.size > 0)) {
        const localRaw = localStorage.getItem(`${prefix}calc_history`);
        const localHist = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        localHist.forEach((h: any) => mergedMap.set(h.id, h));
        cloudData.history.forEach((ch: any) => {
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'history', ch.id)) return;
          const existing = mergedMap.get(ch.id);
          if (!existing || (ch.timestamp || 0) >= (existing.timestamp || 0)) {
            mergedMap.set(ch.id, ch);
          }
        });
        deletedHistoryIds?.forEach((delId) => mergedMap.delete(delId));
        localStorage.setItem(
          `${prefix}calc_history`,
          JSON.stringify(
            Array.from(mergedMap.values()).sort((a: any, b: any) => b.timestamp - a.timestamp)
          )
        );
      }

      // 3. Merge Customers
      const deletedCustomerIds = new Set([
        ...(deletedSetByModule.get('customers') || []),
        ...allSavedDeleted,
      ]);
      if (cloudData.customers.length > 0 || deletedCustomerIds.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}customers`);
        const localCust = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        localCust.forEach((c: any) => mergedMap.set(c.id, c));
        cloudData.customers.forEach((cc: any) => {
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', cc.id)) return;
          const existing = mergedMap.get(cc.id);
          if (!existing || (cc._syncedAt || cc.updatedAt || 0) >= (existing._syncedAt || existing.updatedAt || 0)) {
            mergedMap.set(cc.id, cc);
          }
        });
        deletedCustomerIds.forEach((delId) => mergedMap.delete(delId));
        localStorage.setItem(`${prefix}customers`, JSON.stringify(Array.from(mergedMap.values())));
      }

      // 4. Merge Milk Diary
      const deletedMilkIds = new Set([
        ...(deletedSetByModule.get('milkDiary') || []),
        ...allSavedDeleted,
      ]);
      if (cloudData.milkDiary.length > 0 || deletedMilkIds.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}milk_diary`);
        const localDiary = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        localDiary.forEach((m: any) => mergedMap.set(m.id, m));
        cloudData.milkDiary.forEach((cm: any) => {
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', cm.id)) return;
          const existing = mergedMap.get(cm.id);
          if (!existing || (cm._syncedAt || cm.updatedAt || 0) >= (existing._syncedAt || existing.updatedAt || 0)) {
            mergedMap.set(cm.id, cm);
          }
        });
        deletedMilkIds.forEach((delId) => mergedMap.delete(delId));
        localStorage.setItem(`${prefix}milk_diary`, JSON.stringify(Array.from(mergedMap.values())));
      }

      // 5. Merge Byaj Ledger (Real-time Interest Book)
      const deletedByajIds = new Set([
        ...(deletedSetByModule.get('byajLedger') || []),
        ...allSavedDeleted,
      ]);
      if ((cloudData.byajLedger && cloudData.byajLedger.length > 0) || deletedByajIds.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}byaj_ledger`);
        const localByaj = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        if (Array.isArray(localByaj)) {
          localByaj.forEach((b: any) => mergedMap.set(b.id, b));
        }
        (cloudData.byajLedger || []).forEach((cb: any) => {
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', cb.id)) return;
          const existing = mergedMap.get(cb.id);
          if (!existing || (cb.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(cb.id, cb);
          }
        });
        deletedByajIds.forEach((delId) => mergedMap.delete(delId));
        const sortedByaj = Array.from(mergedMap.values()).sort(
          (a: any, b: any) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
        );
        localStorage.setItem(`${prefix}byaj_ledger`, JSON.stringify(sortedByaj));
      }

      // 5b. Merge Khet Jotai – Tractor Time & Rent Records (Strict per-UID isolation)
      const deletedKhetJotaiIds = new Set([...allSavedDeleted]);
      if ((cloudData.khetJotai && cloudData.khetJotai.length > 0) || deletedKhetJotaiIds.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}khet_jotai_records`);
        const localKj = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        if (Array.isArray(localKj)) {
          localKj.forEach((rec: any) => {
            if (rec?.id && (!rec.ownerUid || rec.ownerUid === uid)) {
              mergedMap.set(rec.id, rec);
            }
          });
        }
        (cloudData.khetJotai || []).forEach((ck: any) => {
          if (!ck?.id || (ck.ownerUid && ck.ownerUid !== uid)) return;
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', ck.id)) return;
          const existing = mergedMap.get(ck.id);
          if (!existing || (ck.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(ck.id, { ...ck, ownerUid: uid });
          }
        });
        deletedKhetJotaiIds.forEach((delId) => mergedMap.delete(delId));
        const sortedKj = Array.from(mergedMap.values()).sort(
          (a: any, b: any) => (b.startTime || b.createdAt || 0) - (a.startTime || a.createdAt || 0)
        );
        localStorage.setItem(`${prefix}khet_jotai_records`, JSON.stringify(sortedKj));
      }

      // 5b-2. Merge Car Booking Manager Records (Strict per-UID isolation)
      const deletedCarBookingIds = new Set([...allSavedDeleted]);
      if ((cloudData.carBookings && cloudData.carBookings.length > 0) || deletedCarBookingIds.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}car_booking_records`);
        const localCb = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        if (Array.isArray(localCb)) {
          localCb.forEach((rec: any) => {
            if (rec?.id && (!rec.ownerUid || rec.ownerUid === uid)) {
              mergedMap.set(rec.id, rec);
            }
          });
        }
        (cloudData.carBookings || []).forEach((cb: any) => {
          if (!cb?.id || (cb.ownerUid && cb.ownerUid !== uid)) return;
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', cb.id)) return;
          const existing = mergedMap.get(cb.id);
          if (!existing || (cb.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(cb.id, { ...cb, ownerUid: uid });
          }
        });
        deletedCarBookingIds.forEach((delId) => mergedMap.delete(delId));
        const sortedCb = Array.from(mergedMap.values()).sort(
          (a: any, b: any) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
        );
        localStorage.setItem(`${prefix}car_booking_records`, JSON.stringify(sortedCb));
      }

      // 5c. Merge Universal Bills (Strict per-UID isolation + tombstones)
      if ((cloudData.universalBills && cloudData.universalBills.length > 0) || allSavedDeleted.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}universal_bills_v2`);
        const localBills = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        if (Array.isArray(localBills)) {
          localBills.forEach((b: any) => {
            if (b?.id && (!b.ownerUid || b.ownerUid === uid)) mergedMap.set(b.id, b);
          });
        }
        (cloudData.universalBills || []).forEach((cb: any) => {
          if (!cb?.id || (cb.ownerUid && cb.ownerUid !== uid)) return;
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', cb.id)) return;
          const existing = mergedMap.get(cb.id);
          if (!existing || (cb.updatedAt || cb.createdAt || 0) >= (existing.updatedAt || existing.createdAt || 0)) {
            mergedMap.set(cb.id, { ...cb, ownerUid: uid });
          }
        });
        allSavedDeleted.forEach((delId) => mergedMap.delete(delId));
        const sortedBills = Array.from(mergedMap.values()).sort(
          (a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0)
        );
        localStorage.setItem(`${prefix}universal_bills_v2`, JSON.stringify(sortedBills));
      }

      // 5d. Merge BS Calendar Reminders (Strict per-UID isolation + tombstones)
      if ((cloudData.calendarReminders && cloudData.calendarReminders.length > 0) || allSavedDeleted.size > 0) {
        const localRaw = localStorage.getItem(`${prefix}app_reminders`);
        const localRems = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        if (Array.isArray(localRems)) {
          localRems.forEach((r: any) => {
            if (r?.id && (!r.ownerUid || r.ownerUid === uid)) mergedMap.set(r.id, r);
          });
        }
        (cloudData.calendarReminders || []).forEach((cr: any) => {
          if (!cr?.id || (cr.ownerUid && cr.ownerUid !== uid)) return;
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'savedRecords', cr.id)) return;
          const existing = mergedMap.get(cr.id);
          if (!existing || (cr.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(cr.id, { ...cr, ownerUid: uid });
          }
        });
        allSavedDeleted.forEach((delId) => mergedMap.delete(delId));
        localStorage.setItem(`${prefix}app_reminders`, JSON.stringify(Array.from(mergedMap.values())));
      }

      // 6. Restore Settings (pinned tools, currency, language, notification settings, patro city)
      if (cloudData.settings && !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'settings', 'prefs')) {
        if (cloudData.settings.pinned) {
          localStorage.setItem(`${prefix}pinned_tools`, JSON.stringify(cloudData.settings.pinned));
        }
        if (cloudData.settings.currency) {
          localStorage.setItem(`${prefix}currency`, cloudData.settings.currency);
        }
        if (
          cloudData.settings.notificationSettings &&
          !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'settings', 'notification_settings')
        ) {
          localStorage.setItem(
            `${prefix}notification_settings`,
            JSON.stringify(cloudData.settings.notificationSettings)
          );
        }
        if (
          cloudData.settings.patroCity &&
          !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'settings', 'patro_prefs')
        ) {
          localStorage.setItem(`${prefix}patro_city`, String(cloudData.settings.patroCity));
        }
      }

      // 7. Restore Dairy / Shop Branding Profile
      if (cloudData.branding && !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'settings', 'branding')) {
        dairyBranding.applyCloudBranding(cloudData.branding as any, uid);
      }

      // 8. Restore Unlimited Milk Management Module from Encrypted User Drive
      try {
        const milkMod = await import('./milkManagementStorage');
        await milkMod.pullMilkDataFromCloud(cloudData.milkManagement);
      } catch (milkErr) {
        console.warn('Milk module Drive pull notice:', milkErr);
      }

      // 8b. Hydrate private identity details (address / encrypted custom avatar) from Drive
      if (cloudData.privateProfile && this.activeUser?.uid === uid) {
        const hydrated = this.mergeIdentityIntoProfile(this.activeUser, cloudData.privateProfile as Partial<UserProfile>);
        this.saveIdentityRecord(hydrated);
        this.setActiveAccount(hydrated);
        this.rememberAccount(hydrated);
      }

      // 9. Merge Bank & Investment Cloud State (duplicate-free LWW)
      if (cloudData.bankInvestment && !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'bankInvestment', 'bank_investment')) {
        try {
          const { mergeRemoteBankDbForUid } = await import('../bankInvestment/db');
          mergeRemoteBankDbForUid(uid, cloudData.bankInvestment);
        } catch (bankErr) {
          console.warn('Bank module Drive merge notice:', bankErr);
        }
      }

      // 10. Merge Hamro Pasal Records (duplicate-free LWW & tombstones)
      const deletedPasalIds = deletedSetByModule.get('hamroPasal');
      if ((cloudData.pasalRecords && cloudData.pasalRecords.length > 0) || (deletedPasalIds && deletedPasalIds.size > 0)) {
        try {
          const { pasalStorage } = await import('../hamroPasal/storage/pasalStorage');
          const safeChanges = [
            ...(cloudData.pasalRecords || [])
              .filter((r) => !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'hamroPasal', r.data?.id || r.id))
              .map((r) => ({ type: 'modified' as const, id: r.id, data: r.data })),
            ...Array.from(deletedPasalIds || []).map((delId) => ({
              type: 'removed' as const,
              id: delId,
              data: null,
            })),
          ];
          if (safeChanges.length > 0) {
            pasalStorage.applyRemotePasalChangesForUid(uid, safeChanges);
          }
        } catch (pasalErr) {
          console.warn('Hamro Pasal Drive merge notice:', pasalErr);
        }
      }

      // 11. Merge Ram Naam & Radhe Jaap Counters & History (Strict per-UID isolation + tombstones)
      const deletedJaapIds = deletedSetByModule.get('ramNaamJaap') || new Set<string>();
      const mergeJaapStore = (keySuffix: string, remoteList: any[]) => {
        if (remoteList.length === 0 && deletedJaapIds.size === 0) return;
        const localRaw = localStorage.getItem(`${prefix}${keySuffix}`);
        const localList = localRaw ? JSON.parse(localRaw) : [];
        const mergedMap = new Map();
        if (Array.isArray(localList)) {
          localList.forEach((s: any) => {
            if (s?.id && (!s.ownerUid || s.ownerUid === uid)) mergedMap.set(s.id, s);
          });
        }
        remoteList.forEach((rs: any) => {
          if (!rs?.id || (rs.ownerUid && rs.ownerUid !== uid)) return;
          if (offlineRoomDb.hasUnsyncedLocalRecord(uid, 'ramNaamJaap', rs.id)) return;
          const existing = mergedMap.get(rs.id);
          if (!existing || (rs.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(rs.id, { ...rs, ownerUid: uid });
          }
        });
        deletedJaapIds.forEach((delId) => mergedMap.delete(delId));
        const sorted = Array.from(mergedMap.values()).sort(
          (a: any, b: any) => (b.startTime || 0) - (a.startTime || 0)
        );
        localStorage.setItem(`${prefix}${keySuffix}`, JSON.stringify(sorted));
      };

      mergeJaapStore('ram_naam_jaap_sessions_v1', cloudData.ramNaamJaapSessions?.sitaram || []);
      mergeJaapStore('radhe_radhe_jaap_sessions_v1', cloudData.ramNaamJaapSessions?.radhe_radhe || []);
      if (
        cloudData.ramNaamJaapSettings?.sitaram &&
        !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'ramNaamJaap', 'settings_sitaram')
      ) {
        localStorage.setItem(
          `${prefix}ram_naam_jaap_settings_v1`,
          JSON.stringify({
            dailyTarget: cloudData.ramNaamJaapSettings.sitaram.dailyTarget,
            updatedAt: cloudData.ramNaamJaapSettings.sitaram.updatedAt || Date.now(),
          })
        );
      }
      if (
        cloudData.ramNaamJaapSettings?.radhe_radhe &&
        !offlineRoomDb.hasUnsyncedLocalRecord(uid, 'ramNaamJaap', 'settings_radhe_radhe')
      ) {
        localStorage.setItem(
          `${prefix}radhe_radhe_jaap_settings_v1`,
          JSON.stringify({
            dailyTarget: cloudData.ramNaamJaapSettings.radhe_radhe.dailyTarget,
            updatedAt: cloudData.ramNaamJaapSettings.radhe_radhe.updatedAt || Date.now(),
          })
        );
      }

      // Flush any pending offline queue belonging to this UID
      await syncEngine.flushPendingQueue(uid);
    } catch (e) {
      console.warn('Sync from cloud error:', e);
    }
  }
}

export const authManager = new AuthManager();
