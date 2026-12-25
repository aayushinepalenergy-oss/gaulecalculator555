import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  WifiOff,
  ShieldCheck,
  Database,
  Cloud,
  HardDrive,
  KeyRound,
  Smartphone,
  FileCheck2,
} from 'lucide-react';
import { Language, SyncStatusSummary } from '../types';
import {
  AccountDeletionRequest,
  DataManagerDashboardMetrics,
  DeletionStageStatus,
} from '../utils/mdmTypes';
import { syncEngine } from '../firebase/syncEngine';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';

interface DeletionVerificationPanelProps {
  request: AccountDeletionRequest;
  uid: string;
  language: Language;
}

function stageBadgeText(status: DeletionStageStatus, language: Language): string {
  switch (status) {
    case 'completed':
      return pick5(language, {
        en: 'Completed',
        hi: 'पूर्ण',
        bho: 'पूरा भइल',
        mai: 'पूर्ण भेल',
        ne: 'पूरा भयो',
      });
    case 'failed':
      return pick5(language, {
        en: 'Failed',
        hi: 'असफल',
        bho: 'फेल भइल',
        mai: 'असफल भेल',
        ne: 'असफल भयो',
      });
    case 'waiting_for_internet':
      return pick5(language, {
        en: 'Waiting for Internet',
        hi: 'इंटरनेट की प्रतीक्षा',
        bho: 'इंटरनेट के इंतजार',
        mai: 'इंटरनेटक प्रतीक्षा',
        ne: 'इन्टरनेटको प्रतीक्षा',
      });
    default:
      return pick5(language, {
        en: 'Pending',
        hi: 'बाकी',
        bho: 'बाकी',
        mai: 'बाकी',
        ne: 'बाँकी',
      });
  }
}

