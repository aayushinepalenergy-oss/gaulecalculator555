export type Language = 'en' | 'ne' | 'hi' | 'bho' | 'mai';
export type Currency = 'NPR' | 'INR';

export type ToolCategory =
  | 'all'
  | 'milk'
  | 'shop'
  | 'finance'
  | 'construction'
  | 'dates'
  | 'utilities';

export interface CalculatorMeta {
  id: string;
  nameEn: string;
  nameNe: string;
  nameHi?: string;
  nameBho?: string;
  nameMai?: string;
  category: ToolCategory;
  categoryNameEn: string;
  categoryNameNe: string;
  categoryNameHi?: string;
  categoryNameBho?: string;
  categoryNameMai?: string;
  iconType: string;
  colorGradient: string;
  bgColor: string;
  descEn: string;
  descNe: string;
  descHi?: string;
  descBho?: string;
  descMai?: string;
  isPopular?: boolean;
}

export interface CalculationHistoryItem {
  id: string;
  toolId: string;
  toolName: string;
  date: string;
  bsDate?: string;
  title: string;
  summary: string;
  amount: number;
  currency: Currency;
  details: Record<string, string | number>;
  timestamp: number;
}

export interface MilkDiaryEntry {
  id: string;
  date: string; // YYYY-MM-DD
  bsDate: string;
  morningLtr: number;
  eveningLtr: number;
  totalLtr: number;
  ratePerLtr: number;
  totalPrice: number;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  category: 'Uncategorized' | 'Personal' | 'Daily Tasks' | 'Milk Ledger' | 'Shop';
  photoUrl?: string;
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
}

export interface ByajPayment {
  id: string;
  date: string;
  amount: number;
  type: 'interest' | 'principal';
  note?: string;
  direction?: 'received' | 'made';
  method?: 'cash' | 'bank' | 'esewa' | 'khalti' | 'qr';
  billPhoto?: string;
  returnDate?: string;
  interestRate?: number;
}

export type ByajEditField =
  | 'borrowerName'
  | 'phone'
  | 'principal'
  | 'monthlyRate'
  | 'startDate'
  | 'note'
  | 'photos'
  | 'isSettled';

export interface ByajEditChange {
  field: ByajEditField;
  oldValue: string;
  newValue: string;
}

export interface ByajEditLog {
  id: string;
  editedAt: number;
  changes: ByajEditChange[];
}

export interface ByajLedgerEntry {
  id: string;
  borrowerName: string;
  phone?: string;
  photoUrl?: string; // फोटो / ऋणी वा धितो फोटो (Base64 data or URL)
  attachments?: string[]; // अतिरिक्त फोटो / और ऋण या कागजात की फोटो (Base64 data or URL)
  principal: number; // साँवा रकम
  monthlyRate: number; // मासिक ब्याज दर % (उदा. २%, ३%)
  startDate: string; // ऋण लिएको मिति (YYYY-MM-DD)
  note?: string;
  payments: ByajPayment[];
  editHistory?: ByajEditLog[]; // हिसाब संपादन इतिहास / सम्पादन लग
  isSettled?: boolean;
  settledDate?: string; // YYYY-MM-DD when settled
  autoAddDaily?: boolean; // Default true: auto-add daily interest at 12:01 AM
  autoAddTime?: string; // HH:mm in 24h local time, default '00:01' (12:01 AM)
  lastAutoAccrualDate?: string; // YYYY-MM-DD of latest accrued date
  autoAccruedDays?: number;
  autoAccruedInterest?: number;
  pausedAtDate?: string; // YYYY-MM-DD when auto-add was paused
  createdAt: number;
  updatedAt: number;
}

export interface CustomerTransaction {
  id: string;
  date: string;
  type: 'gave' | 'got'; // gave (दिएको / udharo) or got (लिएको / received)
  amount: number;
  note: string;
}

