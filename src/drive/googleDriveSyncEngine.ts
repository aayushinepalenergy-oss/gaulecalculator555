/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * USER-OWNED GOOGLE DRIVE PRIVATE SYNC ENGINE (appDataFolder + Optional Visible Folder Export)
 *
 * Architecture Guarantees:
 * 1. Firebase is strictly excluded from private user records, attachments, backups, and encryption keys.
 * 2. Each Firebase UID binds strictly to the user's own Google Drive OAuth authorization.
 *    Account A's records can ONLY ever upload to Account A's Drive; Account B's records ONLY to Account B's Drive.
 * 3. OAuth access tokens are cached strictly in memory (never written to localStorage/sessionStorage)
 *    and cleared immediately on sign-out via onAuthStateChanged.
 * 4. Every private record, photo attachment, and backup is encrypted client-side (AES-256-GCM + SHA-256)
 *    using userDriveCrypto before hitting Google Drive.
 * 5. Zero private financial data, tokens, or keys are ever logged.
 */

import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import {
  auth,
  createDriveAuthProvider,
  DOCS_SCOPE,
  DRIVE_ACTIVITY_SCOPE,
  DRIVE_MINIMUM_SCOPE,
  DRIVE_VISIBLE_EXPORT_SCOPE,
} from '../firebase/config';
import {
  EncryptedDriveEnvelope,
  WrappedRecoveryKeyBundle,
  userDriveCrypto,
} from '../security/userDriveCrypto';
import { DrivePermissionState } from '../types';

export interface DriveUserBinding {
  firebaseUid: string;
  driveEmail: string;
  displayName: string;
  photoURL?: string;
  visibleExportEnabled?: boolean;
  hasCompletedInitialDriveConsent?: boolean;
  grantedScopes?: string[];
  drivePermissionState?: DrivePermissionState;
  connectedAt: number;
}

export interface DriveTokenSession {
  firebaseUid: string;
  driveEmail: string;
  accessToken: string;
  grantedScopes: string[];
  expiresAt: number;
}

export interface AuthorizeDriveOptions {
  forceAccountPicker?: boolean;
  includeVisibleExportScope?: boolean;
  includeDocsScope?: boolean;
  includeDriveActivityScope?: boolean;
  requestConsentPrompt?: boolean;
}

export interface PulledDriveRecord {
  fileId: string;
  module: string;
  recordId: string;
  action: 'set' | 'delete';
  deleted: boolean;
  version: number;
  payload: any;
  updatedAt: number;
  checksum: string;
}

export interface RemoteBackupSummary {
  backupSizeBytes: number;
  recordFileCount: number;
  snapshotBackupCount: number;
  hasWrappedRecoveryKey: boolean;
  latestModifiedTime: string | null;
}

export interface DriveSyncCheckpointMeta {
  lastPullAt: number;
  backupSizeBytes: number;
  lastCheckedAt: number;
}

export interface DriveFetchResponse {
  ok: boolean;
  status: number;
  json: () => Promise<any>;
  text: () => Promise<string>;
}

export type DriveFetchFn = (url: string, init?: RequestInit) => Promise<DriveFetchResponse>;

const BINDING_PREFIX = 'ghaule_drive_binding_v2_';
const VISIBLE_EXPORT_FOLDER_NAME = 'Gaule Calculator Backups';
const RETRYABLE_HTTP_CODES = new Set([408, 429, 500, 502, 503, 504]);

// Strictly in-memory OAuth access tokens keyed by Firebase UID (never in localStorage/sessionStorage)
const inMemoryDriveTokens = new Map<string, DriveTokenSession>();
const revokedOrExpiredState = new Map<string, 'revoked' | 'expired'>();
const driveFileIdCache = new Map<string, string>();

let customDriveFetch: DriveFetchFn | null = null;
let authListenerInitialized = false;

function ensureAuthSignOutCleanup() {
  if (authListenerInitialized) return;
  authListenerInitialized = true;
  try {
    onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        inMemoryDriveTokens.clear();
      } else {
        // Drop tokens belonging to any other UID
        Array.from(inMemoryDriveTokens.keys()).forEach((k) => {
          if (k !== fbUser.uid) {
            inMemoryDriveTokens.delete(k);
          }
        });
      }
    });
  } catch {
    // non-fatal in headless test environments
  }
}

async function callDriveApi(url: string, init?: RequestInit): Promise<DriveFetchResponse> {
  if (customDriveFetch) {
    return customDriveFetch(url, init);
  }
  const res = await fetch(url, init);
  return {
    ok: res.ok,
    status: res.status,
    json: () => res.json(),
    text: () => res.text(),
  };
}

function sanitizeNamePart(v: string): string {
  return String(v || 'item').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
}

function buildRecordFileName(uid: string, module: string, recordId: string): string {
  const uidTag = sanitizeNamePart(uid).slice(0, 12);
  return `ghaule_rec_${uidTag}_${sanitizeNamePart(module)}_${sanitizeNamePart(recordId)}.ghrec.enc`;
}

function buildAttachmentFileName(uid: string, module: string, recordId: string, field: string): string {
  const uidTag = sanitizeNamePart(uid).slice(0, 12);
  return `ghaule_att_${uidTag}_${sanitizeNamePart(module)}_${sanitizeNamePart(recordId)}_${sanitizeNamePart(field)}.ghatt.enc`;
}

function buildKeyWrapFileName(uid: string): string {
  return `ghaule_keywrap_${sanitizeNamePart(uid)}.ghkey.enc`;
}

export class GoogleDriveSyncEngine {
  private connectInFlight: Promise<{
    success: boolean;
    binding?: DriveUserBinding;
    error?: string;
  }> | null = null;
  private silentRefreshInFlight = new Map<string, Promise<boolean>>();
  private listeners: Set<() => void> = new Set();

  constructor() {
    ensureAuthSignOutCleanup();
  }

  public subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private notify() {
    this.listeners.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  }

  /**
   * Test hook for injecting deterministic Drive API mocks in multi-account/multi-device suites.
   */
  public setDriveTransportForTesting(fn: DriveFetchFn | null) {
    customDriveFetch = fn;
    driveFileIdCache.clear();
  }