export const DeletionVerificationPanel: React.FC<DeletionVerificationPanelProps> = ({
  request,
  uid,
  language,
}) => {
  const resolvedUid = uid || 'guest_local';
  const [summary, setSummary] = useState<SyncStatusSummary>(() =>
    syncEngine.getStatusSummary(uid || null)
  );
  const [metrics, setMetrics] = useState<DataManagerDashboardMetrics>(() =>
    syncEngine.getDataManagerDashboardMetrics(resolvedUid)
  );

  useEffect(() => {
    const refresh = () => {
      setSummary(syncEngine.getStatusSummary(uid || null));
      setMetrics(syncEngine.getDataManagerDashboardMetrics(resolvedUid));
    };
    refresh();
    const unsub = syncEngine.subscribeSummary(() => refresh());
    return () => unsub();
  }, [uid, resolvedUid, request.state, request.updatedAt]);

  const stages = request.stages;
  if (!stages) return null;

  const backupInvalidationStatus: DeletionStageStatus =
    stages.backupInvalidation ?? stages.backupDeletion;

  const stageRows: Array<{
    key: string;
    label: string;
    status: DeletionStageStatus;
    icon: React.ComponentType<any>;
  }> = [
    {
      key: 'localDeletion',
      label: 'Local Database Deletion',
      status: stages.localDeletion,
      icon: Database,
    },
    {
      key: 'firestoreDeletion',
      label: 'Firestore Deletion',
      status: stages.firestoreDeletion,
      icon: Cloud,
    },
    {
      key: 'storageDeletion',
      label: 'Firebase Storage Deletion',
      status: stages.storageDeletion,
      icon: HardDrive,
    },
    {
      key: 'backupInvalidation',
      label: 'Backup Invalidation',
      status: backupInvalidationStatus,
      icon: KeyRound,
    },
    {
      key: 'deviceRevocation',
      label: 'Device Revocation',
      status: stages.deviceRevocation,
      icon: Smartphone,
    },
    {
      key: 'finalVerification',
      label: 'Final Verification',
      status: stages.finalVerification,
      icon: FileCheck2,
    },
  ];

  const allConfirmed =
    request.state === 'Completed' &&
    stages.localDeletion === 'completed' &&
    stages.firestoreDeletion === 'completed' &&
    stages.storageDeletion === 'completed' &&
    backupInvalidationStatus === 'completed' &&
    stages.deviceRevocation === 'completed' &&
    stages.finalVerification === 'completed';

  const zeroDashboardCounters = [
    {
      id: 'total_records',
      label: 'Total Records',
      value: summary.total,
    },
    {
      id: 'synced_records',
      label: 'Synced Records',
      value: summary.synced,
    },
    {
      id: 'pending_records',
      label: 'Pending Records',
      value: summary.pending,
    },
    {
      id: 'failed_records',
      label: 'Failed Records',
      value: summary.failed,
    },
    {
      id: 'perm_delete_pending',
      label: 'Permanent Delete Pending',
      value: summary.permanentDeletePending ?? metrics.permanentDeletePendingCount ?? 0,
    },
    {
      id: 'cloud_attachments',
      label: 'Cloud Attachments',
      value: summary.cloudAttachmentsCount ?? metrics.cloudAttachmentsCount ?? 0,
    },
    {
      id: 'user_owned_backups',
      label: 'User-Owned Backup Files',
      value: summary.userOwnedBackupsCount ?? metrics.userOwnedBackupsCount ?? 0,
    },
  ];

  return (
    <div
      data-testid="settings-deletion-stages"
      className="p-3 rounded-xl neu-inset-sm space-y-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
          <span>
            {pick5(language, {
              en: 'Deletion Verification Status',
              hi: 'डेटा हटाने की सत्यापित स्थिति',
              bho: 'डेटा हटावे के जाँच रिपोर्ट',
              mai: 'डेटा हटाएबाक सत्यापित स्थिति',
              ne: 'डेटा मेटाउने प्रमाणित स्थिति',
            })}
          </span>
        </p>
        {allConfirmed && (
          <span
            data-testid="deletion-all-confirmed-badge"
            className="text-[10px] font-extrabold px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
          >
            {pick5(language, {
              en: 'Verified Complete',
              hi: 'सत्यापित पूर्ण',
              bho: 'सत्यापित पूरा',
              mai: 'सत्यापित पूर्ण',
              ne: 'प्रमाणित पूर्ण',
            })}
          </span>
        )}
      </div>

      <div className="space-y-1">
        {stageRows.map((row) => {
          const Icon = row.icon;
          const statusTone =
            row.status === 'completed'
              ? 'text-emerald-700 dark:text-emerald-300'
              : row.status === 'failed'
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-amber-700 dark:text-amber-300';

          return (
            <div
              key={row.key}
              data-testid={`deletion-stage-${row.key}`}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/50 dark:bg-white/5"
            >
              <span className="font-semibold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5 truncate">
                <Icon className="w-3.5 h-3.5 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
                <span className="truncate">{row.label}</span>
              </span>
              <span className={`font-extrabold flex items-center gap-1 shrink-0 ${statusTone}`}>
                {row.status === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : row.status === 'failed' ? (
                  <XCircle className="w-3.5 h-3.5" />
                ) : row.status === 'waiting_for_internet' ? (
                  <WifiOff className="w-3.5 h-3.5" />
                ) : (
                  <Clock className="w-3.5 h-3.5" />
                )}
                <span>{stageBadgeText(row.status, language)}</span>
              </span>
            </div>
          );
        })}
      </div>

      {request.lastError && request.state === 'Partial Failure' && (
        <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 px-1">
          {request.lastError}
        </p>
      )}

      {allConfirmed && (
        <div
          data-testid="deletion-zero-dashboard"
          className="pt-2 border-t border-[#D4DFEE] dark:border-[#24324E] space-y-1.5"
        >
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
            {pick5(language, {
              en: 'Post-Deletion Account Verification Counters',
              hi: 'हटाने के बाद वास्तविक शेष डेटा जाँच',
              bho: 'डेटा हटावे के बाद जाँच गिनती',
              mai: 'हटाएबाक बाद वास्तविक शेष डेटा जाँच',
              ne: 'मेटाएपछि वास्तविक बाँकी डेटा जाँच',
            })}
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {zeroDashboardCounters.map((counter) => (
              <div
                key={counter.id}
                data-testid={`zero-dashboard-${counter.id}`}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white/60 dark:bg-white/5"
              >
                <span className="text-[10px] font-semibold text-[#68758A] dark:text-[#94A3B8] truncate">
                  {counter.label}
                </span>
                <span
                  className={`text-xs font-extrabold tabular-nums shrink-0 ${
                    counter.value === 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {localizeNumberString(counter.value, language)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
