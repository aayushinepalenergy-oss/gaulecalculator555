/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * USER-CONTROLLED END-TO-END ENCRYPTION & KEY MANAGEMENT VAULT (AES-256-GCM)
 *
 * Security Guarantees:
 * 1. Authenticated AES-256-GCM with unique 96-bit CSPRNG IV per encryption operation.
 * 2. Every record and binary attachment binds canonical metadata as AAD
 *    (ownerUid, module, recordId, version, keyEpoch, keyFingerprint / storagePath)
 *    and verifies SHA-256 ciphertext hash BEFORE attempting decryption.
 * 3. Account DEKs and keyring epoch history are wrapped locally using a non-extractable
 *    IndexedDB WebCrypto Device Key (KEK) on Web/PWA and Android Keystore in APK.
 *    Plaintext DEKs are NEVER stored in Firestore or raw browser localStorage.
 * 4. Supports key rotation (`keyEpoch` + keyring history), recovery passphrase
 *    (PBKDF2-HMAC-SHA256), portable Recovery Key codes, and ECDH P-256 device-to-device
 *    encrypted key grants for up to 5 authorized devices.
 * 5. Never logs passphrases, plaintext financial data, or raw key material.
 */

import { Language } from '../types';
import { pick5 } from '../utils/i18nHelper';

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

export interface E2eeCipherEnvelopeV3 {
  __e2ee: true;
  v: 3;
  alg: 'AES-256-GCM';
  ownerUid: string;
  module: string;
  recordId: string;
  version: number;
  keyEpoch: number;
  keyFingerprint: string;
  iv: string; // Base64 unique 12-byte nonce
  aadHash: string; // SHA-256 hex of canonical AAD bytes
  ciphertextHash: string; // SHA-256 hex of ciphertext bytes verified BEFORE decrypt
  plaintextHash: string; // SHA-256 hex of plaintext JSON
  ciphertext: string; // Base64 ciphertext + GCM auth tag
  encryptedAt: number;
}

export interface WrappedRecoveryKeyBundle {
  v: 2 | 3;
  ownerUid: string;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // Base64 16-byte random salt
  iv: string; // Base64 12-byte IV
  wrappedKeyCiphertext: string; // Base64 AES-GCM encrypted DEK or keyring JSON
  keyFingerprint: string;
  keyEpoch?: number;
  aadHash?: string;
  mode?: 'passphrase' | 'recovery_code';
  createdAt: number;
}

export interface EncryptedDeviceKeyGrant {
  v: 3;
  alg: 'ECDH-P256-HKDF-AES256GCM';
  ownerUid: string;
  senderDeviceId: string;
  senderPublicKeyJwk: JsonWebKey;
  targetDeviceId: string;
  iv: string;
  aadHash: string;
  ciphertextHash: string;
  wrappedKeyringCiphertext: string;
  keyEpoch: number;
  keyFingerprint: string;
  createdAt: number;
}

export interface KeyEpochRecord {
  epoch: number;
  dekBase64: string;
  fingerprint: string;
  createdAt: number;
}

export interface StoredVaultEntry {
  uid: string;
  dekBase64: string;
  fingerprint: string;
  keyEpoch: number;
  keysByEpoch: Record<number, KeyEpochRecord>;
  hasRecoveryPassphrase: boolean;
  hasRecoveryCode?: boolean;
  recoveryCodeFingerprint?: string;
  wrappedBundle?: WrappedRecoveryKeyBundle;
  recoveryCodeBundle?: WrappedRecoveryKeyBundle;
  updatedAt: number;
}

interface PersistedWrappedVaultRecord {
  uid: string;
  v: 3;
  wrapIv: string;
  wrappedKeyringCiphertext: string;
  ciphertextHash: string;
  fingerprint: string;
  keyEpoch: number;
  hasRecoveryPassphrase: boolean;
  hasRecoveryCode?: boolean;
  recoveryCodeFingerprint?: string;
  wrappedBundle?: WrappedRecoveryKeyBundle;
  recoveryCodeBundle?: WrappedRecoveryKeyBundle;
  updatedAt: number;
}

interface StoredDeviceWrappingKeyRow {
  id: string; // `kek_${uid}` or `ecdh_${uid}_${deviceId}`
  uid: string;
  aesWrapKey?: CryptoKey; // non-extractable AES-GCM CryptoKey
  ecdhPrivateKey?: CryptoKey; // non-extractable ECDH P-256 private CryptoKey
  ecdhPublicKeyJwk?: JsonWebKey;
  createdAt: number;
}

const IDB_NAME_V3 = 'gaule_user_crypto_vault_v3';
const IDB_NAME_LEGACY = 'gaule_user_crypto_vault_v2';
const IDB_VERSION_V3 = 1;
const IDB_STORE_KEYRINGS = 'wrapped_user_keyrings';
const IDB_STORE_DEVICE_KEYS = 'device_wrapping_keys';
const LS_LEGACY_DEK_PREFIX = 'ghaule_vault_dek_v2_';
const LS_WRAPPED_META_PREFIX = 'ghaule_vault_wrapped_v3_';
const PBKDF2_ITERATIONS_V2 = 150_000;
const PBKDF2_ITERATIONS_V3 = 310_000;
const ATTACHMENT_MAGIC = new Uint8Array([0x47, 0x45, 0x4e, 0x43, 0x33, 0x00]); // "GENC3\0"

const memoryVaultCache = new Map<string, StoredVaultEntry>();
const ensureVaultInFlight = new Map<string, Promise<StoredVaultEntry>>();
const ephemeralTestDeviceKeys = new Map<string, CryptoKey>();
const ephemeralEcdhPairs = new Map<string, { privateKey: CryptoKey; publicKeyJwk: JsonWebKey }>();
let vaultDbV3Promise: Promise<IDBDatabase | null> | null = null;

export const KEY_LOSS_PERMANENT_WARNING = {
  en: 'Important: Your records are end-to-end encrypted. If you lose all recovery keys/passphrase AND lose all authorized devices, previously encrypted cloud data cannot be recovered.',
  hi: 'महत्वपूर्ण: आपका डेटा एंड-टू-एंड एन्क्रिप्टेड है। यदि आप सभी रिकवरी की/पासफ़्रेज़ और सभी अधिकृत डिवाइस दोनों खो देते हैं, तो पहले से एन्क्रिप्ट किया गया क्लाउड डेटा कभी भी रिकवर नहीं किया जा सकेगा।',
  bho: 'जरूरी सूचना: राउर डेटा एंड-टू-एंड एन्क्रिप्टेड बा। अगर रउआ सब रिकवरी की/पासफ़्रेज़ आ सब अधिकृत डिवाइस दुनु खो देब, त पहिले के एन्क्रिप्टेड डेटा कबो वापस ना मिली।',
  mai: 'महत्वपूर्ण: अहाँक डेटा एंड-टू-एंड एन्क्रिप्टेड अछि। जँ अहाँ सभ रिकवरी की/पासफ़्रेज़ आ सभ अधिकृत डिवाइस दूनू गमा देब, तँ पहिने सँ एन्क्रिप्टेड डेटा कहियो वापस नहि भऽ सकत।',
  ne: 'महत्त्वपूर्ण: तपाईंको डेटा एन्ड-टु-एन्ड इन्क्रिप्टेड छ। यदि तपाईंले सबै रिकभरी की/पासफ्रेज र सबै अधिकृत डिभाइस दुवै गुमाउनुभयो भने पहिले इन्क्रिप्ट गरिएको क्लाउड डेटा पुनः प्राप्त गर्न सकिने छैन।',
} as const;

export function getKeyLossPermanentWarning(language: Language = 'en'): string {
  return pick5(language, KEY_LOSS_PERMANENT_WARNING, 'UserDriveCrypto');
}

function getWebCrypto(): Crypto {
  const c = (globalThis as any).crypto;
  if (!c || !c.subtle) {
    throw new Error('WebCrypto AES-GCM is unavailable in this environment.');
  }
  return c;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    for (let j = 0; j < slice.length; j += 1) {
      binary += String.fromCharCode(slice[j]);
    }
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function canonicalJsonString(obj: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = v;
    }
  }
  return JSON.stringify(sorted);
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