export interface CustomerItem {
  id: string;
  name: string;
  phone: string;
  address?: string;
  balance: number; // positive = customer owes you, negative = you owe customer
  transactions: CustomerTransaction[];
  updatedAt: number;
}

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  phoneNumber?: string;
  address?: string;
  photoURL?: string;
  phoneLocked?: boolean;
  profileLocked?: boolean;
  verifiedAt?: number;
  provider: 'google.com' | 'password' | 'phone' | 'anonymous' | 'guest';
  emailVerified?: boolean;
  isAnonymous?: boolean;
  linkedProviders?: string[];
  createdAt: number | string;
  lastLogin: number | string;
  accountStatus: 'active' | 'suspended' | 'blocked' | 'guest';
  accountStatusReason?: string;
  accountStatusUpdatedAt?: number;
  verificationStatus?: UserVerificationStatus;
  blueTick?: boolean;
  verificationReason?: string;
  verifiedBy?: string;
  isGuest?: boolean;
  guestSessionId?: string;
  role?: UserRole;
  subscriptionPlan?: 'free';
  subscriptionStatus?: 'active' | 'expired' | 'free' | 'suspended' | 'blocked';
  nonSensitiveSettings?: {
    language?: Language;
    currency?: Currency;
    pinnedTools?: string[];
    driveVisibleExport?: boolean;
    autoDriveSync?: boolean;
  };
}

export type UserRole = 'admin' | 'user';

export type SuperAdminAuthMethod =
  | 'firebase_online'
  | 'android_biometric'
  | 'android_keystore_offline'
  | 'offline_pbkdf2';

export interface SuperAdminSession {
  uid: string;
  email: string;
  authMethod: SuperAdminAuthMethod;
  sessionToken?: string;
  unlockedAt: number;
  expiresAt: number;
  lastActivityAt: number;
}

export interface SuperAdminSecurityPolicy {
  inactivityTimeoutMinutes: number;
  maxFailedAttempts: number;
  lockoutDurationSeconds: number;
  requireBiometric: boolean;
  allowOfflineUnlock: boolean;
  updatedAt: number;
  updatedBy: string;
}

export interface AppBrandingConfig {
  appTitle: string;
  appSubtitle: string;
  logoUrl: string;
  updatedAt: number;
  updatedBy: string;
}

export interface BackupPolicyConfig {
  autoBackupEnabled: boolean;
  backupIntervalHours: number;
  allowUserExport: boolean;
  allowCloudSync: boolean;
  updatedAt: number;
  updatedBy: string;
}

export interface MaintenanceUpdateConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  minAppVersion: string;
  latestAppVersion: string;
  updateNotes: string;
  forceUpdate: boolean;
  updatedAt: number;
  updatedBy: string;
}

export interface FeatureFlagAuditEntry {
  id: string;
  changedAt: number;
  changedBy: string;
  summary: string;
  changes: string[];
}

export interface FeatureAvailabilityConfig {
  disabledToolIds: string[];
  disabledCategories: ToolCategory[];
  testingToolIds?: string[];
  remoteConfigFlags?: Record<string, boolean | string | number>;
  auditHistory?: FeatureFlagAuditEntry[];
  disableHamroPasal: boolean;
  disableBankInvestment: boolean;
  updatedAt: number;
  updatedBy: string;
}

export interface PrivacyPolicySubsectionConfig {
  id: string;
  headingEn: string;
  headingHi: string;
  bulletsEn: string[];
  bulletsHi: string[];
}

export interface PrivacyPolicySectionConfig {
  id: string;
  titleEn: string;
  titleHi: string;
  introEn?: string;
  introHi?: string;
  subsections?: PrivacyPolicySubsectionConfig[];
  paragraphsEn?: string[];
  paragraphsHi?: string[];
  bulletsEn?: string[];
  bulletsHi?: string[];
  footerNoteEn?: string[];
  footerNoteHi?: string[];
}

export interface PrivacyPolicyConfig {
  titleEn: string;
  titleHi: string;
  appName: string;
  developerName: string;
  officialWebsite: string;
  contactEmail: string;
  contactPhone?: string;
  lastUpdatedEn: string;
  lastUpdatedHi: string;
  brandTagline: string;
  brandSubtitle: string;
  sections: PrivacyPolicySectionConfig[];
  updatedAt: number;
  updatedBy: string;
}

export interface ProtectedAppConfig {
  branding: AppBrandingConfig;
  features: FeatureAvailabilityConfig;
  securityPolicy: SuperAdminSecurityPolicy;
  backupPolicy: BackupPolicyConfig;
  maintenance: MaintenanceUpdateConfig;
  privacyPolicy?: PrivacyPolicyConfig;
  configVersion: number;
  updatedAt: number;
  updatedBy: string;
}

