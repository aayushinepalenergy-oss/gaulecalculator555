import React, { useEffect, useState } from 'react';
import {
  Check,
  ShieldCheck,
  Lock,
  KeyRound,
  Shield,
  Eye,
  EyeOff,
  Globe,
  Coins,
  Sun,
  Moon,
  Monitor,
  ChevronRight,
  HardDrive,
  Trash2,
  UserCircle2,
  LogIn,
  LogOut,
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
} from 'lucide-react';
import { Language, Currency, UserProfile } from '../types';
import { translations } from '../data/translations';
import { playTapSound, playSuccessSound } from '../utils/audio';
import { ownerSecurity } from '../utils/ownerSecurity';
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

interface SettingsViewProps {
  language: Language;
  onLanguageChange: (lang: Language) => void;
  currency: Currency;
  onCurrencyChange: (curr: Currency) => void;
  user?: UserProfile | null;
  onOpenPrivacyModal?: () => void;
  onOpenDirectAdModal?: () => void;
  onOpenProfileModal?: () => void;
  onOpenLoginModal?: () => void;
  onLogout?: () => void | Promise<void>;
  onOpenRecycleBin?: () => void;
  onOpenSyncStatus?: () => void;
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
  onOpenDirectAdModal,
  onOpenProfileModal,
  onOpenLoginModal,
  onLogout,
  onOpenRecycleBin,
  onOpenSyncStatus,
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

