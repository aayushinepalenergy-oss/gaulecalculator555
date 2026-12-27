/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — MASTER DATA MANAGEMENT (MDM) PART 1 CORE TYPES
 * Canonical metadata, durable sync queue, tombstones, version history,
 * device authorization, and account data deletion state machine contracts.
 */

import type {
  FirebasePlanQuotaInfo,
  FirebaseStorageMeasurementBreakdown,
  FirestoreMeasurementBreakdown,
  StorageMeasurementStatus,
} from './firebaseStorageMetrics';

export type CanonicalCloudCollection =
  | 'profile'
  | 'invoices'
  | 'dairy'
  | 'byaj'
  | 'shop'
  | 'bank'
  | 'khata'
  | 'incomeExpense'
  | 'tractor'
  | 'goldSilver'
  | 'recycleBin'
  | 'versionHistory'
  | 'devices'
  | 'backups'
  | 'syncMetadata';

export type LegacyCompatCloudCollection =
  | 'notes'
  | 'history'
  | 'calculations'
  | 'savedRecords'
  | 'customers'
  | 'transactions'
  | 'milkDiary'
  | 'milkRecords'
  | 'byajLedger'
  | 'gold_silver'
  | 'hamroPasal'
  | 'milkManagement'
  | 'bankInvestment'
  | 'income_expense'
  | 'settings'
  | 'branding'
  | 'privateProfile'
  | 'ramNaamJaap'
  | 'sharedHisabIndex'
  | 'savedSharedHisab'
  | 'documents'
  | 'photos'
  | 'recycle_bin';

export type MdmCollectionName = CanonicalCloudCollection | LegacyCompatCloudCollection;

export type SyncOperationType =
  | 'CREATE'
  | 'UPDATE'
  | 'SOFT_DELETE'
  | 'RESTORE'
  | 'PERMANENT_DELETE'
  | 'VERSION_RESTORE'
  | 'ACCOUNT_DELETE';

export type SyncOperationStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';

export type CanonicalSyncStatus =
  | 'SAVED_ON_PHONE'
  | 'WAITING_FOR_INTERNET'
  | 'SYNCING'
  | 'SYNCED_TO_CLOUD'
  | 'SYNC_FAILED';

export type RecordDeletionStatus =
  | 'active'
  | 'soft_deleted'
  | 'restored'
  | 'permanently_deleted'
  | 'expired';

export interface CanonicalRecordMetadata {
  recordId: string;
  ownerUid: string;
  moduleName: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  syncStatus: CanonicalSyncStatus;
  deletionStatus: RecordDeletionStatus;
  operationId: string;
  deletionGeneration: number;
}

export interface SyncOperation {
  operationId: string;
  ownerUid: string;
  recordId: string;
  moduleName: string;
  legacyCollection?: string;
  canonicalCollection?: CanonicalCloudCollection;
  operationType: SyncOperationType;
  version: number;
  deletionGeneration: number;
  createdAt: number;
  updatedAt: number;
  retryCount: number;
  nextRetryAt: number;
  status: SyncOperationStatus;
  lastError?: string | null;
  payloadSnapshot?: any;
}

export interface PermanentDeletionTombstone {
  tombstoneKey: string; // `${ownerUid}:${moduleName}:${recordId}`
  recordId: string;
  ownerUid: string;
  moduleName: string;
  originalCollection: string;
  originalDocumentId: string;
  deletionGeneration: number;
  deletedAt: number;
  operationId: string;
  permanent: true;
  storagePathsDeleted?: string[];
  serverConfirmed?: boolean;
}

export interface VersionHistoryEntry {
  versionId: string;
  ownerUid: string;
  recordId: string;
  recordName?: string;
  moduleName: string;
  version: number;
  operationType: SyncOperationType;
  operationId: string;
  deletionGeneration?: number;
  previousValues?: any;
  updatedValues?: any;
  snapshot: any;
  createdAt: number;
  restoredFromVersionId?: string;
  changedFieldsCount?: number;
}

export interface VersionDiffItem {
  field: string;
  label: string;
  previousValue: unknown;
  currentValue: unknown;
  changeType: 'added' | 'removed' | 'changed';
}

export interface DeviceRegistration {
  deviceId: string;
  ownerUid: string;
  platform: 'web' | 'pwa' | 'android';
  deviceLabel: string;
  deviceName?: string;
  appVersion: string;
  registeredAt: number;
  lastActiveAt: number;
  lastSuccessfulSyncAt?: number | null;
  authorized: boolean;
  deviceStatus?: 'active' | 'revoked';
  revokedAt?: number | null;
  deletionGeneration: number;
}

export interface DeviceLimitConflictState {
  ownerUid: string;
  limitReached: boolean;
  maxDevices: number;
  activeDevices: DeviceRegistration[];
  pendingDevice: DeviceRegistration;
  message?: string;
}

