import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  browserLocalPersistence,
  setPersistence,
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentSingleTabManager,
  memoryLocalCache,
  doc,
  getDocFromServer,
  enableNetwork,
  disableNetwork,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';

import firebaseAppletConfig from '../../firebase-applet-config.json';
import {
  FirestoreAvailabilityInfo,
  isDatabaseNotFoundError,
} from './databaseStatus';

export const firebaseConfig = firebaseAppletConfig;

// Initialize or retrieve Firebase App instance
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// App Check is disabled in 100% offline runtime so firebase/app-check is not eagerly loaded on boot
export function isWebAppCheckInitialized(): boolean {
  return false;
}

// Initialize Auth with local browser persistence so signed-in sessions survive reloads
export const auth = getAuth(app);
try {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname !== 'appassets.androidplatform.net'
  ) {
    setPersistence(auth, browserLocalPersistence).catch((err) => {
      console.warn('Firebase auth persistence setup notice:', err);
    });
  }
} catch (e) {
  console.warn('Auth persistence init:', e);
}

// Initialize Firestore safely (zero IndexedDB startup overhead in 100% offline runtime)
function getValidatedClientDatabaseId(): string | undefined {
  const raw = String((firebaseConfig as any).firestoreDatabaseId || '').trim();
  if (!raw || raw === '(default)' || raw.includes('://') || raw.includes('/') || raw.includes(':')) {
    return undefined;
  }
  return /^[a-z][a-z0-9-]{2,61}[a-z0-9]$/.test(raw) ? raw : undefined;
}

function getSafeFirestoreInstance() {
  const dbId = getValidatedClientDatabaseId();
  if (typeof window === 'undefined') {
    try {
      return dbId
        ? initializeFirestore(app, { ignoreUndefinedProperties: true }, dbId)
        : initializeFirestore(app, { ignoreUndefinedProperties: true });
    } catch {
      return dbId ? getFirestore(app, dbId) : getFirestore(app);
    }
  }

  let isInIframe = false;
  try {
    isInIframe = window.self !== window.top;
  } catch {
    isInIframe = true;
  }

  const allowPersistentCache =
    !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
    window.location.hostname !== 'appassets.androidplatform.net';

  if (allowPersistentCache && !isInIframe && typeof indexedDB !== 'undefined') {
    try {
      return dbId
        ? initializeFirestore(
            app,
            {
              ignoreUndefinedProperties: true,
              localCache: persistentLocalCache({
                tabManager: persistentSingleTabManager({ forceOwnership: true }),
              }),
            },
            dbId
          )
        : initializeFirestore(app, {
            ignoreUndefinedProperties: true,
            localCache: persistentLocalCache({
              tabManager: persistentSingleTabManager({ forceOwnership: true }),
            }),
          });
    } catch {
      // Fallback to memoryLocalCache if already initialized or IndexedDB restricted
    }
  }

  try {
    return dbId
      ? initializeFirestore(
          app,
          {
            ignoreUndefinedProperties: true,
            localCache: memoryLocalCache(),
          },
          dbId
        )
      : initializeFirestore(app, {
          ignoreUndefinedProperties: true,
          localCache: memoryLocalCache(),
        });
  } catch {
    return dbId ? getFirestore(app, dbId) : getFirestore(app);
  }
}

export const db = getSafeFirestoreInstance();
export const storage = getStorage(app);
export const functions = getFunctions(app, 'asia-south1');

// Google Auth Provider: ONLY identity/login scopes (`profile` + `email`).
// Zero Google Drive / Docs / Activity scopes requested at login or sync.
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('profile');
googleAuthProvider.addScope('email');
googleAuthProvider.setCustomParameters({
  prompt: 'select_account',
});

// Deprecated compatibility exports (strictly limited to basic Google Login scopes)
export const DRIVE_MINIMUM_SCOPE = 'profile';
export const DRIVE_VISIBLE_EXPORT_SCOPE = 'profile';
export const DOCS_SCOPE = 'profile';
export const DRIVE_ACTIVITY_SCOPE = 'profile';
export const DRIVE_REQUIRED_SCOPES = ['profile', 'email'] as const;

export interface GoogleDriveProviderOptions {
  includeAppData?: boolean;
  includeVisibleExport?: boolean;
  includeDocs?: boolean;
  includeDriveActivity?: boolean;
  prompt?: 'select_account' | 'consent' | 'none' | false;
}

export const createGoogleLoginWithDriveProvider = (options: GoogleDriveProviderOptions = {}) => {
  const provider = new GoogleAuthProvider();
  provider.addScope('profile');
  provider.addScope('email');
  if (options.prompt !== false) {
    provider.setCustomParameters({ prompt: options.prompt || 'select_account' });
  }
  return provider;
};

