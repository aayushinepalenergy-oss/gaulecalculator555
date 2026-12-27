/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Central Firebase Cloud Backup Manager for Ghaule Calculator
 * Feature: Date Save & Account (Firebase Cloud Backup & Restore)
 *
 * Architecture Guarantees:
 * 1. Google Login is strictly for authentication; backups store directly in MY Firebase
 *    (Firebase Storage `users/{uid}/backups/{fileName}` + Firestore `users/{uid}/backups/{backupId}`).
 * 2. Zero user data stored in users' personal Google Drive; zero Drive OAuth tokens required.
 * 3. Strict per-UID ownership isolation & SHA-256 integrity checksum verification.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadString,
} from 'firebase/storage';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions, storage } from '../firebase/config';
import { syncEngine } from '../firebase/syncEngine';
import { offlineRoomDb, isUnsyncedState } from './offlineRoomDb';
import { getTodayBS } from './nepaliCalendar';
import { downloadTextFile } from './androidBridge';
import { userDriveCrypto, EncryptedDriveEnvelope } from '../security/userDriveCrypto';
import { securityAuditLogger } from './securityAuditLogger';
import { filterBackupAgainstTombstonesAndExpiry } from './recycleBinEngine';
import { AutoBackupSettings } from './mdmTypes';
import { emitUnifiedNotification } from './unifiedNotifications';

export interface BackupSummary {
  customerCount: number;
  dailyRecordCount: number;
  paymentCount: number;
  billsCount: number;
  pasalOrderCount: number;
  notesCount: number;
}

export interface BackupMetadata {
  backupId: string;
  appVersion: string;
  createdAt: string;
  bsDate: string;
  userEmail: string;
  userUid: string;
  checksum: string;
  sizeBytes: number;
  summary: BackupSummary;
  storagePath?: string;
  encrypted?: boolean;
  keyFingerprint?: string;
  keyEpoch?: number;
  deletionGeneration?: number;
}

export interface CloudBackupItem {
  id: string;
  name: string;
  createdTime: string;
  size: number;
  metadata?: BackupMetadata;
}

export interface ConnectedDriveUser {
  email: string;
  displayName: string;
  photoURL?: string;
  uid: string;
}

const APP_VERSION = '2.0.0';
const BACKUP_PREFIX = 'ghaule_backup_';
const MAX_VERIFIED_BACKUPS = 10;
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AUTO_BACKUP_CFG_PREFIX = 'ghaule_auto_backup_cfg_v1_';

const EXCLUDED_KEY_PREFIXES = [
  'ghaule_vault_dek_v2_',
  'ghaule_vault_wrapped_v3_',
  'ghaule_sa_',
  'ghaule_super_admin_',
  'ghaule_drive_binding_v2_',
  'ghaule_pending_sync_',
  'ghaule_room_records_v1_',
  'ghaule_synced_v_',
  'ghaule_gst_',
  'ghaule_auto_backup_cfg_v1_',
  'ghaule_firebase_last_backup_v1_',
  'ghaule_firebase_last_pull_v1_',
  'ghaule_sync_queue_v1_',
  'ghaule_devices_v1_',
  'ghaule_devices_list_v1_',
  'ghaule_storage_',
  'ghaule_new_phone_restore_',
  'ghaule_migration_report_',
  'ghaule_pre_migration_snapshot_',
  'ghaule_mdm_schema_ver_',
  'ghaule_version_history_v1_',
  'ghaule_perm_tombstones_v1_',
  'ghaule_acct_del_req_v1_',
  'ghaule_del_gen_v1_',
  'ghaule_security_audit_',
  'ghaule_e2ee_mig_v1_',
  'ghaule_recovery_report_v1_',
];

const EXCLUDED_EXACT_KEYS = new Set([
  'ghaule_cloud_backup_session',
  'ghaule_drive_connected_user_info',
  'ghaule_known_accounts',
  'ghaule_active_account',
  'ghaule_rbac_active_role',
  'ghaule_known_admins',
  'ghaule_security_pin',
  'ghaule_security_pin_active',
]);

