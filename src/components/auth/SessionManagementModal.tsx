import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  RefreshCw,
  Cloud,
  Trash2,
  ChevronRight,
  User,
  Phone,
  Mail,
} from 'lucide-react';
import { Language, SyncStatusSummary, UserProfile } from '../../types';
import { authManager, formatPhoneDisplay } from '../../utils/authManager';
import { syncEngine } from '../../firebase/syncEngine';
import { cloudBackupManager } from '../../utils/cloudBackupManager';
import { playTapSound } from '../../utils/audio';
import { pick5 } from '../../utils/i18nHelper';
import { sanitizeUserFacingMessage } from '../../utils/errorSystem';
import { getUserSyncPresentation } from '../../utils/syncStatusLabels';
import { UninstallProtectionBanner } from '../UninstallProtectionBanner';

interface SessionManagementModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile | null;
  language: Language;
  onOpenLoginModal: () => void;
  onOpenPrivacyModal?: () => void;
  onLogout: () => void;
  showToast: (msg: string) => void;
}

export const SessionManagementModal: React.FC<SessionManagementModalProps> = ({
  isOpen,
  onClose,
  user,
  language,
  onOpenLoginModal,
  onLogout,
  showToast,
}) => {
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState<boolean>(false);
  const [deletePassword, setDeletePassword] = useState<string>('');
  const [deleteLoading, setDeleteLoading] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isBackingUp, setIsBackingUp] = useState<boolean>(false);
  const [syncSummary, setSyncSummary] = useState<SyncStatusSummary>(() =>
    syncEngine.getStatusSummary(user && !user.isGuest ? user.uid : null)
  );

  useEffect(() => {
    if (!isOpen) return;
    const unsub = syncEngine.subscribeSummary((next) => setSyncSummary(next));
    return () => unsub();
  }, [isOpen, user?.uid]);

  if (!isOpen || !user) return null;

  const isGuest = !!user.isGuest;
  const linkedProviders = user.linkedProviders || [user.provider];
  const hasPasswordProvider = !isGuest && (user.provider === 'password' || linkedProviders.includes('password'));
  const hasGoogleProvider = !isGuest && (user.provider === 'google.com' || linkedProviders.includes('google.com'));
  const hasPhoneProvider = !isGuest && (user.provider === 'phone' || linkedProviders.includes('phone') || Boolean(user.phoneNumber));

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'SessionManagementModal');

  const syncPresentation = getUserSyncPresentation(syncSummary, language);

  const handleSyncNow = async () => {
    playTapSound();
    setIsSyncing(true);
    try {
      if (!isGuest) {
        if (!syncSummary.isOnline) {
          showToast(
            p(
              'No internet connection. Will sync automatically when internet is available.',
              'इंटरनेट उपलब्ध नहीं है — इंटरनेट आने पर अपने आप सिंक होगा',
              'इंटरनेट उपलब्ध नइखे — इंटरनेट अइला पर अपने आप सिंक होई',
              'इंटरनेट उपलब्ध नहि अछि — इंटरनेट एला पर अपने आप सिंक होयत',
              'इन्टरनेट उपलब्ध छैन — इन्टरनेट आएपछि स्वतः सिङ्क हुनेछ'
            )
          );
          return;
        }
        await authManager.syncUserDataFromCloud(user.uid);
        await syncEngine.flushPendingQueue(user.uid);
        const latest = syncEngine.getStatusSummary(user.uid);
        showToast(
          latest.failed > 0
            ? p(
                'Sync did not complete, retrying automatically.',
                'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है',
                'सिंक पूरा नइखे भइल, दोबारा कोशिश जारी बा',
                'सिंक पूरा नहि भेल, दोबारा प्रयास जारी अछि',
                'सिङ्क पूरा भएन, पुनः प्रयास जारी छ'
              )
            : p(
                'Your data is synced with your Google Account.',
                'आपका डेटा सिंक हो गया है',
                'राउर डेटा सिंक हो गइल बा',
                'अहाँक डेटा सिंक भऽ गेल अछि',
                'तपाईंको डेटा सिङ्क भएको छ'
              )
        );
      } else {
        showToast(
          p(
            'Guest mode saves records only on this device.',
            'गेस्ट मोड में डेटा केवल इस फोन में सेव रहता है।',
            'गेस्ट मोड में डेटा केवल ई फोन में सेव रहेला।',
            'गेस्ट मोड मे डेटा केवल एहि फोन मे सेव रहैत अछि।',
            'अतिथि मोडमा डेटा यो फोनमा मात्र सेभ हुन्छ।'
          )
        );
      }
    } catch (err: any) {
      showToast(sanitizeUserFacingMessage(err, 'cloud_sync', language));
    } finally {
      setIsSyncing(false);
    }
  };

  const handleBackupRestore = async () => {
    playTapSound();
    if (isGuest || isBackingUp) {
      showToast(
        p(
          'Saved safely on this device.',
          'सुरक्षित रूप से सेव हो गया',
          'सुरक्षित रूप से सेव हो गइल',
          'सुरक्षित रूप सँ सेव भऽ गेल',
          'सुरक्षित रूपमा सेभ भयो'
        )
      );
      return;
    }
    setIsBackingUp(true);
    try {
      const exported = await cloudBackupManager.exportEncryptedPendingBackup(user.uid);
      showToast(
        p(
          `Google Account Backup saved safely (${exported.roomRecordCount} records).`,
          `सुरक्षित रूप से सेव हो गया (${exported.roomRecordCount} रिकॉर्ड बैकअप में सुरक्षित हैं)।`,
          `सुरक्षित रूप से सेव हो गइल (${exported.roomRecordCount} रिकॉर्ड बैकअप में सुरक्षित बा)।`,
          `सुरक्षित रूप सँ सेव भऽ गेल (${exported.roomRecordCount} रिकॉर्ड बैकअप मे सुरक्षित अछि)।`,
          `सुरक्षित रूपमा सेभ भयो (${exported.roomRecordCount} रेकर्ड ब्याकअपमा सुरक्षित छन्)।`
        )
      );
    } catch (err: any) {
      showToast(sanitizeUserFacingMessage(err, 'backup_export', language));
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleDeleteAccount = async () => {
    playTapSound();
    setDeleteError(null);
    setDeleteLoading(true);
    const res = await authManager.deleteAccount(hasPasswordProvider ? deletePassword : undefined);
    setDeleteLoading(false);

    if (res.success) {
      setDeletePassword('');
      setShowConfirmDelete(false);
      onLogout();
      onClose();
      showToast(
        p(
          'Account permanently deleted',
          'खाता स्थायी रूप से हटा दिया गया',
          'खाता स्थायी रूप से हट गइल',
          'खाता स्थायी रूप सँ मेटाओल गेल',
          'खाता स्थायी रूपमा मेटाइयो'
        )
      );
    } else {
      setDeleteError(
        sanitizeUserFacingMessage(res.error || 'Unable to delete account.', 'google_login', language)
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex justify-center items-stretch overflow-y-auto select-none">
      {/* Mobile Shell Frame */}
      <div className="w-full max-w-lg min-h-screen bg-[#F7F9FC] dark:bg-[#0B1220] text-[#172B4D] dark:text-[#EFF4FB] flex flex-col justify-between border-x border-[#E4EAF2] dark:border-[#22314F]">
        {/* Top Navy App Bar */}
        <header className="bg-[#12316B] dark:bg-[#0F1B33] text-white px-3 h-14 border-b border-[#0E2654] dark:border-[#1E325C] flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="w-10 h-10 -ml-1 flex items-center justify-center rounded-xl text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="text-sm font-bold tracking-tight text-white">
            {p(
              'Account & Session Management',
              'खाता व सत्र प्रबंधन',
              'खाता आ सत्र प्रबंधन',
              'खाता आ सत्र प्रबंधन',
              'खाता र सत्र व्यवस्थापन'
            )}
          </h2>
        </header>

        {/* Body Content */}
        <div className="p-4 space-y-4 flex-1 overflow-y-auto">
          {/* Current Account Card */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-[#667085] dark:text-[#94A3B8] px-0.5">
              {p('Current Account', 'वर्तमान खाता', 'अभी के खाता', 'वर्तमान खाता', 'हालको खाता')}
            </span>
            <div className="p-3.5 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-center shrink-0">
                  {hasGoogleProvider ? (
                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                      />
                    </svg>
                  ) : hasPhoneProvider ? (
                    <Phone className="w-5 h-5 text-[#155EEF] dark:text-[#93C5FD]" />
                  ) : hasPasswordProvider ? (
                    <Mail className="w-5 h-5 text-[#155EEF] dark:text-[#93C5FD]" />
                  ) : (
                    <User className="w-5 h-5 text-[#155EEF] dark:text-[#93C5FD]" />
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {isGuest
                      ? user.provider === 'anonymous'
                        ? p('Guest Account (Local)', 'गेस्ट खाता (लोकल)', 'गेस्ट खाता (लोकल)', 'गेस्ट खाता (लोकल)', 'अतिथि खाता (स्थानीय)')
                        : p('Guest Account', 'गेस्ट खाता', 'गेस्ट खाता', 'गेस्ट खाता', 'अतिथि खाता')
                      : hasGoogleProvider && hasPasswordProvider
                      ? p('Google + Email Account', 'गूगल + ईमेल खाता', 'गूगल आ ईमेल खाता', 'गूगल आ ईमेल खाता', 'गुगल + इमेल खाता')
                      : hasGoogleProvider
                      ? p('Google Account', 'गूगल खाता', 'गूगल खाता', 'गूगल खाता', 'गुगल खाता')
                      : hasPhoneProvider
                      ? p('Phone Number Account', 'मोबाइल नंबर खाता', 'मोबाइल नंबर खाता', 'मोबाइल नंबर खाता', 'फोन नम्बर खाता')
                      : p('Email & Password Account', 'ईमेल व पासवर्ड खाता', 'ईमेल आ पासवर्ड खाता', 'ईमेल आ पासवर्ड खाता', 'इमेल र पासवर्ड खाता')}
                  </p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] truncate">
                    {user.email || (user.phoneNumber ? formatPhoneDisplay(user.phoneNumber) : 'guest@ghaule.offline')}
                  </p>
                </div>
              </div>

              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                {p('Active', 'सक्रिय', 'चालू', 'सक्रिय', 'सक्रिय')}
              </span>
            </div>
          </div>

          {/* Account Details */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-[#667085] dark:text-[#94A3B8] px-0.5">
              {p('Account Details', 'खाता विवरण', 'खाता विवरण', 'खाता विवरण', 'खाता विवरण')}
            </span>
            <div className="rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] divide-y divide-[#E4EAF2] dark:divide-[#22314F] text-xs">
              <div className="p-3.5 flex items-center justify-between gap-3">
                <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">
                  {p('Name', 'नाम', 'नाम', 'नाम', 'नाम')}
                </span>
                <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB] truncate">{user.name}</span>
              </div>
              <div className="p-3.5 flex items-center justify-between gap-3">
                <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">
                  {user.phoneNumber && !user.email
                    ? p('Mobile', 'मोबाइल', 'मोबाइल', 'मोबाइल', 'मोबाइल')
                    : p('Email', 'ईमेल', 'ईमेल', 'ईमेल', 'इमेल')}
                </span>
                <span className="text-[#172B4D] dark:text-[#EFF4FB] truncate">
                  {user.email || (user.phoneNumber ? formatPhoneDisplay(user.phoneNumber) : 'guest@ghaule.offline')}
                </span>
              </div>
              <div className="p-3.5 flex items-center justify-between gap-3">
                <span className="text-[#667085] dark:text-[#94A3B8] font-semibold shrink-0">
                  {p('Account Isolation', 'खाता गोपनीयता', 'खाता गोपनीयता', 'खाता गोपनीयता', 'खाता गोपनीयता')}
                </span>
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                  {p(
                    'Separate from other users',
                    'अन्य खातों से पूरी तरह अलग',
                    'दोसर खाता से अलग',
                    'दोसर खाता सँ अलग',
                    'अन्य खाताबाट पूर्ण अलग'
                  )}
                </span>
              </div>
              {!isGuest && (
                <div className="p-3.5 flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[#667085] dark:text-[#94A3B8] font-semibold">
                    {p('Automatic Data Sync', 'स्वतः डेटा सिंक', 'अपने आप सिंक', 'अपने आप सिंक', 'स्वतः डेटा सिङ्क')}
                  </span>
                  <span className="text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD]">
                    {syncPresentation.statusMessage}
                  </span>
                </div>
              )}
            </div>
          </div>

          {!isGuest && (
            <UninstallProtectionBanner
              summary={syncSummary}
              language={language}
              user={user}
              onRetrySync={handleSyncNow}
              onCreateBackup={handleBackupRestore}
              isSyncing={isSyncing}
              isBackingUp={isBackingUp}
              compact
            />
          )}

          {/* Session Actions */}
          <div className="rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] divide-y divide-[#E4EAF2] dark:divide-[#22314F]">
            <button
              type="button"
              onClick={handleSyncNow}
              disabled={isSyncing}
              className="w-full min-h-[56px] p-3.5 flex items-center justify-between hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] rounded-t-xl transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                </div>
                <div>
                  <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {p('Sync with Google Account', 'Google Account से सिंक करें', 'Google Account से सिंक करीं', 'Google Account सँ सिंक करू', 'Google Account सँग सिङ्क गर्नुहोस्')}
                  </p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                    {p('Sync your records with your Google Account', 'अपने रिकॉर्ड Google Account से सिंक करें', 'आपन रिकॉर्ड Google Account से सिंक करीं', 'अपन रिकॉर्ड Google Account सँ सिंक करू', 'आफ्नो रेकर्ड Google Account सँग सिङ्क गर्नुहोस्')}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#667085] dark:text-[#94A3B8] shrink-0" />
            </button>

            <button
              type="button"
              onClick={handleBackupRestore}
              className="w-full min-h-[56px] p-3.5 flex items-center justify-between hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {p('Google Account Backup', 'Google Account बैकअप', 'Google Account बैकअप', 'Google Account बैकअप', 'Google Account ब्याकअप')}
                  </p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                    {p('Save a personal backup copy of your records', 'अपने हिसाब का सुरक्षित बैकअप सेव करें', 'आपन हिसाब के सुरक्षित बैकअप सेव करीं', 'अपन हिसाबक सुरक्षित बैकअप सेव करू', 'आफ्नो हिसाबको सुरक्षित ब्याकअप सेभ गर्नुहोस्')}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#667085] dark:text-[#94A3B8] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                setShowConfirmDelete(true);
                setDeleteError(null);
              }}
              className="w-full min-h-[56px] p-3.5 flex items-center justify-between hover:bg-red-50 dark:hover:bg-red-950/30 rounded-b-xl transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-red-700 dark:text-red-400">
                    {p('Delete Account Permanently', 'खाता हमेशा के लिए हटाएं', 'खाता हमेशा खातिर हटाईं', 'खाता स्थायी रूप सँ हटाउ', 'खाता स्थायी रूपमा मेट्नुहोस्')}
                  </p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
                    {p('Remove account, profile & device cache permanently', 'खाता व डिवाइस डेटा स्थायी रूप से हटाएं', 'खाता आ डिवाइस डेटा स्थायी हटाईं', 'खाता आ डेटा स्थायी मेटाउ', 'खाता र यन्त्रको डेटा स्थायी मेट्नुहोस्')}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-red-500 shrink-0" />
            </button>
          </div>

          {showConfirmDelete && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 space-y-2.5 text-center">
              <p className="text-xs font-semibold text-red-900 dark:text-red-200">
                {p(
                  'Permanently delete this account? This action cannot be undone.',
                  'क्या आप वाकई इस खाते को हमेशा के लिए हटाना चाहते हैं?',
                  'का रउआ ई खाता हमेशा खातिर हटावे के चाहत बानी?',
                  'की अहाँ ई खाता स्थायी रूप सँ मेटाबय चाहैत छी?',
                  'के तपाईं यो खाता स्थायी रूपमा मेट्न निश्चित हुनुहुन्छ?'
                )}
              </p>
              {hasPasswordProvider && (
                <input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder={p('Enter current password', 'वर्तमान पासवर्ड दर्ज करें', 'अभी के पासवर्ड डालीं', 'वर्तमान पासवर्ड लिखू', 'हालको पासवर्ड लेख्नुहोस्')}
                  className="w-full h-10 px-3 rounded-lg border border-red-300 dark:border-red-700 bg-white dark:bg-[#111B2E] text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                />
              )}
              {deleteError && <p className="text-[11px] font-semibold text-red-700 dark:text-red-300">{deleteError}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowConfirmDelete(false);
                    setDeletePassword('');
                    setDeleteError(null);
                  }}
                  className="flex-1 min-h-[40px] py-2 px-3 rounded-lg bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[#172B4D] dark:text-[#EFF4FB] font-semibold text-xs cursor-pointer"
                >
                  {p('Cancel', 'रद्द करें', 'रद्द करीं', 'रद्द करू', 'रद्द')}
                </button>
                <button
                  type="button"
                  disabled={deleteLoading}
                  onClick={handleDeleteAccount}
                  className="flex-1 min-h-[40px] py-2 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                >
                  {deleteLoading ? '...' : p('Delete Account', 'खाता हटाएं', 'खाता हटाईं', 'खाता हटाउ', 'मेट्नुहोस्')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Action */}
        <div className="p-4 border-t border-[#E4EAF2] dark:border-[#22314F] bg-white dark:bg-[#111B2E] shrink-0">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onClose();
              onOpenLoginModal();
            }}
            className="w-full min-h-[46px] py-3 px-4 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] text-white font-bold text-xs transition-colors cursor-pointer"
          >
            {p('Switch Account', 'खाता बदलें', 'खाता बदलीं', 'खाता बदलू', 'खाता बदल्नुहोस्')}
          </button>
        </div>
      </div>
    </div>
  );
};