export const createDriveAuthProvider = (options: GoogleDriveProviderOptions = {}) =>
  createGoogleLoginWithDriveProvider(options);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let cachedAvailability: FirestoreAvailabilityInfo | null = null;
let availabilityInFlight: Promise<FirestoreAvailabilityInfo> | null = null;
let loggedDatabaseNotFoundNotice = false;
const CLIENT_AVAILABILITY_TTL_MS = 60_000;

export function getCachedFirestoreAvailability(): FirestoreAvailabilityInfo | null {
  return cachedAvailability;
}

export async function checkFirestoreDatabaseAvailability(
  forceRefresh = false
): Promise<FirestoreAvailabilityInfo> {
  const projectId = String((firebaseConfig as any).projectId || '');
  const databaseId = String((firebaseConfig as any).firestoreDatabaseId || '(default)');
  const fallbackReady: FirestoreAvailabilityInfo = {
    firestoreAvailable: true,
    status: 'ready',
    projectId,
    databaseId,
    checkedAt: Date.now(),
  };

  if (
    typeof window === 'undefined' ||
    (globalThis as any).__GHAULE_OFFLINE_TEST__ ||
    window.location.hostname === 'appassets.androidplatform.net'
  ) {
    return fallbackReady;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      firestoreAvailable: false,
      status: 'unreachable',
      projectId,
      databaseId,
      message: 'Browser is offline.',
      checkedAt: Date.now(),
    };
  }

  if (
    !forceRefresh &&
    cachedAvailability &&
    Date.now() - cachedAvailability.checkedAt < CLIENT_AVAILABILITY_TTL_MS
  ) {
    return cachedAvailability;
  }

  if (!forceRefresh && availabilityInFlight) {
    return availabilityInFlight;
  }

  const runProbe = async (): Promise<FirestoreAvailabilityInfo> => {
    try {
      const url = forceRefresh ? '/api/firebase/status?refresh=1' : '/api/firebase/status';
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) {
        return fallbackReady;
      }
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return fallbackReady;
      }
      const info = (await resp.json()) as FirestoreAvailabilityInfo;
      cachedAvailability = info;

      if (info.status === 'database_not_found') {
        await disableFirestoreNetwork();
        if (!loggedDatabaseNotFoundNotice) {
          loggedDatabaseNotFoundNotice = true;
          console.warn(
            `[Firebase] Firestore database '${info.databaseId}' is not created yet for project '${info.projectId}'. Running in 100% offline local mode until Firestore is enabled.`
          );
        }
      } else if (info.firestoreAvailable && isNetworkDisabled) {
        await enableFirestoreNetwork();
      }

      return info;
    } catch {
      // If the optional Express probe endpoint isn't present (e.g. static hosting), allow normal SDK behavior
      return fallbackReady;
    } finally {
      availabilityInFlight = null;
    }
  };

  availabilityInFlight = runProbe();
  return availabilityInFlight;
}

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (typeof window !== 'undefined') {
    try {
      if ((window as any).AndroidSharedHisab?.isNetworkConnected?.() === false) return false;
    } catch {}
  }
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return true;

  const availability = await checkFirestoreDatabaseAvailability();
  if (!availability.firestoreAvailable) {
    return false;
  }

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (isDatabaseNotFoundError(error)) {
      await disableFirestoreNetwork();
      return false;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore connection check: client is offline or Firestore is unreachable.');
    }
    return false;
  }
}

let isNetworkDisabled = false;

export function isFirestoreNetworkDisabled(): boolean {
  return isNetworkDisabled;
}

export async function markFirestoreDatabaseUnavailable(error?: unknown): Promise<void> {
  const projectId = String((firebaseConfig as any).projectId || '');
  const databaseId = String((firebaseConfig as any).firestoreDatabaseId || '(default)');
  cachedAvailability = {
    firestoreAvailable: false,
    status: 'database_not_found',
    projectId,
    databaseId,
    message: error instanceof Error ? error.message : 'Firestore database is unavailable.',
    checkedAt: Date.now(),
  };
  await disableFirestoreNetwork();
  if (!loggedDatabaseNotFoundNotice) {
    loggedDatabaseNotFoundNotice = true;
    console.warn(
      `[Firebase] Firestore database '${databaseId}' is unavailable for project '${projectId}'. Stopping background retries and staying in fast offline mode.`
    );
  }
}

export async function enableFirestoreNetwork(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  if (!isNetworkDisabled) return true;
  try {
    await enableNetwork(db);
    isNetworkDisabled = false;
    return true;
  } catch (err) {
    console.warn('[Firebase Config] enableNetwork note:', err);
    return false;
  }
}

export async function disableFirestoreNetwork(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  if (isNetworkDisabled) return true;
  try {
    await disableNetwork(db);
    isNetworkDisabled = true;
    return true;
  } catch (err) {
    console.warn('[Firebase Config] disableNetwork note:', err);
    return false;
  }
}
