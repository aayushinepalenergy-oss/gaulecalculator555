/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * USER-CONTROLLED CLIENT-SIDE ENCRYPTION VAULT (AES-256-GCM + PBKDF2-SHA256)
 *
 * Security Guarantees:
 * 1. Every user UID owns a random 256-bit Data Encryption Key (DEK) stored strictly locally
 *    (IndexedDB + in-memory cache; Android hardware Keystore in native APK).
 * 2. Encryption keys and plaintext private records are NEVER stored in Firebase.
 * 3. Supports user-set Recovery Passphrase (PBKDF2-HMAC-SHA256, 150,000 iterations)
 *    and direct Recovery Key Code export/import for cross-device Drive recovery.
 * 4. Every encrypted envelope carries SHA-256 integrity verification and ownerUid binding.
 * 5. Never logs plaintext financial data, passphrases, or raw key material.
 */

export interface EncryptedDriveEnvelope {
  v: 2;
  alg: 'AES-256-GCM';
  ownerUid: string;
  keyFingerprint: string;
  iv: string; // Base64 12-byte IV
  ciphertext: string; // Base64 encrypted payload
  checksum: string; // SHA-256 hex of plaintext
  encryptedAt: number;
}

export interface WrappedRecoveryKeyBundle {
  v: 2;
  ownerUid: string;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // Base64 16-byte random salt
  iv: string; // Base64 12-byte IV
  wrappedKeyCiphertext: string; // Base64 AES-GCM encrypted DEK
  keyFingerprint: string;
  createdAt: number;
}

interface StoredVaultEntry {
  uid: string;
  dekBase64: string;
  fingerprint: string;
  hasRecoveryPassphrase: boolean;
  wrappedBundle?: WrappedRecoveryKeyBundle;
  updatedAt: number;
}

const IDB_NAME = 'gaule_user_crypto_vault_v2';
const IDB_VERSION = 1;
const IDB_STORE = 'user_vault_keys';
const LS_FALLBACK_PREFIX = 'ghaule_vault_dek_v2_';
const PBKDF2_ITERATIONS = 150000;

const memoryVaultCache = new Map<string, StoredVaultEntry>();
let vaultDbPromise: Promise<IDBDatabase | null> | null = null;

function getWebCrypto(): Crypto {
  const c = (globalThis as any).crypto;
  if (!c || !c.subtle) {
    throw new Error('WebCrypto AES-GCM is unavailable in this environment.');
  }
  return c;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function openVaultIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (vaultDbPromise) return vaultDbPromise;

  vaultDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return vaultDbPromise;
}

async function readVaultEntry(uid: string): Promise<StoredVaultEntry | null> {
  if (!uid || uid.startsWith('guest_')) return null;
  const cached = memoryVaultCache.get(uid);
  if (cached) return cached;

  const idb = await openVaultIdb();
  if (idb) {
    try {
      const entry = await new Promise<StoredVaultEntry | null>((resolve) => {
        const tx = idb.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(uid);
        req.onsuccess = () => resolve((req.result as StoredVaultEntry) || null);
        req.onerror = () => resolve(null);
      });
      if (entry && entry.dekBase64) {
        memoryVaultCache.set(uid, entry);
        return entry;
      }
    } catch {}
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredVaultEntry;
        if (parsed && parsed.uid === uid && parsed.dekBase64) {
          memoryVaultCache.set(uid, parsed);
          return parsed;
        }
      }
    }
  } catch {}

  return null;
}

