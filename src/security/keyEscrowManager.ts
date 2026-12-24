/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ADVANCED ENCRYPTION KEY ESCROW, LOST-PHONE RECOVERY & MULTI-DEVICE GRANT MANAGER
 *
 * Security Invariants:
 * 1. NEVER stores plaintext encryption keys in Firestore or logs.
 * 2. Cloud recovery vault stores ONLY PBKDF2-SHA256 + AES-256-GCM wrapped bundles
 *    (`users/{uid}/keyVault/passphrase` & `users/{uid}/keyVault/recoveryCode`) and
 *    per-device ECDH P-256 public keys (`pubkey_{deviceId}`) / ephemeral encrypted grants
 *    (`grant_{targetDeviceId}`).
 * 3. Lost-device revocation revokes the lost device, removes its pending device grant,
 *    and rotates the account DEK (`keyEpoch + 1`).
 */

import { collection, deleteDoc, doc, getDoc, getDocs, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import { sanitizeForFirestore } from '../firebase/firestoreSanitizer';
import {
  EncryptedDeviceKeyGrant,
  userDriveCrypto,
  WrappedRecoveryKeyBundle,
} from './userDriveCrypto';
import { offlineRoomDb } from '../utils/offlineRoomDb';
import { revokeRegisteredDevice } from '../utils/deviceManager';
import { securityAuditLogger } from '../utils/securityAuditLogger';

export interface KeyVaultTransport {
  writeVaultDoc: (uid: string, docId: string, data: Record<string, any>) => Promise<void>;
  readVaultDoc: (uid: string, docId: string) => Promise<Record<string, any> | null>;
  listVaultDocs: (uid: string) => Promise<Array<{ id: string; data: Record<string, any> }>>;
  deleteVaultDoc: (uid: string, docId: string) => Promise<void>;
}

function getKeyVaultTransport(): KeyVaultTransport | null {
  const testTransport = (globalThis as any).__GHAULE_TEST_KEYVAULT_TRANSPORT__ as
    | KeyVaultTransport
    | undefined;
  if (testTransport) return testTransport;

  if (!db || !auth?.currentUser) return null;
  if (
    Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
    (typeof navigator !== 'undefined' && navigator.onLine === false)
  ) {
    return null;
  }

  return {
    writeVaultDoc: async (uid, docId, data) => {
      await setDoc(doc(db, 'users', uid, 'keyVault', docId), sanitizeForFirestore(data));
    },
    readVaultDoc: async (uid, docId) => {
      const snap = await getDoc(doc(db, 'users', uid, 'keyVault', docId));
      return snap.exists() ? (snap.data() as Record<string, any>) : null;
    },
    listVaultDocs: async (uid) => {
      const snap = await getDocs(collection(db, 'users', uid, 'keyVault'));
      return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, any> }));
    },
    deleteVaultDoc: async (uid, docId) => {
      try {
        await deleteDoc(doc(db, 'users', uid, 'keyVault', docId));
      } catch {}
    },
  };
}