async function derivePassphraseKey(
  passphrase: string,
  saltBytes: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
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

function openVaultV3Idb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (vaultDbV3Promise) return vaultDbV3Promise;

  vaultDbV3Promise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME_V3, IDB_VERSION_V3);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_KEYRINGS)) {
          db.createObjectStore(IDB_STORE_KEYRINGS, { keyPath: 'uid' });
        }
        if (!db.objectStoreNames.contains(IDB_STORE_DEVICE_KEYS)) {
          db.createObjectStore(IDB_STORE_DEVICE_KEYS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return vaultDbV3Promise;
}

async function readLegacyVaultV2FromIdb(uid: string): Promise<any | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const req = indexedDB.open(IDB_NAME_LEGACY, 1);
      req.onupgradeneeded = () => resolve(null);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    if (!db || !db.objectStoreNames.contains('user_vault_keys')) {
      try { db?.close(); } catch {}
      return null;
    }
    const row = await new Promise<any>((resolve) => {
      const tx = db.transaction('user_vault_keys', 'readonly');
      const req = tx.objectStore('user_vault_keys').get(uid);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    try { db.close(); } catch {}
    return row;
  } catch {
    return null;
  }
}

async function getOrCreateDeviceWrappingKey(uid: string): Promise<CryptoKey> {
  const c = getWebCrypto();
  const keyId = `kek_${uid}`;
  const idb = await openVaultV3Idb();

  if (idb) {
    try {
      const existing = await new Promise<StoredDeviceWrappingKeyRow | null>((resolve) => {
        const tx = idb.transaction(IDB_STORE_DEVICE_KEYS, 'readonly');
        const req = tx.objectStore(IDB_STORE_DEVICE_KEYS).get(keyId);
        req.onsuccess = () => resolve((req.result as StoredDeviceWrappingKeyRow) || null);
        req.onerror = () => resolve(null);
      });
      if (existing?.aesWrapKey) {
        return existing.aesWrapKey;
      }
    } catch {}
  }

  if (!idb && ephemeralTestDeviceKeys.has(keyId)) {
    return ephemeralTestDeviceKeys.get(keyId)!;
  }

  // Non-extractable AES-256-GCM Device Key stored via IndexedDB structured clone
  const kek = await c.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false, // non-extractable
    ['encrypt', 'decrypt']
  );

  if (idb) {
    try {
      await new Promise<void>((resolve) => {
        const tx = idb.transaction(IDB_STORE_DEVICE_KEYS, 'readwrite');
        tx.objectStore(IDB_STORE_DEVICE_KEYS).put({
          id: keyId,
          uid,
          aesWrapKey: kek,
          createdAt: Date.now(),
        } satisfies StoredDeviceWrappingKeyRow);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  } else {
    ephemeralTestDeviceKeys.set(keyId, kek);
  }

  return kek;
}

async function wrapKeyringWithDeviceKek(
  uid: string,
  entry: StoredVaultEntry
): Promise<PersistedWrappedVaultRecord> {
  const c = getWebCrypto();
  const kek = await getOrCreateDeviceWrappingKey(uid);
  const iv = c.getRandomValues(new Uint8Array(12));
  const keyringPayload = JSON.stringify({
    v: 3,
    uid,
    activeEpoch: entry.keyEpoch,
    dekBase64: entry.dekBase64,
    fingerprint: entry.fingerprint,
    keysByEpoch: entry.keysByEpoch,
  });
  const aadBytes = new TextEncoder().encode(
    canonicalJsonString({ v: 3, ownerUid: uid, purpose: 'local_device_kek_wrap' })
  );
  const cipherBuffer = await c.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aadBytes) },
    kek,
    toArrayBuffer(new TextEncoder().encode(keyringPayload))
  );
  const cipherBytes = new Uint8Array(cipherBuffer);
  return {
    uid,
    v: 3,
    wrapIv: bytesToBase64(iv),
    wrappedKeyringCiphertext: bytesToBase64(cipherBytes),
    ciphertextHash: await computeSha256Hex(cipherBytes),
    fingerprint: entry.fingerprint,
    keyEpoch: entry.keyEpoch,
    hasRecoveryPassphrase: entry.hasRecoveryPassphrase,
    hasRecoveryCode: entry.hasRecoveryCode,
    recoveryCodeFingerprint: entry.recoveryCodeFingerprint,
    wrappedBundle: entry.wrappedBundle,
    recoveryCodeBundle: entry.recoveryCodeBundle,
    updatedAt: entry.updatedAt,
  };
}

async function unwrapKeyringWithDeviceKek(
  uid: string,
  persisted: PersistedWrappedVaultRecord
): Promise<StoredVaultEntry | null> {
  try {
    const idb = await openVaultV3Idb();
    const keyId = `kek_${uid}`;
    let kek: CryptoKey | undefined;
    if (idb) {
      const row = await new Promise<StoredDeviceWrappingKeyRow | null>((resolve) => {
        const tx = idb.transaction(IDB_STORE_DEVICE_KEYS, 'readonly');
        const req = tx.objectStore(IDB_STORE_DEVICE_KEYS).get(keyId);
        req.onsuccess = () => resolve((req.result as StoredDeviceWrappingKeyRow) || null);
        req.onerror = () => resolve(null);
      });
      kek = row?.aesWrapKey;
    } else {
      kek = ephemeralTestDeviceKeys.get(keyId);
    }
    if (!kek) return null;

    const cipherBytes = base64ToBytes(persisted.wrappedKeyringCiphertext);
    const actualHash = await computeSha256Hex(cipherBytes);
    if (persisted.ciphertextHash && actualHash !== persisted.ciphertextHash) {
      return null;
    }

    const aadBytes = new TextEncoder().encode(
      canonicalJsonString({ v: 3, ownerUid: uid, purpose: 'local_device_kek_wrap' })
    );
    const plainBuffer = await getWebCrypto().subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(base64ToBytes(persisted.wrapIv)),
        additionalData: toArrayBuffer(aadBytes),
      },
      kek,
      toArrayBuffer(cipherBytes)
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuffer));
    if (!parsed || parsed.uid !== uid || !parsed.dekBase64) return null;
    return {
      uid,
      dekBase64: parsed.dekBase64,
      fingerprint: parsed.fingerprint || persisted.fingerprint,
      keyEpoch: Number(parsed.activeEpoch || persisted.keyEpoch || 1),
      keysByEpoch: normalizeKeysByEpoch(
        parsed.keysByEpoch,
        Number(parsed.activeEpoch || persisted.keyEpoch || 1),
        parsed.dekBase64,
        parsed.fingerprint || persisted.fingerprint,
        persisted.updatedAt
      ),
      hasRecoveryPassphrase: Boolean(persisted.hasRecoveryPassphrase),
      hasRecoveryCode: Boolean(persisted.hasRecoveryCode),
      recoveryCodeFingerprint: persisted.recoveryCodeFingerprint,
      wrappedBundle: persisted.wrappedBundle,
      recoveryCodeBundle: persisted.recoveryCodeBundle,
      updatedAt: persisted.updatedAt || Date.now(),
    };
  } catch {
    return null;
  }
}

function normalizeKeysByEpoch(
  raw: Record<number, KeyEpochRecord> | undefined,
  activeEpoch: number,
  activeDekBase64: string,
  activeFingerprint: string,
  ts: number
): Record<number, KeyEpochRecord> {
  const out: Record<number, KeyEpochRecord> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, rec] of Object.entries(raw)) {
      const ep = Number(k);
      if (Number.isFinite(ep) && ep >= 1 && rec?.dekBase64) {
        out[ep] = {
          epoch: ep,
          dekBase64: rec.dekBase64,
          fingerprint: rec.fingerprint,
          createdAt: Number(rec.createdAt || ts),
        };
      }
    }
  }
  if (!out[activeEpoch]) {
    out[activeEpoch] = {
      epoch: activeEpoch,
      dekBase64: activeDekBase64,
      fingerprint: activeFingerprint,
      createdAt: ts,
    };
  }
  return out;
}