export interface ModuleStorageMetric {
  module: string;
  label: string;
  localRecordCount: number;
  localBytes: number;
  cloudRecordCount: number;
  estimatedCloudBytes: number;
}

export interface StorageTrendPoint {
  timestamp: number;
  dateKey: string;
  localBytes: number;
  estimatedCloudBytes: number;
  storageFilesBytes: number;
}

export interface StorageMonitorReport {
  ownerUid: string;
  calculatedAt: number;
  isOffline: boolean;
  measurementStatus?: StorageMeasurementStatus;
  isCached?: boolean;
  warning?: string | null;
  source?: 'user_backend_sdk' | 'client_sdk' | 'local_sync_mirror' | 'test_provider';
  local: {
    totalBytes: number;
    databaseBytes: number;
    attachmentsBytes: number;
    recycleBinBytes: number;
    versionHistoryBytes: number;
    pendingQueueBytes: number;
    recordCount: number;
    attachmentCount: number;
    pendingSyncCount: number;
    pendingPermanentDeleteCount: number;
    recycleBinCount: number;
    versionHistoryCount: number;
    tombstoneCount: number;
    quotaBytes?: number | null;
    usageBytes?: number | null;
  };
  cloud: {
    isEstimatedDatabase: boolean;
    estimatedDatabaseBytes: number;
    recordCount: number;
    storageFileCount: number;
    storageFilesBytes: number;
    backupCount: number;
    backupBytes: number;
    nestedSubcollectionCount?: number;
    recycleBinDocsCount?: number;
    recycleBinDocsBytes?: number;
    pendingPermanentDeleteCount?: number;
    attachmentsBytes?: number;
    attachmentsCount?: number;
    tempFilesBytes?: number;
    tempFilesCount?: number;
    orphanedFilesBytes?: number;
    orphanedFilesCount?: number;
    failedUploadsCount?: number;
    duplicateFilesCount?: number;
    duplicateFilesBytes?: number;
    lastCleanupAt?: number | null;
    lastCleanupStatus?: 'idle' | 'completed' | 'partial' | 'failed';
    lastCleanupReclaimedBytes?: number;
    totalBytes: number;
    usageSourceNote: string;
  };
  firestoreBreakdown?: FirestoreMeasurementBreakdown;
  storageBreakdown?: FirebaseStorageMeasurementBreakdown;
  quotas?: FirebasePlanQuotaInfo;
  modules: ModuleStorageMetric[];
  trends: StorageTrendPoint[];
}

export type DisasterRecoveryMode =
  | 'automatic'
  | 'full_backup'
  | 'selective_module'
  | 'database_repair'
  | 'attachment_recovery'
  | 'interrupted_sync';

export interface DisasterRecoveryReport {
  uid: string;
  mode: DisasterRecoveryMode;
  startedAt: number;
  completedAt: number;
  status: 'completed' | 'partial' | 'blocked_deleted_account' | 'failed' | 'key_locked';
  checkedRecords: number;
  recoveredRecords: number;
  repairedRelationships: number;
  verifiedAttachments: number;
  missingAttachments: number;
  blockedTombstones: number;
  skippedStaleBackups: number;
  warnings: string[];
  details: string[];
}

export interface AutoBackupSettings {
  enabled: boolean;
  intervalHours: number;
  lastAutoBackupAt: number | null;
  lastBackupContentHash?: string | null;
  lastBackupId?: string | null;
  lastBackupStatus?: 'idle' | 'running' | 'completed' | 'skipped_unchanged' | 'failed';
  lastError?: string | null;
}

export type NewPhoneRestoreStep =
  | 'idle'
  | 'detecting'
  | 'verifying'
  | 'restoring_backup'
  | 'merging_cloud'
  | 'completed'
  | 'paused_offline'
  | 'error';

export interface NewPhoneRestoreState {
  ownerUid: string;
  step: NewPhoneRestoreStep;
  detectedCloudRecordCount: number;
  detectedBackupId?: string | null;
  detectedBackupDate?: string | null;
  restoredRecordCount: number;
  restoredVersionCount: number;
  skippedTombstoneCount: number;
  skippedConflictCount: number;
  progressPct: number;
  message?: string;
  updatedAt: number;
  dismissed?: boolean;
}

export interface MigrationReport {
  uid: string;
  previousVersion: number;
  newVersion: number;
  totalFound: number;
  migratedCount: number;
  attentionCount: number;
  failedCount: number;
  skippedTombstones: number;
  relationshipsRepaired: number;
  recycleBinNormalized: number;
  syncQueueNormalized: number;
  versionHistoryNormalized: number;
  snapshotAvailable: boolean;
  snapshotCreatedAt?: number | null;
  completedAt: number;
  status: 'completed' | 'needs_attention' | 'rolled_back' | 'failed';
  details: string[];
}