export const keyEscrowManager = {
  /**
   * Sets a user-chosen Recovery Passphrase locally AND uploads the zero-plaintext
   * PBKDF2+AES-GCM wrapped bundle to `users/{uid}/keyVault/passphrase` when online.
   */
  async configureRecoveryPassphrase(
    uid: string,
    passphrase: string
  ): Promise<{ bundle: WrappedRecoveryKeyBundle; syncedToCloud: boolean }> {
    const bundle = await userDriveCrypto.setRecoveryPassphrase(uid, passphrase);
    const transport = getKeyVaultTransport();
    let syncedToCloud = false;
    if (transport) {
      try {
        await transport.writeVaultDoc(uid, 'passphrase', {
          ...bundle,
          docId: 'passphrase',
          ownerUid: uid,
          updatedAt: Date.now(),
        });
        syncedToCloud = true;
      } catch {}
    }
    return { bundle, syncedToCloud };
  },

  /**
   * Generates a 1-time printable Recovery Code (`GAULE-REC-...`), wraps the keyring with it,
   * and uploads the encrypted bundle to `users/{uid}/keyVault/recoveryCode`.
   */
  async generateAndSyncRecoveryCode(uid: string): Promise<{
    recoveryCode: string;
    bundle: WrappedRecoveryKeyBundle;
    recoveryCodeFingerprint: string;
    syncedToCloud: boolean;
  }> {
    const res = await userDriveCrypto.createRecoveryKeyCodeEscrow(uid);
    const transport = getKeyVaultTransport();
    let syncedToCloud = false;
    if (transport) {
      try {
        await transport.writeVaultDoc(uid, 'recoveryCode', {
          ...res.bundle,
          docId: 'recoveryCode',
          ownerUid: uid,
          recoveryCodeFingerprint: res.recoveryCodeFingerprint,
          updatedAt: Date.now(),
        });
        syncedToCloud = true;
      } catch {}
    }
    return { ...res, syncedToCloud };
  },

  /**
   * Publishes this device's ECDH P-256 public identity (private key never leaves device keystore)
   * so another already-authorized device belonging to the same user can securely grant the account DEK.
   */
  async publishCurrentDevicePublicKey(uid: string): Promise<{
    deviceId: string;
    publicKeyJwk: JsonWebKey;
    published: boolean;
  }> {
    const deviceId = offlineRoomDb.getCurrentDeviceId();
    const { publicKeyJwk } = await userDriveCrypto.getOrCreateDevicePublicIdentity(uid, deviceId);
    const transport = getKeyVaultTransport();
    let published = false;
    if (transport) {
      try {
        await transport.writeVaultDoc(uid, `pubkey_${deviceId}`, {
          docId: `pubkey_${deviceId}`,
          ownerUid: uid,
          deviceId,
          publicKeyJwk,
          updatedAt: Date.now(),
        });
        published = true;
      } catch {}
    }
    return { deviceId, publicKeyJwk, published };
  },

  /**
   * Authorizes a new device (`targetDeviceId`) by sealing the account keyring using ECDH P-256.
   * Only authorized devices <= 5 can hold/accept grants.
   */
  async authorizePendingDevicesWithEncryptedGrants(uid: string): Promise<{
    grantedCount: number;
    targetDeviceIds: string[];
  }> {
    const hasKey = await userDriveCrypto.hasVaultKey(uid);
    const transport = getKeyVaultTransport();
    if (!hasKey || !transport) {
      return { grantedCount: 0, targetDeviceIds: [] };
    }

    const currentDeviceId = offlineRoomDb.getCurrentDeviceId();
    const reg = offlineRoomDb.getOrCreateDeviceRegistration(uid);
    if (reg && (reg.authorized === false || reg.deviceStatus === 'revoked')) {
      return { grantedCount: 0, targetDeviceIds: [] };
    }

    const docs = await transport.listVaultDocs(uid);
    const activeDevices = offlineRoomDb
      .getDeviceListForUid(uid)
      .filter((d) => d.authorized !== false && d.deviceStatus !== 'revoked');
    const activeDeviceIds = new Set(activeDevices.map((d) => d.deviceId));
    const existingGrants = new Map(
      docs
        .filter((d) => d.id.startsWith('grant_'))
        .map((d) => [d.id.replace('grant_', ''), d.data as EncryptedDeviceKeyGrant])
    );

    const status = await userDriveCrypto.getVaultStatus(uid);
    const grantedTargets: string[] = [];

    for (const d of docs) {
      if (!d.id.startsWith('pubkey_')) continue;
      const targetDeviceId = String(d.data?.deviceId || d.id.replace('pubkey_', ''));
      if (!targetDeviceId || targetDeviceId === currentDeviceId) continue;
      if (activeDeviceIds.size > 0 && !activeDeviceIds.has(targetDeviceId)) continue;
      const targetPub = d.data?.publicKeyJwk as JsonWebKey | undefined;
      if (!targetPub) continue;

      const existing = existingGrants.get(targetDeviceId);
      if (existing && Number(existing.keyEpoch || 1) >= status.keyEpoch) {
        continue;
      }

      const grant = await userDriveCrypto.createEncryptedDeviceKeyGrant(
        uid,
        currentDeviceId,
        targetDeviceId,
        targetPub
      );
      await transport.writeVaultDoc(uid, `grant_${targetDeviceId}`, {
        ...grant,
        docId: `grant_${targetDeviceId}`,
      });
      grantedTargets.push(targetDeviceId);
    }

    return { grantedCount: grantedTargets.length, targetDeviceIds: grantedTargets };
  },

  /**
   * Attempts automatic zero-friction device key unwrapping when a newly signed-in authorized device
   * receives an encrypted ECDH grant from one of the user's other authorized devices.
   */
  async tryAutoUnlockFromDeviceGrant(uid: string): Promise<{
    unlocked: boolean;
    fingerprint?: string;
    keyEpoch?: number;
  }> {
    if (!uid || uid.startsWith('guest_')) return { unlocked: false };
    const currentDeviceId = offlineRoomDb.getCurrentDeviceId();
    const reg = offlineRoomDb.getOrCreateDeviceRegistration(uid);
    if (reg && (reg.authorized === false || reg.deviceStatus === 'revoked')) {
      return { unlocked: false };
    }

    const transport = getKeyVaultTransport();
    if (!transport) return { unlocked: false };

    await userDriveCrypto.getOrCreateDevicePublicIdentity(uid, currentDeviceId);
    const grantDoc = await transport.readVaultDoc(uid, `grant_${currentDeviceId}`);
    if (!grantDoc || grantDoc.ownerUid !== uid || grantDoc.targetDeviceId !== currentDeviceId) {
      return { unlocked: false };
    }

    try {
      const res = await userDriveCrypto.acceptEncryptedDeviceKeyGrant(
        uid,
        currentDeviceId,
        grantDoc as EncryptedDeviceKeyGrant
      );
      return { unlocked: true, fingerprint: res.fingerprint, keyEpoch: res.keyEpoch };
    } catch {
      return { unlocked: false };
    }
  },

  /**
   * Lost-Phone / Replacement-Phone Recovery:
   * Fetches the user's encrypted vault (`passphrase` or `recoveryCode`) from Firestore (or local cache)
   * and unwraps the full keyring locally using the user-supplied secret, OR imports a `GHAULE-KEY-V2/V3` code.
   */
  async recoverAccessOnNewPhone(
    uid: string,
    secretOrCode: string,
    mode: 'passphrase' | 'recovery_code' | 'portable_key'
  ): Promise<{ fingerprint: string; keyEpoch: number; epochCount: number }> {
    const clean = secretOrCode.trim();
    if (!clean) {
      throw new Error('Please enter your Recovery Passphrase, Recovery Code, or Portable Recovery Key.');
    }

    if (mode === 'portable_key' || clean.startsWith('GHAULE-KEY-V2:') || clean.startsWith('GHAULE-KEY-V3:')) {
      const res = await userDriveCrypto.importRecoveryKeyCode(uid, clean);
      await this.publishCurrentDevicePublicKey(uid).catch(() => null);
      return { fingerprint: res.fingerprint, keyEpoch: res.keyEpoch, epochCount: res.keyEpoch };
    }

    const transport = getKeyVaultTransport();
    const docId = mode === 'recovery_code' ? 'recoveryCode' : 'passphrase';
    let bundle: WrappedRecoveryKeyBundle | null = null;

    if (transport) {
      const remote = await transport.readVaultDoc(uid, docId);
      if (remote && remote.ownerUid === uid && remote.wrappedKeyCiphertext) {
        bundle = remote as WrappedRecoveryKeyBundle;
      }
    }

    if (!bundle) {
      const status = await userDriveCrypto.getVaultStatus(uid);
      bundle = mode === 'recovery_code' ? status.recoveryCodeBundle : status.wrappedBundle;
    }

    if (!bundle) {
      throw new Error(
        mode === 'recovery_code'
          ? 'No encrypted Recovery Code vault was found on this account.'
          : 'No encrypted Recovery Passphrase vault was found on this account.'
      );
    }

    const res = await userDriveCrypto.unlockWithRecoveryPassphrase(uid, clean, bundle);
    await this.publishCurrentDevicePublicKey(uid).catch(() => null);
    return res;
  },

  /**
   * Lost-Device Revocation + Key Rotation:
   * Revokes the lost device, deletes its cloud key grant/pubkey, rotates the account DEK to a new epoch,
   * and keeps all encrypted user data safe and readable on remaining authorized devices.
   */
  async revokeLostDeviceAndRotateKey(
    uid: string,
    lostDeviceId: string,
    options?: { recoveryPassphrase?: string }
  ): Promise<{
    revokedOk: boolean;
    previousEpoch: number;
    newEpoch: number;
    newFingerprint: string;
  }> {
    const revokeRes = await revokeRegisteredDevice(uid, lostDeviceId);
    const transport = getKeyVaultTransport();
    if (transport) {
      await transport.deleteVaultDoc(uid, `grant_${lostDeviceId}`);
      await transport.deleteVaultDoc(uid, `pubkey_${lostDeviceId}`);
    }

    const rotated = await userDriveCrypto.rotateAccountEncryptionKey(uid, {
      recoveryPassphrase: options?.recoveryPassphrase,
    });

    if (transport && rotated.updatedBundle) {
      await transport
        .writeVaultDoc(uid, 'passphrase', {
          ...rotated.updatedBundle,
          docId: 'passphrase',
          ownerUid: uid,
          updatedAt: Date.now(),
        })
        .catch(() => {});
    }

    void securityAuditLogger.record(
      uid,
      'DEVICE_REVOKED',
      `Revoked device ${lostDeviceId} and rotated encryption key to epoch ${rotated.newEpoch}.`,
      'warning'
    );

    return {
      revokedOk: revokeRes.ok,
      previousEpoch: rotated.previousEpoch,
      newEpoch: rotated.newEpoch,
      newFingerprint: rotated.newFingerprint,
    };
  },

  /**
   * Deletes all cloud keyVault escrow docs for `uid` (used by Delete All My Data).
   */
  async purgeCloudKeyVault(uid: string): Promise<number> {
    const transport = getKeyVaultTransport();
    if (!transport) return 0;
    try {
      const docs = await transport.listVaultDocs(uid);
      let count = 0;
      for (const d of docs) {
        await transport.deleteVaultDoc(uid, d.id);
        count += 1;
      }
      return count;
    } catch {
      return 0;
    }
  },
};