export type SecurityLogEventType =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOCKOUT_TRIGGERED'
  | 'AUTO_LOCK'
  | 'LOGOUT'
  | 'BIOMETRIC_SUCCESS'
  | 'BIOMETRIC_FAILED'
  | 'UNAUTHORIZED_ACCESS'
  | 'CONFIG_UPDATED'
  | 'CALENDAR_UPDATED'
  | 'BACKUP_POLICY_UPDATED'
  | 'OFFLINE_VAULT_ENROLLED'
  | 'ACCOUNT_GOVERNANCE_UPDATED'
  | 'ADMIN_FEEDBACK_REPLY'
  | 'ADMIN_FEEDBACK_STATUS_CHANGE'
  | 'ADMIN_FEEDBACK_DELETE';

export interface SecurityLogEntry {
  id: string;
  eventType: SecurityLogEventType;
  email: string;
  uid: string;
  details: string;
  timestamp: number;
  source: 'web' | 'android' | 'server';
}

export interface CalendarDayEntry {
  id?: number;
  year: number;
  month: number;
  gate: number;
  baar: string;
  tithi: string;
  tithiEnds?: string;
  englishDate: string;
  festivals?: string;
  isHoliday?: boolean;
  holidayReason?: string;
  sunrise?: string;
  sunset?: string;
  moonSign?: string;
}

export interface CalendarMonthData {
  month: number;
  month_name_ne: string;
  month_name_en: string;
  total_days: number;
  data: CalendarDayEntry[];
}

export interface CalendarYearDataset {
  year_bs: number;
  status: string;
  total_months: number;
  total_days_count: number;
  updatedAt: number;
  publishedAt?: number;
  publishedBy?: string;
  months: CalendarMonthData[];
}

export interface CalendarAuditLog {
  id: string;
  action: string;
  targetYear: number;
  authorEmail: string;
  authorUid: string;
  authorRole: string;
  details: string;
  timestamp: number;
}

export interface CalendarBackupSnapshot {
  id: string;
  year: number;
  label: string;
  createdBy: string;
  timestamp: number;
  totalDays: number;
  dataSnapshot: CalendarYearDataset;
}

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'pending' | 'error';

export type SyncRecordState =
  | 'LOCAL_SAVED'
  | 'PENDING'
  | 'PENDING_UPLOAD'
  | 'SYNCING'
  | 'SYNCED'
  | 'FAILED';

export type OfflineStatusLabel =
  | 'Saved Offline'
  | 'Waiting for Internet'
  | 'Pending Sync'
  | 'Syncing'
  | 'Synced Successfully'
  | 'Sync Failed';

export type BackupStatusLabel = 'Backup Available' | 'Backup Required';

export type RestoreStatusState =
  | 'idle'
  | 'available'
  | 'restoring'
  | 'restored'
  | 'merge_required'
  | 'recovery_key_missing'
  | 'error';

export type SyncModuleName =
  | 'notes'
  | 'history'
  | 'customers'
  | 'khata'
  | 'dairy'
  | 'milkDiary'
  | 'byaj'
  | 'byajLedger'
  | 'gold_silver'
  | 'shop'
  | 'bank'
  | 'transactions'
  | 'income_expense'
  | 'tractor'
  | 'documents'
  | 'savedRecords'
  | 'settings'
  | 'branding'
  | 'milkManagement'
  | 'hamroPasal'
  | 'bankInvestment'
  | 'ramNaamJaap'
  | 'profile'
  | 'recycle_bin';

export interface PendingSyncItem {
  id: string;
  localKey?: string;
  ownerUid?: string;
  action: 'set' | 'delete';
  collection: SyncModuleName | string;
  data?: any;
  version?: number;
  deleted?: boolean;
  syncState?: SyncRecordState;
  retryCount?: number;
  lastError?: string | null;
  timestamp: number;
  updatedAt?: number;
  syncedAt?: number | null;
}

export type DrivePermissionState = 'authorized' | 'needs_consent' | 'revoked' | 'expired';