async function computeSha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fallback_${(hash >>> 0).toString(16)}`;
}

function getActiveUserRecord(): ConnectedDriveUser | null {
  const testUid = (globalThis as any).__GHAULE_TEST_AUTH_UID__;
  const fbUser = auth?.currentUser;
  if (fbUser && (!testUid || fbUser.uid === testUid)) {
    if (fbUser.isAnonymous) return null;
    return {
      uid: fbUser.uid,
      email: fbUser.email || '',
      displayName: fbUser.displayName || 'Gaule User',
      photoURL: fbUser.photoURL || undefined,
    };
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem('ghaule_active_account');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.uid && !parsed?.isGuest) {
          return {
            uid: parsed.uid,
            email: parsed.email || '',
            displayName: parsed.name || parsed.displayName || 'Gaule User',
            photoURL: parsed.photoURL || undefined,
          };
        }
      }
    }
  } catch {}
  if (typeof testUid === 'string' && testUid && !testUid.startsWith('guest_')) {
    return {
      uid: testUid,
      email: `${testUid}@test.local`,
      displayName: 'Test User',
    };
  }
  return null;
}

function isKeyAllowedForUid(key: string, uid: string, activeMatchesTarget: boolean): boolean {
  if (!key || !uid) return false;
  if (EXCLUDED_EXACT_KEYS.has(key)) return false;
  if (EXCLUDED_KEY_PREFIXES.some((p) => key.startsWith(p))) return false;

  if (key.startsWith('ghaule_u_')) {
    return key.startsWith(`ghaule_u_${uid}_`);
  }

  if (key.startsWith('ghaule_milk_')) {
    if (key.endsWith(`_${uid}`)) return true;
    if (/_[A-Za-z0-9]{16,}$/.test(key) && !key.endsWith(`_${uid}`)) return false;
    return activeMatchesTarget;
  }

  if (!activeMatchesTarget) return false;
  return (
    key.startsWith('ghaule_') ||
    key.startsWith('pasal_') ||
    key.startsWith('dairy_') ||
    key.startsWith('bill_') ||
    key.includes('customer') ||
    key.includes('notes')
  );
}

class CloudBackupManager {
  private listeners: Set<() => void> = new Set();

  public subscribe(cb: () => void) {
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

  public getConnectedUser(): ConnectedDriveUser | null {
    return getActiveUserRecord();
  }

  public getAccessToken(): string | null {
    // Firebase Auth handles tokens automatically; no Drive OAuth token required.
    return getActiveUserRecord() ? 'firebase_authenticated' : null;
  }

  public isConnected(): boolean {
    return Boolean(getActiveUserRecord());
  }

  public async connectGoogleAccount(): Promise<{ success: boolean; user?: ConnectedDriveUser; error?: string }> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        success: false,
        error: 'You are currently offline. Please connect to the internet to access your Google Account backups.',
      };
    }
    const user = getActiveUserRecord();
    if (!user) {
      return { success: false, error: 'Please sign in with Google, Phone, or Email first.' };
    }
    this.notify();
    return { success: true, user };
  }

  public async switchGoogleAccount(): Promise<{ success: boolean; user?: ConnectedDriveUser; error?: string }> {
    return this.connectGoogleAccount();
  }

  public disconnect() {
    this.notify();
  }

  public collectAllAppData(targetUid?: string): { data: Record<string, string>; summary: BackupSummary } {
    const emptySummary: BackupSummary = {
      customerCount: 0,
      dailyRecordCount: 0,
      paymentCount: 0,
      billsCount: 0,
      pasalOrderCount: 0,
      notesCount: 0,
    };

    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
      return { data: {}, summary: emptySummary };
    }

    const uid = targetUid || getActiveUserRecord()?.uid;
    if (!uid || uid.startsWith('guest_')) {
      return { data: {}, summary: emptySummary };
    }

    let activeProfileUid: string | null = null;
    try {
      const raw = localStorage.getItem('ghaule_active_account');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.uid && !parsed?.isGuest) activeProfileUid = parsed.uid;
      }
    } catch {}
    const activeMatchesTarget = !activeProfileUid || activeProfileUid === uid;

    const data: Record<string, string> = {};
    const summary: BackupSummary = { ...emptySummary };

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isKeyAllowedForUid(key, uid, activeMatchesTarget)) continue;

      const val = localStorage.getItem(key);
      if (val !== null) {
        data[key] = val;
        try {
          if (key.includes('customer') || key.endsWith('customers')) {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) summary.customerCount += parsed.length;
          } else if (key.includes('daily_record') || key.includes('milk_diary')) {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) summary.dailyRecordCount += parsed.length;
          } else if (key.includes('payments') || key.includes('allocation')) {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) summary.paymentCount += parsed.length;
          } else if (key.includes('bills') || key.includes('universal_bills')) {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) summary.billsCount += parsed.length;
          } else if (key.includes('pasal_orders') || key.includes('orders')) {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) summary.pasalOrderCount += parsed.length;
          } else if (key.includes('notes')) {
            const parsed = JSON.parse(val);
            if (Array.isArray(parsed)) summary.notesCount += parsed.length;
          }
        } catch {}
      }
    }

    return { data, summary };
  }

  public restoreAppData(data: Record<string, string>, targetUid?: string): { success: boolean; keysRestored: number } {
    if (typeof window === 'undefined' || !data) return { success: false, keysRestored: 0 };
    const uid = targetUid || getActiveUserRecord()?.uid;
    if (!uid || uid.startsWith('guest_')) return { success: false, keysRestored: 0 };

    const { sanitizedStorageDump } = filterBackupAgainstTombstonesAndExpiry(uid, data, []);
    let count = 0;
    for (const [key, value] of Object.entries(sanitizedStorageDump)) {
      if (typeof key === 'string' && typeof value === 'string' && isKeyAllowedForUid(key, uid, true)) {
        localStorage.setItem(key, value);
        count++;
      }
    }
    return { success: true, keysRestored: count };
  }

  public async listBackups(): Promise<CloudBackupItem[]> {
    const user = this.getConnectedUser();
    if (!user) {
      throw new Error('Please sign in first to access your account backups.');
    }

    const snap = await getDocs(collection(db, 'users', user.uid, 'backups'));
    const items: CloudBackupItem[] = [];

    snap.forEach((docSnap) => {
      const raw = docSnap.data() as any;
      if (!raw || raw.deleted === true || (raw.ownerUid && raw.ownerUid !== user.uid)) return;
      const meta = (raw.data || {}) as BackupMetadata;
      items.push({
        id: docSnap.id,
        name: `${BACKUP_PREFIX}${meta.bsDate?.replace(/\//g, '_') || docSnap.id}.json`,
        createdTime: meta.createdAt || new Date(raw.updatedAt || Date.now()).toISOString(),
        size: Number(meta.sizeBytes || 0),
        metadata: meta,
      });
    });

    items.sort((a, b) => new Date(b.createdTime).getTime() - new Date(a.createdTime).getTime());
    return items;
  }

  public async uploadBackup(onProgress?: (step: string, pct: number) => void): Promise<BackupMetadata> {
    const user = this.getConnectedUser();
    if (!user) {
      throw new Error('Please sign in first to save backups to your Google Account.');
    }

    try {
      return await this.runUploadBackup(user, onProgress);
    } catch (err: any) {
      emitUnifiedNotification({
        ownerUid: user.uid,
        title: 'Backup Failed',
        message: String(err?.message || 'Cloud backup could not be saved.'),
        type: 'backup_failed',
        relatedModule: 'backup_restore',
        dedupKey: `backup_fail_${user.uid}`,
        dedupWindowMs: 60_000,
        triggerOsPush: false,
      });
      throw err;
    }
  }

  private async runUploadBackup(
    user: ConnectedDriveUser,
    onProgress?: (step: string, pct: number) => void
  ): Promise<BackupMetadata> {
    if (onProgress) onProgress('Collecting your account-scoped ledgers and records...', 20);
    const { data, summary } = this.collectAllAppData(user.uid);
    if (Object.keys(data).length === 0) {
      throw new Error('No local application data found to backup.');
    }

    const todayBs = getTodayBS();
    const bsDateStr = `${todayBs.year}/${String(todayBs.month).padStart(2, '0')}/${String(todayBs.day).padStart(2, '0')}`;
    const timestamp = Date.now();
    const backupId = `GHAULE_BAK_${timestamp}`;
    const fileName = `${BACKUP_PREFIX}${todayBs.year}_${todayBs.month}_${todayBs.day}_${timestamp}.json`;
    const storagePath = `users/${user.uid}/backups/${fileName}`;

    const currentDelGen = offlineRoomDb.getDeletionGeneration(user.uid);
    const versionHistory = offlineRoomDb.getVersionHistory(user.uid);
    const rawBackupObj = {
      ownerUid: user.uid,
      userEmail: user.email,
      createdAt: new Date(timestamp).toISOString(),
      bsDate: bsDateStr,
      deletionGeneration: currentDelGen,
      storageDump: data,
      versionHistory,
    };

    if (onProgress) onProgress('Securing and preparing your Google Account backup...', 45);
    let uploadPayloadStr: string;
    let encrypted = false;
    let keyFingerprint: string | undefined;
    let keyEpoch: number | undefined;

    try {
      const envelope = await userDriveCrypto.encryptJson(user.uid, rawBackupObj);
      uploadPayloadStr = JSON.stringify(envelope);
      encrypted = true;
      keyFingerprint = envelope.keyFingerprint;
      const st = await userDriveCrypto.getVaultStatus(user.uid);
      keyEpoch = st.keyEpoch || 1;
    } catch {
      // Fallback only if WebCrypto is unavailable in a restricted runtime
      uploadPayloadStr = JSON.stringify(rawBackupObj);
    }

    const checksum = await computeSha256Hex(uploadPayloadStr);

    const metadata: BackupMetadata = {
      backupId,
      appVersion: APP_VERSION,
      createdAt: new Date(timestamp).toISOString(),
      bsDate: bsDateStr,
      userEmail: user.email,
      userUid: user.uid,
      checksum,
      sizeBytes: uploadPayloadStr.length,
      summary,
      storagePath,
      encrypted,
      deletionGeneration: currentDelGen,
      ...(keyFingerprint ? { keyFingerprint } : {}),
      ...(keyEpoch ? { keyEpoch } : {}),
    };

    if (onProgress) onProgress('Saving backup to your Google Account...', 75);
    const storageRef = ref(storage, storagePath);
    await uploadString(storageRef, uploadPayloadStr, 'raw', { contentType: 'application/json' });

    const { buildSanitizedUserRecordEnvelope } = await import('../firebase/firestoreSanitizer');
    await setDoc(
      doc(db, 'users', user.uid, 'backups', backupId),
      buildSanitizedUserRecordEnvelope({
        uid: user.uid,
        module: 'backups',
        recordId: backupId,
        payload: metadata,
        version: 1,
        updatedAt: timestamp,
        syncedAt: Date.now(),
        action: 'set',
        deleted: false,
      })
    );

    if (auth?.currentUser?.uid === user.uid && functions) {
      try {
        const validateCallable = httpsCallable(functions, 'validateBackupRecord');
        await validateCallable({
          backupId,
          ownerUid: user.uid,
          checksum,
          sizeBytes: uploadPayloadStr.length,
          recordCount:
            summary.customerCount +
            summary.dailyRecordCount +
            summary.paymentCount +
            summary.billsCount +
            summary.pasalOrderCount +
            summary.notesCount,
          storagePath,
          triggerType: 'manual',
          deletionGeneration: currentDelGen,
          createdAtMs: timestamp,
        });
      } catch (valErr: any) {
        const code = String(valErr?.code || '').toLowerCase();
        if (code.includes('permission-denied') || code.includes('failed-precondition')) {
          throw valErr;
        }
        // Non-fatal if offline or callable temporarily unavailable
      }
    }

    if (onProgress) onProgress('Maintaining latest 10 backup versions...', 90);
    await this.pruneOldBackups().catch(() => {});
    syncEngine.recordBackupCreated(user.uid, timestamp);
    void securityAuditLogger.record(
      user.uid,
      'BACKUP_CREATED',
      `Created ${encrypted ? 'AES-256-GCM encrypted' : 'standard'} backup (${backupId}, ${uploadPayloadStr.length} bytes).`,
      'info'
    );

    if (onProgress) onProgress('Backup saved to your Google Account!', 100);
    emitUnifiedNotification({
      ownerUid: user.uid,
      title: 'Backup Completed',
      message: `Cloud backup ${backupId} saved safely.`,
      type: 'backup_completed',
      relatedModule: 'backup_restore',
      relatedRecordId: backupId,
      dedupKey: `backup_ok_${backupId}`,
      triggerOsPush: false,
    });
    return metadata;
  }

  /**
   * Creates a standalone AES-256-GCM encrypted + SHA-256 verified local backup file
   * containing both UID-scoped Room records (including offline pending records) and localStorage data.
   * Safe to save separately before an APK uninstall or device change.
   */
  public async exportEncryptedPendingBackup(targetUid?: string): Promise<{
    fileId: string;
    fileName: string;
    checksum: string;
    ownerUid: string;
    roomRecordCount: number;
    pendingRecordCount: number;
    keysCount: number;
    payloadJson: string;
    encrypted: boolean;
  }> {
    const activeUser = getActiveUserRecord();
    const uid = targetUid || activeUser?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Please sign in first to export an encrypted account backup.');
    }
    try {
      return await this.runExportEncryptedPendingBackup(uid, activeUser);
    } catch (err: any) {
      emitUnifiedNotification({
        ownerUid: uid,
        title: 'Backup Failed',
        message: String(err?.message || 'Encrypted backup export failed.'),
        type: 'backup_failed',
        relatedModule: 'backup_restore',
        dedupKey: `enc_backup_fail_${uid}`,
        dedupWindowMs: 60_000,
        triggerOsPush: false,
      });
      throw err;
    }
  }

  private async runExportEncryptedPendingBackup(
    uid: string,
    activeUser: ConnectedDriveUser | null
  ): Promise<{
    fileId: string;
    fileName: string;
    checksum: string;
    ownerUid: string;
    roomRecordCount: number;
    pendingRecordCount: number;
    keysCount: number;
    payloadJson: string;
    encrypted: boolean;
  }> {

    const { data, summary } = this.collectAllAppData(uid);
    const roomRecords = offlineRoomDb.getRecordsForUid(uid);
    const pendingCount = roomRecords.filter((r) => isUnsyncedState(r.syncState)).length;
    const timestamp = Date.now();
    const todayBs = getTodayBS();
    const bsDate = `${todayBs.year}/${String(todayBs.month).padStart(2, '0')}/${String(todayBs.day).padStart(2, '0')}`;
    const tag = `${todayBs.year}_${todayBs.month}_${todayBs.day}_${timestamp}`;
    const fileName = `Ghaule_Encrypted_Backup_${tag}.ghaulebak.json`;

    const currentDelGen = offlineRoomDb.getDeletionGeneration(uid);
    const versionHistory = offlineRoomDb.getVersionHistory(uid);
    const vaultStatus = await userDriveCrypto.getVaultStatus(uid).catch(() => ({ keyEpoch: 1 }));
    const plainPayload = {
      schema: 'ghaule_pending_backup_v1',
      ownerUid: uid,
      userEmail: activeUser?.uid === uid ? activeUser.email : '',
      exportedAt: new Date(timestamp).toISOString(),
      timestamp,
      bsDate,
      deletionGeneration: currentDelGen,
      keyEpoch: vaultStatus.keyEpoch || 1,
      summary,
      roomRecords,
      versionHistory,
      storageDump: data,
    };

    const envelope = await userDriveCrypto.encryptJson(uid, plainPayload);
    const envelopeJson = JSON.stringify(envelope);
    const checksum = await computeSha256Hex(envelopeJson);

    const fileWrapper = {
      format: 'ghaule_encrypted_backup_v1',
      ownerUid: uid,
      createdAt: plainPayload.exportedAt,
      bsDate,
      deletionGeneration: currentDelGen,
      keyEpoch: vaultStatus.keyEpoch || 1,
      checksum,
      roomRecordCount: roomRecords.length,
      pendingRecordCount: pendingCount,
      envelope,
    };
    const payloadJson = JSON.stringify(fileWrapper, null, 2);

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      void downloadTextFile(payloadJson, fileName, 'application/json');
    }

    syncEngine.recordBackupCreated(uid, timestamp);
    void securityAuditLogger.record(
      uid,
      'ENCRYPTED_BACKUP_EXPORTED',
      `Exported AES-256-GCM local backup (${fileName}, ${roomRecords.length} Room records, ${pendingCount} pending).`,
      'info'
    );

    emitUnifiedNotification({
      ownerUid: uid,
      title: 'Backup Completed',
      message: `Encrypted backup (${fileName}) created.`,
      type: 'backup_completed',
      relatedModule: 'backup_restore',
      relatedRecordId: `enc_local_${tag}`,
      dedupKey: `enc_backup_ok_${tag}`,
      triggerOsPush: false,
    });

    return {
      fileId: `enc_local_${tag}`,
      fileName,
      checksum,
      ownerUid: uid,
      roomRecordCount: roomRecords.length,
      pendingRecordCount: pendingCount,
      keysCount: Object.keys(data).length,
      payloadJson,
      encrypted: true,
    };
  }

  private async getAuthoritativeDeletionWatermark(uid: string): Promise<{
    deletionGeneration: number;
    deletedBeforeAt: number;
  }> {
    let deletionGeneration = offlineRoomDb.getDeletionGeneration(uid);
    let deletedBeforeAt = offlineRoomDb.getDeletedBeforeAt(uid);
    const localReq = offlineRoomDb.getAccountDeletionRequest(uid);
    if (localReq) {
      deletionGeneration = Math.max(deletionGeneration, Number(localReq.deletionGeneration || 0));
      deletedBeforeAt = Math.max(
        deletedBeforeAt,
        Number(localReq.backupInvalidatedBeforeAt || localReq.deletedBeforeAt || localReq.confirmedAt || 0)
      );
    }

    const isOffline =
      Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
      (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (!isOffline && auth?.currentUser?.uid === uid && db) {
      const [tombSnap, reqSnap] = await Promise.all([
        getDoc(doc(db, 'deletionTombstones', uid)).catch(() => null),
        getDoc(doc(db, 'accountDeletionRequests', uid)).catch(() => null),
      ]);
      if (tombSnap?.exists()) {
        const td = tombSnap.data() || {};
        deletionGeneration = Math.max(deletionGeneration, Number(td.deletionGeneration || 0));
        deletedBeforeAt = Math.max(
          deletedBeforeAt,
          Number(td.backupInvalidatedBeforeAt || td.deletedBeforeAt || td.updatedAt || 0)
        );
      }
      if (reqSnap?.exists()) {
        const rd = reqSnap.data() || {};
        deletionGeneration = Math.max(deletionGeneration, Number(rd.deletionGeneration || 0));
        deletedBeforeAt = Math.max(
          deletedBeforeAt,
          Number(rd.backupInvalidatedBeforeAt || rd.deletedBeforeAt || rd.confirmedAt || 0)
        );
      }
    }

    if (deletionGeneration > offlineRoomDb.getDeletionGeneration(uid)) {
      offlineRoomDb.setDeletionGeneration(uid, deletionGeneration);
    }
    if (deletedBeforeAt > offlineRoomDb.getDeletedBeforeAt(uid)) {
      offlineRoomDb.setDeletedBeforeAt(uid, deletedBeforeAt);
    }
    return { deletionGeneration, deletedBeforeAt };
  }

  /**
   * Verifies SHA-256 integrity, enforces strict ownerUid match (rejecting foreign accounts),
   * decrypts AES-256-GCM envelope, and restores storage + offline pending Room records.
   */
  public async verifyAndImportEncryptedBackup(
    rawJsonText: string,
    expectedUid?: string
  ): Promise<{
    success: boolean;
    keysRestored: number;
    roomRecordsRestored: number;
    pendingRestored: number;
    ownerUid: string;
    bsDate: string;
  }> {
    const uid = expectedUid || getActiveUserRecord()?.uid;
    if (!uid || uid.startsWith('guest_')) {
      throw new Error('Please sign in first to verify and restore an encrypted backup.');
    }
    try {
      return await this.runVerifyAndImportEncryptedBackup(rawJsonText, uid);
    } catch (err: any) {
      emitUnifiedNotification({
        ownerUid: uid,
        title: 'Data Restore Failed',
        message: String(err?.message || 'Backup verification or restore failed.'),
        type: 'restore_failed',
        relatedModule: 'backup_restore',
        dedupKey: `restore_fail_${uid}`,
        dedupWindowMs: 60_000,
        triggerOsPush: false,
      });
      throw err;
    }
  }

  private async runVerifyAndImportEncryptedBackup(
    rawJsonText: string,
    uid: string
  ): Promise<{
    success: boolean;
    keysRestored: number;
    roomRecordsRestored: number;
    pendingRestored: number;
    ownerUid: string;
    bsDate: string;
  }> {

    let parsedWrapper: any;
    try {
      parsedWrapper = JSON.parse(rawJsonText);
    } catch {
      throw new Error('The selected backup file could not be read.');
    }

    if (
      !parsedWrapper ||
      parsedWrapper.format !== 'ghaule_encrypted_backup_v1' ||
      !parsedWrapper.envelope
    ) {
      throw new Error('Unrecognized backup file. Please choose a backup created by GAULE Calculator.');
    }

    if (parsedWrapper.ownerUid && parsedWrapper.ownerUid !== uid) {
      void securityAuditLogger.record(
        uid,
        'CROSS_UID_BLOCKED',
        `Blocked import of encrypted backup owned by ${String(parsedWrapper.ownerUid).slice(0, 8)}...`,
        'critical'
      );
      throw new Error('Account mismatch: this encrypted backup belongs to a different Google Account.');
    }

    const envelope = parsedWrapper.envelope as EncryptedDriveEnvelope;
    if (envelope.ownerUid && envelope.ownerUid !== uid) {
      void securityAuditLogger.record(
        uid,
        'CROSS_UID_BLOCKED',
        `Blocked envelope ownerUid mismatch on backup import.`,
        'critical'
      );
      throw new Error('Account mismatch: this encrypted backup belongs to a different account.');
    }

    if (parsedWrapper.checksum) {
      const actualChecksum = await computeSha256Hex(JSON.stringify(envelope));
      if (actualChecksum !== parsedWrapper.checksum) {
        void securityAuditLogger.record(
          uid,
          'TAMPER_DETECTED',
          'Encrypted local backup failed SHA-256 checksum verification.',
          'critical'
        );
        throw new Error('Integrity verification failed: this backup file may be corrupted or modified.');
      }
    }

    const watermark = await this.getAuthoritativeDeletionWatermark(uid);
    const currentDelGen = watermark.deletionGeneration;
    const outerDelGen = Number(parsedWrapper.deletionGeneration ?? 0);
    const outerCreatedAtMs = Number(
      Date.parse(String(parsedWrapper.createdAt || '')) || 0
    );
    if (
      outerDelGen < currentDelGen ||
      (watermark.deletedBeforeAt > 0 && outerCreatedAtMs > 0 && outerCreatedAtMs <= watermark.deletedBeforeAt)
    ) {
      void securityAuditLogger.record(
        uid,
        'STALE_BACKUP_REJECTED',
        `Rejected encrypted local backup created under prior deletion watermark (${outerDelGen} < ${currentDelGen}, ts=${outerCreatedAtMs} <= ${watermark.deletedBeforeAt}).`,
        'warning'
      );
      throw new Error(
        'This backup was created before you deleted all your account data and is permanently invalidated.'
      );
    }

    const decrypted = await userDriveCrypto.decryptJson<any>(uid, envelope);
    if (!decrypted || decrypted.ownerUid !== uid) {
      void securityAuditLogger.record(
        uid,
        'CROSS_UID_BLOCKED',
        'Decrypted backup payload ownerUid mismatch.',
        'critical'
      );
      throw new Error('Account mismatch: decrypted backup does not belong to the active account.');
    }

    const backupDelGen = Number(
      decrypted.deletionGeneration ?? parsedWrapper.deletionGeneration ?? 0
    );
    const backupTimestampMs = Number(
      decrypted.timestamp || Date.parse(String(decrypted.exportedAt || decrypted.createdAt || parsedWrapper.createdAt || '')) || 0
    );
    if (
      backupDelGen < currentDelGen ||
      (watermark.deletedBeforeAt > 0 && backupTimestampMs > 0 && backupTimestampMs <= watermark.deletedBeforeAt)
    ) {
      void securityAuditLogger.record(
        uid,
        'STALE_BACKUP_REJECTED',
        `Rejected encrypted local backup created under prior deletion watermark (${backupDelGen} < ${currentDelGen}, ts=${backupTimestampMs} <= ${watermark.deletedBeforeAt}).`,
        'warning'
      );
      throw new Error(
        'This backup was created before you deleted all your account data and is permanently invalidated.'
      );
    }

    const { sanitizedStorageDump, sanitizedRoomRecords } = filterBackupAgainstTombstonesAndExpiry(
      uid,
      decrypted.storageDump || {},
      Array.isArray(decrypted.roomRecords) ? decrypted.roomRecords : []
    );

    const { keysRestored } = this.restoreAppData(sanitizedStorageDump, uid);

    let roomRecordsRestored = 0;
    let pendingRestored = 0;
    if (Array.isArray(sanitizedRoomRecords)) {
      for (const rec of sanitizedRoomRecords) {
        if (!rec || rec.ownerUid !== uid || !rec.recordId || !rec.module) continue;
        if (rec.action !== 'delete' && offlineRoomDb.hasTombstone(uid, String(rec.module), String(rec.recordId))) {
          continue;
        }
        const collectionPath =
          rec.collectionPath || syncEngine.resolveCloudPath(uid, String(rec.module), String(rec.recordId));
        if (isUnsyncedState(rec.syncState)) {
          offlineRoomDb.upsertLocalPending({
            ownerUid: uid,
            module: rec.module,
            recordId: rec.recordId,
            collectionPath,
            action: rec.action === 'delete' ? 'delete' : 'set',
            payload: rec.payload,
            updatedAt: Number(rec.updatedAt || Date.now()),
            version: Number(rec.version || 1),
          });
          pendingRestored += 1;
        } else {
          offlineRoomDb.upsertRemoteSynced({
            ownerUid: uid,
            module: rec.module,
            recordId: rec.recordId,
            collectionPath,
            payload: rec.payload,
            updatedAt: Number(rec.updatedAt || Date.now()),
            version: Number(rec.version || 1),
            action: rec.action === 'delete' ? 'delete' : 'set',
            deleted: Boolean(rec.deleted),
          });
        }
        roomRecordsRestored += 1;
      }
    }

    if (Array.isArray(decrypted.versionHistory)) {
      offlineRoomDb.upsertRemoteVersionHistory(uid, decrypted.versionHistory);
    }

    syncEngine.recordBackupCreated(uid, Date.now());
    void securityAuditLogger.record(
      uid,
      'ENCRYPTED_BACKUP_RESTORED',
      `Verified & restored encrypted backup (${keysRestored} storage keys, ${roomRecordsRestored} Room records).`,
      'info'
    );

    emitUnifiedNotification({
      ownerUid: uid,
      title: 'Data Restore Completed',
      message: `Restored ${keysRestored} record groups & ${roomRecordsRestored} synced entries.`,
      type: 'restore_completed',
      relatedModule: 'backup_restore',
      dedupKey: `restore_enc_ok_${uid}`,
      dedupWindowMs: 15_000,
      triggerOsPush: false,
    });

    return {
      success: true,
      keysRestored,
      roomRecordsRestored,
      pendingRestored,
      ownerUid: uid,
      bsDate: String(decrypted.bsDate || parsedWrapper.bsDate || ''),
    };
  }

  /**
   * Local file export fallback (zero Google Drive usage).
   */
  public async exportVisibleFolderBackup(): Promise<{
    fileId: string;
    folderId: string;
    fileName: string;
    checksum: string;
  }> {
    const user = this.getConnectedUser();
    if (!user) {
      throw new Error('Please sign in first.');
    }
    const { data, summary } = this.collectAllAppData(user.uid);
    const todayBs = getTodayBS();
    const tag = `${todayBs.year}_${todayBs.month}_${todayBs.day}_${Date.now()}`;
    const fileName = `Ghaule_Backup_${tag}.json`;
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        bsDate: `${todayBs.year}/${todayBs.month}/${todayBs.day}`,
        ownerUid: user.uid,
        summary,
        storageDump: data,
      },
      null,
      2
    );
    const checksum = await computeSha256Hex(payload);
    await downloadTextFile(payload, fileName, 'application/json');
    return {
      fileId: `local_${tag}`,
      folderId: 'device_downloads',
      fileName,
      checksum,
    };
  }

  public async restoreBackup(
    backupId: string,
    onProgress?: (step: string, pct: number) => void
  ): Promise<{ success: boolean; keysRestored: number; metadata: BackupMetadata }> {
    const user = this.getConnectedUser();
    if (!user) {
      throw new Error('Please sign in first to restore from your Google Account.');
    }
    try {
      return await this.runRestoreBackup(user, backupId, onProgress);
    } catch (err: any) {
      emitUnifiedNotification({
        ownerUid: user.uid,
        title: 'Data Restore Failed',
        message: String(err?.message || 'Cloud restore failed.'),
        type: 'restore_failed',
        relatedModule: 'backup_restore',
        relatedRecordId: backupId,
        dedupKey: `restore_cloud_fail_${user.uid}_${backupId}`,
        dedupWindowMs: 60_000,
        triggerOsPush: false,
      });
      throw err;
    }
  }

  private async runRestoreBackup(
    user: ConnectedDriveUser,
    backupId: string,
    onProgress?: (step: string, pct: number) => void
  ): Promise<{ success: boolean; keysRestored: number; metadata: BackupMetadata }> {

    if (onProgress) onProgress('Fetching backup details from your account...', 25);
    const indexSnap = await getDoc(doc(db, 'users', user.uid, 'backups', backupId));
    if (!indexSnap.exists()) {
      throw new Error('Backup record not found in your account.');
    }

    const rawIndex = indexSnap.data() as any;
    if (rawIndex.ownerUid && rawIndex.ownerUid !== user.uid) {
      void securityAuditLogger.record(user.uid, 'CROSS_UID_BLOCKED', `Blocked backup restore for mismatched ownerUid (${backupId}).`, 'critical');
      throw new Error('Security check failed: Backup belongs to a different account.');
    }

    const meta = (rawIndex.data || {}) as BackupMetadata;
    const storagePath = meta.storagePath;
    if (!storagePath || !storagePath.startsWith(`users/${user.uid}/backups/`)) {
      void securityAuditLogger.record(user.uid, 'CROSS_UID_BLOCKED', `Blocked backup restore due to invalid Storage path (${backupId}).`, 'critical');
      throw new Error('Invalid backup storage location.');
    }

    if (onProgress) onProgress('Downloading backup from your Google Account...', 55);
    const url = await getDownloadURL(ref(storage, storagePath));
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error('Could not download backup from your Google Account.');
    }

    const rawText = await res.text();
    if (onProgress) onProgress('Verifying your backup and Google Account...', 75);

    if (meta.checksum) {
      const actualChecksum = await computeSha256Hex(rawText);
      if (actualChecksum !== meta.checksum) {
        void securityAuditLogger.record(user.uid, 'TAMPER_DETECTED', `Backup SHA-256 checksum mismatch for ${backupId}.`, 'critical');
        throw new Error('This backup file appears damaged or modified and cannot be restored.');
      }
    }

    let parsed = JSON.parse(rawText);
    if (parsed && parsed.alg === 'AES-256-GCM' && parsed.ciphertext && parsed.iv) {
      if (parsed.ownerUid && parsed.ownerUid !== user.uid) {
        void securityAuditLogger.record(user.uid, 'CROSS_UID_BLOCKED', `Encrypted backup ownerUid mismatch (${backupId}).`, 'critical');
        throw new Error('This backup belongs to a different Google Account.');
      }
      if (onProgress) onProgress('Unlocking your protected backup...', 82);
      parsed = await userDriveCrypto.decryptJson(user.uid, parsed as EncryptedDriveEnvelope);
    }

    if (parsed.ownerUid && parsed.ownerUid !== user.uid) {
      void securityAuditLogger.record(user.uid, 'CROSS_UID_BLOCKED', `Backup inner payload ownerUid mismatch (${backupId}).`, 'critical');
      throw new Error('This backup belongs to a different Google Account.');
    }

    const watermark = await this.getAuthoritativeDeletionWatermark(user.uid);
    const currentDelGen = watermark.deletionGeneration;
    const backupDelGen = Number(parsed.deletionGeneration ?? meta.deletionGeneration ?? 0);
    const cloudBackupTsMs = Number(
      Date.parse(String(parsed.createdAt || meta.createdAt || '')) || 0
    );
    if (
      backupDelGen < currentDelGen ||
      (watermark.deletedBeforeAt > 0 && cloudBackupTsMs > 0 && cloudBackupTsMs <= watermark.deletedBeforeAt)
    ) {
      void securityAuditLogger.record(
        user.uid,
        'STALE_BACKUP_REJECTED',
        `Rejected Cloud backup ${backupId} created before account deletion (${backupDelGen} < ${currentDelGen}, ts=${cloudBackupTsMs} <= ${watermark.deletedBeforeAt}).`,
        'warning'
      );
      throw new Error('This Cloud backup was invalidated by a previous Delete All My Data action.');
    }

    if (onProgress) onProgress('Restoring customers, milk ledgers and records...', 90);
    const { success, keysRestored } = this.restoreAppData(parsed.storageDump || {}, user.uid);
    if (!success) {
      throw new Error('Failed to restore data into local storage.');
    }

    if (Array.isArray(parsed.versionHistory)) {
      offlineRoomDb.upsertRemoteVersionHistory(user.uid, parsed.versionHistory);
    }

    void securityAuditLogger.record(
      user.uid,
      'BACKUP_RESTORED',
      `Restored verified backup (${backupId}, ${keysRestored} storage keys).`,
      'info'
    );

    if (onProgress) onProgress('Restore completed successfully!', 100);
    emitUnifiedNotification({
      ownerUid: user.uid,
      title: 'Data Restore Completed',
      message: `Cloud backup ${backupId} restored (${keysRestored} record groups).`,
      type: 'restore_completed',
      relatedModule: 'backup_restore',
      relatedRecordId: backupId,
      dedupKey: `restore_cloud_ok_${backupId}`,
      dedupWindowMs: 15_000,
      triggerOsPush: false,
    });
    return {
      success: true,
      keysRestored,
      metadata: meta,
    };
  }

  public getAutoBackupSettings(uid: string): AutoBackupSettings {
    const defaults: AutoBackupSettings = {
      enabled: true,
      intervalHours: 24,
      lastAutoBackupAt: null,
      lastBackupContentHash: null,
      lastBackupId: null,
      lastBackupStatus: 'idle',
      lastError: null,
    };
    if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') return defaults;
    try {
      const raw = localStorage.getItem(`${AUTO_BACKUP_CFG_PREFIX}${uid}`);
      if (!raw) return defaults;
      return { ...defaults, ...JSON.parse(raw) };
    } catch {
      return defaults;
    }
  }

  public setAutoBackupSettings(uid: string, patch: Partial<AutoBackupSettings>): AutoBackupSettings {
    const next = { ...this.getAutoBackupSettings(uid), ...patch };
    if (uid && !uid.startsWith('guest_') && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(`${AUTO_BACKUP_CFG_PREFIX}${uid}`, JSON.stringify(next));
      } catch {}
    }
    this.notify();
    return next;
  }

  public async computeBackupContentHash(uid: string): Promise<string> {
    const { data } = this.collectAllAppData(uid);
    const vh = offlineRoomDb.getVersionHistory(uid);
    const sortedKeys = Object.keys(data).sort();
    const canonical: Record<string, string> = {};
    for (const k of sortedKeys) canonical[k] = data[k];
    return computeSha256Hex(
      JSON.stringify({
        uid,
        data: canonical,
        vhCount: vh.length,
        latestVhId: vh[0]?.versionId || null,
      })
    );
  }

  public async maybeRunAutomaticBackup(
    uid: string,
    triggerType: 'auto_24h' | 'pre_migration' | 'major_change' = 'auto_24h',
    options?: { force?: boolean; nowMs?: number }
  ): Promise<{
    ran: boolean;
    skippedReason?: 'guest' | 'disabled' | 'offline' | 'write_locked' | 'not_due' | 'unchanged' | 'no_data';
    backupId?: string;
    error?: string;
  }> {
    if (!uid || uid.startsWith('guest_')) {
      return { ran: false, skippedReason: 'guest' };
    }
    const cfg = this.getAutoBackupSettings(uid);
    if (!cfg.enabled && !options?.force) {
      return { ran: false, skippedReason: 'disabled' };
    }
    const isOffline =
      Boolean((globalThis as any).__GHAULE_OFFLINE_TEST__) ||
      (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (isOffline) {
      return { ran: false, skippedReason: 'offline' };
    }

    const activeDelReq = offlineRoomDb.getAccountDeletionRequest(uid);
    if (activeDelReq && activeDelReq.state !== 'Not Started') {
      return { ran: false, skippedReason: 'write_locked' };
    }

    const now = options?.nowMs ?? Date.now();
    const intervalMs = Math.max(1, Number(cfg.intervalHours || 24)) * 60 * 60 * 1000;
    if (
      triggerType === 'auto_24h' &&
      !options?.force &&
      cfg.lastAutoBackupAt &&
      now - cfg.lastAutoBackupAt < intervalMs
    ) {
      return { ran: false, skippedReason: 'not_due' };
    }

    const { data } = this.collectAllAppData(uid);
    if (Object.keys(data).length === 0) {
      return { ran: false, skippedReason: 'no_data' };
    }

    const contentHash = await this.computeBackupContentHash(uid);
    if (!options?.force && cfg.lastBackupContentHash && cfg.lastBackupContentHash === contentHash) {
      this.setAutoBackupSettings(uid, {
        lastAutoBackupAt: now,
        lastBackupStatus: 'skipped_unchanged',
      });
      return { ran: false, skippedReason: 'unchanged' };
    }

    this.setAutoBackupSettings(uid, { lastBackupStatus: 'running', lastError: null });
    try {
      const testRunner = (globalThis as any).__GHAULE_TEST_AUTO_BACKUP_UPLOADER__;
      let backupId = `GHAULE_AUTO_${now}`;
      if (typeof testRunner === 'function') {
        const res = await testRunner(uid, { triggerType, contentHash });
        backupId = String(res?.backupId || backupId);
      } else {
        const meta = await this.uploadBackup();
        backupId = meta.backupId;
      }

      this.setAutoBackupSettings(uid, {
        lastAutoBackupAt: now,
        lastBackupContentHash: contentHash,
        lastBackupId: backupId,
        lastBackupStatus: 'completed',
        lastError: null,
      });
      syncEngine.recordBackupCreated(uid, now);
      return { ran: true, backupId };
    } catch (err: any) {
      const msg = err?.message || 'Automatic backup failed.';
      this.setAutoBackupSettings(uid, {
        lastBackupStatus: 'failed',
        lastError: msg,
      });
      return { ran: false, error: msg };
    }
  }

  public async pruneOldBackups(maxKeep = MAX_VERIFIED_BACKUPS): Promise<number> {
    try {
      const all = await this.listBackups();
      if (all.length <= maxKeep) return 0;

      const toDelete = all.slice(maxKeep);
      let deleted = 0;
      for (const item of toDelete) {
        const ok = await this.deleteBackup(item.id);
        if (ok) deleted++;
      }
      return deleted;
    } catch {
      return 0;
    }
  }

  public async deleteBackup(backupId: string): Promise<boolean> {
    const user = this.getConnectedUser();
    if (!user) return false;

    try {
      const docRef = doc(db, 'users', user.uid, 'backups', backupId);
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        const raw = snap.data() as any;
        if (raw.ownerUid && raw.ownerUid !== user.uid) {
          return false;
        }
        const storagePath = raw.data?.storagePath;
        if (typeof storagePath === 'string' && storagePath.startsWith(`users/${user.uid}/backups/`)) {
          await deleteObject(ref(storage, storagePath)).catch(() => {});
        }
      }
      await deleteDoc(docRef);
      return true;
    } catch {
      return false;
    }
  }
}

export const cloudBackupManager = new CloudBackupManager();