  public getBinding(uid: string | null | undefined): DriveUserBinding | null {
    if (!uid || uid.startsWith('guest_')) return null;
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(`${BINDING_PREFIX}${uid}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DriveUserBinding;
      if (parsed && parsed.firebaseUid === uid && parsed.driveEmail) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  private saveBinding(binding: DriveUserBinding) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`${BINDING_PREFIX}${binding.firebaseUid}`, JSON.stringify(binding));
      }
    } catch {}
    this.notify();
  }

  public setVisibleExportEnabled(uid: string, enabled: boolean) {
    const existing = this.getBinding(uid);
    if (!existing) return;
    this.saveBinding({
      ...existing,
      visibleExportEnabled: enabled,
    });
  }

  public hasCompletedInitialConsent(uid: string | null | undefined): boolean {
    if (!uid || uid.startsWith('guest_')) return false;
    return Boolean(this.getBinding(uid)?.hasCompletedInitialDriveConsent);
  }

  public hasVisibleExportScope(uid: string | null | undefined): boolean {
    if (!uid || uid.startsWith('guest_')) return false;
    const memScopes = inMemoryDriveTokens.get(uid)?.grantedScopes;
    if (memScopes?.includes(DRIVE_VISIBLE_EXPORT_SCOPE)) return true;
    return Boolean(this.getBinding(uid)?.grantedScopes?.includes(DRIVE_VISIBLE_EXPORT_SCOPE));
  }

  public hasDocsScope(uid: string | null | undefined): boolean {
    if (!uid || uid.startsWith('guest_')) return false;
    const memScopes = inMemoryDriveTokens.get(uid)?.grantedScopes;
    if (memScopes?.includes(DOCS_SCOPE)) return true;
    return Boolean(this.getBinding(uid)?.grantedScopes?.includes(DOCS_SCOPE));
  }

  public hasDriveActivityScope(uid: string | null | undefined): boolean {
    if (!uid || uid.startsWith('guest_')) return false;
    const memScopes = inMemoryDriveTokens.get(uid)?.grantedScopes;
    if (memScopes?.includes(DRIVE_ACTIVITY_SCOPE)) return true;
    return Boolean(this.getBinding(uid)?.grantedScopes?.includes(DRIVE_ACTIVITY_SCOPE));
  }

  public getSyncCheckpointMeta(uid: string | null | undefined): DriveSyncCheckpointMeta {
    if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') {
      return { lastPullAt: 0, backupSizeBytes: 0, lastCheckedAt: 0 };
    }
    try {
      const raw = localStorage.getItem(`ghaule_drive_sync_meta_${uid}`);
      if (!raw) return { lastPullAt: 0, backupSizeBytes: 0, lastCheckedAt: 0 };
      const parsed = JSON.parse(raw);
      return {
        lastPullAt: Number(parsed?.lastPullAt || 0),
        backupSizeBytes: Number(parsed?.backupSizeBytes || 0),
        lastCheckedAt: Number(parsed?.lastCheckedAt || 0),
      };
    } catch {
      return { lastPullAt: 0, backupSizeBytes: 0, lastCheckedAt: 0 };
    }
  }

  public saveSyncCheckpointMeta(uid: string, patch: Partial<DriveSyncCheckpointMeta>): void {
    if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return;
    const prev = this.getSyncCheckpointMeta(uid);
    const next: DriveSyncCheckpointMeta = {
      lastPullAt: patch.lastPullAt !== undefined ? patch.lastPullAt : prev.lastPullAt,
      backupSizeBytes: patch.backupSizeBytes !== undefined ? patch.backupSizeBytes : prev.backupSizeBytes,
      lastCheckedAt: patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : prev.lastCheckedAt,
    };
    try {
      localStorage.setItem(`ghaule_drive_sync_meta_${uid}`, JSON.stringify(next));
    } catch {}
  }

  public getPermissionState(uid: string | null | undefined): DrivePermissionState {
    if (!uid || uid.startsWith('guest_')) return 'needs_consent';
    const override = revokedOrExpiredState.get(uid);
    if (override) return override;
    if (this.getValidInMemoryToken(uid)) return 'authorized';
    const binding = this.getBinding(uid);
    if (binding?.drivePermissionState === 'revoked' || binding?.drivePermissionState === 'expired') {
      return binding.drivePermissionState;
    }
    if (binding?.hasCompletedInitialDriveConsent) {
      return 'expired';
    }
    return 'needs_consent';
  }

  public markPermissionState(uid: string, state: 'revoked' | 'expired' | 'needs_consent') {
    if (!uid || uid.startsWith('guest_')) return;
    inMemoryDriveTokens.delete(uid);
    if (state === 'revoked' || state === 'expired') {
      revokedOrExpiredState.set(uid, state);
    } else {
      revokedOrExpiredState.delete(uid);
    }
    const existing = this.getBinding(uid);
    if (existing) {
      this.saveBinding({
        ...existing,
        drivePermissionState: state,
      });
    } else {
      this.notify();
    }
  }

  /**
   * Consumes OAuth credentials produced by Firebase Google Sign-In or Android Play Services
   * AuthorizationClient so Drive sync activates automatically from a single sign-in flow
   * without prompting the user twice.
   */
  public async consumeAuthResult(params: {
    firebaseUid: string;
    email?: string | null;
    displayName?: string | null;
    photoURL?: string | null;
    accessToken?: string | null;
    grantedScopes?: string[];
    permissionState?: DrivePermissionState;
    expiresInSeconds?: number;
  }): Promise<void> {
    const {
      firebaseUid,
      email,
      displayName,
      photoURL,
      accessToken,
      grantedScopes,
      permissionState,
      expiresInSeconds,
    } = params;
    if (!firebaseUid || firebaseUid.startsWith('guest_')) return;

    if (permissionState === 'revoked' || permissionState === 'expired') {
      this.markPermissionState(firebaseUid, permissionState);
      return;
    }

    const cleanEmail = (email || '').trim().toLowerCase();
    if (!accessToken || !cleanEmail) {
      this.notify();
      return;
    }

    const normalizedScopes =
      grantedScopes && grantedScopes.length > 0 ? Array.from(new Set(grantedScopes)) : [DRIVE_MINIMUM_SCOPE];

    await userDriveCrypto.ensureUserVaultKey(firebaseUid);

    this.setInMemoryTokenSession({
      firebaseUid,
      driveEmail: cleanEmail,
      displayName: displayName || cleanEmail.split('@')[0],
      photoURL: photoURL || undefined,
      accessToken,
      grantedScopes: normalizedScopes,
      expiresInSeconds,
    });
  }

  /**
   * Stores an authorized OAuth access token strictly in memory for `firebaseUid`,
   * enforcing strict Account A -> Account A Drive separation.
   */
  public setInMemoryTokenSession(params: {
    firebaseUid: string;
    driveEmail: string;
    displayName?: string;
    photoURL?: string;
    accessToken: string;
    grantedScopes?: string[];
    expiresInSeconds?: number;
  }) {
    const {
      firebaseUid,
      driveEmail,
      displayName,
      photoURL,
      accessToken,
      grantedScopes,
      expiresInSeconds = 3300,
    } = params;
    if (!firebaseUid || firebaseUid.startsWith('guest_') || !accessToken || !driveEmail) {
      throw new Error('Invalid Google Drive OAuth session parameters.');
    }

    const cleanEmail = driveEmail.trim().toLowerCase();
    const existingBinding = this.getBinding(firebaseUid);
    const mergedScopes = Array.from(
      new Set([...(existingBinding?.grantedScopes || []), ...(grantedScopes || [DRIVE_MINIMUM_SCOPE])])
    );

    revokedOrExpiredState.delete(firebaseUid);

    const expiresAt = Date.now() + expiresInSeconds * 1000;
    inMemoryDriveTokens.set(firebaseUid, {
      firebaseUid,
      driveEmail: cleanEmail,
      accessToken,
      grantedScopes: mergedScopes,
      expiresAt,
    });

    this.saveBinding({
      firebaseUid,
      driveEmail: cleanEmail,
      displayName: displayName || existingBinding?.displayName || cleanEmail.split('@')[0],
      photoURL: photoURL || existingBinding?.photoURL,
      visibleExportEnabled:
        existingBinding?.visibleExportEnabled ?? mergedScopes.includes(DRIVE_VISIBLE_EXPORT_SCOPE),
      hasCompletedInitialDriveConsent: true,
      grantedScopes: mergedScopes,
      drivePermissionState: 'authorized',
      connectedAt: existingBinding?.connectedAt || Date.now(),
    });

    // Forward per-UID Drive token to native Android APK WorkManager keystore vault if running inside WebView
    try {
      if (typeof window !== 'undefined' && (window as any).AndroidSync?.setDriveAuthSession) {
        (window as any).AndroidSync.setDriveAuthSession(firebaseUid, cleanEmail, accessToken, expiresAt);
      }
    } catch {}

    this.notify();
  }

  public getValidInMemoryToken(uid: string | null | undefined): string | null {
    if (!uid || uid.startsWith('guest_')) return null;
    const session = inMemoryDriveTokens.get(uid);
    if (!session) return null;
    if (session.firebaseUid !== uid) return null;
    if (Date.now() >= session.expiresAt) {
      inMemoryDriveTokens.delete(uid);
      revokedOrExpiredState.set(uid, 'expired');
      this.notify();
      return null;
    }

    // Strict account separation guard against cross-account token usage
    const binding = this.getBinding(uid);
    if (binding && binding.driveEmail.toLowerCase() !== session.driveEmail.toLowerCase()) {
      return null;
    }

    return session.accessToken;
  }

  public hasActiveDriveSession(uid: string | null | undefined): boolean {
    return Boolean(this.getValidInMemoryToken(uid));
  }

  /**
   * Silently refreshes an expired Google Drive OAuth access token via Play Services
   * AuthorizationClient inside the Android APK without displaying any consent dialog.
   */
  public async trySilentNativeDriveRefresh(uid: string | null | undefined): Promise<boolean> {
    if (!uid || uid.startsWith('guest_')) return false;
    if (this.getValidInMemoryToken(uid)) return true;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

    const androidAuth = typeof window !== 'undefined' ? (window as any).AndroidAuth : undefined;
    if (!androidAuth || typeof androidAuth.refreshDriveTokenSilently !== 'function') {
      return false;
    }

    const existing = this.silentRefreshInFlight.get(uid);
    if (existing) return existing;

    const task = (async () => {
      try {
        const res = await new Promise<{
          success: boolean;
          accessToken?: string;
          email?: string;
          scopes?: string[];
        }>((resolve) => {
          const timeout = setTimeout(() => {
            delete (window as any).onAndroidSilentDriveRefreshResult;
            resolve({ success: false });
          }, 12000);

          (window as any).onAndroidSilentDriveRefreshResult = (raw: any) => {
            clearTimeout(timeout);
            delete (window as any).onAndroidSilentDriveRefreshResult;
            try {
              const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
              resolve(parsed || { success: false });
            } catch {
              resolve({ success: false });
            }
          };

          try {
            androidAuth.refreshDriveTokenSilently(uid);
          } catch {
            clearTimeout(timeout);
            delete (window as any).onAndroidSilentDriveRefreshResult;
            resolve({ success: false });
          }
        });

        if (res.success && res.accessToken) {
          const bindingBefore = this.getBinding(uid);
          const email = res.email || auth.currentUser?.email || bindingBefore?.driveEmail || '';
          if (email) {
            await this.consumeAuthResult({
              firebaseUid: uid,
              email,
              displayName: auth.currentUser?.displayName || bindingBefore?.displayName || email.split('@')[0],
              photoURL: auth.currentUser?.photoURL || bindingBefore?.photoURL,
              accessToken: res.accessToken,
              grantedScopes: Array.isArray(res.scopes) && res.scopes.length > 0 ? res.scopes : undefined,
            });
            return true;
          }
        }
        return false;
      } finally {
        this.silentRefreshInFlight.delete(uid);
      }
    })();

    this.silentRefreshInFlight.set(uid, task);
    return task;
  }

  public clearTokenSession(uid?: string) {
    if (uid) {
      inMemoryDriveTokens.delete(uid);
      try {
        if (typeof (window as any)?.AndroidSync?.clearDriveAuthSession === 'function') {
          (window as any).AndroidSync.clearDriveAuthSession(uid);
        }
      } catch {}
    } else {
      inMemoryDriveTokens.clear();
      revokedOrExpiredState.clear();
    }
    this.notify();
  }

  public disconnectDriveAccount(uid: string) {
    this.clearTokenSession(uid);
    revokedOrExpiredState.delete(uid);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${BINDING_PREFIX}${uid}`);
      }
    } catch {}
    this.notify();
  }

  private async handleHttpAuthFailure(uid: string, res: DriveFetchResponse, context: string): Promise<never> {
    let bodyText = '';
    try {
      bodyText = await res.text();
    } catch {}

    const lower = bodyText.toLowerCase();
    if (
      res.status === 401 ||
      lower.includes('invalid_token') ||
      lower.includes('invalid credentials') ||
      lower.includes('unauthenticated')
    ) {
      this.markPermissionState(uid, 'expired');
      throw new Error(
        `DRIVE_TOKEN_EXPIRED: Google Drive token expired during ${context}. Cloud sync paused safely with local records retained.`
      );
    }

    if (
      res.status === 403 &&
      (lower.includes('insufficient') ||
        lower.includes('permission') ||
        lower.includes('invalid_grant') ||
        lower.includes('accessnotconfigured') ||
        lower.includes('revoked') ||
        lower.includes('scope') ||
        !lower)
    ) {
      this.markPermissionState(uid, 'revoked');
      throw new Error(
        `DRIVE_AUTH_REVOKED: Google Drive permission was revoked or denied during ${context}. Cloud sync paused safely.`
      );
    }

    const retryHint = RETRYABLE_HTTP_CODES.has(res.status) ? 'retryable' : 'http';
    throw new Error(`Google Drive ${context} failed (${res.status} ${retryHint})`);
  }

  /**
   * Requests Google Drive authorization explicitly initiated by a user tap.
   * Defaults to minimum required `drive.appdata` scope; adds `drive.file` only when
   * `includeVisibleExportScope` is requested.
   * Uses native Android Play Services AuthorizationClient when running inside APK WebView.
   */
  public async authorizeUserDrive(
    expectedFirebaseUid?: string | null,
    forceAccountPickerOrOptions: boolean | AuthorizeDriveOptions = true
  ): Promise<{ success: boolean; binding?: DriveUserBinding; error?: string }> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        success: false,
        error: 'No internet connection. Your records are safely saved and will sync automatically with your Google Account when internet is available.',
      };
    }

    const opts: AuthorizeDriveOptions =
      typeof forceAccountPickerOrOptions === 'boolean'
        ? { forceAccountPicker: forceAccountPickerOrOptions }
        : forceAccountPickerOrOptions;

    const includeVisibleExportScope = Boolean(opts.includeVisibleExportScope);
    const includeDocsScope = Boolean(opts.includeDocsScope);
    const includeDriveActivityScope = Boolean(opts.includeDriveActivityScope);
    const forceAccountPicker = Boolean(opts.forceAccountPicker);
    const requestConsentPrompt = Boolean(opts.requestConsentPrompt);

    if (this.connectInFlight) return this.connectInFlight;

    const run = async (): Promise<{ success: boolean; binding?: DriveUserBinding; error?: string }> => {
      try {
        // Native Android Play Services AuthorizationClient path (supports Drive appDataFolder,
        // drive.file export, Google Docs, Drive Activity, and one-tap reconnect without broken WebView popups)
        const targetUid = expectedFirebaseUid || auth.currentUser?.uid || null;
        const androidAuth = typeof window !== 'undefined' ? (window as any).AndroidAuth : undefined;
        const canNativeMultiScope = typeof androidAuth?.requestDriveAuthorizationWithScopes === 'function';
        const canNativeBasic = typeof androidAuth?.requestDriveAuthorization === 'function';

        if (
          targetUid &&
          !targetUid.startsWith('guest_') &&
          (canNativeMultiScope || (canNativeBasic && !includeDocsScope && !includeDriveActivityScope))
        ) {
          const requestedScopes = [DRIVE_MINIMUM_SCOPE];
          if (includeVisibleExportScope) requestedScopes.push(DRIVE_VISIBLE_EXPORT_SCOPE);
          if (includeDocsScope) requestedScopes.push(DOCS_SCOPE);
          if (includeDriveActivityScope) requestedScopes.push(DRIVE_ACTIVITY_SCOPE);

          const nativeRes = await new Promise<{
            success: boolean;
            accessToken?: string;
            email?: string;
            scopes?: string[];
            error?: string;
            revoked?: boolean;
          }>((resolve) => {
            const timeout = setTimeout(() => {
              delete (window as any).onAndroidDriveAuthorizationResult;
              resolve({ success: false, error: 'Google Drive authorization timed out.' });
            }, 45000);

            (window as any).onAndroidDriveAuthorizationResult = (raw: any) => {
              clearTimeout(timeout);
              delete (window as any).onAndroidDriveAuthorizationResult;
              try {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                resolve(parsed || { success: false, error: 'Empty authorization response.' });
              } catch {
                resolve({ success: false, error: 'Malformed Android authorization response.' });
              }
            };

            try {
              if (canNativeMultiScope) {
                androidAuth.requestDriveAuthorizationWithScopes(targetUid, requestedScopes.join(','));
              } else {
                androidAuth.requestDriveAuthorization(targetUid, includeVisibleExportScope);
              }
            } catch (e: any) {
              clearTimeout(timeout);
              delete (window as any).onAndroidDriveAuthorizationResult;
              resolve({ success: false, error: e?.message || 'Android Drive authorization error.' });
            }
          });

          if (nativeRes.success && nativeRes.accessToken) {
            const bindingBefore = this.getBinding(targetUid);
            const email = nativeRes.email || auth.currentUser?.email || bindingBefore?.driveEmail || '';
            const scopes =
              Array.isArray(nativeRes.scopes) && nativeRes.scopes.length > 0
                ? nativeRes.scopes
                : requestedScopes;

            await this.consumeAuthResult({
              firebaseUid: targetUid,
              email,
              displayName: auth.currentUser?.displayName || bindingBefore?.displayName || email.split('@')[0],
              photoURL: auth.currentUser?.photoURL || bindingBefore?.photoURL,
              accessToken: nativeRes.accessToken,
              grantedScopes: scopes,
            });
            return { success: true, binding: this.getBinding(targetUid)! };
          }
          if (nativeRes.revoked) {
            this.markPermissionState(targetUid, 'revoked');
          }
          return {
            success: false,
            error: nativeRes.error || 'Google Drive permission is required to sync.',
          };
        }

        const provider = createDriveAuthProvider({
          includeAppData: true,
          includeVisibleExport: includeVisibleExportScope,
          includeDocs: includeDocsScope,
          includeDriveActivity: includeDriveActivityScope,
          prompt: forceAccountPicker
            ? 'select_account'
            : requestConsentPrompt
            ? 'consent'
            : false,
        });

        const result = await signInWithPopup(auth, provider);
        const cred = GoogleAuthProvider.credentialFromResult(result);
        const accessToken = cred?.accessToken;
        if (!accessToken) {
          throw new Error('Google Drive authorization token was not granted. Please allow Google Drive permissions.');
        }

        const signedUid = result.user.uid;
        if (expectedFirebaseUid && !expectedFirebaseUid.startsWith('guest_') && signedUid !== expectedFirebaseUid) {
          throw new Error(
            'Selected Google account does not match your signed-in app account. Please select the same Google account or switch account first.'
          );
        }

        const driveEmail = result.user.email || '';
        if (!driveEmail) {
          throw new Error('Google Drive account email could not be verified.');
        }

        const rawScopeStr = String((result as any)?._tokenResponse?.scope || '');
        const fallbackScopes = [DRIVE_MINIMUM_SCOPE];
        if (includeVisibleExportScope) fallbackScopes.push(DRIVE_VISIBLE_EXPORT_SCOPE);
        if (includeDocsScope) fallbackScopes.push(DOCS_SCOPE);
        if (includeDriveActivityScope) fallbackScopes.push(DRIVE_ACTIVITY_SCOPE);

        const parsedScopes = rawScopeStr
          ? rawScopeStr.split(/\s+/).filter(Boolean)
          : fallbackScopes;

        await this.consumeAuthResult({
          firebaseUid: signedUid,
          email: driveEmail,
          displayName: result.user.displayName || driveEmail.split('@')[0],
          photoURL: result.user.photoURL || undefined,
          accessToken,
          grantedScopes: parsedScopes,
        });

        const binding = this.getBinding(signedUid)!;
        return { success: true, binding };
      } catch (err: any) {
        const code = String(err?.code || '');
        let msg = err?.message || 'Google Drive authorization failed.';
        const lower = msg.toLowerCase();
        if (code === 'auth/cancelled-popup-request') {
          msg = 'Previous Google sign-in popup was cancelled. Please tap once and complete sign-in.';
        } else if (code === 'auth/popup-closed-by-user') {
          msg = 'Google account selection was closed before finishing.';
        } else if (code === 'auth/popup-blocked') {
          msg = 'Popup was blocked. Allow popups for this site and retry.';
        } else if (
          lower.includes('access_denied') ||
          lower.includes('403') ||
          lower.includes('verification process') ||
          lower.includes('currently being tested') ||
          lower.includes('app_not_verified')
        ) {
          msg =
            'Google OAuth access denied (403): Google Cloud OAuth Consent Screen is in Testing mode or Drive scope awaits verification. Add this Gmail under Test Users or Publish App at console.cloud.google.com/apis/credentials/consent?project=gen-lang-client-0255150793.';
        }
        return { success: false, error: msg };
      } finally {
        this.connectInFlight = null;
      }
    };

    this.connectInFlight = run();
    return this.connectInFlight;
  }

  private assertAuthorizedForUid(uid: string): { token: string; binding: DriveUserBinding } {
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Guest mode records stay strictly local and do not upload to Google Drive.');
    }
    if (!customDriveFetch && auth.currentUser && auth.currentUser.uid !== uid) {
      throw new Error('UID isolation blocked cross-account Google Drive operation.');
    }

    const token = this.getValidInMemoryToken(uid);
    const binding = this.getBinding(uid);
    if (!token || !binding) {
      throw new Error('DRIVE_AUTH_REQUIRED: Authorize your Google Drive account to continue syncing.');
    }

    if (binding.firebaseUid !== uid) {
      throw new Error('UID ownership mismatch on Google Drive binding.');
    }

    return { token, binding };
  }

  private async findFileInAppData(uid: string, token: string, fileName: string): Promise<string | null> {
    const cacheKey = `appData:${fileName}:${token.slice(-10)}`;
    const cached = driveFileIdCache.get(cacheKey);
    if (cached) return cached;

    const q = encodeURIComponent(`name = '${fileName.replace(/'/g, "\\'")}' and 'appDataFolder' in parents and trashed = false`);
    const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name)&pageSize=1`;
    const res = await callDriveApi(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.status === 401 || res.status === 403) {
      await this.handleHttpAuthFailure(uid, res, 'lookup');
    }
    if (!res.ok) {
      throw new Error(`Drive lookup failed (${res.status})`);
    }
    const json = await res.json();
    const id = json?.files?.[0]?.id || null;
    if (id) driveFileIdCache.set(cacheKey, id);
    return id;
  }

  private async upsertAppDataMultipartFile(params: {
    uid: string;
    token: string;
    fileName: string;
    content: string;
    mimeType?: string;
    appProperties: Record<string, string>;
    description: string;
  }): Promise<string> {
    const { uid, token, fileName, content, mimeType = 'application/json', appProperties, description } = params;
    const existingId = await this.findFileInAppData(uid, token, fileName);

    const boundary = `-------gaule_drive_${Math.random().toString(36).slice(2, 10)}`;
    const metadata: Record<string, any> = {
      name: fileName,
      mimeType,
      description,
      appProperties,
    };
    if (!existingId) {
      metadata.parents = ['appDataFolder'];
    }

    const body =
      `\r\n--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n--${boundary}\r\n` +
      `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
      `${content}\r\n--${boundary}--`;

    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;

    const res = await callDriveApi(url, {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });

    if (res.status === 401 || res.status === 403) {
      await this.handleHttpAuthFailure(uid, res, 'upload');
    }
    if (!res.ok) {
      const retryHint = RETRYABLE_HTTP_CODES.has(res.status) ? 'retryable' : 'http';
      throw new Error(`Google Drive upload failed (${res.status} ${retryHint})`);
    }

    const uploaded = await res.json();
    const fileId = uploaded?.id || existingId;
    if (!fileId) {
      throw new Error('Google Drive did not confirm saved file ID.');
    }
    driveFileIdCache.set(`appData:${fileName}:${token.slice(-10)}`, fileId);
    return fileId;
  }

  /**
   * Encrypts any data:image/... attachments and uploads them to the user's Drive appDataFolder
   * instead of Firebase Storage. Replaces raw base64 with `gdrive-enc://appData/<fileId>`.
   */
  private async resolveEncryptedAttachmentsForDrive(
    uid: string,
    token: string,
    module: string,
    recordId: string,
    payload: any
  ): Promise<any> {
    if (!payload || typeof payload !== 'object') return payload;
    const cloned: any = Array.isArray(payload) ? [...payload] : { ...payload };
    const candidateFields = ['photoURL', 'photoUrl', 'logoUrl', 'billPhoto', 'customerPhoto', 'avatarUrl', 'attachmentDataUri'];

    const uploadSingleAttachment = async (fieldTag: string, dataUri: string): Promise<string> => {
      const encryptedAtt = await userDriveCrypto.encryptJson(uid, {
        ownerUid: uid,
        module,
        recordId,
        field: fieldTag,
        dataUri,
      });
      const fileName = buildAttachmentFileName(uid, module, recordId, fieldTag);
      const fileId = await this.upsertAppDataMultipartFile({
        uid,
        token,
        fileName,
        content: JSON.stringify(encryptedAtt),
        appProperties: {
          schema: 'gaule_att_enc_v2',
          ownerUid: uid,
          module: String(module).slice(0, 48),
          recordId: String(recordId).slice(0, 64),
          checksum: encryptedAtt.checksum.slice(0, 32),
        },
        description: `Encrypted attachment for ${module}/${recordId}`,
      });
      return `gdrive-enc://appData/${fileId}`;
    };

    for (const field of candidateFields) {
      const val = cloned[field];
      if (typeof val === 'string' && val.startsWith('data:image/')) {
        try {
          cloned[field] = await uploadSingleAttachment(field, val);
        } catch {
          // Non-fatal fallback: keep inline inside the outer encrypted record envelope
        }
      }
    }

    if (Array.isArray(cloned.payments)) {
      cloned.payments = await Promise.all(
        cloned.payments.map(async (p: any, idx: number) => {
          if (p && typeof p.billPhoto === 'string' && p.billPhoto.startsWith('data:image/')) {
            try {
              const refUri = await uploadSingleAttachment(`pay_${p.id || idx}_billPhoto`, p.billPhoto);
              return { ...p, billPhoto: refUri };
            } catch {
              return p;
            }
          }
          return p;
        })
      );
    }

    return cloned;
  }

  /**
   * Resolves encrypted `gdrive-enc://appData/<fileId>` references back to local data URIs on pull/restore.
   */
  public async hydrateEncryptedAttachmentsFromDrive(uid: string, payload: any): Promise<any> {
    if (!payload || typeof payload !== 'object') return payload;
    const token = this.getValidInMemoryToken(uid);
    if (!token) return payload;

    const cloned: any = Array.isArray(payload) ? [...payload] : { ...payload };
    const candidateFields = ['photoURL', 'photoUrl', 'logoUrl', 'billPhoto', 'customerPhoto', 'avatarUrl', 'attachmentDataUri'];

    const downloadAttachment = async (uri: string): Promise<string | null> => {
      if (!uri.startsWith('gdrive-enc://appData/')) return null;
      const fileId = uri.replace('gdrive-enc://appData/', '').trim();
      if (!fileId) return null;
      try {
        const res = await callDriveApi(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        const env = (await res.json()) as EncryptedDriveEnvelope;
        const decrypted = await userDriveCrypto.decryptJson<{ ownerUid: string; dataUri?: string; dataUrl?: string }>(uid, env);
        if (decrypted.ownerUid !== uid) return null;
        return decrypted.dataUri || decrypted.dataUrl || null;
      } catch {
        return null;
      }
    };

    for (const field of candidateFields) {
      const val = cloned[field];
      if (typeof val === 'string' && val.startsWith('gdrive-enc://appData/')) {
        const restored = await downloadAttachment(val);
        if (restored) cloned[field] = restored;
      }
    }

    if (Array.isArray(cloned.payments)) {
      cloned.payments = await Promise.all(
        cloned.payments.map(async (p: any) => {
          if (p && typeof p.billPhoto === 'string' && p.billPhoto.startsWith('gdrive-enc://appData/')) {
            const restored = await downloadAttachment(p.billPhoto);
            return restored ? { ...p, billPhoto: restored } : p;
          }
          return p;
        })
      );
    }

    return cloned;
  }

  /**
   * Encrypts and uploads a single private module record (or encrypted delete tombstone)
   * to the authenticated user's Drive appDataFolder.
   */
  public async uploadEncryptedRecord(
    uid: string,
    params: {
      module: string;
      recordId: string;
      action: 'set' | 'delete';
      payload: any;
      updatedAt: number;
      version?: number;
    }
  ): Promise<{ fileId: string; checksum: string; uploadedAt: number }> {
    const { token } = this.assertAuthorizedForUid(uid);
    const { module, recordId, action, payload, updatedAt, version = 1 } = params;

    await userDriveCrypto.ensureUserVaultKey(uid);
    const fileName = buildRecordFileName(uid, module, recordId);

    if (action === 'delete') {
      const tombstoneEnvelope = await userDriveCrypto.encryptJson(uid, {
        module,
        recordId,
        ownerUid: uid,
        action: 'delete',
        deleted: true,
        version,
        updatedAt,
        data: { id: recordId, ownerUid: uid, deleted: true, _version: version },
      });

      const fileId = await this.upsertAppDataMultipartFile({
        uid,
        token,
        fileName,
        content: JSON.stringify(tombstoneEnvelope),
        appProperties: {
          schema: 'gaule_enc_v2',
          ownerUid: uid,
          module: String(module).slice(0, 48),
          recordId: String(recordId).slice(0, 64),
          deleted: 'true',
          version: String(version),
          updatedAt: String(updatedAt || Date.now()),
          checksum: tombstoneEnvelope.checksum.slice(0, 32),
        },
        description: `Encrypted tombstone for deleted ${module} record`,
      });

      return { fileId, checksum: tombstoneEnvelope.checksum, uploadedAt: Date.now() };
    }

    const basePayload =
      payload && typeof payload === 'object'
        ? { ...payload, ownerUid: uid, _version: version, _syncedAt: Date.now() }
        : { value: payload, ownerUid: uid, _version: version, _syncedAt: Date.now() };

    const withAttachments = await this.resolveEncryptedAttachmentsForDrive(
      uid,
      token,
      module,
      recordId,
      basePayload
    );

    const recordEnvelope = await userDriveCrypto.encryptJson(uid, {
      module,
      recordId,
      ownerUid: uid,
      action: 'set',
      deleted: false,
      version,
      updatedAt,
      data: withAttachments,
    });

    const fileId = await this.upsertAppDataMultipartFile({
      uid,
      token,
      fileName,
      content: JSON.stringify(recordEnvelope),
      appProperties: {
        schema: 'gaule_enc_v2',
        ownerUid: uid,
        module: String(module).slice(0, 48),
        recordId: String(recordId).slice(0, 64),
        deleted: 'false',
        version: String(version),
        updatedAt: String(updatedAt || Date.now()),
        checksum: recordEnvelope.checksum.slice(0, 32),
      },
      description: `Encrypted ${module} record`,
    });

    return {
      fileId,
      checksum: recordEnvelope.checksum,
      uploadedAt: Date.now(),
    };
  }

  /**
   * Lists & decrypts private records (supports pagination via nextPageToken and incremental modifiedAfterMs)
   * from the active user's Drive appDataFolder. Strictly verifies ownerUid and SHA-256 checksum.
   */
  public async pullEncryptedRecords(
    uid: string,
    options?: { modifiedAfterMs?: number; fullResync?: boolean }
  ): Promise<PulledDriveRecord[]> {
    const { token } = this.assertAuthorizedForUid(uid);

    const clauses = [
      `appProperties has { key='schema' and value='gaule_enc_v2' }`,
      `appProperties has { key='ownerUid' and value='${uid.replace(/'/g, "\\'")}' }`,
      `trashed = false`,
    ];
    if (!options?.fullResync && options?.modifiedAfterMs && options.modifiedAfterMs > 0) {
      const iso = new Date(Math.max(0, options.modifiedAfterMs - 2000)).toISOString();
      clauses.push(`modifiedTime > '${iso}'`);
    }

    const query = encodeURIComponent(clauses.join(' and '));
    const files: any[] = [];
    let pageToken: string | undefined;

    do {
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const listUrl = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${query}&fields=nextPageToken,files(id,name,size,modifiedTime,appProperties)&pageSize=200${pageParam}`;

      const listRes = await callDriveApi(listUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (listRes.status === 401 || listRes.status === 403) {
        await this.handleHttpAuthFailure(uid, listRes, 'pull');
      }
      if (!listRes.ok) {
        throw new Error(`Google Drive sync pull failed (${listRes.status})`);
      }

      const listData = await listRes.json();
      if (Array.isArray(listData?.files)) {
        files.push(...listData.files);
      }
      pageToken = listData?.nextPageToken || undefined;
    } while (pageToken);

    const results: PulledDriveRecord[] = [];
    let observedBytes = 0;

    for (const file of files) {
      observedBytes += Number(file?.size || 0);
      const props = file?.appProperties || {};
      if (props.ownerUid && props.ownerUid !== uid) continue;

      try {
        const dlRes = await callDriveApi(
          `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!dlRes.ok) continue;

        const envelope = (await dlRes.json()) as EncryptedDriveEnvelope;
        if (envelope.ownerUid && envelope.ownerUid !== uid) continue;

        const inner = await userDriveCrypto.decryptJson<{
          module: string;
          recordId: string;
          ownerUid: string;
          action?: 'set' | 'delete';
          deleted?: boolean;
          version?: number;
          updatedAt: number;
          data?: any;
          payload?: any;
        }>(uid, envelope);

        if (inner.ownerUid !== uid) continue;

        const rawInnerData = inner.data ?? inner.payload ?? { id: inner.recordId || props.recordId };
        const isDeleted =
          inner.action === 'delete' ||
          inner.deleted === true ||
          props.deleted === 'true' ||
          rawInnerData?.deleted === true;

        const hydratedPayload = isDeleted
          ? rawInnerData
          : await this.hydrateEncryptedAttachmentsFromDrive(uid, rawInnerData);

        results.push({
          fileId: file.id,
          module: inner.module || props.module,
          recordId: inner.recordId || props.recordId,
          action: isDeleted ? 'delete' : 'set',
          deleted: isDeleted,
          version: Number(inner.version || props.version || rawInnerData?._version || 1),
          payload: hydratedPayload,
          updatedAt: Number(inner.updatedAt || props.updatedAt || Date.now()),
          checksum: envelope.checksum,
        });
      } catch {
        // Skip undecryptable/locked file cleanly until user unlocks their Recovery Passphrase/Key
      }
    }

    const prevMeta = this.getSyncCheckpointMeta(uid);
    this.saveSyncCheckpointMeta(uid, {
      lastPullAt: Date.now(),
      backupSizeBytes: options?.fullResync ? observedBytes : Math.max(prevMeta.backupSizeBytes, observedBytes),
      lastCheckedAt: Date.now(),
    });

    return results;
  }

  /**
   * Lists paginated Drive appDataFolder metadata belonging strictly to `uid`
   * to compute remote backup size and verify whether remote backups/recovery keys exist.
   */
  public async inspectRemoteBackupSummary(uid: string): Promise<RemoteBackupSummary> {
    const { token } = this.assertAuthorizedForUid(uid);
    const query = encodeURIComponent(
      `appProperties has { key='ownerUid' and value='${uid.replace(/'/g, "\\'")}' } and trashed = false`
    );

    let pageToken: string | undefined;
    let backupSizeBytes = 0;
    let recordFileCount = 0;
    let snapshotBackupCount = 0;
    let hasWrappedRecoveryKey = false;
    let latestModifiedTime: string | null = null;

    do {
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const url = `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${query}&fields=nextPageToken,files(id,name,size,modifiedTime,appProperties)&pageSize=200${pageParam}`;
      const res = await callDriveApi(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        await this.handleHttpAuthFailure(uid, res, 'inspect-backups');
      }
      if (!res.ok) {
        throw new Error(`Failed to inspect Drive backups (${res.status})`);
      }

      const json = await res.json();
      const files: any[] = json?.files || [];
      for (const f of files) {
        const props = f?.appProperties || {};
        if (props.ownerUid && props.ownerUid !== uid) continue;
        backupSizeBytes += Number(f?.size || 0);
        if (f.modifiedTime && (!latestModifiedTime || f.modifiedTime > latestModifiedTime)) {
          latestModifiedTime = f.modifiedTime;
        }
        if (props.schema === 'gaule_enc_v2' || f.name?.startsWith('ghaule_rec_')) {
          recordFileCount += 1;
        } else if (props.schema === 'gaule_backup_v2' || f.name?.startsWith('ghaule_backup_')) {
          snapshotBackupCount += 1;
        } else if (props.schema === 'gaule_keywrap_v2' || f.name?.startsWith('ghaule_keywrap_')) {
          hasWrappedRecoveryKey = true;
        }
      }
      pageToken = json?.nextPageToken || undefined;
    } while (pageToken);

    this.saveSyncCheckpointMeta(uid, {
      backupSizeBytes,
      lastCheckedAt: Date.now(),
    });

    return {
      backupSizeBytes,
      recordFileCount,
      snapshotBackupCount,
      hasWrappedRecoveryKey,
      latestModifiedTime,
    };
  }

  /**
   * Stores user's PBKDF2-wrapped DEK bundle (encrypted with user's Recovery Passphrase) inside Drive appDataFolder.
   * Never stored in Firebase.
   */
  public async uploadWrappedRecoveryBundle(uid: string, bundle: WrappedRecoveryKeyBundle): Promise<string> {
    const { token } = this.assertAuthorizedForUid(uid);
    return this.upsertAppDataMultipartFile({
      uid,
      token,
      fileName: buildKeyWrapFileName(uid),
      content: JSON.stringify(bundle),
      appProperties: {
        schema: 'gaule_keywrap_v2',
        ownerUid: uid,
        keyFingerprint: bundle.keyFingerprint,
      },
      description: 'User-controlled PBKDF2 wrapped encryption key bundle',
    });
  }

  public async fetchWrappedRecoveryBundle(uid: string): Promise<WrappedRecoveryKeyBundle | null> {
    const { token } = this.assertAuthorizedForUid(uid);
    const fileId = await this.findFileInAppData(uid, token, buildKeyWrapFileName(uid));
    if (!fileId) return null;
    const res = await callDriveApi(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 401 || res.status === 403) {
      await this.handleHttpAuthFailure(uid, res, 'recovery-bundle');
    }
    if (!res.ok) return null;
    const bundle = (await res.json()) as WrappedRecoveryKeyBundle;
    return bundle?.ownerUid === uid ? bundle : null;
  }

  /**
   * Optional Visible-Folder Export (uses incremental `drive.file` scope).
   * Creates `Gaule Calculator Backups` folder in user's My Drive and uploads an AES-256-GCM encrypted backup file.
   */
  public async exportEncryptedSnapshotToVisibleFolder(
    uid: string,
    snapshotData: Record<string, unknown>,
    fileLabel?: string
  ): Promise<{ fileId: string; folderId: string; fileName: string; checksum: string }> {
    const { token, binding } = this.assertAuthorizedForUid(uid);

    // 1. Find or create visible export folder created by this app (`drive.file` scope)
    const folderQuery = encodeURIComponent(
      `name = '${VISIBLE_EXPORT_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const folderSearch = await callDriveApi(
      `https://www.googleapis.com/drive/v3/files?q=${folderQuery}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (folderSearch.status === 401 || folderSearch.status === 403) {
      await this.handleHttpAuthFailure(uid, folderSearch, 'visible-folder-search');
    }
    if (!folderSearch.ok) {
      throw new Error(`Failed to inspect Drive export folder (${folderSearch.status})`);
    }
    const folderJson = await folderSearch.json();
    let folderId: string | undefined = folderJson?.files?.[0]?.id;

    if (!folderId) {
      const createFolderRes = await callDriveApi('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: VISIBLE_EXPORT_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
          description: 'Encrypted private exports created by Gaule Calculator',
        }),
      });
      if (createFolderRes.status === 401 || createFolderRes.status === 403) {
        await this.handleHttpAuthFailure(uid, createFolderRes, 'visible-folder-create');
      }
      if (!createFolderRes.ok) {
        throw new Error(`Failed to create visible Google Drive backup folder (${createFolderRes.status})`);
      }
      const createdFolder = await createFolderRes.json();
      folderId = createdFolder.id;
    }

    if (!folderId) {
      throw new Error('Could not resolve visible Google Drive export folder ID.');
    }

    // 2. Encrypt entire export bundle with AES-256-GCM before uploading
    const envelope = await userDriveCrypto.encryptJson(uid, {
      exportedAt: new Date().toISOString(),
      ownerUid: uid,
      driveEmail: binding.driveEmail,
      payload: snapshotData,
    });

    const safeTag = fileLabel ? sanitizeNamePart(fileLabel) : String(Date.now());
    const fileName = `gaule_encrypted_export_${safeTag}.ghbak`;
    const boundary = `-------gaule_vis_export_${Math.random().toString(36).slice(2, 10)}`;

    const metadata = {
      name: fileName,
      parents: [folderId],
      mimeType: 'application/json',
      description: 'AES-256-GCM encrypted Gaule Calculator private backup export',
      appProperties: {
        schema: 'gaule_export_enc_v2',
        ownerUid: uid,
        checksum: envelope.checksum.slice(0, 32),
      },
    };

    const body =
      `\r\n--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(envelope)}\r\n--${boundary}--`;

    const uploadRes = await callDriveApi(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );

    if (uploadRes.status === 401 || uploadRes.status === 403) {
      await this.handleHttpAuthFailure(uid, uploadRes, 'visible-folder-upload');
    }
    if (!uploadRes.ok) {
      throw new Error(`Visible folder export failed (${uploadRes.status})`);
    }
    const uploaded = await uploadRes.json();

    return {
      fileId: uploaded.id,
      folderId,
      fileName,
      checksum: envelope.checksum,
    };
  }
}

export const googleDriveSyncEngine = new GoogleDriveSyncEngine();