export interface SyncStatusSummary {
  uid: string | null;
  isOnline: boolean;
  status: SyncStatus;
  offlineStatusLabel?: OfflineStatusLabel;
  backupStatus?: BackupStatusLabel;
  lastBackupAt?: number | null;
  pending: number;
  syncing: number;
  synced: number;
  failed: number;
  total: number;
  permanentDeletePending?: number;
  cloudAttachmentsCount?: number;
  userOwnedBackupsCount?: number;
  lastSyncedAt: number | null;
  lastFailedSyncAt?: number | null;
  lastPullAt?: number | null;
  lastError: string | null;
  driveConnected?: boolean;
  driveEmail?: string | null;
  requiresDriveAuth?: boolean;
  drivePermissionState?: DrivePermissionState;
  encryptionReady?: boolean;
  hasRecoveryPassphrase?: boolean;
  hasRecoveryCode?: boolean;
  keyEpoch?: number;
  keyFingerprint?: string | null;
  recoveryRequired?: boolean;
  undecryptableCount?: number;
  visibleExportEnabled?: boolean;
  docsAuthorized?: boolean;
  activityAuthorized?: boolean;
  backupSizeBytes?: number;
  restoreStatus?: RestoreStatusState;
  restoreMessage?: string | null;
  moduleHealth?: Array<{
    module: string;
    label: string;
    total: number;
    synced: number;
    pending: number;
    failed: number;
    lastUpdatedAt: number;
  }>;
  recordDiagnostics?: Array<{
    recordId: string;
    module: string;
    syncState: SyncRecordState;
    action: 'set' | 'delete';
    retryCount: number;
    nextRetryAt: number | null;
    lastError: string | null;
    updatedAt: number;
    syncedAt: number | null;
  }>;
  recentRecords: Array<{
    localKey: string;
    module: string;
    recordId: string;
    action: 'set' | 'delete';
    version?: number;
    deleted?: boolean;
    syncState: SyncRecordState;
    retryCount: number;
    lastError: string | null;
    updatedAt: number;
    syncedAt: number | null;
  }>;
}

export type KhetJotaiJobStatus = 'idle' | 'running' | 'paused' | 'stopped';

export interface KhetJotaiPauseInterval {
  pausedAt: number;
  resumedAt: number | null;
}

export interface KhetJotaiActiveJob {
  jobId: string;
  ownerUid: string;
  farmerName: string;
  farmerMobile: string;
  villageAddress: string;
  date: string; // YYYY-MM-DD
  tractorOwnerName: string;
  hourlyRate: number; // NPR per hour
  status: KhetJotaiJobStatus;
  startTime: number | null;
  endTime: number | null;
  accumulatedWorkingMs: number;
  currentSegmentStartMs: number | null;
  accumulatedPausedMs: number;
  currentPauseStartMs: number | null;
  pauseIntervals: KhetJotaiPauseInterval[];
  savedRecordId: string | null;
  updatedAt: number;
}