  // Password / Security PIN States
  const [isPinConfigured, setIsPinConfigured] = useState(() => ownerSecurity.isPinSet());
  const [isPinActive, setIsPinActive] = useState(() => ownerSecurity.isPinEnabled());
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinErrorMessage, setPinErrorMessage] = useState('');
  const [showPasswordText, setShowPasswordText] = useState(false);
  const [isChangingPin, setIsChangingPin] = useState(false);

  // Account Data Deletion ("Delete All My Data") States
  const activeAccountUid = user && !user.isGuest ? user.uid : user?.uid || 'guest_local';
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

  const visibleLanguages = SUPPORTED_LANGUAGES;

  const handleSaveNewPin = () => {
    if (newPinInput.length < 4) {
      setPinErrorMessage(
        pick5(language, {
          en: 'PIN must be at least 4 digits!',
          hi: 'पिन कम से कम ४ अंकों का होना चाहिए!',
          bho: 'पिन कम से कम ४ अंक के होखे के चाहीं!',
          mai: 'पिन कम सँ कम ४ अंकक होयबाक चाही!',
          ne: 'पिन कम्तीमा ४ अंकको हुनुपर्छ!',
        })
      );
      return;
    }
    if (newPinInput !== confirmPinInput) {
      setPinErrorMessage(
        pick5(language, {
          en: 'PINs do not match! Please enter the same PIN.',
          hi: 'दोनों पिन मेल नहीं खाते! कृपया एक जैसा पिन दर्ज करें।',
          bho: 'दूनो पिन नइखे मिलत! कृपया एके जइसन पिन डालीं।',
          mai: 'दूनू पिन नहि मिलल! कृपया एकहि पिन डालू।',
          ne: 'दुवै पिन मिलेनन्! कृपया एउटै पिन हाल्नुहोस्।',
        })
      );
      return;
    }

    if (isPinConfigured && !ownerSecurity.verifyPin(currentPinInput)) {
      setPinErrorMessage(
        pick5(language, {
          en: 'Current PIN is incorrect!',
          hi: 'वर्तमान पुराना पिन गलत है!',
          bho: 'अभी वाला पुरान पिन गलत बा!',
          mai: 'वर्तमान पुरान पिन गलत अछि!',
          ne: 'हालको पुरानो पिन मिलेन!',
        })
      );
      return;
    }

    playSuccessSound();
    ownerSecurity.setPin(newPinInput);
    setIsPinConfigured(true);
    setIsPinActive(true);
    setIsChangingPin(false);
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    setPinErrorMessage('');
    showToast(
      pick5(language, {
        en: 'Owner Security PIN set successfully',
        hi: 'मालिक सुरक्षा पासवर्ड / पिन सुरक्षित हुआ',
        bho: 'मालिक सुरक्षा पिन सुरक्षित सेव हो गइल',
        mai: 'मालिक सुरक्षा पिन सुरक्षित भेल',
        ne: 'मालिक सुरक्षा पासवर्ड / पिन सुरक्षित भयो',
      })
    );
  };

  const handleTogglePinStatus = () => {
    if (isPinActive) {
      if (!currentPinInput) {
        setPinErrorMessage(
          pick5(language, {
            en: 'Enter current PIN to turn off security.',
            hi: 'पिन बंद करने के लिए वर्तमान पिन दर्ज करें।',
            bho: 'पिन बंद करे खातिर अभी वाला पिन लिखीं।',
            mai: 'पिन बंद करबाक लेल वर्तमान पिन लिखू।',
            ne: 'पिन बन्द गर्न हालको पिन लेख्नुहोस्।',
          })
        );
        return;
      }
      if (ownerSecurity.disablePin(currentPinInput)) {
        playSuccessSound();
        setIsPinActive(false);
        setCurrentPinInput('');
        setPinErrorMessage('');
        showToast(
          pick5(language, {
            en: 'Security PIN disabled.',
            hi: 'सुरक्षा पिन बंद किया गया।',
            bho: 'सुरक्षा पिन बंद क दिहल गइल।',
            mai: 'सुरक्षा पिन बंद कएल गेल।',
            ne: 'सुरक्षा पिन निष्कृय गरियो।',
          })
        );
      } else {
        const lock = ownerSecurity.getLockoutStatus();
        if (lock.locked) {
          setPinErrorMessage(`Too many attempts. Try again in ${lock.remainingSeconds}s.`);
          return;
        }
        setPinErrorMessage(
          pick5(language, {
            en: 'Incorrect PIN!',
            hi: 'गलत पिन!',
            bho: 'गलत पिन!',
            mai: 'गलत पिन!',
            ne: 'गलत पिन!',
          })
        );
      }
    } else {
      if (isPinConfigured && ownerSecurity.enableExistingPin()) {
        setIsPinActive(true);
        showToast(
          pick5(language, {
            en: 'Security PIN activated',
            hi: 'सुरक्षा पिन सक्रिय किया गया',
            bho: 'सुरक्षा पिन चालू हो गइल',
            mai: 'सुरक्षा पिन सक्रिय भेल',
            ne: 'सुरक्षा पिन सक्रिय गरियो',
          })
        );
      } else {
        setIsChangingPin(true);
      }
    }
  };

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

      {/* 100% Pure Offline Storage & Business Profile Card */}
      <div className="p-4 rounded-2xl neu-card space-y-3" data-testid="offline-storage-card">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>
              {pick5(language, {
                en: 'Offline Device Storage',
                hi: 'ऑफलाइन फोन स्टोरेज',
                bho: 'ऑफलाइन फोन स्टोरेज',
                mai: 'ऑफलाइन फोन स्टोरेज',
                ne: 'अफलाइन फोन भण्डारण',
              })}
            </span>
          </span>
          <span className="text-[11px] font-bold text-[#027A48] dark:text-[#4ADE80]">
            {pick5(language, {
              en: '100% Offline Ready',
              hi: '१००% ऑफलाइन तैयार',
              bho: '१००% ऑफलाइन तैयार',
              mai: '१००% ऑफलाइन तैयार',
              ne: '१००% अफलाइन तयार',
            })}
          </span>
        </div>

        <p className="text-[11px] font-semibold text-[#475569] dark:text-[#94A3B8] leading-snug">
          {pick5(language, {
            en: 'All calculators, Khata, Milk Ledger, Notes, Bills, and History work 100% offline with zero login or internet required. Every entry stays saved safely on your device.',
            hi: 'सभी कैलकुलेटर, खाता, दूध हिसाब, नोट्स, बिल और इतिहास बिना किसी लॉगिन या इंटरनेट के १००% ऑफलाइन चलते हैं और इसी फोन में सुरक्षित सेव रहते हैं।',
            bho: 'सभे कैलकुलेटर, खाता, दूध हिसाब, नोट्स आ बिल बिना लॉगिन आ इंटरनेट के १००% ऑफलाइन चलेला आ एही फोन में सुरक्षित रहेला।',
            mai: 'सभ कैलकुलेटर, खाता, दूध हिसाब, नोट्स आ बिल बिना लॉगिन आ इंटरनेट के १००% ऑफलाइन चलैत अछि आ एहि फोन मे सुरक्षित रहैत अछि।',
            ne: 'सबै क्याल्कुलेटर, खाता, दूध हिसाब, नोट्स, बिल र इतिहास बिना लगइन र इन्टरनेट १००% अफलाइन चल्छन् र यसै फोनमा सुरक्षित रहन्छन्।',
          })}
        </p>

        <div className="space-y-2">
          {onOpenProfileModal && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onOpenProfileModal();
              }}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl neu-btn text-[#18243A] dark:text-[#EFF4FB] text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <UserCircle2 className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
              <span>
                {user && !user.isGuest && user.name
                  ? user.name
                  : pick5(language, {
                      en: 'My Profile (For Bills & Receipts)',
                      hi: 'मेरा प्रोफ़ाइल (बिल व रसीद के लिए)',
                      bho: 'हमार प्रोफाइल (बिल आ रसीद खातिर)',
                      mai: 'हमर प्रोफाइल (बिल आ रसीद लेल)',
                      ne: 'मेरो प्रोफाइल (बिल र रसिदको लागि)',
                    })}
              </span>
            </button>
          )}

          {(!user || user.isGuest) && onOpenLoginModal && (
            <button
              type="button"
              data-testid="settings-login-button"
              onClick={() => {
                playTapSound();
                onOpenLoginModal();
              }}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {pick5(language, {
                  en: 'Sign In with Google',
                  hi: 'गूगल से लॉगिन करें',
                  bho: 'गूगल से लॉगिन करीं',
                  mai: 'गूगल सँ लॉगिन करू',
                  ne: 'गुगलबाट लगइन गर्नुहोस्',
                })}
              </span>
            </button>
          )}

          {onLogout && (
            <button
              type="button"
              data-testid="settings-logout-button"
              onClick={() => {
                playTapSound();
                void onLogout();
              }}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>
                {user && !user.isGuest
                  ? pick5(language, {
                      en: 'Log Out',
                      hi: 'लॉगआउट करें',
                      bho: 'लॉगआउट करीं',
                      mai: 'लॉगआउट करू',
                      ne: 'लगआउट गर्नुहोस्',
                    })
                  : pick5(language, {
                      en: 'Log Out / Switch Account',
                      hi: 'लॉगआउट / खाता बदलें',
                      bho: 'लॉगआउट / खाता बदलीं',
                      mai: 'लॉगआउट / खाता बदलू',
                      ne: 'लगआउट / खाता बदल्नुहोस्',
                    })}
              </span>
            </button>
          )}
        </div>
      </div>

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

      {/* Owner Security PIN Card */}
      <div className="p-4 rounded-2xl neu-card space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF]" />
            <span>
              {pick5(language, {
                en: 'Owner Security PIN / Password',
                hi: 'मालिक सुरक्षा पासवर्ड / पिन',
                bho: 'मालिक सुरक्षा पासवर्ड / पिन',
                mai: 'मालिक सुरक्षा पासवर्ड / पिन',
                ne: 'मालिक सुरक्षा पासवर्ड / पिन',
              })}
            </span>
          </span>
          <span
            className={`text-[11px] font-bold flex items-center gap-1 ${
              isPinActive
                ? 'text-[#027A48] dark:text-[#4ADE80]'
                : 'text-[#68758A] dark:text-[#94A3B8]'
            }`}
          >
            {isPinActive && <Lock className="w-3 h-3" />}
            <span>
              {isPinActive
                ? pick5(language, {
                    en: 'Active (ON)',
                    hi: 'सक्रिय (ON)',
                    bho: 'चालू (ON)',
                    mai: 'सक्रिय (ON)',
                    ne: 'सक्रिय (ON)',
                  })
                : pick5(language, {
                    en: 'Off (OFF)',
                    hi: 'बंद (OFF)',
                    bho: 'बंद (OFF)',
                    mai: 'बंद (OFF)',
                    ne: 'बन्द (OFF)',
                  })}
            </span>
          </span>
        </div>

        <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
          {pick5(language, {
            en: 'Protects customer accounts, milk ledger records, and App Lock. It is no longer required when logging out.',
            hi: 'यह पासवर्ड ग्राहक के खाते, पुराने दूध रिकॉर्ड और बहीखाता को सुरक्षित रखता है। अब लॉगआउट करते समय पासवर्ड नहीं माँगेगा।',
            bho: 'ई पासवर्ड ग्राहक के खाता, पुरान दूध रिकॉर्ड आ बहीखाता के सुरक्षित राखेला। अब लॉगआउट करे पर पासवर्ड ना माँगी।',
            mai: 'ई पासवर्ड ग्राहकक खाता, पुरान दूध रिकॉर्ड आ बहीखाता केँ सुरक्षित रखैत अछि। आब लॉगआउट करबाक समय पासवर्ड नहि माँगत।',
            ne: 'यस पासवर्डले ग्राहकको खाता, पुराना दूध रेकर्ड र बहीखातालाई सुरक्षित राख्छ। अब लगआउट गर्दा पासवर्ड मागिने छैन।',
          })}
        </p>

        {!isPinConfigured || isChangingPin ? (
          <div className="p-3.5 rounded-2xl neu-inset space-y-3">
            <h4 className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
              <span>
                {isPinConfigured
                  ? pick5(language, {
                      en: 'Change Password / PIN',
                      hi: 'पासवर्ड / पिन बदलें',
                      bho: 'पासवर्ड / पिन बदलीं',
                      mai: 'पासवर्ड / पिन बदलू',
                      ne: 'पासवर्ड / पिन परिवर्तन गर्नुहोस्',
                    })
                  : pick5(language, {
                      en: 'Create New Password / PIN',
                      hi: 'नया पासवर्ड / पिन बनाएं',
                      bho: 'नया पासवर्ड / पिन बनाईं',
                      mai: 'नव पासवर्ड / पिन बनाउ',
                      ne: 'नयाँ पासवर्ड / पिन बनाउनुहोस्',
                    })}
              </span>
            </h4>

            {isPinConfigured && (
              <div>
                <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                  {pick5(language, {
                    en: 'Current Old PIN:',
                    hi: 'वर्तमान पुराना पिन:',
                    bho: 'अभी वाला पुरान पिन:',
                    mai: 'वर्तमान पुरान पिन:',
                    ne: 'हालको पुरानो पिन:',
                  })}
                </label>
                <input
                  type={showPasswordText ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={6}
                  value={currentPinInput}
                  onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder={pick5(language, {
                    en: 'Old PIN',
                    hi: 'पुराना पिन',
                    bho: 'पुरान पिन',
                    mai: 'पुरान पिन',
                    ne: 'पुरानो पिन',
                  })}
                  className="w-full min-h-[44px] py-2 px-3.5 rounded-xl neu-inset-sm text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none focus:ring-2 focus:ring-[#2455C5]/25"
                />
              </div>
            )}

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5(language, {
                  en: 'New 4 or 6 digit PIN:',
                  hi: 'नया ४ या ६ अंकों का पिन:',
                  bho: 'नया ४ भा ६ अंक के पिन:',
                  mai: 'नव ४ वा ६ अंकक पिन:',
                  ne: 'नयाँ ४ वा ६ अंकको पिन:',
                })}
              </label>
              <div className="relative">
                <input
                  type={showPasswordText ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={6}
                  value={newPinInput}
                  onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full min-h-[44px] py-2 pl-3.5 pr-11 rounded-xl neu-inset-sm text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none focus:ring-2 focus:ring-[#2455C5]/25"
                />
                <button
                  type="button"
                  onClick={() => setShowPasswordText(!showPasswordText)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg neu-btn flex items-center justify-center text-[#68758A] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
                  aria-label="Toggle PIN visibility"
                >
                  {showPasswordText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">
                {pick5(language, {
                  en: 'Confirm New PIN:',
                  hi: 'नया पिन दोबारा पुष्टि करें:',
                  bho: 'नया पिन फेर से लिखीं:',
                  mai: 'नव पिन पुनः पुष्टि करू:',
                  ne: 'नयाँ पिन पुनः पुष्टि गर्नुहोस्:',
                })}
              </label>
              <input
                type={showPasswordText ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={6}
                value={confirmPinInput}
                onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder={pick5(language, {
                  en: 'Re-enter PIN',
                  hi: 'पिन दोबारा लिखें',
                  bho: 'पिन फेर से लिखीं',
                  mai: 'पिन फेर सँ लिखू',
                  ne: 'पिन दोहोर्याउनुहोस्',
                })}
                className="w-full min-h-[44px] py-2 px-3.5 rounded-xl neu-inset-sm text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none focus:ring-2 focus:ring-[#2455C5]/25"
              />
            </div>

            {pinErrorMessage && (
              <p className="text-[11px] font-bold text-red-700 dark:text-red-400">{pinErrorMessage}</p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              {isPinConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    setIsChangingPin(false);
                    setPinErrorMessage('');
                  }}
                  className="w-1/3 min-h-[44px] py-2 rounded-xl neu-btn text-xs font-bold cursor-pointer"
                >
                  {pick5(language, {
                    en: 'Cancel',
                    hi: 'रद्द',
                    bho: 'रद्द करीं',
                    mai: 'रद्द करू',
                    ne: 'रद्द',
                  })}
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveNewPin}
                className="flex-1 min-h-[44px] py-2 rounded-xl neu-btn-blue text-xs font-bold cursor-pointer"
              >
                {pick5(language, {
                  en: 'Save PIN',
                  hi: 'पिन सेव करें',
                  bho: 'पिन सेव करीं',
                  mai: 'पिन सुरक्षित करू',
                  ne: 'पिन सुरक्षित गर्नुहोस्',
                })}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-2xl neu-inset-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl neu-card-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block truncate">
                    {pick5(language, {
                      en: 'Owner Security PIN is Set',
                      hi: 'मालिक सुरक्षा पिन सेट है',
                      bho: 'मालिक सुरक्षा पिन सेट बा',
                      mai: 'मालिक सुरक्षा पिन सेट अछि',
                      ne: 'मालिक सुरक्षा पिन सेट छ',
                    })}
                  </span>
                  <span className="text-[11px] text-[#68758A] dark:text-[#94A3B8] block truncate">
                    {isPinActive
                      ? pick5(language, {
                          en: 'PIN required before deleting records',
                          hi: 'डिलीट करने पर पिन मांगा जाएगा',
                          bho: 'डिलीट करे खातिर पिन पूछल जाई',
                          mai: 'डिलीट करबाक लेल पिन पूछल जायत',
                          ne: 'डिलिट वा मेटाउने कार्यमा पिन सोधिनेछ',
                        })
                      : pick5(language, {
                          en: 'Security lock is currently off',
                          hi: 'वर्तमान में सुरक्षा बंद है',
                          bho: 'अभी सुरक्षा बंद बा',
                          mai: 'वर्तमान मे सुरक्षा बंद अछि',
                          ne: 'हाल सुरक्षा बन्द गरिएको छ',
                        })}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setIsChangingPin(true);
                  setPinErrorMessage('');
                  setCurrentPinInput('');
                  setNewPinInput('');
                  setConfirmPinInput('');
                }}
                className="min-h-[38px] py-1.5 px-3 rounded-xl neu-btn text-[#18243A] dark:text-[#EFF4FB] text-[11px] font-bold cursor-pointer shrink-0 ml-2"
              >
                {pick5(language, {
                  en: 'Change PIN',
                  hi: 'पिन बदलें',
                  bho: 'पिन बदलीं',
                  mai: 'पिन बदलू',
                  ne: 'पिन बदल्नुहोस्',
                })}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isPinActive && (
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={currentPinInput}
                  onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, ''))}
                  placeholder={pick5(language, {
                    en: 'Enter current PIN to turn off',
                    hi: 'पिन बंद करने के लिए वर्तमान पिन लिखें',
                    bho: 'पिन बंद करे खातिर अभी वाला पिन लिखीं',
                    mai: 'पिन बंद करबाक लेल वर्तमान पिन लिखू',
                    ne: 'पिन बन्द गर्न हालको पिन लेख्नुहोस्',
                  })}
                  className="flex-1 min-w-[150px] min-h-[42px] py-2 px-3.5 rounded-xl neu-inset-sm text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums outline-none focus:ring-2 focus:ring-[#2455C5]/25"
                />
              )}

              <button
                type="button"
                onClick={handleTogglePinStatus}
                className={`min-h-[42px] py-2 px-4 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                  isPinActive
                    ? 'neu-btn text-red-700 dark:text-red-400'
                    : 'neu-btn-blue text-white'
                }`}
              >
                {isPinActive
                  ? pick5(language, {
                      en: 'Turn OFF PIN',
                      hi: 'पिन बंद करें',
                      bho: 'पिन बंद करीं',
                      mai: 'पिन बंद करू',
                      ne: 'पिन बन्द गर्नुहोस्',
                    })
                  : pick5(language, {
                      en: 'Turn ON PIN',
                      hi: 'पिन चालू करें (ON)',
                      bho: 'पिन चालू करीं (ON)',
                      mai: 'पिन चालू करू (ON)',
                      ne: 'पिन सक्रिय गर्नुहोस् (ON)',
                    })}
              </button>
            </div>

            {pinErrorMessage && (
              <p className="text-[11px] font-bold text-red-700 dark:text-red-400">{pinErrorMessage}</p>
            )}
          </div>
        )}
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
        className="p-4 rounded-2xl neu-card border border-rose-200/80 dark:border-rose-900/60 space-y-3"
        data-testid="settings-delete-all-data-card"
        data-no-translate="true"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-rose-700 dark:text-rose-400 flex items-center gap-2">
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>
              {pick5(language, {
                en: 'Delete All My Data',
                hi: 'मेरा सारा डेटा हटाएँ',
                bho: 'हमार सभे डेटा हटाईं',
                mai: 'हमर सभ डेटा हटाबू',
                ne: 'मेरो सबै डेटा मेटाउनुहोस्',
              })}
            </span>
          </span>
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
        </div>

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
          <div
            data-testid="settings-deletion-stages"
            className="p-3 rounded-xl neu-inset-sm space-y-1.5 text-[11px]"
          >
            <p className="font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              {pick5(language, {
                en: 'Verified Deletion Progress',
                hi: 'डेटा हटाने की सत्यापित प्रगति',
                bho: 'डेटा हटावे के जाँच रिपोर्ट',
                mai: 'डेटा हटाएबाक सत्यापित प्रगति',
                ne: 'डेटा मेटाउने प्रमाणित प्रगति',
              })}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { key: 'localDeletion', label: pick5(language, { en: 'Phone Data', hi: 'फोन डेटा', bho: 'फोन डेटा', mai: 'फोन डेटा', ne: 'फोन डेटा' }), status: deletionRequest.stages.localDeletion },
                { key: 'firestoreDeletion', label: pick5(language, { en: 'Cloud Database', hi: 'क्लाउड डेटाबेस', bho: 'क्लाउड डेटाबेस', mai: 'क्लाउड डेटाबेस', ne: 'क्लाउड डेटाबेस' }), status: deletionRequest.stages.firestoreDeletion },
                { key: 'storageDeletion', label: pick5(language, { en: 'Cloud Storage', hi: 'क्लाउड स्टोरेज', bho: 'क्लाउड स्टोरेज', mai: 'क्लाउड स्टोरेज', ne: 'क्लाउड भण्डारण' }), status: deletionRequest.stages.storageDeletion },
                { key: 'backupDeletion', label: pick5(language, { en: 'Cloud Backups', hi: 'क्लाउड बैकअप', bho: 'क्लाउड बैकअप', mai: 'क्लाउड बैकअप', ne: 'क्लाउड ब्याकअप' }), status: deletionRequest.stages.backupDeletion },
                { key: 'deviceRevocation', label: pick5(language, { en: 'Device Keys', hi: 'डिवाइस कुंजी', bho: 'डिवाइस कुंजी', mai: 'डिवाइस कुंजी', ne: 'डिभाइस कुञ्जी' }), status: deletionRequest.stages.deviceRevocation },
                { key: 'finalVerification', label: pick5(language, { en: 'Zero Check', hi: 'अंतिम जाँच', bho: 'अंतिम जाँच', mai: 'अंतिम जाँच', ne: 'अन्तिम जाँच' }), status: deletionRequest.stages.finalVerification },
              ].map((st) => (
                <div key={st.key} className="flex items-center justify-between gap-1 px-2 py-1 rounded-lg bg-white/40 dark:bg-white/5">
                  <span className="font-semibold text-[#68758A] dark:text-[#94A3B8] truncate">{st.label}</span>
                  <span
                    className={`font-extrabold ${
                      st.status === 'completed'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : st.status === 'failed'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {st.status === 'completed' ? '✓' : st.status === 'failed' ? '✕' : '…'}
                  </span>
                </div>
              ))}
            </div>
          </div>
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
                  en: 'If you are offline right now, local phone data deletes immediately and cloud deletion resumes once internet returns. Uninstalling while offline or keeping another device offline delays deletion on that copy until online.',
                  hi: 'यदि अभी इंटरनेट बंद है, तो फोन का डेटा तुरंत हटेगा और इंटरनेट आने पर क्लाउड से हटेगा। ऑफलाइन रहते ऐप हटाने पर जब तक इंटरनेट व लॉगिन न मिले, क्लाउड डेटा बाकी रह सकता है।',
                  bho: 'अगर अभी इंटरनेट बंद बा त फोन से तुरंत मिट जाई आ इंटरनेट अइला पर क्लाउड से मिटी। ऑफलाइन में ऐप अनइंस्टॉल कइला पर क्लाउड डेटा तब तक बाकी रह सकेला।',
                  mai: 'यदि एखन इंटरनेट बंद अछि तँ फोनक डेटा तुरंत हटत आ इंटरनेट अयला पर क्लाउड सँ हटत। ऑफलाइन ऐप अनइंस्टॉल कयला पर क्लाउड डेटा बाकी रहि सकैत अछि।',
                  ne: 'यदि अहिले इन्टरनेट छैन भने फोनको डेटा तुरुन्तै मेटिन्छ र इन्टरनेट आएपछि क्लाउडबाट मेटिन्छ। अफलाइनमै एप हटाएमा क्लाउड डेटा बाँकी रहन सक्छ।',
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
