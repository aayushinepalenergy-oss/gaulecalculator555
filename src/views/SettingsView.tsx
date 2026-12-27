import React, { useEffect, useState } from 'react';
import {
  Check,
  ShieldCheck,
  Globe,
  Coins,
  Sun,
  Moon,
  Monitor,
  ChevronRight,
  ChevronDown,
  HardDrive,
  Trash2,
  Megaphone,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  X,
  Database,
  History,
  Smartphone,
  RefreshCw,
  FileCheck2,
  Cloud,
  LifeBuoy,
  Bell,
} from 'lucide-react';
import { Language, Currency, UserProfile, UnifiedNotificationSettings } from '../types';
import { translations } from '../data/translations';
import { playTapSound, playSuccessSound } from '../utils/audio';
import { SUPPORTED_LANGUAGES, localizeNumberString } from '../utils/universalTranslator';
import { pick5 } from '../utils/i18nHelper';
import { getStoredTheme, setStoredTheme, subscribeTheme, ThemeMode } from '../utils/theme';
import { useCalendarSystem, CalendarSystem } from '../utils/calendarPreference';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { getRecycleBinItems, subscribeRecycleBin } from '../utils/recycleBinEngine';
import {
  ACCOUNT_DELETION_CONFIRMATION_WORD,
  ACCOUNT_DELETION_EVENT,
  clearDataDeletionNotification,
  DataDeletionNotification,
  executeDeleteAllMyData,
  getLatestDataDeletionNotification,
  getStoredAccountDeletionState,
  resumePendingAccountDeletion,
} from '../utils/accountDataDeletion';
import { AccountDeletionRequest } from '../utils/mdmTypes';
import { DeletionVerificationPanel } from '../components/DeletionVerificationPanel';
import {
  getNotificationSettings,
  saveNotificationSettings,
  subscribeNotificationStore,
} from '../utils/unifiedNotifications';
import { registerFcmTokenForUser } from '../firebase/fcmManager';