export interface DataManagerDashboardMetrics {
  ownerUid: string;
  isOnline: boolean;
  totalLocalRecords: number;
  totalCloudRecords: number;
  pendingUploadsCount: number;
  failedOperationsCount: number;
  permanentDeletePendingCount?: number;
  cloudAttachmentsCount?: number;
  userOwnedBackupsCount?: number;
  recycleBinItemsCount: number;
  versionHistoryCount: number;
  registeredDevicesCount: number;
  maxDevicesAllowed: number;
  lastSuccessfulSyncAt: number | null;
  lastFailedSyncAt?: number | null;
  lastBackupTimestamp: number | null;
  localDatabaseSizeBytes: number;
  cloudStorageUsedBytes: number;
  cloudStorageIsEstimated: boolean;
  accountMigrationStatus: 'Up to Date' | 'Migrated' | 'Needs Attention' | 'Pending';
  schemaVersion: number;
}

export type AccountDeletionState =
  | 'Not Started'
  | 'Waiting for Internet'
  | 'Request Submitted'
  | 'Deletion in Progress'
  | 'Partial Failure'
  | 'Firebase Deletion Confirmed'
  | 'Completed';

export type DeletionStageStatus = 'pending' | 'completed' | 'failed' | 'waiting_for_internet';

export interface AccountDeletionStageReport {
  localDeletion: DeletionStageStatus;
  firestoreDeletion: DeletionStageStatus;
  storageDeletion: DeletionStageStatus;
  backupDeletion: DeletionStageStatus;
  backupInvalidation?: DeletionStageStatus;
  deviceRevocation: DeletionStageStatus;
  finalVerification: DeletionStageStatus;
}

export interface AccountDeletionRequest {
  requestId: string;
  uid: string;
  email: string;
  deletionGeneration: number;
  deletedBeforeAt?: number;
  minDeviceRegisteredAfterAt?: number;
  backupInvalidatedBeforeAt?: number;
  state: AccountDeletionState;
  status?: AccountDeletionState;
  requestedAt: number;
  updatedAt: number;
  confirmedAt?: number;
  completedAt?: number;
  retryCount: number;
  lastError?: string;
  localWiped: boolean;
  cloudDeletedCount?: number;
  storageDeletedCount?: number;
  backupsDeletedCount?: number;
  devicesRevokedCount?: number;
  verifiedCloudZero?: boolean;
  verifiedStorageZero?: boolean;
  stages?: AccountDeletionStageReport;
  notificationCreated?: boolean;
}

export function mapMdmModuleToCanonicalCollection(
  moduleName: string,
  recordId?: string,
  payload?: any
): CanonicalCloudCollection {
  const raw = String(moduleName || '').trim().toLowerCase();
  const id = String(recordId || '').trim().toLowerCase();
  const recType = String(payload?.recordType || '').toLowerCase();

  if (raw === 'profile' || raw === 'privateprofile' || raw === 'settings' || raw === 'branding') {
    return 'profile';
  }
  if (raw === 'invoices' || recType === 'universal_bill' || id.startsWith('bill_') || id.startsWith('inv_')) {
    return 'invoices';
  }
  if (
    raw === 'dairy' ||
    raw === 'milkdiary' ||
    raw === 'milkrecords' ||
    raw === 'milkmanagement' ||
    id === 'milk_management'
  ) {
    return 'dairy';
  }
  if (raw === 'byaj' || raw === 'byajledger') {
    return 'byaj';
  }
  if (raw === 'shop' || raw === 'hamropasal') {
    return 'shop';
  }
  if (raw === 'bank' || raw === 'bankinvestment' || id === 'bank_investment') {
    return 'bank';
  }
  if (raw === 'khata' || raw === 'customers' || raw === 'transactions') {
    return 'khata';
  }
  if (raw === 'incomeexpense' || raw === 'income_expense') {
    return 'incomeExpense';
  }
  if (raw === 'tractor' || recType === 'khet_jotai' || id.startsWith('kj_')) {
    return 'tractor';
  }
  if (raw === 'goldsilver' || raw === 'gold_silver') {
    return 'goldSilver';
  }
  if (raw === 'recyclebin' || raw === 'recycle_bin' || id.startsWith('rb_')) {
    return 'recycleBin';
  }
  if (raw === 'versionhistory') return 'versionHistory';
  if (raw === 'devices') return 'devices';
  if (raw === 'backups') return 'backups';
  if (raw === 'syncmetadata') return 'syncMetadata';
  return 'khata';
}

export function generateOperationId(prefix = 'op'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  return `${prefix}_${Date.now()}_${rand}`;
}