async function readVaultEntry(uid: string): Promise<StoredVaultEntry | null> {
  if (!uid || uid.startsWith('guest_')) return null;
  const cached = memoryVaultCache.get(uid);
  if (cached) return cached;

  const idb = await openVaultV3Idb();
  if (idb) {
    try {
      const row = await new Promise<PersistedWrappedVaultRecord | null>((resolve) => {
        const tx = idb.transaction(IDB_STORE_KEYRINGS, 'readonly');
        const req = tx.objectStore(IDB_STORE_KEYRINGS).get(uid);
        req.onsuccess = () => resolve((req.result as PersistedWrappedVaultRecord) || null);
        req.onerror = () => resolve(null);
      });
      if (row?.wrappedKeyringCiphertext) {
        const unwrapped = await unwrapKeyringWithDeviceKek(uid, row);
        if (unwrapped) {
          memoryVaultCache.set(uid, unwrapped);
          return unwrapped;
        }
      }
    } catch {}
  } else {
    // Headless Node environment without IndexedDB: inspect ephemeral wrapped entry if stored in sessionStorage/localStorage wrapped with runtime key
    try {
      if (typeof localStorage !== 'undefined') {
        const rawWrapped = localStorage.getItem(`${LS_WRAPPED_META_PREFIX}${uid}`);
        if (rawWrapped) {
          const parsedWrapped = JSON.parse(rawWrapped) as PersistedWrappedVaultRecord;
          const unwrapped = await unwrapKeyringWithDeviceKek(uid, parsedWrapped);
          if (unwrapped) {
            memoryVaultCache.set(uid, unwrapped);
            return unwrapped;
          }
        }
      }
    } catch {}
  }

  // One-time migration from legacy v2 vault (`gaule_user_crypto_vault_v2` or `ghaule_vault_dek_v2_${uid}`):
  // Immediately migrate to wrapped v3 vault and purge legacy plaintext localStorage DEK!
  let legacyEntry: any = await readLegacyVaultV2FromIdb(uid);
  if (!legacyEntry && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(`${LS_LEGACY_DEK_PREFIX}${uid}`);
      if (raw) {
        legacyEntry = JSON.parse(raw);
      }
    } catch {}
  }

  if (legacyEntry && legacyEntry.uid === uid && legacyEntry.dekBase64) {
    const migrated: StoredVaultEntry = {
      uid,
      dekBase64: legacyEntry.dekBase64,
      fingerprint:
        legacyEntry.fingerprint || (await computeKeyFingerprint(base64ToBytes(legacyEntry.dekBase64))),
      keyEpoch: 1,
      keysByEpoch: {
        1: {
          epoch: 1,
          dekBase64: legacyEntry.dekBase64,
          fingerprint: legacyEntry.fingerprint,
          createdAt: Number(legacyEntry.updatedAt || Date.now()),
        },
      },
      hasRecoveryPassphrase: Boolean(legacyEntry.hasRecoveryPassphrase),
      wrappedBundle: legacyEntry.wrappedBundle,
      updatedAt: Number(legacyEntry.updatedAt || Date.now()),
    };
    await writeVaultEntry(migrated);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${LS_LEGACY_DEK_PREFIX}${uid}`);
      }
    } catch {}
    return migrated;
  }

  return null;
}

async function writeVaultEntry(entry: StoredVaultEntry): Promise<void> {
  const normalized: StoredVaultEntry = {
    ...entry,
    keyEpoch: entry.keyEpoch || 1,
    keysByEpoch: normalizeKeysByEpoch(
      entry.keysByEpoch,
      entry.keyEpoch || 1,
      entry.dekBase64,
      entry.fingerprint,
      entry.updatedAt || Date.now()
    ),
  };
  memoryVaultCache.set(normalized.uid, normalized);

  const wrappedRecord = await wrapKeyringWithDeviceKek(normalized.uid, normalized);
  const idb = await openVaultV3Idb();
  if (idb) {
    try {
      await new Promise<void>((resolve) => {
        const tx = idb.transaction(IDB_STORE_KEYRINGS, 'readwrite');
        tx.objectStore(IDB_STORE_KEYRINGS).put(wrappedRecord);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {}
  }

  // Persist non-sensitive metadata (fingerprint, keyEpoch, hasRecovery*) in localStorage for instant sync UI status,
  // and ONLY store wrappedKeyringCiphertext if IndexedDB is unavailable (never plaintext dekBase64).
  try {
    if (typeof localStorage !== 'undefined') {
      const metaForStorage: Partial<PersistedWrappedVaultRecord> = {
        uid: normalized.uid,
        v: 3,
        fingerprint: normalized.fingerprint,
        keyEpoch: normalized.keyEpoch,
        hasRecoveryPassphrase: normalized.hasRecoveryPassphrase,
        hasRecoveryCode: normalized.hasRecoveryCode,
        recoveryCodeFingerprint: normalized.recoveryCodeFingerprint,
        wrappedBundle: normalized.wrappedBundle,
        recoveryCodeBundle: normalized.recoveryCodeBundle,
        updatedAt: normalized.updatedAt,
        ...(idb
          ? {}
          : {
              wrapIv: wrappedRecord.wrapIv,
              wrappedKeyringCiphertext: wrappedRecord.wrappedKeyringCiphertext,
              ciphertextHash: wrappedRecord.ciphertextHash,
            }),
      };
      localStorage.setItem(`${LS_WRAPPED_META_PREFIX}${normalized.uid}`, JSON.stringify(metaForStorage));
      localStorage.removeItem(`${LS_LEGACY_DEK_PREFIX}${normalized.uid}`);
    }
  } catch {}
}

function resolveKeyForEpoch(
  entry: StoredVaultEntry,
  requestedEpoch?: number,
  requestedFingerprint?: string
): { dekBase64: string; epoch: number; fingerprint: string } | null {
  if (requestedEpoch && entry.keysByEpoch?.[requestedEpoch]) {
    const rec = entry.keysByEpoch[requestedEpoch];
    if (!requestedFingerprint || rec.fingerprint === requestedFingerprint) {
      return { dekBase64: rec.dekBase64, epoch: rec.epoch, fingerprint: rec.fingerprint };
    }
  }
  if (requestedFingerprint) {
    for (const rec of Object.values(entry.keysByEpoch || {})) {
      if (rec.fingerprint === requestedFingerprint) {
        return { dekBase64: rec.dekBase64, epoch: rec.epoch, fingerprint: rec.fingerprint };
      }
    }
    if (entry.fingerprint === requestedFingerprint) {
      return { dekBase64: entry.dekBase64, epoch: entry.keyEpoch || 1, fingerprint: entry.fingerprint };
    }
    return null;
  }
  return {
    dekBase64: entry.dekBase64,
    epoch: entry.keyEpoch || 1,
    fingerprint: entry.fingerprint,
  };
}

function parseRecoveryKeyString(code: string): {
  uid: string;
  fingerprint: string;
  dekBase64: string;
  epoch: number;
  isReadableCode: boolean;
} {
  const trimmed = code.trim();
  const parts = trimmed.split(':');
  if ((parts[0] === 'GHAULE-KEY-V2' || parts[0] === 'GHAULE-KEY-V3') && parts.length >= 4) {
    return {
      uid: parts[1],
      fingerprint: parts[2],
      dekBase64: parts[3],
      epoch: parts[4] ? Math.max(1, Number(parts[4]) || 1) : 1,
      isReadableCode: false,
    };
  }
  throw new Error('Invalid Recovery Key format.');
}

async function sealKeyringForBundle(
  uid: string,
  entry: StoredVaultEntry,
  secret: string,
  mode: 'passphrase' | 'recovery_code'
): Promise<WrappedRecoveryKeyBundle> {
  const c = getWebCrypto();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const kek = await derivePassphraseKey(secret, salt, PBKDF2_ITERATIONS_V3);
  const aadCanonical = canonicalJsonString({
    v: 3,
    ownerUid: uid,
    purpose: 'cloud_key_escrow',
    mode,
    keyEpoch: entry.keyEpoch || 1,
    keyFingerprint: entry.fingerprint,
  });
  const aadBytes = new TextEncoder().encode(aadCanonical);
  const aadHash = await computeSha256Hex(aadBytes);
  const keyringJson = JSON.stringify({
    v: 3,
    uid,
    activeEpoch: entry.keyEpoch || 1,
    dekBase64: entry.dekBase64,
    fingerprint: entry.fingerprint,
    keysByEpoch: entry.keysByEpoch,
  });

  const wrappedBuffer = await c.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aadBytes) },
    kek,
    toArrayBuffer(new TextEncoder().encode(keyringJson))
  );

  return {
    v: 3,
    ownerUid: uid,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS_V3,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    wrappedKeyCiphertext: bytesToBase64(new Uint8Array(wrappedBuffer)),
    keyFingerprint: entry.fingerprint,
    keyEpoch: entry.keyEpoch || 1,
    aadHash,
    mode,
    createdAt: Date.now(),
  };
}

export const userDriveCrypto = {
  async sha256(text: string): Promise<string> {
    return computeSha256Hex(text);
  },

  isE2eeEnvelope(value: unknown): value is E2eeCipherEnvelopeV3 | EncryptedDriveEnvelope {
    if (!value || typeof value !== 'object') return false;
    const obj = value as Record<string, any>;
    if (obj.__e2ee === true && obj.alg === 'AES-256-GCM' && obj.iv && obj.ciphertext) {
      return true;
    }
    return obj.v === 2 && obj.alg === 'AES-256-GCM' && Boolean(obj.iv && obj.ciphertext && obj.ownerUid);
  },

  /**
   * Returns an existing user-controlled 256-bit DEK + keyring or initializes one locally for `uid`.
   * Encryption keys are strictly local to the user (wrapped by non-extractable Device KEK) and
   * NEVER stored plaintext in Firestore or localStorage.
   */
  async ensureUserVaultKey(uid: string): Promise<StoredVaultEntry> {
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Encryption vault requires a signed-in user account.');
    }

    const inflight = ensureVaultInFlight.get(uid);
    if (inflight) {
      return inflight;
    }

    const task = (async (): Promise<StoredVaultEntry> => {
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

      // Adopt native Android Keystore key if initialized first in native layer
      try {
        const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
        if (androidSync?.ensureVaultKeyCode) {
          const nativeCode = String(androidSync.ensureVaultKeyCode(uid) || '').trim();
          if (nativeCode.startsWith(`GHAULE-KEY-V2:${uid}:`) || nativeCode.startsWith(`GHAULE-KEY-V3:${uid}:`)) {
            await this.importRecoveryKeyCode(uid, nativeCode);
            const adopted = await readVaultEntry(uid);
            if (adopted) return adopted;
          }
        }
      } catch {}

      const c = getWebCrypto();
      const dekBytes = new Uint8Array(32);
      c.getRandomValues(dekBytes);
      const now = Date.now();
      const dekBase64 = bytesToBase64(dekBytes);
      const fingerprint = await computeKeyFingerprint(dekBytes);

      const entry: StoredVaultEntry = {
        uid,
        dekBase64,
        fingerprint,
        keyEpoch: 1,
        keysByEpoch: {
          1: {
            epoch: 1,
            dekBase64,
            fingerprint,
            createdAt: now,
          },
        },
        hasRecoveryPassphrase: false,
        hasRecoveryCode: false,
        updatedAt: now,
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
    })().finally(() => {
      ensureVaultInFlight.delete(uid);
    });

    ensureVaultInFlight.set(uid, task);
    return task;
  },

  async hasVaultKey(uid: string): Promise<boolean> {
    const entry = await readVaultEntry(uid);
    return Boolean(entry?.dekBase64);
  },

  async getVaultStatus(uid: string | null | undefined): Promise<{
    ready: boolean;
    fingerprint: string | null;
    keyEpoch: number;
    epochCount: number;
    hasRecoveryPassphrase: boolean;
    hasRecoveryCode: boolean;
    wrappedBundle: WrappedRecoveryKeyBundle | null;
    recoveryCodeBundle: WrappedRecoveryKeyBundle | null;
  }> {
    if (!uid || uid.startsWith('guest_')) {
      return {
        ready: false,
        fingerprint: null,
        keyEpoch: 0,
        epochCount: 0,
        hasRecoveryPassphrase: false,
        hasRecoveryCode: false,
        wrappedBundle: null,
        recoveryCodeBundle: null,
      };
    }
    const existing = await readVaultEntry(uid);
    if (!existing) {
      return {
        ready: false,
        fingerprint: null,
        keyEpoch: 0,
        epochCount: 0,
        hasRecoveryPassphrase: false,
        hasRecoveryCode: false,
        wrappedBundle: null,
        recoveryCodeBundle: null,
      };
    }
    return {
      ready: true,
      fingerprint: existing.fingerprint,
      keyEpoch: existing.keyEpoch || 1,
      epochCount: Object.keys(existing.keysByEpoch || {}).length || 1,
      hasRecoveryPassphrase: existing.hasRecoveryPassphrase,
      hasRecoveryCode: Boolean(existing.hasRecoveryCode),
      wrappedBundle: existing.wrappedBundle || null,
      recoveryCodeBundle: existing.recoveryCodeBundle || null,
    };
  },

  getCachedVaultStatus(uid: string | null | undefined): {
    ready: boolean;
    fingerprint: string | null;
    keyEpoch: number;
    hasRecoveryPassphrase: boolean;
    hasRecoveryCode: boolean;
  } {
    if (!uid || uid.startsWith('guest_')) {
      return {
        ready: false,
        fingerprint: null,
        keyEpoch: 0,
        hasRecoveryPassphrase: false,
        hasRecoveryCode: false,
      };
    }
    const cached = memoryVaultCache.get(uid);
    if (cached?.dekBase64) {
      return {
        ready: true,
        fingerprint: cached.fingerprint,
        keyEpoch: cached.keyEpoch || 1,
        hasRecoveryPassphrase: Boolean(cached.hasRecoveryPassphrase),
        hasRecoveryCode: Boolean(cached.hasRecoveryCode),
      };
    }
    try {
      if (typeof localStorage !== 'undefined') {
        const rawMeta = localStorage.getItem(`${LS_WRAPPED_META_PREFIX}${uid}`);
        if (rawMeta) {
          const parsed = JSON.parse(rawMeta) as Partial<PersistedWrappedVaultRecord>;
          if (parsed?.uid === uid && parsed?.fingerprint) {
            return {
              ready: true,
              fingerprint: parsed.fingerprint,
              keyEpoch: Number(parsed.keyEpoch || 1),
              hasRecoveryPassphrase: Boolean(parsed.hasRecoveryPassphrase),
              hasRecoveryCode: Boolean(parsed.hasRecoveryCode),
            };
          }
        }
      }
    } catch {}
    return {
      ready: false,
      fingerprint: null,
      keyEpoch: 0,
      hasRecoveryPassphrase: false,
      hasRecoveryCode: false,
    };
  },

  /**
   * V3 Record-Level Authenticated E2EE with canonical AAD binding and pre-decrypt SHA-256 verification.
   */
  async encryptRecordPayload(
    uid: string,
    params: {
      module: string;
      recordId: string;
      version: number;
      payload: unknown;
    }
  ): Promise<E2eeCipherEnvelopeV3> {
    const entry = await this.ensureUserVaultKey(uid);
    const keyEpoch = entry.keyEpoch || 1;
    const keyFingerprint = entry.fingerprint;
    const dekBytes = base64ToBytes(entry.dekBase64);
    const key = await importAesKeyFromRawBytes(dekBytes);

    const moduleName = String(params.module || 'savedRecords');
    const recordId = String(params.recordId || '');
    const version = Math.max(1, Math.floor(Number(params.version || 1)));

    const canonicalAad = canonicalJsonString({
      v: 3,
      ownerUid: uid,
      module: moduleName,
      recordId,
      version,
      keyEpoch,
      keyFingerprint,
    });
    const aadBytes = new TextEncoder().encode(canonicalAad);
    const aadHash = await computeSha256Hex(aadBytes);

    const plaintext = JSON.stringify(params.payload ?? {});
    const plaintextHash = await computeSha256Hex(plaintext);
    const encoded = new TextEncoder().encode(plaintext);

    const c = getWebCrypto();
    const iv = c.getRandomValues(new Uint8Array(12));
    const cipherBuffer = await c.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(iv),
        additionalData: toArrayBuffer(aadBytes),
      },
      key,
      toArrayBuffer(encoded)
    );

    const cipherBytes = new Uint8Array(cipherBuffer);
    const ciphertextHash = await computeSha256Hex(cipherBytes);

    return {
      __e2ee: true,
      v: 3,
      alg: 'AES-256-GCM',
      ownerUid: uid,
      module: moduleName,
      recordId,
      version,
      keyEpoch,
      keyFingerprint,
      iv: bytesToBase64(iv),
      aadHash,
      ciphertextHash,
      plaintextHash,
      ciphertext: bytesToBase64(cipherBytes),
      encryptedAt: Date.now(),
    };
  },

  /**
   * Verifies ciphertext SHA-256 and AAD metadata hash BEFORE decrypting AES-256-GCM.
   * Supports key rotation history (`keyEpoch`) and fails closed on tampering or missing key.
   */
  async decryptRecordPayload<T = any>(
    uid: string,
    envelope: E2eeCipherEnvelopeV3 | EncryptedDriveEnvelope,
    expectedMeta?: { module?: string; recordId?: string; version?: number }
  ): Promise<T> {
    if (!envelope || typeof envelope !== 'object') {
      throw new Error('Invalid encrypted record envelope.');
    }
    if ((envelope as any).v === 2 && !(envelope as any).__e2ee) {
      return await this.decryptJson<T>(uid, envelope as EncryptedDriveEnvelope);
    }

    const env = envelope as E2eeCipherEnvelopeV3;
    if (env.alg !== 'AES-256-GCM' || !env.iv || !env.ciphertext || !env.aadHash || !env.ciphertextHash) {
      throw new Error('Malformed v3 encrypted record envelope.');
    }
    if (env.ownerUid !== uid) {
      throw new Error('UID isolation violation: encrypted record belongs to a different account.');
    }
    if (expectedMeta?.module && env.module && expectedMeta.module !== env.module) {
      throw new Error('E2EE AAD mismatch: module verification failed.');
    }
    if (expectedMeta?.recordId && env.recordId && expectedMeta.recordId !== env.recordId) {
      throw new Error('E2EE AAD mismatch: recordId verification failed.');
    }

    const cipherBytes = base64ToBytes(env.ciphertext);
    const actualCipherHash = await computeSha256Hex(cipherBytes);
    if (actualCipherHash !== env.ciphertextHash) {
      throw new Error('E2EE integrity check failed: ciphertext hash mismatch before decryption.');
    }

    const canonicalAad = canonicalJsonString({
      v: 3,
      ownerUid: env.ownerUid,
      module: env.module,
      recordId: env.recordId,
      version: Math.max(1, Math.floor(Number(env.version || 1))),
      keyEpoch: Math.max(1, Math.floor(Number(env.keyEpoch || 1))),
      keyFingerprint: env.keyFingerprint,
    });
    const aadBytes = new TextEncoder().encode(canonicalAad);
    const actualAadHash = await computeSha256Hex(aadBytes);
    if (actualAadHash !== env.aadHash) {
      throw new Error('E2EE metadata integrity failed: AAD hash mismatch.');
    }

    const entry = await readVaultEntry(uid);
    if (!entry) {
      const err: any = new Error(
        'E2EE_KEY_LOCKED: Encryption key not unlocked on this device. Enter your Recovery Key or Passphrase.'
      );
      err.code = 'E2EE_KEY_LOCKED';
      throw err;
    }

    const matchedKey = resolveKeyForEpoch(entry, env.keyEpoch, env.keyFingerprint);
    if (!matchedKey) {
      const err: any = new Error(
        `E2EE_KEY_LOCKED: Key epoch ${env.keyEpoch} (${env.keyFingerprint}) is not present in this device keyring.`
      );
      err.code = 'E2EE_KEY_LOCKED';
      throw err;
    }

    const key = await importAesKeyFromRawBytes(base64ToBytes(matchedKey.dekBase64));
    let plainBuffer: ArrayBuffer;
    try {
      plainBuffer = await getWebCrypto().subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(base64ToBytes(env.iv)),
          additionalData: toArrayBuffer(aadBytes),
        },
        key,
        toArrayBuffer(cipherBytes)
      );
    } catch {
      throw new Error('AES-256-GCM authentication tag verification failed during decryption.');
    }

    const plaintext = new TextDecoder().decode(plainBuffer);
    if (env.plaintextHash) {
      const actualPlainHash = await computeSha256Hex(plaintext);
      if (actualPlainHash !== env.plaintextHash) {
        throw new Error('SHA-256 plaintext integrity verification failed after decryption.');
      }
    }

    return JSON.parse(plaintext) as T;
  },

  /**
   * Binary attachment E2EE packet (`GENC3\0` + header + AES-256-GCM ciphertext with storagePath AAD).
   */
  async encryptAttachmentBytes(
    uid: string,
    plainBytes: Uint8Array,
    meta: { storagePath: string; mimeType: string }
  ): Promise<Uint8Array> {
    const entry = await this.ensureUserVaultKey(uid);
    const keyEpoch = entry.keyEpoch || 1;
    const keyFingerprint = entry.fingerprint;
    const key = await importAesKeyFromRawBytes(base64ToBytes(entry.dekBase64));

    const aadCanonical = canonicalJsonString({
      v: 3,
      ownerUid: uid,
      purpose: 'attachment',
      storagePath: meta.storagePath,
      mimeType: meta.mimeType,
      keyEpoch,
      keyFingerprint,
    });
    const aadBytes = new TextEncoder().encode(aadCanonical);
    const aadHash = await computeSha256Hex(aadBytes);
    const c = getWebCrypto();
    const iv = c.getRandomValues(new Uint8Array(12));
    const cipherBuffer = await c.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aadBytes) },
      key,
      toArrayBuffer(plainBytes)
    );
    const cipherBytes = new Uint8Array(cipherBuffer);
    const ciphertextHash = await computeSha256Hex(cipherBytes);

    const headerObj = {
      v: 3,
      alg: 'AES-256-GCM',
      ownerUid: uid,
      storagePath: meta.storagePath,
      mimeType: meta.mimeType,
      keyEpoch,
      keyFingerprint,
      iv: bytesToBase64(iv),
      aadHash,
      ciphertextHash,
      encryptedAt: Date.now(),
    };
    const headerBytes = new TextEncoder().encode(JSON.stringify(headerObj));
    const out = new Uint8Array(ATTACHMENT_MAGIC.length + 4 + headerBytes.length + cipherBytes.length);
    out.set(ATTACHMENT_MAGIC, 0);
    const view = new DataView(out.buffer);
    view.setUint32(ATTACHMENT_MAGIC.length, headerBytes.length, false);
    out.set(headerBytes, ATTACHMENT_MAGIC.length + 4);
    out.set(cipherBytes, ATTACHMENT_MAGIC.length + 4 + headerBytes.length);
    return out;
  },

  isEncryptedAttachmentPacket(bytes: Uint8Array): boolean {
    if (!bytes || bytes.length < ATTACHMENT_MAGIC.length + 4) return false;
    for (let i = 0; i < ATTACHMENT_MAGIC.length; i += 1) {
      if (bytes[i] !== ATTACHMENT_MAGIC[i]) return false;
    }
    return true;
  },

  async decryptAttachmentBytes(
    uid: string,
    packetBytes: Uint8Array,
    expectedStoragePath?: string
  ): Promise<{ bytes: Uint8Array; mimeType: string; storagePath: string }> {
    if (!this.isEncryptedAttachmentPacket(packetBytes)) {
      throw new Error('Not a valid GENC3 encrypted attachment.');
    }
    const view = new DataView(packetBytes.buffer, packetBytes.byteOffset, packetBytes.byteLength);
    const headerLen = view.getUint32(ATTACHMENT_MAGIC.length, false);
    const headerStart = ATTACHMENT_MAGIC.length + 4;
    const headerEnd = headerStart + headerLen;
    if (headerLen <= 0 || headerEnd > packetBytes.length) {
      throw new Error('Corrupt encrypted attachment header.');
    }
    const header = JSON.parse(new TextDecoder().decode(packetBytes.subarray(headerStart, headerEnd)));
    if (!header || header.ownerUid !== uid) {
      throw new Error('UID isolation violation: encrypted attachment belongs to another user.');
    }
    if (expectedStoragePath && header.storagePath && header.storagePath !== expectedStoragePath) {
      throw new Error('Attachment path verification failed.');
    }

    const cipherBytes = packetBytes.subarray(headerEnd);
    const actualCipherHash = await computeSha256Hex(cipherBytes);
    if (actualCipherHash !== header.ciphertextHash) {
      throw new Error('Encrypted attachment integrity verification failed.');
    }

    const aadCanonical = canonicalJsonString({
      v: 3,
      ownerUid: header.ownerUid,
      purpose: 'attachment',
      storagePath: header.storagePath,
      mimeType: header.mimeType,
      keyEpoch: Number(header.keyEpoch || 1),
      keyFingerprint: header.keyFingerprint,
    });
    const aadBytes = new TextEncoder().encode(aadCanonical);
    const actualAadHash = await computeSha256Hex(aadBytes);
    if (actualAadHash !== header.aadHash) {
      throw new Error('Encrypted attachment AAD verification failed.');
    }

    const entry = await readVaultEntry(uid);
    if (!entry) {
      const err: any = new Error('E2EE_KEY_LOCKED: Encryption key required to decrypt attachment.');
      err.code = 'E2EE_KEY_LOCKED';
      throw err;
    }
    const matched = resolveKeyForEpoch(entry, header.keyEpoch, header.keyFingerprint);
    if (!matched) {
      const err: any = new Error('E2EE_KEY_LOCKED: Matching attachment encryption epoch missing.');
      err.code = 'E2EE_KEY_LOCKED';
      throw err;
    }

    const key = await importAesKeyFromRawBytes(base64ToBytes(matched.dekBase64));
    const plainBuffer = await getWebCrypto().subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(base64ToBytes(header.iv)),
        additionalData: toArrayBuffer(aadBytes),
      },
      key,
      toArrayBuffer(cipherBytes)
    );

    return {
      bytes: new Uint8Array(plainBuffer),
      mimeType: String(header.mimeType || 'application/octet-stream'),
      storagePath: String(header.storagePath || ''),
    };
  },

  /**
   * Legacy v2-compatible JSON encryption (used by backup JSON & Drive export).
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
   * Decrypts and integrity-verifies an AES-256-GCM JSON envelope (v2 or v3) belonging to `uid`.
   */
  async decryptJson<T = any>(
    uid: string,
    envelope: EncryptedDriveEnvelope | E2eeCipherEnvelopeV3
  ): Promise<T> {
    if (!envelope || envelope.alg !== 'AES-256-GCM' || !envelope.iv || !envelope.ciphertext) {
      throw new Error('Invalid encrypted Drive envelope.');
    }
    if ((envelope as any).v === 3 && (envelope as any).__e2ee === true) {
      return await this.decryptRecordPayload<T>(uid, envelope as E2eeCipherEnvelopeV3);
    }
    const env = envelope as EncryptedDriveEnvelope;
    if (env.ownerUid && env.ownerUid !== uid) {
      throw new Error('UID isolation violation: encrypted record belongs to a different account.');
    }

    const entry = await readVaultEntry(uid);
    if (!entry) {
      throw new Error(
        'Encryption key not unlocked on this device. Enter your Recovery Passphrase or Recovery Key.'
      );
    }

    const matched = resolveKeyForEpoch(entry, undefined, env.keyFingerprint) || {
      dekBase64: entry.dekBase64,
      epoch: entry.keyEpoch || 1,
      fingerprint: entry.fingerprint,
    };
    const key = await importAesKeyFromRawBytes(base64ToBytes(matched.dekBase64));
    const iv = base64ToBytes(env.iv);
    const cipherBytes = base64ToBytes(env.ciphertext);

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
    if (env.checksum) {
      const actual = await computeSha256Hex(plaintext);
      if (actual !== env.checksum) {
        throw new Error('SHA-256 integrity verification failed for decrypted record.');
      }
    }

    return JSON.parse(plaintext) as T;
  },

  /**
   * Key Rotation: Generates a new 256-bit DEK with incremented `keyEpoch`, while keeping prior epoch keys
   * in the device keyring so existing records stay readable and can be re-encrypted to the new epoch.
   */
  async rotateAccountEncryptionKey(
    uid: string,
    options?: { recoveryPassphrase?: string }
  ): Promise<{
    previousEpoch: number;
    newEpoch: number;
    previousFingerprint: string;
    newFingerprint: string;
    updatedBundle?: WrappedRecoveryKeyBundle;
  }> {
    const existing = await this.ensureUserVaultKey(uid);
    const c = getWebCrypto();
    const newDekBytes = new Uint8Array(32);
    c.getRandomValues(newDekBytes);
    const now = Date.now();
    const newDekBase64 = bytesToBase64(newDekBytes);
    const newFingerprint = await computeKeyFingerprint(newDekBytes);
    const previousEpoch = existing.keyEpoch || 1;
    const newEpoch = previousEpoch + 1;

    const nextKeysByEpoch: Record<number, KeyEpochRecord> = {
      ...normalizeKeysByEpoch(
        existing.keysByEpoch,
        previousEpoch,
        existing.dekBase64,
        existing.fingerprint,
        existing.updatedAt
      ),
      [newEpoch]: {
        epoch: newEpoch,
        dekBase64: newDekBase64,
        fingerprint: newFingerprint,
        createdAt: now,
      },
    };

    let updatedBundle = existing.wrappedBundle;
    const nextEntry: StoredVaultEntry = {
      ...existing,
      dekBase64: newDekBase64,
      fingerprint: newFingerprint,
      keyEpoch: newEpoch,
      keysByEpoch: nextKeysByEpoch,
      updatedAt: now,
    };

    if (options?.recoveryPassphrase && options.recoveryPassphrase.trim().length >= 6) {
      updatedBundle = await sealKeyringForBundle(
        uid,
        nextEntry,
        options.recoveryPassphrase.trim(),
        'passphrase'
      );
      nextEntry.hasRecoveryPassphrase = true;
      nextEntry.wrappedBundle = updatedBundle;
    }

    await writeVaultEntry(nextEntry);

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(
        uid,
        `GHAULE-KEY-V2:${uid}:${nextEntry.fingerprint}:${nextEntry.dekBase64}`
      );
    } catch {}

    return {
      previousEpoch,
      newEpoch,
      previousFingerprint: existing.fingerprint,
      newFingerprint,
      updatedBundle,
    };
  },

  /**
   * Sets a user-chosen Recovery Passphrase that wraps the account's full keyring (all rotated epochs)
   * with PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM AAD.
   */
  async setRecoveryPassphrase(uid: string, passphrase: string): Promise<WrappedRecoveryKeyBundle> {
    const clean = passphrase.trim();
    if (clean.length < 6) {
      throw new Error('Recovery passphrase must be at least 6 characters.');
    }

    const entry = await this.ensureUserVaultKey(uid);
    const bundle = await sealKeyringForBundle(uid, entry, clean, 'passphrase');

    await writeVaultEntry({
      ...entry,
      hasRecoveryPassphrase: true,
      wrappedBundle: bundle,
      updatedAt: Date.now(),
    });

    return bundle;
  },

  /**
   * Unwraps a user's wrapped DEK / keyring bundle (v2 or v3) on a new device using their Recovery Passphrase or Recovery Code.
   */
  async unlockWithRecoveryPassphrase(
    uid: string,
    passphrase: string,
    bundle: WrappedRecoveryKeyBundle
  ): Promise<{ fingerprint: string; keyEpoch: number; epochCount: number }> {
    if (!bundle || bundle.ownerUid !== uid) {
      throw new Error('Recovery bundle does not match active account UID.');
    }

    const c = getWebCrypto();
    const salt = base64ToBytes(bundle.salt);
    const iv = base64ToBytes(bundle.iv);
    const kek = await derivePassphraseKey(
      passphrase.trim(),
      salt,
      bundle.iterations || PBKDF2_ITERATIONS_V2
    );

    let aadBytes: Uint8Array | undefined;
    if (bundle.v === 3 && bundle.aadHash) {
      const aadCanonical = canonicalJsonString({
        v: 3,
        ownerUid: uid,
        purpose: 'cloud_key_escrow',
        mode: bundle.mode || 'passphrase',
        keyEpoch: bundle.keyEpoch || 1,
        keyFingerprint: bundle.keyFingerprint,
      });
      aadBytes = new TextEncoder().encode(aadCanonical);
      const actualAadHash = await computeSha256Hex(aadBytes);
      if (actualAadHash !== bundle.aadHash) {
        throw new Error('Recovery bundle AAD verification failed.');
      }
    }

    let unwrappedBuffer: ArrayBuffer;
    try {
      unwrappedBuffer = await c.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          ...(aadBytes ? { additionalData: toArrayBuffer(aadBytes) } : {}),
        },
        kek,
        toArrayBuffer(base64ToBytes(bundle.wrappedKeyCiphertext))
      );
    } catch {
      throw new Error('Incorrect Recovery Passphrase. Could not unlock encryption key.');
    }

    const rawBytes = new Uint8Array(unwrappedBuffer);
    if (bundle.v === 3) {
      const decoded = JSON.parse(new TextDecoder().decode(rawBytes));
      if (!decoded || decoded.uid !== uid || !decoded.dekBase64) {
        throw new Error('Corrupt recovered keyring payload.');
      }
      const fingerprint = await computeKeyFingerprint(base64ToBytes(decoded.dekBase64));
      if (bundle.keyFingerprint && fingerprint !== bundle.keyFingerprint) {
        throw new Error('Recovered encryption key fingerprint mismatch.');
      }
      const keyEpoch = Number(decoded.activeEpoch || bundle.keyEpoch || 1);
      const keysByEpoch = normalizeKeysByEpoch(
        decoded.keysByEpoch,
        keyEpoch,
        decoded.dekBase64,
        fingerprint,
        Date.now()
      );
      await writeVaultEntry({
        uid,
        dekBase64: decoded.dekBase64,
        fingerprint,
        keyEpoch,
        keysByEpoch,
        hasRecoveryPassphrase: bundle.mode !== 'recovery_code',
        hasRecoveryCode: bundle.mode === 'recovery_code',
        wrappedBundle: bundle.mode === 'recovery_code' ? undefined : bundle,
        recoveryCodeBundle: bundle.mode === 'recovery_code' ? bundle : undefined,
        updatedAt: Date.now(),
      });
      try {
        const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
        androidSync?.importRecoveryKeyCode?.(uid, `GHAULE-KEY-V2:${uid}:${fingerprint}:${decoded.dekBase64}`);
      } catch {}
      return {
        fingerprint,
        keyEpoch,
        epochCount: Object.keys(keysByEpoch).length,
      };
    }

    const fingerprint = await computeKeyFingerprint(rawBytes);
    if (bundle.keyFingerprint && fingerprint !== bundle.keyFingerprint) {
      throw new Error('Recovered encryption key fingerprint mismatch.');
    }

    const dekBase64 = bytesToBase64(rawBytes);
    await writeVaultEntry({
      uid,
      dekBase64,
      fingerprint,
      keyEpoch: 1,
      keysByEpoch: {
        1: { epoch: 1, dekBase64, fingerprint, createdAt: Date.now() },
      },
      hasRecoveryPassphrase: true,
      wrappedBundle: bundle,
      updatedAt: Date.now(),
    });

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(uid, `GHAULE-KEY-V2:${uid}:${fingerprint}:${dekBase64}`);
    } catch {}

    return { fingerprint, keyEpoch: 1, epochCount: 1 };
  },

  /**
   * Generates a standalone Recovery Code + sealed encrypted keyring bundle (safe to store in Firestore keyVault).
   */
  async createRecoveryKeyCodeEscrow(uid: string): Promise<{
    recoveryCode: string;
    bundle: WrappedRecoveryKeyBundle;
    recoveryCodeFingerprint: string;
  }> {
    const entry = await this.ensureUserVaultKey(uid);
    const c = getWebCrypto();
    const rawCode = c.getRandomValues(new Uint8Array(24));
    const hex = Array.from(rawCode)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join('');
    const groups = hex.match(/.{1,4}/g) || [hex];
    const recoveryCode = `GAULE-REC-${groups.slice(0, 6).join('-')}`;
    const bundle = await sealKeyringForBundle(uid, entry, recoveryCode, 'recovery_code');
    const recoveryCodeFingerprint = (await computeSha256Hex(recoveryCode)).slice(0, 16);

    await writeVaultEntry({
      ...entry,
      hasRecoveryCode: true,
      recoveryCodeFingerprint,
      recoveryCodeBundle: bundle,
      updatedAt: Date.now(),
    });

    return { recoveryCode, bundle, recoveryCodeFingerprint };
  },

  /**
   * Exports a portable user-controlled Recovery Key string for manual offline backup.
   */
  async exportRecoveryKeyCode(uid: string): Promise<string> {
    const entry = await this.ensureUserVaultKey(uid);
    return `GHAULE-KEY-V2:${uid}:${entry.fingerprint}:${entry.dekBase64}`;
  },

  /**
   * Imports a portable user-controlled Recovery Key string (`GHAULE-KEY-V2:...` or `GHAULE-KEY-V3:...`).
   */
  async importRecoveryKeyCode(
    uid: string,
    recoveryKeyCode: string
  ): Promise<{ fingerprint: string; keyEpoch: number }> {
    const parsed = parseRecoveryKeyString(recoveryKeyCode);
    if (parsed.uid !== uid) {
      throw new Error('Security check: Recovery Key belongs to a different account UID.');
    }
    const dekBytes = base64ToBytes(parsed.dekBase64);
    if (dekBytes.length !== 32) {
      throw new Error('Invalid 256-bit key length.');
    }
    const fingerprint = await computeKeyFingerprint(dekBytes);
    if (parsed.fingerprint && fingerprint !== parsed.fingerprint) {
      throw new Error('Recovery Key checksum/fingerprint verification failed.');
    }

    const existing = await readVaultEntry(uid);
    const mergedKeys: Record<number, KeyEpochRecord> = {
      ...(existing?.keysByEpoch || {}),
      [parsed.epoch]: {
        epoch: parsed.epoch,
        dekBase64: parsed.dekBase64,
        fingerprint,
        createdAt: Date.now(),
      },
    };
    const nextEpoch = Math.max(parsed.epoch, existing?.keyEpoch || 1);
    const activeKey = mergedKeys[nextEpoch] || {
      epoch: parsed.epoch,
      dekBase64: parsed.dekBase64,
      fingerprint,
      createdAt: Date.now(),
    };

    await writeVaultEntry({
      uid,
      dekBase64: activeKey.dekBase64,
      fingerprint: activeKey.fingerprint,
      keyEpoch: activeKey.epoch,
      keysByEpoch: mergedKeys,
      hasRecoveryPassphrase: existing?.hasRecoveryPassphrase || false,
      hasRecoveryCode: existing?.hasRecoveryCode || false,
      recoveryCodeFingerprint: existing?.recoveryCodeFingerprint,
      wrappedBundle: existing?.wrappedBundle,
      recoveryCodeBundle: existing?.recoveryCodeBundle,
      updatedAt: Date.now(),
    });

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(
        uid,
        `GHAULE-KEY-V2:${uid}:${activeKey.fingerprint}:${activeKey.dekBase64}`
      );
    } catch {}

    return { fingerprint: activeKey.fingerprint, keyEpoch: activeKey.epoch };
  },

  /**
   * Non-extractable ECDH P-256 device identity for encrypted device-to-device key grants (max 5 devices).
   */
  async getOrCreateDevicePublicIdentity(
    uid: string,
    deviceId: string
  ): Promise<{ publicKeyJwk: JsonWebKey }> {
    const c = getWebCrypto();
    const rowId = `ecdh_${uid}_${deviceId}`;
    const idb = await openVaultV3Idb();

    if (idb) {
      try {
        const existing = await new Promise<StoredDeviceWrappingKeyRow | null>((resolve) => {
          const tx = idb.transaction(IDB_STORE_DEVICE_KEYS, 'readonly');
          const req = tx.objectStore(IDB_STORE_DEVICE_KEYS).get(rowId);
          req.onsuccess = () => resolve((req.result as StoredDeviceWrappingKeyRow) || null);
          req.onerror = () => resolve(null);
        });
        if (existing?.ecdhPrivateKey && existing?.ecdhPublicKeyJwk) {
          return { publicKeyJwk: existing.ecdhPublicKeyJwk };
        }
      } catch {}
    } else if (ephemeralEcdhPairs.has(rowId)) {
      return { publicKeyJwk: ephemeralEcdhPairs.get(rowId)!.publicKeyJwk };
    }

    const pair = await c.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      false, // private key non-extractable
      ['deriveKey', 'deriveBits']
    );
    const publicKeyJwk = await c.subtle.exportKey('jwk', pair.publicKey);

    if (idb) {
      try {
        await new Promise<void>((resolve) => {
          const tx = idb.transaction(IDB_STORE_DEVICE_KEYS, 'readwrite');
          tx.objectStore(IDB_STORE_DEVICE_KEYS).put({
            id: rowId,
            uid,
            ecdhPrivateKey: pair.privateKey,
            ecdhPublicKeyJwk: publicKeyJwk,
            createdAt: Date.now(),
          } satisfies StoredDeviceWrappingKeyRow);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch {}
    } else {
      ephemeralEcdhPairs.set(rowId, { privateKey: pair.privateKey, publicKeyJwk });
    }

    return { publicKeyJwk };
  },

  /**
   * Authorizes another device (`targetDeviceId`) by sealing the account keyring with ECDH P-256 + HKDF-SHA256 + AES-256-GCM.
   */
  async createEncryptedDeviceKeyGrant(
    uid: string,
    senderDeviceId: string,
    targetDeviceId: string,
    targetPublicKeyJwk: JsonWebKey
  ): Promise<EncryptedDeviceKeyGrant> {
    const c = getWebCrypto();
    const entry = await this.ensureUserVaultKey(uid);

    // Generate an ephemeral ECDH P-256 sender keypair for Perfect Forward Secrecy on the grant
    const ephPair = await c.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const senderPublicKeyJwk = await c.subtle.exportKey('jwk', ephPair.publicKey);
    const targetPubKey = await c.subtle.importKey(
      'jwk',
      targetPublicKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );

    const sharedBits = await c.subtle.deriveBits(
      { name: 'ECDH', public: targetPubKey },
      ephPair.privateKey,
      256
    );
    const hkdfKey = await c.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const infoBytes = new TextEncoder().encode(`gaule-device-grant:${uid}:${targetDeviceId}`);
    const aesGrantKey = await c.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new TextEncoder().encode('gaule-ecdh-v3'),
        info: toArrayBuffer(infoBytes),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );

    const aadCanonical = canonicalJsonString({
      v: 3,
      ownerUid: uid,
      senderDeviceId,
      targetDeviceId,
      purpose: 'device_key_grant',
      keyEpoch: entry.keyEpoch || 1,
      keyFingerprint: entry.fingerprint,
    });
    const aadBytes = new TextEncoder().encode(aadCanonical);
    const aadHash = await computeSha256Hex(aadBytes);
    const iv = c.getRandomValues(new Uint8Array(12));
    const keyringJson = JSON.stringify({
      v: 3,
      uid,
      activeEpoch: entry.keyEpoch || 1,
      dekBase64: entry.dekBase64,
      fingerprint: entry.fingerprint,
      keysByEpoch: entry.keysByEpoch,
    });

    const cipherBuf = await c.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(aadBytes) },
      aesGrantKey,
      toArrayBuffer(new TextEncoder().encode(keyringJson))
    );
    const cipherBytes = new Uint8Array(cipherBuf);

    return {
      v: 3,
      alg: 'ECDH-P256-HKDF-AES256GCM',
      ownerUid: uid,
      senderDeviceId,
      senderPublicKeyJwk,
      targetDeviceId,
      iv: bytesToBase64(iv),
      aadHash,
      ciphertextHash: await computeSha256Hex(cipherBytes),
      wrappedKeyringCiphertext: bytesToBase64(cipherBytes),
      keyEpoch: entry.keyEpoch || 1,
      keyFingerprint: entry.fingerprint,
      createdAt: Date.now(),
    };
  },

  /**
   * Unwraps an ECDH-sealed device key grant on the authorized target device.
   */
  async acceptEncryptedDeviceKeyGrant(
    uid: string,
    currentDeviceId: string,
    grant: EncryptedDeviceKeyGrant
  ): Promise<{ fingerprint: string; keyEpoch: number; epochCount: number }> {
    if (!grant || grant.ownerUid !== uid || grant.targetDeviceId !== currentDeviceId) {
      throw new Error('Device key grant ownership or target device verification failed.');
    }

    const rowId = `ecdh_${uid}_${currentDeviceId}`;
    let privKey: CryptoKey | undefined;
    const idb = await openVaultV3Idb();
    if (idb) {
      const row = await new Promise<StoredDeviceWrappingKeyRow | null>((resolve) => {
        const tx = idb.transaction(IDB_STORE_DEVICE_KEYS, 'readonly');
        const req = tx.objectStore(IDB_STORE_DEVICE_KEYS).get(rowId);
        req.onsuccess = () => resolve((req.result as StoredDeviceWrappingKeyRow) || null);
        req.onerror = () => resolve(null);
      });
      privKey = row?.ecdhPrivateKey;
    } else {
      privKey = ephemeralEcdhPairs.get(rowId)?.privateKey;
    }

    if (!privKey) {
      throw new Error('Device identity private key not found on this device.');
    }

    const cipherBytes = base64ToBytes(grant.wrappedKeyringCiphertext);
    const actualCipherHash = await computeSha256Hex(cipherBytes);
    if (actualCipherHash !== grant.ciphertextHash) {
      throw new Error('Device key grant ciphertext integrity verification failed.');
    }

    const aadCanonical = canonicalJsonString({
      v: 3,
      ownerUid: grant.ownerUid,
      senderDeviceId: grant.senderDeviceId,
      targetDeviceId: grant.targetDeviceId,
      purpose: 'device_key_grant',
      keyEpoch: grant.keyEpoch,
      keyFingerprint: grant.keyFingerprint,
    });
    const aadBytes = new TextEncoder().encode(aadCanonical);
    if ((await computeSha256Hex(aadBytes)) !== grant.aadHash) {
      throw new Error('Device key grant AAD verification failed.');
    }

    const c = getWebCrypto();
    const senderPub = await c.subtle.importKey(
      'jwk',
      grant.senderPublicKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const sharedBits = await c.subtle.deriveBits(
      { name: 'ECDH', public: senderPub },
      privKey,
      256
    );
    const hkdfKey = await c.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const infoBytes = new TextEncoder().encode(`gaule-device-grant:${uid}:${currentDeviceId}`);
    const aesGrantKey = await c.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new TextEncoder().encode('gaule-ecdh-v3'),
        info: toArrayBuffer(infoBytes),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    const plainBuffer = await c.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(base64ToBytes(grant.iv)),
        additionalData: toArrayBuffer(aadBytes),
      },
      aesGrantKey,
      toArrayBuffer(cipherBytes)
    );
    const decoded = JSON.parse(new TextDecoder().decode(plainBuffer));
    if (!decoded || decoded.uid !== uid || !decoded.dekBase64) {
      throw new Error('Invalid decrypted keyring inside device grant.');
    }

    const keyEpoch = Number(decoded.activeEpoch || grant.keyEpoch || 1);
    const keysByEpoch = normalizeKeysByEpoch(
      decoded.keysByEpoch,
      keyEpoch,
      decoded.dekBase64,
      decoded.fingerprint || grant.keyFingerprint,
      Date.now()
    );
    const existing = await readVaultEntry(uid);
    await writeVaultEntry({
      uid,
      dekBase64: decoded.dekBase64,
      fingerprint: decoded.fingerprint || grant.keyFingerprint,
      keyEpoch,
      keysByEpoch,
      hasRecoveryPassphrase: existing?.hasRecoveryPassphrase || false,
      hasRecoveryCode: existing?.hasRecoveryCode || false,
      recoveryCodeFingerprint: existing?.recoveryCodeFingerprint,
      wrappedBundle: existing?.wrappedBundle,
      recoveryCodeBundle: existing?.recoveryCodeBundle,
      updatedAt: Date.now(),
    });

    try {
      const androidSync = typeof window !== 'undefined' ? (window as any).AndroidSync : undefined;
      androidSync?.importRecoveryKeyCode?.(
        uid,
        `GHAULE-KEY-V2:${uid}:${decoded.fingerprint || grant.keyFingerprint}:${decoded.dekBase64}`
      );
    } catch {}

    return {
      fingerprint: decoded.fingerprint || grant.keyFingerprint,
      keyEpoch,
      epochCount: Object.keys(keysByEpoch).length,
    };
  },

  /**
   * Completely purges all local encryption keys, wrapped keyrings, device wrapping keys,
   * ECDH device pairs, and legacy vault entries for `uid` (used by Complete Delete All My Data).
   */
  async purgeUserVault(uid: string): Promise<void> {
    if (!uid) return;
    ensureVaultInFlight.delete(uid);
    memoryVaultCache.delete(uid);

    for (const k of Array.from(ephemeralTestDeviceKeys.keys())) {
      if (k === `kek_${uid}` || k.startsWith(`ecdh_${uid}_`)) {
        ephemeralTestDeviceKeys.delete(k);
      }
    }
    for (const k of Array.from(ephemeralEcdhPairs.keys())) {
      if (k.startsWith(`ecdh_${uid}_`)) {
        ephemeralEcdhPairs.delete(k);
      }
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${LS_LEGACY_DEK_PREFIX}${uid}`);
        localStorage.removeItem(`${LS_WRAPPED_META_PREFIX}${uid}`);
      }
    } catch {}

    const idb = await openVaultV3Idb();
    if (idb) {
      try {
        await new Promise<void>((resolve) => {
          const tx = idb.transaction([IDB_STORE_KEYRINGS, IDB_STORE_DEVICE_KEYS], 'readwrite');
          tx.objectStore(IDB_STORE_KEYRINGS).delete(uid);
          const dkStore = tx.objectStore(IDB_STORE_DEVICE_KEYS);
          dkStore.delete(`kek_${uid}`);
          const cursorReq = dkStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            const row = cursor.value as StoredDeviceWrappingKeyRow;
            if (row?.uid === uid) {
              cursor.delete();
            }
            cursor.continue();
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      } catch {}
    }

    // Remove legacy v2 IDB entry if present
    if (typeof indexedDB !== 'undefined') {
      try {
        const legacyDb = await new Promise<IDBDatabase | null>((resolve) => {
          const req = indexedDB.open(IDB_NAME_LEGACY, 1);
          req.onupgradeneeded = () => resolve(null);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        });
        if (legacyDb && legacyDb.objectStoreNames.contains('user_vault_keys')) {
          await new Promise<void>((resolve) => {
            const tx = legacyDb.transaction('user_vault_keys', 'readwrite');
            tx.objectStore('user_vault_keys').delete(uid);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
        }
        try { legacyDb?.close(); } catch {}
      } catch {}
    }
  },

  /**
   * Clears in-memory key cache for an account (wrapped local IndexedDB vault persists across restarts).
   */
  clearMemoryCache(uid?: string) {
    if (uid) {
      ensureVaultInFlight.delete(uid);
      memoryVaultCache.delete(uid);
    } else {
      ensureVaultInFlight.clear();
      memoryVaultCache.clear();
    }
  },
};
