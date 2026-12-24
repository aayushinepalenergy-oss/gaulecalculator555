/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — DATA MIGRATION STATUS VIEW (PART 2)
 *
 * Shows current schema version, pre-migration rollback availability,
 * totals migrated/normalized, relationships repaired, tombstones skipped,
 * failed/attention counts, and safe verification / rollback controls.
 */

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { Language, UserProfile } from '../types';
import { MigrationReport } from '../utils/mdmTypes';
import {
  CURRENT_MDM_SCHEMA_VERSION,
  getCurrentMdmSchemaVersion,
  getLatestMigrationReport,
  hasPreMigrationSnapshot,
  rollbackLastMigration,
  runSafeMdmSchemaMigration,
} from '../utils/schemaMigration';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString } from '../utils/universalTranslator';
import { playTapSound, playSuccessSound } from '../utils/audio';

interface DataMigrationViewProps {
  language: Language;
  user?: UserProfile | null;
  onBack?: () => void;
  showToast: (msg: string) => void;
}

export const DataMigrationView: React.FC<DataMigrationViewProps> = ({
  language,
  user,
  onBack,
  showToast,
}) => {
  const activeUid = user && !user.isGuest ? user.uid : user?.uid || 'guest_local';
  const [schemaVer, setSchemaVer] = useState<number>(() => getCurrentMdmSchemaVersion(activeUid));
  const [report, setReport] = useState<MigrationReport | null>(() =>
    getLatestMigrationReport(activeUid)
  );
  const [hasSnapshot, setHasSnapshot] = useState<boolean>(() => hasPreMigrationSnapshot(activeUid));
  const [confirmRollbackOpen, setConfirmRollbackOpen] = useState(false);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'DataMigrationView');

  const refreshReport = () => {
    setSchemaVer(getCurrentMdmSchemaVersion(activeUid));
    setReport(getLatestMigrationReport(activeUid));
    setHasSnapshot(hasPreMigrationSnapshot(activeUid));
  };

  useEffect(() => {
    if (!getLatestMigrationReport(activeUid)) {
      runSafeMdmSchemaMigration(activeUid, { forceVerify: true });
    }
    refreshReport();
  }, [activeUid]);

  const handleVerifyNow = () => {
    playTapSound();
    runSafeMdmSchemaMigration(activeUid, { forceVerify: true });
    refreshReport();
    playSuccessSound();
    showToast(
      p(
        'Safe data schema verification completed cleanly.',
        'डेटा सुरक्षा जांच सफलतापूर्वक पूरी हुई।',
        'डेटा सुरक्षा जाँच पूरा हो गइल।',
        'डेटा सुरक्षा जाँच सफलतापूर्वक पूरा भेल।',
        'डेटा सुरक्षा जाँच सफलतापूर्वक पूरा भयो।'
      )
    );
  };

  const handleConfirmRollback = () => {
    playTapSound();
    const res = rollbackLastMigration(activeUid);
    setConfirmRollbackOpen(false);
    refreshReport();
    if (res.ok) {
      playSuccessSound();
      showToast(
        p(
          `Restored pre-migration snapshot (${res.restoredKeys} collections).`,
          `माइग्रेशन से पहले की स्थिति वापस आ गई (${res.restoredKeys})।`,
          `अपग्रेड से पहिले के स्थिति वापस आ गइल।`,
          `माइग्रेसन सँ पहिनेक स्थिति वापस आबि गेल।`,
          `माइग्रेसन अघिको अवस्था सफलतापूर्वक पुनर्स्थापित भयो।`
        )
      );
    } else {
      showToast(res.reason || 'Rollback failed.');
    }
  };

  return (
    <div className="space-y-4 pb-6 select-none" data-testid="data-migration-view">
      {/* Header */}
      <div className="neu-card rounded-2xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onBack();
              }}
              aria-label="Back"
              className="w-9 h-9 rounded-xl neu-btn flex items-center justify-center text-[#18243A] dark:text-[#EFF4FB] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2 truncate">
              <FileCheck2 className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span>{p('Data Migration Status', 'डेटा माइग्रेशन स्थिति', 'डेटा अपग्रेड रिपोर्ट', 'डेटा माइग्रेशन स्थिति', 'डेटा माइग्रेसन स्थिति')}</span>
            </h2>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate">
              Schema v{localizeNumberString(schemaVer, language)} / v{localizeNumberString(CURRENT_MDM_SCHEMA_VERSION, language)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleVerifyNow}
          className="px-3 py-2 rounded-xl neu-btn text-xs font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{p('Verify Now', 'अभी जांचें', 'अभी जाँचीं', 'एखन जाँचू', 'अहिले जाँच्नुहोस्')}</span>
        </button>
      </div>

      {/* Status Card */}
      {report && (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {report.status === 'needs_attention' ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              )}
              <span className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {report.status === 'needs_attention'
                  ? p('Needs Attention', 'ध्यान देने की आवश्यकता', 'ध्यान दीं', 'ध्यान देबाक अछि', 'ध्यान दिनुपर्ने')
                  : report.status === 'rolled_back'
                  ? p('Rolled Back Safely', 'सुरक्षित रोलबैक पूर्ण', 'रोलबैक पूरा भइल', 'रोलबैक पूरा भेल', 'सुरक्षित रोलब्याक सम्पन्न')
                  : p('Healthy & Verified', 'पूर्ण व सुरक्षित', 'सुरक्षित आ पूरा', 'पूर्ण आ सुरक्षित', 'पूर्ण र सुरक्षित')}
              </span>
            </div>
            <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">
              {new Date(report.completedAt).toLocaleString()}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div className="p-2.5 rounded-xl neu-inset-sm">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                {p('Total Records Found', 'कुल रिकॉर्ड मिले', 'कुल रिकॉर्ड मिलल', 'कुल रिकॉर्ड भेंटल', 'कुल फेला परेका रेकर्ड')}
              </span>
              <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {localizeNumberString(report.totalFound, language)}
              </span>
            </div>

            <div className="p-2.5 rounded-xl neu-inset-sm">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                {p('Safely Normalized', 'सुरक्षित अपग्रेड', 'सुरक्षित अपग्रेड', 'सुरक्षित अपग्रेड', 'सुरक्षित अपग्रेड')}
              </span>
              <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {localizeNumberString(report.migratedCount, language)}
              </span>
            </div>

            <div className="p-2.5 rounded-xl neu-inset-sm">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                {p('Relationships Repaired', 'संबंध सुधारे गए', 'लिंक सुधरल', 'संबंध सुधरल', 'सम्बन्ध सुधारियो')}
              </span>
              <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {localizeNumberString(report.relationshipsRepaired, language)}
              </span>
            </div>

            <div className="p-2.5 rounded-xl neu-inset-sm">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                {p('Deleted Items Skipped', 'स्थायी हटाए गए छोड़े गए', 'हटावल रिकॉर्ड छोड़ल', 'हटाओल रिकॉर्ड छोड़ल', 'मेटाइएका रेकर्ड छोडियो')}
              </span>
              <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
                {localizeNumberString(report.skippedTombstones, language)}
              </span>
            </div>

            <div className="p-2.5 rounded-xl neu-inset-sm">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                {p('Needs Attention', 'जाँच आवश्यक', 'ध्यान देबे लायक', 'जाँच आवश्यक', 'ध्यान दिनुपर्ने')}
              </span>
              <span className="text-xs font-extrabold text-amber-700 dark:text-amber-300 tabular-nums">
                {localizeNumberString(report.attentionCount, language)}
              </span>
            </div>

            <div className="p-2.5 rounded-xl neu-inset-sm">
              <span className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] block">
                {p('Failed', 'असफल', 'फेल', 'असफल', 'असफल')}
              </span>
              <span className="text-xs font-extrabold text-rose-700 dark:text-rose-300 tabular-nums">
                {localizeNumberString(report.failedCount, language)}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-xl neu-inset-sm space-y-1">
            <p className="text-[10px] font-extrabold text-[#68758A] dark:text-[#94A3B8] uppercase">
              {p('Migration Summary Log', 'माइग्रेशन सारांश', 'अपग्रेड विवरण', 'माइग्रेशन सारांश', 'माइग्रेसन विवरण')}
            </p>
            {report.details.map((line, i) => (
              <p key={i} className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB]">
                • {line}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* Pre-Migration Rollback Safety Card */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
          <h3 className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
            {p('Pre-Migration Snapshot & Rollback', 'माइग्रेशन पूर्व स्नैपशॉट और रोलबैक', 'अपग्रेड पहिले के स्नैपशॉट', 'माइग्रेसन पूर्व स्नैपशॉट', 'माइग्रेसन अघिको स्न्यापशट')}
          </h3>
        </div>
        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8]">
          {hasSnapshot
            ? p(
                `Snapshot captured at ${
                  report?.snapshotCreatedAt ? new Date(report.snapshotCreatedAt).toLocaleString() : 'migration start'
                }. You can roll back local changes anytime if needed.`,
                'माइग्रेशन से पहले की सुरक्षित कॉपी इस फोन में मौजूद है। आवश्यकता होने पर आप सुरक्षित वापस जा सकते हैं।',
                'अपग्रेड से पहिले के सुरक्षित कॉपी मौजूद बा।',
                'माइग्रेसन सँ पहिनेक सुरक्षित कॉपी मौजूद अछि।',
                'माइग्रेसन अघिको सुरक्षित प्रतिलिपि यस फोनमा उपलब्ध छ।'
              )
            : p('No snapshot created yet.', 'अभी कोई स्नैपशॉट नहीं है।', 'अभी कौनो स्नैपशॉट नइखे।', 'अखन कोनो स्नैपशॉट नहि अछि।', 'अहिलेसम्म कुनै स्न्यापशट छैन।')}
        </p>
        {hasSnapshot && (
          <button
            type="button"
            onClick={() => {
              playTapSound();
              setConfirmRollbackOpen(true);
            }}
            className="w-full min-h-[42px] px-3.5 py-2 rounded-xl neu-btn text-xs font-extrabold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{p('Rollback to Pre-Migration Snapshot', 'माइग्रेशन से पहले की स्थिति पर लौटें', 'पहिले के स्थिति पर जाईं', 'पहिनेक स्थिति पर जाउ', 'अघिल्लो अवस्थामा फर्कनुहोस्')}</span>
          </button>
        )}
      </div>

      {/* Rollback Confirmation Modal */}
      {confirmRollbackOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[72] bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 bg-[#EAF0F8] dark:bg-[#151E2E] space-y-4">
            <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {p('Restore Pre-Migration Snapshot?', 'पिछली स्थिति वापस लाएँ?', 'पहिले के कॉपी वापस लाईं?', 'पहिनेक कॉपी वापस आनू?', 'अघिल्लो स्न्यापशट पुनर्स्थापित गर्ने?')}
            </h3>
            <p className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
              {p(
                'This restores local records to the exact state captured immediately before the latest schema update.',
                'इससे आपका लोकल डेटा नए अपडेट से ठीक पहले वाली सुरक्षित स्थिति में लौट आएगा।',
                'एहसे राउर लोकल डेटा अपडेट से पहिले वाला स्थिति में आ जाई।',
                'एहि सँ अहाँक लोकल डेटा अपडेट सँ पहिनेक सुरक्षित स्थिति मे आबि जाएत।',
                'यसले तपाईंको लोकल डेटा अद्यावधिक हुनु अघिकै सुरक्षित अवस्थामा फर्काउनेछ।'
              )}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmRollbackOpen(false)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द गर्नुहोस्')}
              </button>
              <button
                type="button"
                onClick={handleConfirmRollback}
                className="min-h-[42px] rounded-xl neu-btn-blue text-white text-xs font-extrabold cursor-pointer"
              >
                {p('Confirm Rollback', 'रोलबैक की पुष्टि करें', 'पक्का रोलबैक करीं', 'निश्चित रोलबैक करू', 'रोलब्याक निश्चित गर्नुहोस्')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