export interface KhetJotaiRecord {
  id: string; // Deterministic `kj_...` job ID
  recordType: 'khet_jotai';
  ownerUid: string;
  farmerName: string;
  farmerMobile: string;
  villageAddress: string;
  date: string; // YYYY-MM-DD
  bsDate: string; // Nepali Bikram Sambat date
  tractorOwnerName?: string;
  hourlyRate: number;
  currency: 'NPR';
  startTime: number;
  endTime: number;
  totalPausedSeconds: number;
  totalWorkingSeconds: number;
  workingHours: number;
  workingMinutes: number;
  workingSeconds: number;
  finalAmount: number;
  jobStatus: 'completed';
  pauseCount: number;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export type RecycleBinDeletionStatus =
  | 'active'
  | 'restored'
  | 'permanently_deleted'
  | 'expired';

export interface RecycleBinCascadeChild {
  collection: string;
  subType: string;
  documentId: string;
  data: any;
}

export interface RecycleBinItem {
  recordId: string;
  ownerUid: string;
  originalCollection: string;
  originalDocumentId: string;
  originalSubType: string;
  recordName: string;
  recordType: string;
  originalModule: string;
  deletedAt: number;
  expiresAt: number;
  retentionSource: 'local_pending' | 'firebase_server_timestamp';
  serverVerified?: boolean;
  deletedBy: string;
  deletionStatus: RecycleBinDeletionStatus;
  syncState?: SyncRecordState;
  originalData: any;
  cascadeChildren?: RecycleBinCascadeChild[];
  attachmentReferences: string[];
  permanentlyDeletedAt?: number;
  restoredAt?: number;
  storageCleanupPending?: boolean;
  updatedAt: number;
}

export type AccountStatusValue = 'active' | 'suspended' | 'blocked' | 'guest';

export type UserVerificationStatus = 'not_verified' | 'pending' | 'approved' | 'rejected';

export type UserNotificationType =
  | 'announcement'
  | 'maintenance'
  | 'app_update'
  | 'service_info'
  | 'account_notice';

export type NotificationDeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

export interface ManagedUserAccountRecord {
  uid: string;
  displayLabel: string;
  email: string;
  phoneNumber: string;
  photoURL: string;
  provider: string;
  accountStatus: AccountStatusValue;
  accountStatusReason: string;
  accountStatusUpdatedAt: number | null;
  accountStatusUpdatedBy: string;
  verificationStatus: UserVerificationStatus;
  blueTick: boolean;
  verificationReason: string;
  verifiedAt: number | null;
  verifiedBy: string;
  appVersion: string;
  registeredAt: number | null;
  lastLoginAt: number | null;
  lastActiveAt: number | null;
  lastActiveDateKathmandu: string;
  updatedAt: number;
  authDisabled?: boolean;
  activeTodayKathmandu?: boolean;
}

export interface OperationalAccountAnalytics {
  totalAccounts: number;
  activeAccounts: number;
  suspendedAccounts: number;
  dailyActiveUsers: number;
  dauDateKey: string;
  blockedAccounts: number;
  updatedAt: number;
}

export interface AccountActionHistoryRecord {
  id: string;
  targetUid: string;
  targetEmail?: string;
  actionType: 'activate' | 'suspend' | 'block' | 'unblock';
  previousStatus: string;
  newStatus: AccountStatusValue;
  reason: string;
  adminUid: string;
  adminEmail: string;
  timestamp: number;
}

export interface VerificationHistoryRecord {
  id: string;
  targetUid: string;
  targetEmail?: string;
  actionType:
    | 'grant_blue_tick'
    | 'remove_blue_tick'
    | 'approve_verification'
    | 'reject_verification'
    | 'set_verification_status';
  previousStatus: string;
  newStatus: UserVerificationStatus;
  previousBlueTick: boolean;
  newBlueTick: boolean;
  reason: string;
  adminUid: string;
  adminEmail: string;
  timestamp: number;
}

export interface UserNotificationRecord {
  id: string;
  title: string;
  message: string;
  type: UserNotificationType;
  targetType: 'single' | 'all';
  targetUid: string;
  targetEmail?: string;
  targetName?: string;
  deliveryStatus: NotificationDeliveryStatus;
  createdByUid: string;
  createdByEmail: string;
  createdAt: number;
}

export interface AdminAuditLogRecord {
  id: string;
  adminUid: string;
  adminEmail: string;
  targetUid: string;
  actionType: string;
  previousStatus?: string;
  newStatus?: string;
  reason?: string;
  timestamp: number;
}

export type CarBookingStatus = 'upcoming' | 'ongoing' | 'completed' | 'cancelled';
export type CarBookingPaymentStatus = 'unpaid' | 'partial' | 'paid';

export interface CarBookingRecord {
  id: string; // Deterministic unique Booking ID e.g. CB-20261205-A7K2
  recordType: 'car_booking';
  ownerUid: string;
  customerName: string;
  customerMobile: string;
  customerAddress: string;
  customerPhoto?: string; // Base64 compressed photo or Firebase Storage https:// URL
  fromLocation: string;
  toLocation: string;
  journeyDate: string; // YYYY-MM-DD (AD)
  journeyBsDate: string; // Nepali Bikram Sambat date
  journeyTime: string; // HH:mm
  journeyPurpose: string;
  vehicleInfo?: string;
  totalAmount: number;
  advanceAmount: number;
  remainingBalance: number; // totalAmount - advanceAmount (clamped >= 0; overpaid handled cleanly)
  currency: Currency;
  bookingStatus: CarBookingStatus;
  paymentStatus: CarBookingPaymentStatus;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export * from './types/feedback';