async function writeVaultEntry(entry: StoredVaultEntry): Promise<void> {
  memoryVaultCache.set(entry.uid, entry);

  const idb = await openVaultIdb();
  if (idb) {
    try {
      await new Promise<void>((resolve) => {
        const tx = idb.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LS_FALLBACK_PREFIX}${entry.uid}`, JSON.stringify(entry));
    }
  } catch {}
}

async function computeSha256Hex(data: Uint8Array | string): Promise<string> {
  const c = getWebCrypto();
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const digest = await c.subtle.digest('SHA-256', toArrayBuffer(bytes));
  const arr = Array.from(new Uint8Array(digest));
  return arr.map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function computeKeyFingerprint(dekBytes: Uint8Array): Promise<string> {
  const hex = await computeSha256Hex(dekBytes);
  return hex.slice(0, 16);
}

async function importAesKeyFromRawBytes(dekBytes: Uint8Array): Promise<CryptoKey> {
  const c = getWebCrypto();
  return c.subtle.importKey(
    'raw',
    toArrayBuffer(dekBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function derivePassphraseKey(passphrase: string, saltBytes: Uint8Array, iterations: number): Promise<CryptoKey> {
  const c = getWebCrypto();
  const baseKey = await c.subtle.importKey(
    'raw',
    toArrayBuffer(new TextEncoder().encode(passphrase)),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return c.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(saltBytes),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export const userDriveCrypto = {
  async sha256(text: string): Promise<string> {
    return computeSha256Hex(text);
  },

  /**
   * Returns an existing user-controlled 256-bit DEK or initializes one locally for `uid`.
   * Encryption keys are strictly local to the user and NEVER written to Firebase.
   */
  async ensureUserVaultKey(uid: string): Promise<StoredVaultEntry> {
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Encryption vault requires a signed-in user account.');
    }

    const existing = await readVaultEntry(uid);
    if (existing) {
      try {
        const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
        if (androidSync?.importRecoveryKeyCode && (!androidSync.hasVaultKey || !androidSync.hasVaultKey(uid))) {
          androidSync.importRecoveryKeyCode(
            uid,
            `GHAULE-KEY-V2:${uid}:${existing.fingerprint}:${existing.dekBase64}`
          );
        }
      } catch {}
      return existing;
    }

    // If running inside Android APK and native Keystore already initialized a DEK (e.g. during native login),
    // adopt that exact DEK in WebView so background WorkManager and foreground WebView share 1 key.
    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      if (androidSync?.ensureVaultKeyCode) {
        const nativeCode = String(androidSync.ensureVaultKeyCode(uid) || '').trim();
        if (nativeCode.startsWith(`GHAULE-KEY-V2:${uid}:`)) {
          await this.importRecoveryKeyCode(uid, nativeCode);
          const adopted = await readVaultEntry(uid);
          if (adopted) return adopted;
        }
      }
    } catch {}

    const c = getWebCrypto();
    const dekBytes = new Uint8Array(32);
    c.getRandomValues(dekBytes);

    const entry: StoredVaultEntry = {
      uid,
      dekBase64: bytesToBase64(dekBytes),
      fingerprint: await computeKeyFingerprint(dekBytes),
      hasRecoveryPassphrase: false,
      updatedAt: Date.now(),
    };
    await writeVaultEntry(entry);

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(
        uid,
        `GHAULE-KEY-V2:${uid}:${entry.fingerprint}:${entry.dekBase64}`
      );
    } catch {}

    return entry;
  },

  async hasVaultKey(uid: string): Promise<boolean> {
    const entry = await readVaultEntry(uid);
    return Boolean(entry?.dekBase64);
  },

  async getVaultStatus(uid: string | null | undefined): Promise<{
    ready: boolean;
    fingerprint: string | null;
    hasRecoveryPassphrase: boolean;
    wrappedBundle: WrappedRecoveryKeyBundle | null;
  }> {
    if (!uid || uid.startsWith('guest_')) {
      return {
        ready: false,
        fingerprint: null,
        hasRecoveryPassphrase: false,
        wrappedBundle: null,
      };
    }
    const existing = await readVaultEntry(uid);
    if (!existing) {
      return {
        ready: false,
        fingerprint: null,
        hasRecoveryPassphrase: false,
        wrappedBundle: null,
      };
    }
    return {
      ready: true,
      fingerprint: existing.fingerprint,
      hasRecoveryPassphrase: existing.hasRecoveryPassphrase,
      wrappedBundle: existing.wrappedBundle || null,
    };
  },

  getCachedVaultStatus(uid: string | null | undefined): {
    ready: boolean;
    fingerprint: string | null;
    hasRecoveryPassphrase: boolean;
  } {
    if (!uid || uid.startsWith('guest_')) {
      return { ready: false, fingerprint: null, hasRecoveryPassphrase: false };
    }
    const cached = memoryVaultCache.get(uid);
    if (cached?.dekBase64) {
      return {
        ready: true,
        fingerprint: cached.fingerprint,
        hasRecoveryPassphrase: Boolean(cached.hasRecoveryPassphrase),
      };
    }
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${uid}`);
        if (raw) {
          const parsed = JSON.parse(raw) as StoredVaultEntry;
          if (parsed?.uid === uid && parsed?.dekBase64) {
            memoryVaultCache.set(uid, parsed);
            return {
              ready: true,
              fingerprint: parsed.fingerprint,
              hasRecoveryPassphrase: Boolean(parsed.hasRecoveryPassphrase),
            };
          }
        }
      }
    } catch {}
    return { ready: false, fingerprint: null, hasRecoveryPassphrase: false };
  },

  /**
   * Encrypts a JSON-serializable private record using AES-256-GCM before upload to user's Drive.
   */
  async encryptJson(uid: string, payload: unknown): Promise<EncryptedDriveEnvelope> {
    const entry = await this.ensureUserVaultKey(uid);
    const dekBytes = base64ToBytes(entry.dekBase64);
    const key = await importAesKeyFromRawBytes(dekBytes);

    const plaintext = JSON.stringify(payload);
    const checksum = await computeSha256Hex(plaintext);
    const c = getWebCrypto();
    const iv = c.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);

    const cipherBuffer = await c.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(encoded)
    );

    return {
      v: 2,
      alg: 'AES-256-GCM',
      ownerUid: uid,
      keyFingerprint: entry.fingerprint,
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
      checksum,
      encryptedAt: Date.now(),
    };
  },

  /**
   * Decrypts and integrity-verifies an AES-256-GCM envelope belonging to `uid`.
   */
  async decryptJson<T = any>(uid: string, envelope: EncryptedDriveEnvelope): Promise<T> {
    if (!envelope || envelope.alg !== 'AES-256-GCM' || !envelope.iv || !envelope.ciphertext) {
      throw new Error('Invalid encrypted Drive envelope.');
    }
    if (envelope.ownerUid && envelope.ownerUid !== uid) {
      throw new Error('UID isolation violation: encrypted record belongs to a different account.');
    }

    const entry = await readVaultEntry(uid);
    if (!entry) {
      throw new Error('Encryption key not unlocked on this device. Enter your Recovery Passphrase or Recovery Key.');
    }

    const dekBytes = base64ToBytes(entry.dekBase64);
    const key = await importAesKeyFromRawBytes(dekBytes);
    const iv = base64ToBytes(envelope.iv);
    const cipherBytes = base64ToBytes(envelope.ciphertext);

    let plainBuffer: ArrayBuffer;
    try {
      plainBuffer = await getWebCrypto().subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        key,
        toArrayBuffer(cipherBytes)
      );
    } catch {
      throw new Error('Decryption failed. Restore your Recovery Key or Passphrase for this Google account.');
    }

    const plaintext = new TextDecoder().decode(plainBuffer);
    if (envelope.checksum) {
      const actual = await computeSha256Hex(plaintext);
      if (actual !== envelope.checksum) {
        throw new Error('SHA-256 integrity verification failed for decrypted record.');
      }
    }

    return JSON.parse(plaintext) as T;
  },

  /**
   * Sets a user-chosen Recovery Passphrase that wraps the user's 256-bit DEK with PBKDF2-SHA256.
   * Returned bundle may be stored inside the user's own Drive appDataFolder (never in Firebase).
   */
  async setRecoveryPassphrase(uid: string, passphrase: string): Promise<WrappedRecoveryKeyBundle> {
    const clean = passphrase.trim();
    if (clean.length < 6) {
      throw new Error('Recovery passphrase must be at least 6 characters.');
    }

    const entry = await this.ensureUserVaultKey(uid);
    const c = getWebCrypto();
    const salt = c.getRandomValues(new Uint8Array(16));
    const iv = c.getRandomValues(new Uint8Array(12));
    const kek = await derivePassphraseKey(clean, salt, PBKDF2_ITERATIONS);

    const wrappedBuffer = await c.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      kek,
      toArrayBuffer(base64ToBytes(entry.dekBase64))
    );

    const bundle: WrappedRecoveryKeyBundle = {
      v: 2,
      ownerUid: uid,
      kdf: 'PBKDF2-SHA256',
      iterations: PBKDF2_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      wrappedKeyCiphertext: bytesToBase64(new Uint8Array(wrappedBuffer)),
      keyFingerprint: entry.fingerprint,
      createdAt: Date.now(),
    };

    await writeVaultEntry({
      ...entry,
      hasRecoveryPassphrase: true,
      wrappedBundle: bundle,
      updatedAt: Date.now(),
    });

    return bundle;
  },

  /**
   * Unwraps a user's wrapped DEK bundle on a new device using their Recovery Passphrase.
   */
  async unlockWithRecoveryPassphrase(
    uid: string,
    passphrase: string,
    bundle: WrappedRecoveryKeyBundle
  ): Promise<{ fingerprint: string }> {
    if (!bundle || bundle.ownerUid !== uid) {
      throw new Error('Recovery bundle does not match active account UID.');
    }

    const c = getWebCrypto();
    const salt = base64ToBytes(bundle.salt);
    const iv = base64ToBytes(bundle.iv);
    const kek = await derivePassphraseKey(passphrase.trim(), salt, bundle.iterations || PBKDF2_ITERATIONS);

    let unwrappedBuffer: ArrayBuffer;
    try {
      unwrappedBuffer = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        kek,
        toArrayBuffer(base64ToBytes(bundle.wrappedKeyCiphertext))
      );
    } catch {
      throw new Error('Incorrect Recovery Passphrase. Could not unlock encryption key.');
    }

    const dekBytes = new Uint8Array(unwrappedBuffer);
    const fingerprint = await computeKeyFingerprint(dekBytes);
    if (bundle.keyFingerprint && fingerprint !== bundle.keyFingerprint) {
      throw new Error('Recovered encryption key fingerprint mismatch.');
    }

    const dekBase64 = bytesToBase64(dekBytes);
    await writeVaultEntry({
      uid,
      dekBase64,
      fingerprint,
      hasRecoveryPassphrase: true,
      wrappedBundle: bundle,
      updatedAt: Date.now(),
    });

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(uid, `GHAULE-KEY-V2:${uid}:${fingerprint}:${dekBase64}`);
    } catch {}

    return { fingerprint };
  },

  /**
   * Exports a portable user-controlled Recovery Key string for manual offline backup.
   */
  async exportRecoveryKeyCode(uid: string): Promise<string> {
    const entry = await this.ensureUserVaultKey(uid);
    return `GHAULE-KEY-V2:${uid}:${entry.fingerprint}:${entry.dekBase64}`;
  },

  /**
   * Imports a portable user-controlled Recovery Key string onto a new device.
   */
  async importRecoveryKeyCode(uid: string, recoveryKeyCode: string): Promise<{ fingerprint: string }> {
    const parts = recoveryKeyCode.trim().split(':');
    if (parts.length !== 4 || parts[0] !== 'GHAULE-KEY-V2') {
      throw new Error('Invalid Recovery Key format.');
    }
    const [, keyUid, expectedFp, dekBase64] = parts;
    if (keyUid !== uid) {
      throw new Error('Security check: Recovery Key belongs to a different account UID.');
    }
    const dekBytes = base64ToBytes(dekBase64);
    if (dekBytes.length !== 32) {
      throw new Error('Invalid 256-bit key length.');
    }
    const fingerprint = await computeKeyFingerprint(dekBytes);
    if (expectedFp && fingerprint !== expectedFp) {
      throw new Error('Recovery Key checksum/fingerprint verification failed.');
    }

    const existing = await readVaultEntry(uid);
    await writeVaultEntry({
      uid,
      dekBase64,
      fingerprint,
      hasRecoveryPassphrase: existing?.hasRecoveryPassphrase || false,
      wrappedBundle: existing?.wrappedBundle,
      updatedAt: Date.now(),
    });

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(uid, `GHAULE-KEY-V2:${uid}:${fingerprint}:${dekBase64}`);
    } catch {}

    return { fingerprint };
  },

  /**
   * Clears in-memory key cache for an account (local IndexedDB vault persists across restarts).
   */
  clearMemoryCache(uid?: string) {
    if (uid) memoryVaultCache.delete(uid);
    else memoryVaultCache.clear();
  },
};