interface SettingsViewProps {
  language: Language;
  onLanguageChange: (lang: Language) => void;
  currency: Currency;
  onCurrencyChange: (curr: Currency) => void;
  user?: UserProfile | null;
  onOpenPrivacyModal?: () => void;
  onOpenFeedbackModal?: () => void;
  feedbackBadgeCount?: number;
  onOpenDirectAdModal?: () => void;
  onOpenProfileModal?: () => void;
  onOpenLoginModal?: () => void;
  onLogout?: () => void | Promise<void>;
  onOpenRecycleBin?: () => void;
  onOpenSyncStatus?: () => void;
  onOpenReminders?: () => void;
  onNavigate?: (view: string) => void;
  onOpenAdminPanel?: () => void;
  showToast: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  language,
  onLanguageChange,
  currency,
  onCurrencyChange,
  user,
  onOpenPrivacyModal,
  onOpenFeedbackModal,
  feedbackBadgeCount = 0,
  onOpenDirectAdModal,
  onOpenRecycleBin,
  onOpenSyncStatus,
  onOpenReminders,
  onNavigate,
  onOpenAdminPanel,
  showToast,
}) => {
  const t = translations[language];

  // Theme state
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => getStoredTheme());
  useEffect(() => {
    return subscribeTheme((mode) => setThemeMode(mode));
  }, []);

  // Global Calendar System state (BS vs AD, permanently persisted in localStorage)
  const [calendarSystem, setCalendarSystem] = useCalendarSystem();

  const [recycleCount, setRecycleCount] = useState<number>(() =>
    getRecycleBinItems({ uid: user?.uid }).length
  );

  useEffect(() => {
    const unsubBin = subscribeRecycleBin(() =>
      setRecycleCount(getRecycleBinItems({ uid: user?.uid }).length)
    );
    setRecycleCount(getRecycleBinItems({ uid: user?.uid }).length);
    return () => {
      unsubBin();
    };
  }, [user?.uid]);

  // Account Data Deletion ("Delete All My Data") States
  const activeAccountUid = user && !user.isGuest ? user.uid : user?.uid || 'guest_local';
  const [notifSettings, setNotifSettings] = useState<UnifiedNotificationSettings>(() =>
    getNotificationSettings(activeAccountUid)
  );
  const [isNotifSettingsExpanded, setIsNotifSettingsExpanded] = useState(false);

  useEffect(() => {
    setNotifSettings(getNotificationSettings(activeAccountUid));
    return subscribeNotificationStore(() => {
      setNotifSettings(getNotificationSettings(activeAccountUid));
    });
  }, [activeAccountUid]);

  const updateNotifSetting = (patch: Partial<UnifiedNotificationSettings>) => {
    playTapSound();
    const next = saveNotificationSettings(patch, activeAccountUid);
    setNotifSettings(next);
  };

  const [deletionRequest, setDeletionRequest] = useState<AccountDeletionRequest | null>(() =>
    getStoredAccountDeletionState(activeAccountUid)
  );
  const [deletionNotification, setDeletionNotification] = useState<DataDeletionNotification | null>(
    () => getLatestDataDeletionNotification(activeAccountUid)
  );
  const [deleteAllModalOpen, setDeleteAllModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeletingAllData, setIsDeletingAllData] = useState(false);
  const [deleteAllError, setDeleteAllError] = useState('');
  const [isDeleteSectionExpanded, setIsDeleteSectionExpanded] = useState(false);

  useEffect(() => {
    setDeletionRequest(getStoredAccountDeletionState(activeAccountUid));
    setDeletionNotification(getLatestDataDeletionNotification(activeAccountUid));
    if (typeof window === 'undefined') return;
    const onDelEvent = () => {
      setDeletionRequest(getStoredAccountDeletionState(activeAccountUid));
      setDeletionNotification(getLatestDataDeletionNotification(activeAccountUid));
      setRecycleCount(getRecycleBinItems({ uid: activeAccountUid }).length);
    };
    window.addEventListener(ACCOUNT_DELETION_EVENT, onDelEvent);
    return () => window.removeEventListener(ACCOUNT_DELETION_EVENT, onDelEvent);
  }, [activeAccountUid]);

  const handleConfirmDeleteAllData = async () => {
    if (deleteConfirmText.trim() !== ACCOUNT_DELETION_CONFIRMATION_WORD) {
      setDeleteAllError(
        pick5(language, {
          en: 'Please type DELETE in capital letters to confirm.',
          hi: 'पुष्टि करने के लिए बड़े अक्षरों में DELETE लिखें।',
          bho: 'पुष्टि करे खातिर DELETE लिखीं।',
          mai: 'पुष्टि करबाक लेल DELETE लिखू।',
          ne: 'पुष्टि गर्न DELETE लेख्नुहोस्।',
        })
      );
      return;
    }

    setIsDeletingAllData(true);
    setDeleteAllError('');
    try {
      const res = await executeDeleteAllMyData({
        uid: activeAccountUid,
        email: user?.email || '',
        confirmationText: deleteConfirmText.trim(),
      });
      setDeletionRequest(res.request);
      if (res.notification) {
        setDeletionNotification(res.notification);
      }
      setDeleteAllModalOpen(false);
      setDeleteConfirmText('');
      if (res.state === 'Completed') {
        playSuccessSound();
        showToast(res.notification?.title || 'All account data permanently deleted.');
      } else if (res.state === 'Waiting for Internet') {
        showToast(
          pick5(language, {
            en: 'Device data wiped. Cloud deletion will finish automatically when internet connects.',
            hi: 'फोन का डेटा मिटा दिया गया। इंटरनेट आने पर क्लाउड डेटा अपने आप हट जाएगा।',
            bho: 'फोन के डेटा मिटा दिहल गइल। इंटरनेट अइला पर क्लाउड से अपने आप हट जाई।',
            mai: 'फोनक डेटा मिटाओल गेल। इंटरनेट अयला पर क्लाउड डेटा अपनहि हटि जायत।',
            ne: 'फोनको डेटा मेटाइयो। इन्टरनेट जडान भएपछि क्लाउड डेटा स्वतः मेटिनेछ।',
          })
        );
      } else if (res.error) {
        showToast(res.error);
      }
    } catch (err: any) {
      setDeleteAllError(String(err?.message || 'Could not delete data. Please try again.'));
    } finally {
      setIsDeletingAllData(false);
    }
  };

  const visibleLanguages = SUPPORTED_LANGUAGES.filter(
    (opt) => opt.code !== 'bho' && opt.code !== 'mai'
  );

  return (
    <div className="space-y-4 pb-2 select-none">
      {/* Data Manager Dashboard Summary Card */}
      {onNavigate && (
        <button
          type="button"
          data-testid="settings-data-manager-dashboard-btn"
          onClick={() => {
            playTapSound();
            onNavigate('data_manager_dashboard');
          }}
          className="w-full p-4 rounded-2xl neu-blue-panel text-white flex items-center justify-between gap-3 text-left cursor-pointer hover:brightness-[1.03] transition-all"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 text-white flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold truncate">
                {pick5(language, {
                  en: 'Data Manager Dashboard',
                  hi: 'डेटा मैनेजर डैशबोर्ड',
                  bho: 'डेटा मैनेजर डैशबोर्ड',
                  mai: 'डेटा मैनेजर डैशबोर्ड',
                  ne: 'डेटा प्रबन्धक ड्यासबोर्ड',
                })}
              </p>
              <p className="text-[11px] text-[#DCE7FF] truncate">
                {pick5(language, {
                  en: 'Live sync health, devices, backups, storage & history',
                  hi: 'सिंक, जुड़े फोन, बैकअप, स्टोरेज और इतिहास एक जगह देखें',
                  bho: 'सिंक, फोन, बैकअप, स्टोरेज आ इतिहास एक जगह देखीं',
                  mai: 'सिंक, फोन, बैकअप, स्टोरेज आ इतिहास एक ठाम देखू',
                  ne: 'सिङ्क, फोन, ब्याकअप, भण्डारण र इतिहास एकै ठाउँमा हेर्नुहोस्',
                })}
              </p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-white/85 shrink-0" />
        </button>
      )}

      {/* Data Management Area (8 Actions) */}
      <div
        className="p-4 rounded-2xl neu-card space-y-2.5"
        data-testid="settings-data-management-area"
      >
        <div className="flex items-center justify-between gap-2 pb-1">
          <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>
              {pick5(language, {
                en: 'Data Management',
                hi: 'डेटा प्रबंधन',
                bho: 'डेटा प्रबंधन',
                mai: 'डेटा प्रबंधन',
                ne: 'डेटा व्यवस्थापन',
              })}
            </span>
          </span>
        </div>

        <div className="space-y-2">
          {/* 1. Sync Status */}
          {onOpenSyncStatus && (
            <button
              type="button"
              data-testid="settings-dm-sync-status"
              onClick={() => {
                playTapSound();
                onOpenSyncStatus();
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <RefreshCw className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Sync Status',
                    hi: 'सिंक स्थिति',
                    bho: 'सिंक स्थिति',
                    mai: 'सिंक स्थिति',
                    ne: 'सिङ्क स्थिति',
                  })}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          )}

          {/* 2. Recycle Bin */}
          {onOpenRecycleBin && (
            <button
              type="button"
              data-testid="settings-dm-recycle-bin"
              onClick={() => {
                playTapSound();
                onOpenRecycleBin();
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Trash2 className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Recycle Bin',
                    hi: 'रीसायकल बिन',
                    bho: 'रीसायकल बिन',
                    mai: 'रीसायकल बिन',
                    ne: 'रिसाइकल बिन',
                  })}
                </span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-extrabold tabular-nums px-2 py-0.5 rounded-lg neu-inset-sm text-rose-600 dark:text-rose-400">
                  {localizeNumberString(recycleCount, language)}
                </span>
                <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8]" />
              </span>
            </button>
          )}

          {/* 3. Version History */}
          {onNavigate && (
            <button
              type="button"
              data-testid="settings-dm-version-history"
              onClick={() => {
                playTapSound();
                onNavigate('version_history');
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <History className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Version History',
                    hi: 'संस्करण इतिहास',
                    bho: 'बदलाव इतिहास',
                    mai: 'संस्करण इतिहास',
                    ne: 'संस्करण इतिहास',
                  })}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          )}

          {/* 4. Connected Devices */}
          {onNavigate && (
            <button
              type="button"
              data-testid="settings-dm-connected-devices"
              onClick={() => {
                playTapSound();
                onNavigate('connected_devices');
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Smartphone className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Connected Devices',
                    hi: 'जुड़े हुए फोन',
                    bho: 'जुड़ल फोन',
                    mai: 'जुड़ल फोन',
                    ne: 'जडान भएका फोन',
                  })}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          )}

          {/* 5. Storage Monitor */}
          {onNavigate && (
            <button
              type="button"
              data-testid="settings-dm-storage-monitor"
              onClick={() => {
                playTapSound();
                onNavigate('storage_monitor');
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <HardDrive className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Storage Monitor',
                    hi: 'स्टोरेज मॉनिटर',
                    bho: 'स्टोरेज मॉनिटर',
                    mai: 'स्टोरेज मॉनिटर',
                    ne: 'भण्डारण मनिटर',
                  })}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          )}

          {/* 6. Backup & Restore */}
          {onNavigate && (
            <button
              type="button"
              data-testid="settings-dm-backup-restore"
              onClick={() => {
                playTapSound();
                onNavigate('backup_restore');
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Cloud className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Backup & Restore',
                    hi: 'बैकअप और रीस्टोर',
                    bho: 'बैकअप आ रीस्टोर',
                    mai: 'बैकअप आ रीस्टोर',
                    ne: 'ब्याकअप र पुनर्स्थापना',
                  })}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          )}

          {/* 7. Data Migration Status */}
          {onNavigate && (
            <button
              type="button"
              data-testid="settings-dm-data-migration"
              onClick={() => {
                playTapSound();
                onNavigate('data_migration');
              }}
              className="w-full min-h-[46px] p-3 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <FileCheck2 className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
                <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {pick5(language, {
                    en: 'Data Migration Status',
                    hi: 'डेटा माइग्रेशन स्थिति',
                    bho: 'डेटा अपग्रेड स्थिति',
                    mai: 'डेटा माइग्रेशन स्थिति',
                    ne: 'डेटा माइग्रेसन स्थिति',
                  })}
                </span>
              </span>
              <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] shrink-0" />
            </button>
          )}
        </div>
      </div>

      {/* Offline Web App Install Button (auto-hidden inside Android app or already installed) */}
      <PWAInstallButton language={language} />

      {/* Appearance (Light / Dark / System Theme) */}
      <div className="p-4 rounded-2xl neu-card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
            {themeMode === 'dark' ? (
              <Moon className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            ) : (
              <Sun className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            )}
            <span>
              {pick5(language, {
                en: 'Display Theme',
                hi: 'डिस्प्ले थीम (लाइट / डार्क)',
                bho: 'डिस्प्ले थीम (लाइट / डार्क)',
                mai: 'डिस्प्ले थीम (लाइट / डार्क)',
                ne: 'डिस्प्ले थिम (लाइट / डार्क)',
              })}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2.5 text-xs">
          {[
            {
              id: 'light' as ThemeMode,
              icon: Sun,
              label: pick5(language, { en: 'Light', hi: 'लाइट', bho: 'लाइट', mai: 'लाइट', ne: 'लाइट' }),
            },
            {
              id: 'dark' as ThemeMode,
              icon: Moon,
              label: pick5(language, { en: 'Dark', hi: 'डार्क', bho: 'डार्क', mai: 'डार्क', ne: 'डार्क' }),
            },
            {
              id: 'system' as ThemeMode,
              icon: Monitor,
              label: pick5(language, { en: 'System', hi: 'सिस्टम', bho: 'सिस्टम', mai: 'सिस्टम', ne: 'सिस्टम' }),
            },
          ].map((opt) => {
            const Icon = opt.icon;
            const active = themeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  playTapSound();
                  setStoredTheme(opt.id);
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-center gap-1.5 font-bold cursor-pointer ${
                  active
                    ? 'neu-btn-blue text-white'
                    : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Default Calendar Date System (BS Date vs AD Date) */}
      <div
        className="p-4 rounded-2xl neu-card space-y-3"
        data-testid="settings-calendar-system-card"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2 min-w-0">
            <Calendar className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
            <span className="leading-snug">
              {pick5(language, {
                en: 'Calendar System',
                hi: 'कैलेंडर और तारीख चुनें',
                bho: 'कैलेंडर आ तारीख चुनीं',
                mai: 'कैलेंडर आ तिथि चुनू',
                ne: 'पात्रो र मिति प्रणाली',
              })}
            </span>
          </span>
          <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-lg neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] shrink-0">
            {calendarSystem === 'bs' ? 'BS (वि.सं.)' : 'AD (ई.सं.)'}
          </span>
        </div>

        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug">
          {pick5(language, {
            en: 'Save once — all calculators, Khata, Car Booking, Milk & History will automatically open with your selected calendar.',
            hi: 'एक बार चुनने के बाद यह सेटिंग हमेशा सेव रहेगी — सभी कैलकुलेटर, खाता, कार बुकिंग, दूध व इतिहास में यही कैलेंडर खुलेगा।',
            bho: 'एक बेर सेव कइला के बाद इहे कैलेंडर सभे टूल्स, खाता, कार बुकिंग आ दूध हिसाब में हमेशा खुली।',
            mai: 'एक बेर सेव कयलाक बाद इहे कैलेंडर सभ टूल्स, खाता, कार बुकिंग आ दूध हिसाब मे हमेशा खुलत।',
            ne: 'एक पटक छनोट गरेपछि यो सेटिङ सधैं सुरक्षित रहनेछ — सबै क्याल्कुलेटर, खाता, कार बुकिङ र दूधमा यही पात्रो खुल्नेछ।',
          })}
        </p>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          {(
            [
              {
                id: 'bs' as CalendarSystem,
                title: pick5(language, {
                  en: 'BS Date (Nepali)',
                  hi: 'BS Date (नेपाली)',
                  bho: 'BS Date (नेपाली)',
                  mai: 'BS Date (नेपाली)',
                  ne: 'BS Date (नेपाली)',
                }),
                sub: 'वि.सं. • बैशाख – चैत्र',
              },
              {
                id: 'ad' as CalendarSystem,
                title: pick5(language, {
                  en: 'AD Date (English)',
                  hi: 'AD Date (अंग्रेजी)',
                  bho: 'AD Date (अंग्रेजी)',
                  mai: 'AD Date (अंग्रेजी)',
                  ne: 'AD Date (अंग्रेजी)',
                }),
                sub: 'AD • Jan – Dec',
              },
            ] as const
          ).map((opt) => {
            const active = calendarSystem === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`settings-calendar-${opt.id}`}
                aria-pressed={active}
                onClick={() => {
                  playSuccessSound();
                  setCalendarSystem(opt.id);
                  showToast(
                    opt.id === 'ad'
                      ? pick5(language, {
                          en: 'AD Calendar saved permanently for all tools',
                          hi: 'AD Date (अंग्रेजी कैलेंडर) हमेशा के लिए सेव हुआ',
                          bho: 'AD Date (अंग्रेजी कैलेंडर) हमेशा खातिर सेव भइल',
                          mai: 'AD Date (अंग्रेजी कैलेंडर) हमेशा लेल सेव भेल',
                          ne: 'AD Date (अंग्रेजी पात्रो) सधैंका लागि सुरक्षित भयो',
                        })
                      : pick5(language, {
                          en: 'BS Calendar saved permanently for all tools',
                          hi: 'BS Date (नेपाली कैलेंडर) हमेशा के लिए सेव हुआ',
                          bho: 'BS Date (नेपाली कैलेंडर) हमेशा खातिर सेव भइल',
                          mai: 'BS Date (नेपाली कैलेंडर) हमेशा लेल सेव भेल',
                          ne: 'BS Date (नेपाली पात्रो) सधैंका लागि सुरक्षित भयो',
                        })
                  );
                }}
                className={`min-h-[54px] px-3 py-2 rounded-xl flex flex-col items-start justify-center gap-0.5 text-left cursor-pointer transition-all ${
                  active
                    ? 'neu-btn-blue text-white'
                    : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                }`}
              >
                <div className="w-full flex items-center justify-between gap-1">
                  <span className="font-extrabold">{opt.title}</span>
                  {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                </div>
                <span
                  className={`text-[10px] font-semibold ${
                    active ? 'text-[#DBEAFE]' : 'text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  {opt.sub}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* App Language Card */}
      <div className="p-4 rounded-2xl neu-card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>{t.appLanguage}</span>
          </span>
          <span className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8] tabular-nums">
            {localizeNumberString(visibleLanguages.length, language)}{' '}
            {pick5(language, {
              en: 'Languages',
              hi: 'भाषाएं',
              bho: 'भाषा',
              mai: 'भाषा',
              ne: 'भाषा',
            })}
          </span>
        </div>

        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug">
          {pick5(language, {
            en: 'Changes the entire app & displays your saved data in the selected language (stored records stay safe).',
            hi: 'भाषा बदलने पर पूरा ऐप और आपका सेव किया हुआ डेटा भी चुनी गई भाषा में दिखेगा।',
            bho: 'भाषा बदलला पर पूरा ऐप आ राउर सेव डेटा भी चुनल भाषा में देखाई।',
            mai: 'भाषा बदलला पर पूरा ऐप आ अहाँक सुरक्षित डेटा सेहो चुनल भाषा मे देखायत।',
            ne: 'भाषा परिवर्तन गर्दा पूरा एप र तपाईंको सेभ गरिएको डेटा पनि छानिएको भाषामा देखिनेछ।',
          })}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs" data-no-translate="true">
          {visibleLanguages.map((opt) => {
            const isSelected = language === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                onClick={() => {
                  playTapSound();
                  onLanguageChange(opt.code);
                }}
                className={`min-h-[54px] p-3 rounded-2xl text-left flex items-center justify-between gap-2 cursor-pointer ${
                  isSelected
                    ? 'neu-btn-blue text-white'
                    : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
                }`}
              >
                <div className="min-w-0">
                  <p className={`font-bold text-xs truncate ${isSelected ? 'text-white' : 'text-[#18243A] dark:text-[#EFF4FB]'}`}>
                    {opt.flag} {opt.nativeName}
                  </p>
                  <p className={`text-[10px] truncate ${isSelected ? 'text-white/80' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>
                    {opt.englishName}
                  </p>
                </div>
                {isSelected && <Check className="w-4 h-4 text-white stroke-[2.5] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Select Currency Card */}
      <div className="p-4 rounded-2xl neu-card space-y-3">
        <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
          <Coins className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
          <span>{t.selectCurrency}</span>
        </span>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onCurrencyChange('NPR');
            }}
            className={`min-h-[56px] p-3.5 rounded-2xl text-left flex items-center justify-between cursor-pointer ${
              currency === 'NPR'
                ? 'neu-btn-blue text-white'
                : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
            }`}
          >
            <div className="min-w-0">
              <p className={`font-bold text-sm ${currency === 'NPR' ? 'text-white' : 'text-[#18243A] dark:text-[#EFF4FB]'}`}>🇳🇵 रु NPR</p>
              <p className={`text-[10px] truncate ${currency === 'NPR' ? 'text-white/80' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>
                {pick5(language, {
                  en: 'Nepalese Rupee',
                  hi: 'नेपाली रुपया',
                  bho: 'नेपाली रुपिया',
                  mai: 'नेपाली रूपैया',
                  ne: 'नेपाली रुपैयाँ',
                })}
              </p>
            </div>
            {currency === 'NPR' && <Check className="w-4 h-4 text-white stroke-[2.5] shrink-0" />}
          </button>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              onCurrencyChange('INR');
            }}
            className={`min-h-[56px] p-3.5 rounded-2xl text-left flex items-center justify-between cursor-pointer ${
              currency === 'INR'
                ? 'neu-btn-blue text-white'
                : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
            }`}
          >
            <div className="min-w-0">
              <p className={`font-bold text-sm ${currency === 'INR' ? 'text-white' : 'text-[#18243A] dark:text-[#EFF4FB]'}`}>🇮🇳 ₹ INR</p>
              <p className={`text-[10px] truncate ${currency === 'INR' ? 'text-white/80' : 'text-[#68758A] dark:text-[#94A3B8]'}`}>
                {pick5(language, {
                  en: 'Indian Rupee',
                  hi: 'भारतीय रुपया',
                  bho: 'भारतीय रुपिया',
                  mai: 'भारतीय रूपैया',
                  ne: 'भारतीय रुपया',
                })}
              </p>
            </div>
            {currency === 'INR' && <Check className="w-4 h-4 text-white stroke-[2.5] shrink-0" />}
          </button>
        </div>
      </div>

      {/* Notification Settings Card */}
      <div
        className="rounded-2xl neu-card overflow-hidden transition-all duration-200"
        data-testid="settings-notification-settings-card"
      >
        <button
          type="button"
          data-testid="settings-notification-settings-toggle"
          aria-expanded={isNotifSettingsExpanded}
          onClick={() => {
            playTapSound();
            setIsNotifSettingsExpanded((prev) => !prev);
          }}
          className="w-full min-h-[54px] p-4 flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <span className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2.5 min-w-0">
            <Bell className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
            <span className="truncate">
              {pick5(language, {
                en: 'Notification Settings & Reminders',
                hi: 'सूचना सेटिंग्स और रिमाइन्डर',
                bho: 'नोटिफिकेशन सेटिंग्स आ रिमाइंडर',
                mai: 'नोटिफिकेशन सेटिंग्स आ रिमाइंडर',
                ne: 'सूचना सेटिङ र रिमाइन्डर',
              })}
            </span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            <span
              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg ${
                notifSettings.masterEnabled
                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {notifSettings.masterEnabled ? 'ON' : 'OFF'}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[#68758A] dark:text-[#94A3B8] transition-transform duration-200 ${
                isNotifSettingsExpanded ? 'rotate-180' : ''
              }`}
            />
          </span>
        </button>

        {isNotifSettingsExpanded && (
          <div className="px-4 pb-4 space-y-3 text-xs border-t border-[#D7E0EC] dark:border-[#24324D] pt-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(
                [
                  { key: 'masterEnabled' as const, label: 'Notifications ON / OFF' },
                  { key: 'supportReplyEnabled' as const, label: 'Support Reply Alerts' },
                  { key: 'hisabRemindersEnabled' as const, label: 'Hisab Reminders' },
                  { key: 'paymentRemindersEnabled' as const, label: 'Customer Payment Reminders' },
                  { key: 'cloudSyncAlertsEnabled' as const, label: 'Cloud & Backup Alerts' },
                  { key: 'securityAlertsEnabled' as const, label: 'Security Alerts' },
                  { key: 'adminAnnouncementsEnabled' as const, label: 'Official Announcements' },
                  { key: 'dailySummaryEnabled' as const, label: 'Daily Summary (Real Data)' },
                  { key: 'soundEnabled' as const, label: 'Notification Sound' },
                  { key: 'vibrationEnabled' as const, label: 'Vibration' },
                  { key: 'quietHoursEnabled' as const, label: 'Quiet Hours' },
                  { key: 'previewEnabled' as const, label: 'Show Preview Text' },
                ] as const
              ).map((item) => {
                const enabled = Boolean(notifSettings[item.key]);
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`notif-setting-${item.key}`}
                    onClick={() => updateNotifSetting({ [item.key]: !enabled })}
                    className="min-h-[40px] px-3 py-2 rounded-xl neu-btn flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                      {item.label}
                    </span>
                    <span
                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${
                        enabled
                          ? 'bg-[#155EEF] text-white'
                          : 'bg-[#E4EAF2] dark:bg-[#1E2B44] text-[#667085] dark:text-[#94A3B8]'
                      }`}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>

            {notifSettings.dailySummaryEnabled && (
              <div className="p-2.5 rounded-xl neu-inset-sm flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB]">
                  Daily Summary Time
                </span>
                <input
                  type="time"
                  value={notifSettings.dailySummaryTime}
                  onChange={(e) => updateNotifSetting({ dailySummaryTime: e.target.value })}
                  className="px-2 py-1 rounded-lg bg-white dark:bg-[#111B2E] border border-[#CBD5E1] dark:border-[#334155] text-[11px] font-bold tabular-nums"
                />
              </div>
            )}

            {notifSettings.quietHoursEnabled && (
              <div className="p-2.5 rounded-xl neu-inset-sm grid grid-cols-2 gap-2">
                <label className="text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] flex flex-col gap-1">
                  <span>Quiet Start</span>
                  <input
                    type="time"
                    value={notifSettings.quietHoursStart}
                    onChange={(e) => updateNotifSetting({ quietHoursStart: e.target.value })}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#111B2E] border border-[#CBD5E1] dark:border-[#334155] text-[11px] tabular-nums"
                  />
                </label>
                <label className="text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] flex flex-col gap-1">
                  <span>Quiet End</span>
                  <input
                    type="time"
                    value={notifSettings.quietHoursEnd}
                    onChange={(e) => updateNotifSetting({ quietHoursEnd: e.target.value })}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#111B2E] border border-[#CBD5E1] dark:border-[#334155] text-[11px] tabular-nums"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {onOpenReminders && (
                <button
                  type="button"
                  data-testid="settings-open-reminders-btn"
                  onClick={() => {
                    playTapSound();
                    onOpenReminders();
                  }}
                  className="flex-1 min-w-[140px] min-h-[40px] px-3 py-2 rounded-xl neu-btn-blue text-white text-[11px] font-extrabold cursor-pointer"
                >
                  Manage Reminders
                </button>
              )}
              <button
                type="button"
                data-testid="settings-enable-push-btn"
                onClick={async () => {
                  playTapSound();
                  const token = await registerFcmTokenForUser(activeAccountUid, {
                    requestPermission: true,
                  });
                  if (token) {
                    playSuccessSound();
                    showToast('Push notifications enabled for this device.');
                  } else {
                    showToast('Using in-app notifications on this device.');
                  }
                }}
                className="flex-1 min-w-[140px] min-h-[40px] px-3 py-2 rounded-xl neu-btn text-[#18243A] dark:text-[#EFF4FB] text-[11px] font-extrabold cursor-pointer"
              >
                Enable Push Alerts
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Help & Feedback / समस्या रिपोर्ट करें */}
      {onOpenFeedbackModal && (
        <button
          type="button"
          data-testid="settings-help-feedback-btn"
          onClick={() => {
            playTapSound();
            onOpenFeedbackModal();
          }}
          className="w-full min-h-[54px] p-4 rounded-2xl neu-pressable flex items-center justify-between gap-2 text-[#18243A] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <LifeBuoy className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
            <span className="truncate">
              {pick5(language, {
                en: 'Help & Feedback / Report Problem',
                hi: 'सहायता और फ़ीडबैक / समस्या रिपोर्ट करें',
                bho: 'मदद आ समस्या रिपोर्ट करीं',
                mai: 'सहायता आ समस्या रिपोर्ट करू',
                ne: 'सहायता र प्रतिक्रिया / समस्या रिपोर्ट गर्नुहोस्',
              })}
            </span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            {feedbackBadgeCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold tabular-nums">
                {localizeNumberString(feedbackBadgeCount, language)}
              </span>
            )}
            <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8]" />
          </span>
        </button>
      )}

      {/* Privacy Policy Link */}
      {onOpenPrivacyModal && (
        <button
          type="button"
          onClick={() => {
            playTapSound();
            onOpenPrivacyModal();
          }}
          className="w-full min-h-[52px] p-4 rounded-2xl neu-pressable flex items-center justify-between text-[#18243A] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>
              {pick5(language, {
                en: 'Privacy Policy',
                hi: 'गोपनीयता नीति',
                bho: 'गोपनीयता नीति',
                mai: 'गोपनीयता नीति',
                ne: 'गोपनीयता नीति',
              })}
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8]" />
        </button>
      )}

      {/* Contact for Direct Advertisement Link */}
      {onOpenDirectAdModal && (
        <button
          type="button"
          data-testid="settings-contact-ad-btn"
          onClick={() => {
            playTapSound();
            onOpenDirectAdModal();
          }}
          className="w-full min-h-[52px] p-4 rounded-2xl neu-pressable flex items-center justify-between text-[#18243A] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <Megaphone className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>
              {pick5(language, {
                en: 'Contact for Advertisement',
                hi: 'विज्ञापन के लिए संपर्क करें',
                bho: 'विज्ञापन खातिर संपर्क करीं',
                mai: 'विज्ञापन लेल संपर्क करू',
                ne: 'विज्ञापनको लागि सम्पर्क गर्नुहोस्',
              })}
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8]" />
        </button>
      )}
      {/* Admin Panel Link (rendered only when verified Admin email on Web) */}
      {onOpenAdminPanel && (
        <button
          type="button"
          data-testid="settings-admin-panel-btn"
          onClick={() => {
            playTapSound();
            onOpenAdminPanel();
          }}
          className="w-full min-h-[52px] p-4 rounded-2xl neu-pressable flex items-center justify-between text-[#18243A] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>
              {pick5(language, {
                en: 'Admin Panel',
                hi: 'एडमिन पैनल',
                bho: 'एडमिन पैनल',
                mai: 'एडमिन पैनल',
                ne: 'एडमिन प्यानल',
              })}
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8]" />
        </button>
      )}

      {/* Delete All My Data (ONLY Account Data Deletion Option — Google Account stays intact) */}
      <div
        className="rounded-2xl neu-card border border-rose-200/80 dark:border-rose-900/60 overflow-hidden transition-all duration-200"
        data-testid="settings-delete-all-data-card"
        data-no-translate="true"
      >
        <button
          type="button"
          data-testid="settings-delete-all-data-toggle"
          aria-expanded={isDeleteSectionExpanded}
          onClick={() => {
            playTapSound();
            setIsDeleteSectionExpanded((prev) => !prev);
          }}
          className="w-full min-h-[52px] p-4 flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <span className="text-xs font-extrabold text-rose-700 dark:text-rose-400 flex items-center gap-2 min-w-0">
            <Trash2 className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {pick5(language, {
                en: 'Delete All My Data',
                hi: 'मेरा सारा डेटा हटाएँ',
                bho: 'हमार सभे डेटा हटाईं',
                mai: 'हमर सभ डेटा हटाबू',
                ne: 'मेरो सबै डेटा मेटाउनुहोस्',
              })}
            </span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            {deletionRequest && deletionRequest.state !== 'Not Started' && (
              <span
                data-testid="settings-deletion-state-badge"
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-lg ${
                  deletionRequest.state === 'Completed'
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : deletionRequest.state === 'Partial Failure'
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                }`}
              >
                {deletionRequest.state}
              </span>
            )}
            <ChevronDown
              className={`w-4 h-4 text-rose-600 dark:text-rose-400 transition-transform duration-200 ${
                isDeleteSectionExpanded ? 'rotate-180' : ''
              }`}
            />
          </span>
        </button>

        {isDeleteSectionExpanded && (
          <div className="px-4 pb-4 space-y-3">
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug">
              {pick5(language, {
                en: 'Permanently delete all your saved records, invoices, khata, dairy, shop, bank, tractor, notes, history, and Recycle Bin data from this phone and cloud backup. Your Google Account will NOT be deleted.',
                hi: 'इस ऐप से आपका सारा सेव किया डेटा, बिल, खाता, दूध, दुकान, बैंक, ट्रैक्टर, नोट्स, इतिहास और रीसायकल बिन हमेशा के लिए हट जाएगा। आपका Google Account नहीं हटेगा।',
                bho: 'एह ऐप के राउर सभे रिकॉर्ड, बिल, खाता, दूध, दोकान, बैंक, ट्रैक्टर, नोट्स आ रीसायकल बिन हमेशा खातिर मिट जाई। राउर Google Account सुरक्षित रही।',
                mai: 'एहि ऐप सँ अहाँक सभ रिकॉर्ड, बिल, खाता, दूध, दोकान, बैंक, ट्रैक्टर, नोट्स आ रीसायकल बिन हमेशा लेल मिटि जाएत। अहाँक Google Account सुरक्षित रहत।',
                ne: 'यस एपबाट तपाईंको सबै रेकर्ड, बिल, खाता, दूध, पसल, बैंक, ट्याक्टर, नोट्स र रिसाइकल बिन स्थायी रूपमा मेटिनेछन्। तपाईंको Google Account मेटिने छैन।',
              })}
            </p>

            {deletionNotification && (
              <div
                data-testid="settings-deletion-notification-banner"
                className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 space-y-1"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{deletionNotification.title}</span>
                  </div>
                  <button
                    type="button"
                    aria-label="Dismiss deletion notification"
                    onClick={() => {
                      clearDataDeletionNotification(activeAccountUid);
                      setDeletionNotification(null);
                    }}
                    className="text-emerald-700 dark:text-emerald-300 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-200">
                  {deletionNotification.message}
                </p>
              </div>
            )}

            {deletionRequest?.stages && (
              <DeletionVerificationPanel
                request={deletionRequest}
                uid={activeAccountUid}
                language={language}
              />
            )}

            {(deletionRequest?.state === 'Waiting for Internet' ||
              deletionRequest?.state === 'Partial Failure') && (
              <button
                type="button"
                disabled={isDeletingAllData}
                onClick={async () => {
                  setIsDeletingAllData(true);
                  try {
                    const resumed = await resumePendingAccountDeletion(activeAccountUid);
                    if (resumed) {
                      setDeletionRequest(resumed.request);
                      if (resumed.notification) setDeletionNotification(resumed.notification);
                      if (resumed.error) showToast(resumed.error);
                    }
                  } finally {
                    setIsDeletingAllData(false);
                  }
                }}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl neu-btn text-amber-700 dark:text-amber-300 text-xs font-extrabold cursor-pointer"
              >
                {pick5(language, {
                  en: 'Retry Pending Cloud Deletion Now',
                  hi: 'क्लाउड डेटा हटाना दोबारा शुरू करें',
                  bho: 'क्लाउड डेटा हटावल फिर से शुरू करीं',
                  mai: 'क्लाउड डेटा हटाएब पुनः शुरू करू',
                  ne: 'क्लाउड डेटा मेटाउने प्रयास पुनः गर्नुहोस्',
                })}
              </button>
            )}

            <button
              type="button"
              data-testid="settings-delete-all-data-btn"
              onClick={() => {
                playTapSound();
                setDeleteConfirmText('');
                setDeleteAllError('');
                setDeleteAllModalOpen(true);
              }}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
              <span>
                {pick5(language, {
                  en: 'Delete All My Data',
                  hi: 'मेरा सारा डेटा हटाएँ',
                  bho: 'हमार सभे डेटा हटाईं',
                  mai: 'हमर सभ डेटा हटाबू',
                  ne: 'मेरो सबै डेटा मेटाउनुहोस्',
                })}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Explicit DELETE Confirmation Dialog */}
      {deleteAllModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-delete-all-title"
          data-no-translate="true"
          className="fixed inset-0 z-50 bg-[#18243A]/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm neu-card rounded-3xl p-5 space-y-4 bg-[#EAF0F8] dark:bg-[#151E2E]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3
                  id="settings-delete-all-title"
                  className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]"
                >
                  {pick5(language, {
                    en: 'Delete All My Data?',
                    hi: 'सारा डेटा हमेशा के लिए हटाएँ?',
                    bho: 'सभे डेटा हमेशा खातिर मिटाईं?',
                    mai: 'सभ डेटा हमेशा लेल हटाबू?',
                    ne: 'सबै डेटा स्थायी रूपमा मेटाउने?',
                  })}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close delete all data confirmation"
                onClick={() => setDeleteAllModalOpen(false)}
                className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {user?.email && !user.isGuest && (
              <div className="p-2.5 rounded-xl neu-inset-sm text-xs">
                <span className="text-[#68758A] dark:text-[#94A3B8] font-semibold">
                  {pick5(language, {
                    en: 'Active Google Account:',
                    hi: 'सक्रिय Google Account:',
                    bho: 'सक्रिय Google Account:',
                    mai: 'सक्रिय Google Account:',
                    ne: 'सक्रिय Google Account:',
                  })}{' '}
                </span>
                <strong className="text-[#18243A] dark:text-[#EFF4FB] break-all">{user.email}</strong>
              </div>
            )}

            <div className="space-y-2 text-[11px] font-semibold leading-relaxed text-[#475569] dark:text-[#CBD5E1]">
              <p className="text-rose-700 dark:text-rose-300 font-bold">
                {pick5(language, {
                  en: 'This permanently erases all records, attachments, backups, and Recycle Bin items stored for your GAULE Calculator account. Your Google Account will NOT be deleted.',
                  hi: 'इससे आपके GAULE Calculator खाते के सभी रिकॉर्ड, फाइलें, बैकअप और रीसायकल बिन डेटा हमेशा के लिए मिट जाएँगे। आपका Google Account डिलीट नहीं होगा।',
                  bho: 'एहसे राउर GAULE Calculator खाता के सभे रिकॉर्ड, फाइल, बैकअप आ रीसायकल बिन हमेशा खातिर मिट जाई। राउर Google Account डिलीट ना होई।',
                  mai: 'एहि सँ अहाँक GAULE Calculator खाताक सभ रिकॉर्ड, फाइल, बैकअप आ रीसायकल बिन हमेशा लेल मिटि जाएत। अहाँक Google Account डिलीट नहि होयत।',
                  ne: 'यसले तपाईंको GAULE Calculator खाताका सबै रेकर्ड, फाइल, ब्याकअप र रिसाइकल बिन स्थायी रूपमा मेट्नेछ। तपाईंको Google Account मेटिने छैन।',
                })}
              </p>
              <p>
                {pick5(language, {
                  en: 'If you are offline right now, local phone data deletes immediately and cloud deletion resumes once internet returns. No deletion markers remain in the cloud after completion, so any other offline device must reconnect or be cleared locally before syncing again.',
                  hi: 'यदि अभी इंटरनेट बंद है, तो फोन का डेटा तुरंत हटेगा और इंटरनेट आने पर क्लाउड से हटेगा। पूरा होने पर क्लाउड में कोई भी डिलीशन मार्कर नहीं बचेगा, इसलिए अन्य ऑफलाइन डिवाइस को दोबारा सिंक से पहले ऑनलाइन आना या लोकल डेटा हटाना होगा।',
                  bho: 'अगर अभी इंटरनेट बंद बा त फोन से तुरंत मिट जाई आ इंटरनेट अइला पर क्लाउड से मिटी। पूरा भइला पर क्लाउड में कवनो डिलीशन मार्कर ना बची, एहसे दोसर ऑफलाइन डिवाइस के सिंक से पहिले ऑनलाइन आवे के होई।',
                  mai: 'यदि एखन इंटरनेट बंद अछि तँ फोनक डेटा तुरंत हटत आ इंटरनेट अयला पर क्लाउड सँ हटत। पूर्ण भेल पर क्लाउड मे कोनो डिलीशन मार्कर नहि रहत, ताहि लेल अन्य ऑफलाइन डिवाइस केँ पुनः सिंक सँ पहिने ऑनलाइन आबय पड़त।',
                  ne: 'यदि अहिले इन्टरनेट छैन भने फोनको डेटा तुरुन्तै मेटिन्छ र इन्टरनेट आएपछि क्लाउडबाट मेटिन्छ। पूरा भएपछि क्लाउडमा कुनै पनि डिलिसन मार्कर बाँकी रहँदैन, त्यसैले अर्को अफलाइन डिभाइस अनलाइन नआउन्जेल स्थानीय डेटा बाँकी रहन सक्छ।',
                })}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-all-confirm-input"
                className="text-[11px] font-extrabold text-[#18243A] dark:text-[#EFF4FB] block"
              >
                {pick5(language, {
                  en: 'Type DELETE to confirm:',
                  hi: 'पुष्टि करने के लिए DELETE लिखें:',
                  bho: 'पुष्टि खातिर DELETE लिखीं:',
                  mai: 'पुष्टि लेल DELETE लिखू:',
                  ne: 'पुष्टि गर्न DELETE लेख्नुहोस्:',
                })}
              </label>
              <input
                id="delete-all-confirm-input"
                data-testid="delete-all-confirmation-input"
                type="text"
                autoComplete="off"
                value={deleteConfirmText}
                onChange={(e) => {
                  setDeleteConfirmText(e.target.value);
                  setDeleteAllError('');
                }}
                placeholder="DELETE"
                className="w-full min-h-[42px] px-3 py-2 rounded-xl neu-inset text-xs font-extrabold tracking-widest text-rose-700 dark:text-rose-300 bg-transparent focus:outline-none"
              />
              {deleteAllError && (
                <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  {deleteAllError}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={isDeletingAllData}
                onClick={() => setDeleteAllModalOpen(false)}
                className="min-h-[42px] rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
              >
                {pick5(language, {
                  en: 'Cancel',
                  hi: 'रद्द करें',
                  bho: 'रद्द करीं',
                  mai: 'रद्द करू',
                  ne: 'रद्द गर्नुहोस्',
                })}
              </button>
              <button
                type="button"
                data-testid="delete-all-confirm-submit"
                disabled={
                  isDeletingAllData ||
                  deleteConfirmText.trim() !== ACCOUNT_DELETION_CONFIRMATION_WORD
                }
                onClick={() => void handleConfirmDeleteAllData()}
                className="min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-45"
              >
                {isDeletingAllData
                  ? pick5(language, {
                      en: 'Deleting...',
                      hi: 'हटाया जा रहा है...',
                      bho: 'मिट रहल बा...',
                      mai: 'हटाओल जा रहल अछि...',
                      ne: 'मेटाउँदै...',
                    })
                  : pick5(language, {
                      en: 'Confirm Delete',
                      hi: 'डिलीट की पुष्टि करें',
                      bho: 'डिलीट पक्का करीं',
                      mai: 'डिलीट निश्चित करू',
                      ne: 'मेटाउन निश्चित गर्नुहोस्',
                    })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
