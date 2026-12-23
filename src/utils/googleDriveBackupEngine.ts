/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Central Firebase Cloud Backup Engine (compatibility export `googleDriveBackupEngine`)
 * Stores backups strictly inside MY Firebase Storage (`users/{uid}/backups/...`) and
 * Cloud Firestore (`users/{uid}/backups/{backupId}`) — ZERO personal Google Drive usage
 * and ZERO Google Drive OAuth permissions required.
 */

import {
  cloudBackupManager,
  BackupMetadata as CloudBakMeta,
  ConnectedDriveUser,
} from './cloudBackupManager';

export interface BackupMetadata {
  id: string;
  backupId: string;
  name: string;
  userEmail: string;
  ownerUid?: string;
  appVersion: string;
  createdAt: string;
  bsDate: string;
  sizeBytes: number;
  checksum: string;
  recordCounts: {
    customers: number;
    milkDailyRecords: number;
    payments: number;
    bills: number;
    pasalOrders: number;
    totalKeys: number;
  };
}

export interface BackupProgressCallback {
  (percent: number, message: string): void;
}

class FirebaseCloudBackupEngine {
  public getConnectedUser(): ConnectedDriveUser | null {
    return cloudBackupManager.getConnectedUser();
  }

  public isConnected(): boolean {
    return cloudBackupManager.isConnected();
  }

  public async connectAccount(_forceAccountPicker = true): Promise<{
    success: boolean;
    user?: ConnectedDriveUser;
    error?: string;
  }> {
    return cloudBackupManager.connectGoogleAccount();
  }

  public async disconnectAccount(): Promise<void> {
    cloudBackupManager.disconnect();
  }

  public collectAllAppData(targetUid?: string) {
    const { data, summary } = cloudBackupManager.collectAllAppData(targetUid);
    return {
      dump: data,
      counts: {
        customers: summary.customerCount,
        milkDailyRecords: summary.dailyRecordCount,
        payments: summary.paymentCount,
        bills: summary.billsCount,
        pasalOrders: summary.pasalOrderCount,
        totalKeys: Object.keys(data).length,
      },
    };
  }

  private toEngineMetadata(id: string, name: string, meta?: CloudBakMeta): BackupMetadata {
    return {
      id,
      backupId: meta?.backupId || id,
      name,
      userEmail: meta?.userEmail || '',
      ownerUid: meta?.userUid,
      appVersion: meta?.appVersion || '2.0.0',
      createdAt: meta?.createdAt || new Date().toISOString(),
      bsDate: meta?.bsDate || '',
      sizeBytes: meta?.sizeBytes || 0,
      checksum: meta?.checksum || '',
      recordCounts: {
        customers: meta?.summary?.customerCount || 0,
        milkDailyRecords: meta?.summary?.dailyRecordCount || 0,
        payments: meta?.summary?.paymentCount || 0,
        bills: meta?.summary?.billsCount || 0,
        pasalOrders: meta?.summary?.pasalOrderCount || 0,
        totalKeys: 0,
      },
    };
  }

  public async listBackups(): Promise<BackupMetadata[]> {
    const list = await cloudBackupManager.listBackups();
    return list.map((item) => this.toEngineMetadata(item.id, item.name, item.metadata));
  }

  public async createBackup(onProgress?: BackupProgressCallback): Promise<BackupMetadata> {
    const meta = await cloudBackupManager.uploadBackup((msg, pct) => {
      onProgress?.(pct, msg);
    });
    return this.toEngineMetadata(meta.backupId, `${meta.backupId}.json`, meta);
  }

  public async exportVisibleFolderBackup(): Promise<{
    fileId: string;
    folderId: string;
    fileName: string;
    checksum: string;
  }> {
    return cloudBackupManager.exportVisibleFolderBackup();
  }

  public async exportEncryptedPendingBackup(targetUid?: string) {
    return cloudBackupManager.exportEncryptedPendingBackup(targetUid);
  }

  public async verifyAndImportEncryptedBackup(rawJsonText: string, expectedUid?: string) {
    return cloudBackupManager.verifyAndImportEncryptedBackup(rawJsonText, expectedUid);
  }

  public async restoreBackup(
    backupFileId: string,
    onProgress?: BackupProgressCallback
  ): Promise<{ success: boolean; restoredCounts: any }> {
    const res = await cloudBackupManager.restoreBackup(backupFileId, (msg, pct) => {
      onProgress?.(pct, msg);
    });
    return {
      success: res.success,
      restoredCounts: res.metadata?.summary || {},
    };
  }
}

export const googleDriveBackupEngine = new FirebaseCloudBackupEngine();
