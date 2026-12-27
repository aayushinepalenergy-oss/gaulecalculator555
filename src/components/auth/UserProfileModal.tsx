import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Loader2,
  AlertCircle,
  Pencil,
  Phone,
  Camera,
  Lock,
  MapPin,
  BadgeCheck,
  HardDrive,
  LogIn,
  LogOut,
  Mail,
  LifeBuoy,
} from 'lucide-react';
import { Language, UserProfile } from '../../types';
import { reportAppError, sanitizeUserFacingMessage } from '../../utils/errorSystem';
import {
  authManager,
  COUNTRY_CODES,
  formatPhoneDisplay,
  normalizePhoneNumber,
} from '../../utils/authManager';
import { compressAvatarImage, getProfileVerificationState } from '../../utils/userIdentityHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { pick5 } from '../../utils/i18nHelper';
import { BlueTickBadge, hasOfficialBlueTick } from '../common/BlueTickBadge';

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile | null;
  language: Language;
  showToast: (msg: string) => void;
  onOpenLoginModal?: () => void;
  onLogout?: () => void | Promise<void>;
  onOpenAdminPanel?: () => void;
  onOpenFeedbackModal?: () => void;
  feedbackBadgeCount?: number;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  isOpen,
  onClose,
  user,
  language,
  showToast,
  onOpenLoginModal,
  onLogout,
  onOpenAdminPanel,
  onOpenFeedbackModal,
  feedbackBadgeCount = 0,
}) => {
  // Photo & Identity Verification State
  const [photoLoadFailed, setPhotoLoadFailed] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftDialCode, setDraftDialCode] = useState('+977');
  const [draftPhone, setDraftPhone] = useState('');
  const [draftAddress, setDraftAddress] = useState('');
  const [draftPhoto, setDraftPhoto] = useState('');
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [identitySaving, setIdentitySaving] = useState(false);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [showIdentityEditor, setShowIdentityEditor] = useState(false);
  const [nameSaving, setNameSaving] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const photoInputRef = React.useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPhotoLoadFailed(false);
    setEditingName(false);
    setIdentityError(null);
    setDraftName(user?.name && !/^guest/i.test(user.name) ? user.name : '');
    setDraftPhone(user?.phoneNumber || '');
    setDraftAddress(user?.address || '');
    setDraftPhoto(user?.photoURL || '');
    if (user) {
      const v = getProfileVerificationState(user);
      setShowIdentityEditor(!v.isProfileLocked);
    }
  }, [user?.uid, user?.photoURL, user?.name, user?.phoneNumber, user?.address, user?.profileLocked]);

  useEffect(() => {
    if (isOpen && user && !user.isGuest) {
      void authManager.applyOperationalHeartbeat(user);
    }
  }, [isOpen, user?.uid, user?.isGuest]);

  if (!isOpen || !user) return null;

  const isSignedIn = !user.isGuest;
  const hasBlueTick = hasOfficialBlueTick(user);
  const ver = getProfileVerificationState(user);
  const activePhotoPreview = draftPhoto || user.photoURL || '';
  const displayName =
    user.name && !/^guest/i.test(user.name)
      ? user.name
      : pick5(language, {
          en: 'My Business / Personal Profile',
          hi: 'मेरा व्यापार / व्यक्तिगत प्रोफ़ाइल',
          bho: 'हमर व्यापार / निजी प्रोफाइल',
          mai: 'हमर व्यापार / निजी प्रोफाइल',
          ne: 'मेरो व्यवसाय / व्यक्तिगत प्रोफाइल',
        }, 'UserProfileModal');

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'UserProfileModal');

  const handleSaveName = async () => {
    if (nameSaving || ver.isProfileLocked) return;
    playTapSound();
    setNameSaving(true);
    const res = await authManager.updateUserDisplayName(draftName);
    setNameSaving(false);
    if (res.success) {
      playSuccessSound();
      setEditingName(false);
      showToast(p('Name updated', 'नाम अपडेट हो गया', 'नाम बदल गइल', 'नाम अपडेट भेल', 'नाम अपडेट भयो'));
    } else {
      showToast(
        sanitizeUserFacingMessage(res.error || 'Unable to update name', 'camera_file', language)
      );
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (ver.isProfileLocked) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    playTapSound();
    setIdentityError(null);
    setPhotoProcessing(true);
    try {
      const compressed = await compressAvatarImage(file);
      setDraftPhoto(compressed);
      setPhotoLoadFailed(false);
      setShowIdentityEditor(true);
    } catch (err: any) {
      reportAppError(err, { context: 'camera_file_avatar', language, silent: true });
      setIdentityError(sanitizeUserFacingMessage(err, 'camera_file', language));
    } finally {
      setPhotoProcessing(false);
    }
  };

  const handleSaveIdentityProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (identitySaving || ver.isProfileLocked) return;
    playTapSound();
    setIdentityError(null);
    setIdentitySaving(true);

    const payload: { name?: string; phoneNumber?: string; address?: string; photoURL?: string } = {
      name: draftName.trim(),
      address: draftAddress.trim(),
      photoURL: activePhotoPreview.trim(),
    };

    if (!ver.isPhoneLocked && draftPhone.trim()) {
      const cleanedDigits = draftPhone.replace(/\D/g, '');
      if (cleanedDigits.length < 7 || cleanedDigits.length > 15) {
        setIdentitySaving(false);
        setIdentityError(
          p(
            'Please enter a valid phone number (7-15 digits).',
            'कृपया सही मोबाइल नंबर दर्ज करें (7-15 अंक)।',
            'कृपया सही मोबाइल नंबर डालीं (7-15 अंक)।',
            'कृपया सही मोबाइल नंबर लिखू (7-15 अंक)।',
            'कृपया सही मोबाइल नम्बर लेख्नुहोस् (७-१५ अंक)।'
          )
        );
        return;
      }
      payload.phoneNumber = normalizePhoneNumber(draftDialCode, draftPhone.trim());
    }

    const res = await authManager.updateUserProfileIdentity(payload);
    setIdentitySaving(false);

    if (res.success) {
      playSuccessSound();
      if (res.lockedNow) {
        setShowIdentityEditor(false);
        showToast(
          p(
            '100% Verified! Profile saved on this device.',
            '100% सत्यापित! प्रोफ़ाइल इसी फोन में सुरक्षित सेव हो गई।',
            '100% सत्यापित! प्रोफाइल एही फोन में सेव हो गइल।',
            '100% सत्यापित! प्रोफाइल एहि फोन मे सेव भ गेल।',
            '100% प्रमाणित! प्रोफाइल यसै फोनमा सुरक्षित सेभ भयो।'
          )
        );
      } else {
        showToast(
          p(
            'Profile saved offline on this device.',
            'प्रोफ़ाइल इस फोन में ऑफलाइन सेव हो गई।',
            'प्रोफाइल एही फोन में ऑफलाइन सेव हो गइल।',
            'प्रोफाइल एहि फोन मे ऑफलाइन सेव भ गेल।',
            'प्रोफाइल यसै फोनमा अफलाइन सेभ भयो।'
          )
        );
      }
    } else {
      setIdentityError(
        sanitizeUserFacingMessage(res.error || 'Unable to save profile.', 'camera_file', language)
      );
    }
  };

  const handleLogout = async () => {
    if (isLoggingOut) return;
    playTapSound();
    setIsLoggingOut(true);
    try {
      if (onLogout) {
        await onLogout();
      } else if (isSignedIn) {
        await authManager.logout();
        showToast(
          p(
            'Signed out safely. Your saved data remains intact.',
            'सफलतापूर्वक लॉगआउट हो गया। आपका डेटा सुरक्षित है।',
            'लॉगआउट हो गइल। राउर डेटा सुरक्षित बा।',
            'लॉगआउट भ गेल। अहाँक डेटा सुरक्षित अछि।',
            'सफलतापूर्वक लगआउट भयो। तपाईंको डेटा सुरक्षित छ।'
          )
        );
      } else {
        onOpenLoginModal?.();
      }
      onClose();
    } catch (err: any) {
      showToast(sanitizeUserFacingMessage(err, 'google_login', language));
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex justify-center items-stretch overflow-y-auto select-none">
      {/* Mobile Shell Frame */}
      <div className="w-full max-w-lg min-h-screen bg-[#F7F9FC] dark:bg-[#0B1220] text-[#172B4D] dark:text-[#EFF4FB] flex flex-col justify-between border-x border-[#E4EAF2] dark:border-[#22314F]">
        {/* Top Navy App Bar */}
        <header className="bg-[#12316B] dark:bg-[#0F1B33] text-white px-3 h-14 border-b border-[#0E2654] dark:border-[#1E325C] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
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
              {p('My Profile', 'मेरा प्रोफ़ाइल', 'हमार प्रोफाइल', 'हमर प्रोफाइल', 'मेरो प्रोफाइल')}
            </h2>
          </div>
        </header>

        {/* Profile Content */}
        <div className="flex-1 p-4 space-y-4 overflow-y-auto flex flex-col items-center">
          {/* Profile Identity Card */}
          <div className="w-full max-w-md first:mt-auto last:mb-auto bg-white dark:bg-[#111B2E] rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] p-5 flex flex-col items-center text-center">
            {/* Verification Status Row */}
            <div className="w-full flex items-center justify-between gap-2 mb-3">
              {ver.isProfileLocked ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 text-[11px] font-extrabold">
                  <BadgeCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>{p('100% Verify', '100% वेरीफाई', '100% वेरीफाई', '100% वेरीफाई', '100% प्रमाणित')}</span>
                  <Lock className="w-3 h-3 ml-0.5" />
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#155EEF] dark:text-[#93C5FD] text-[11px] font-bold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{ver.percentage}% {p('Complete', 'पूरा', 'पूरा', 'पूरा', 'पूरा')}</span>
                </span>
              )}

              {!ver.isProfileLocked && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setShowIdentityEditor((v) => !v);
                  }}
                  className="text-[11px] font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline cursor-pointer"
                >
                  {showIdentityEditor
                    ? p('Hide Form', 'फॉर्म छिपाएं', 'फॉर्म छिपाईं', 'फॉर्म नुकाऊ', 'फारम लुकाउनुहोस्')
                    : p('Edit Profile', 'प्रोफ़ाइल संपादित करें', 'प्रोफाइल बदलीं', 'प्रोफाइल बदलू', 'प्रोफाइल सम्पादन गर्नुहोस्')}
                </button>
              )}
            </div>

            <div className="relative mb-3">
              <div className={`w-24 h-24 rounded-full p-0.5 border-2 ${ver.isProfileLocked ? 'border-emerald-500' : 'border-[#155EEF] dark:border-[#3B82F6]'} overflow-hidden flex items-center justify-center bg-[#EFF4FF] dark:bg-[#162B52]`}>
                {activePhotoPreview && !photoLoadFailed ? (
                  <img
                    src={activePhotoPreview}
                    alt={displayName}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover rounded-full"
                    onError={() => setPhotoLoadFailed(true)}
                  />
                ) : (
                  <span className="text-2xl font-bold text-[#155EEF] dark:text-[#93C5FD]">
                    {(draftName || displayName || 'G').charAt(0).toUpperCase()}
                  </span>
                )}
              </div>

              {!ver.isProfileLocked && (
                <>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoSelect}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      photoInputRef.current?.click();
                    }}
                    disabled={photoProcessing}
                    className="absolute bottom-0 right-0 w-9 h-9 rounded-full bg-[#155EEF] hover:bg-[#1249C4] text-white border-2 border-white dark:border-[#111B2E] flex items-center justify-center shadow-sm cursor-pointer disabled:opacity-60"
                    title={p('Upload Photo', 'फ़ोटो लगाएं', 'फोटो लगाईं', 'फोटो लगाऊ', 'फोटो राख्नुहोस्')}
                    aria-label="Upload Photo"
                  >
                    {photoProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                  </button>
                </>
              )}

              {ver.isProfileLocked && (
                <div
                  className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-emerald-600 text-white border-2 border-white dark:border-[#111B2E] flex items-center justify-center shadow-sm"
                  title="100% Verified & Locked"
                >
                  <BadgeCheck className="w-4 h-4" />
                </div>
              )}
            </div>

            {editingName && !ver.isProfileLocked ? (
              <div className="flex items-center gap-1.5 w-full max-w-[260px] mb-1">
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder={p('Enter your name', 'अपना नाम लिखें', 'आपन नाम लिखीं', 'अपन नाम लिखू', 'आफ्नो नाम लेख्नुहोस्')}
                  className="flex-1 h-9 px-2.5 rounded-lg border border-[#155EEF] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveName}
                  disabled={nameSaving}
                  className="h-9 px-3 rounded-lg bg-[#155EEF] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {nameSaving ? '...' : p('Save', 'सेव', 'सेव', 'सेव', 'सेभ')}
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                <h3 className="text-base font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {displayName}
                </h3>
                {hasBlueTick && (
                  <BlueTickBadge
                    size="sm"
                    label={p(
                      'Verified Official Account',
                      'आधिकारिक ब्लू टिक सत्यापित',
                      'ब्लू टिक से सत्यापित खाता',
                      'ब्लू टिक सँ सत्यापित खाता',
                      'आधिकारिक ब्लू टिक प्रमाणित'
                    )}
                  />
                )}
                {!ver.isProfileLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setDraftName(user.name && !/^guest/i.test(user.name) ? user.name : '');
                      setEditingName(true);
                    }}
                    className="p-1.5 rounded-md text-[#667085] hover:text-[#155EEF] hover:bg-[#EFF4FF] dark:hover:bg-[#17243D] cursor-pointer"
                    aria-label="Edit Name"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {isSignedIn && user.email && !/\.local$/i.test(user.email) && (
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#475467] dark:text-[#CBD5E1] mt-1 max-w-full" data-no-translate="true">
                <Mail className="w-3 h-3 shrink-0 text-[#155EEF] dark:text-[#93C5FD]" />
                <span className="truncate">{user.email}</span>
              </p>
            )}
            {user.phoneNumber && (
              <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#155EEF] dark:text-[#93C5FD] mt-1 tabular-nums">
                <Phone className="w-3 h-3" />
                <span>{formatPhoneDisplay(user.phoneNumber)}</span>
                {ver.isPhoneLocked && <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />}
              </p>
            )}
            {user.address && (
              <p className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475467] dark:text-[#CBD5E1] mt-0.5">
                <MapPin className="w-3 h-3 shrink-0" />
                <span>{user.address}</span>
                {ver.isProfileLocked && <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />}
              </p>
            )}

            {/* Login / Logout Actions */}
            <div className="w-full mt-3.5 space-y-2">
              {!isSignedIn && onOpenLoginModal && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    onClose();
                    onOpenLoginModal();
                  }}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>
                    {p(
                      'Sign In with Google',
                      'गूगल से लॉगिन करें',
                      'गूगल से लॉगिन करीं',
                      'गूगल सँ लॉगिन करू',
                      'गुगलबाट लगइन गर्नुहोस्'
                    )}
                  </span>
                </button>
              )}

              {isSignedIn && (
                <div className="flex items-center justify-center flex-wrap gap-1.5">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    <BadgeCheck className="w-3.5 h-3.5" />
                    <span>{p('Google Connected', 'गूगल से जुड़ा है', 'गूगल से जुड़ल बा', 'गूगल सँ जुड़ल अछि', 'गुगल जोडिएको छ')}</span>
                  </span>
                  {hasBlueTick && (
                    <span
                      data-testid="profile-blue-tick-badge"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60"
                    >
                      <BlueTickBadge
                        size="xs"
                        showLabel
                        label={p(
                          'Official Blue Tick',
                          'ब्लू टिक सत्यापित',
                          'ब्लू टिक सत्यापित',
                          'ब्लू टिक सत्यापित',
                          'आधिकारिक ब्लू टिक'
                        )}
                      />
                    </span>
                  )}
                </div>
              )}

              {isSignedIn && hasBlueTick && user.verificationReason && (
                <p className="text-[11px] font-medium text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/70 dark:border-sky-800/50 rounded-lg px-2.5 py-1">
                  {user.verificationReason}
                </p>
              )}

              <button
                type="button"
                data-testid="profile-logout-button"
                onClick={handleLogout}
                disabled={isLoggingOut}
                className="w-full min-h-[42px] px-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {isLoggingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
                <span>
                  {isLoggingOut
                    ? p('Signing Out...', 'लॉगआउट हो रहा है...', 'लॉगआउट होत बा...', 'लॉगआउट भ रहल अछि...', 'लगआउट हुँदैछ...')
                    : isSignedIn
                    ? p('Log Out', 'लॉगआउट करें', 'लॉगआउट करीं', 'लॉगआउट करू', 'लगआउट गर्नुहोस्')
                    : p('Log Out / Switch Account', 'लॉगआउट / खाता बदलें', 'लॉगआउट / खाता बदलीं', 'लॉगआउट / खाता बदलू', 'लगआउट / खाता बदल्नुहोस्')}
                </span>
              </button>
            </div>

            {ver.isProfileLocked ? (
              <div className="w-full mt-3.5 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 flex items-center justify-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {p(
                    'Saved locally — Photo, Name, Phone & Address appear on all your offline bills & receipts.',
                    'इस फोन में सेव — फोटो, नाम, फ़ोन व पता आपके सभी ऑफलाइन बिल/रसीद पर दिखेगा।',
                    'एही फोन में सेव — फोटो, नाम, फोन आ पता हर ऑफलाइन बिल पर छपी।',
                    'एहि फोन मे सेव — फोटो, नाम, फोन आ पता सभ ऑफलाइन बिल पर छपत।',
                    'यसै फोनमा सेभ — फोटो, नाम, फोन र ठेगाना सबै अफलाइन बिल/रसिदमा आउनेछ।'
                  )}
                </span>
              </div>
            ) : (
              showIdentityEditor && (
                <form
                  onSubmit={handleSaveIdentityProfile}
                  className="w-full mt-4 pt-3.5 border-t border-[#E4EAF2] dark:border-[#22314F] space-y-2.5 text-left"
                >
                  {identityError && (
                    <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-[11px] font-semibold flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{identityError}</span>
                    </div>
                  )}

                  {/* Photo Upload Row */}
                  <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[#F7F9FC] dark:bg-[#0D1526] border border-[#E4EAF2] dark:border-[#22314F]">
                    <span className="text-[11px] font-semibold text-[#475467] dark:text-[#CBD5E1]">
                      {activePhotoPreview
                        ? p('Profile Photo Added', 'फ़ोटो सेट है', 'फोटो लागल बा', 'फोटो लागल अछि', 'फोटो राखिएको छ')
                        : p('Add Shop / Personal Photo', 'दुकान / अपनी फ़ोटो लगाएं', 'दुकान / आपन फोटो लगाईं', 'दोकान / अपन फोटो लगाऊ', 'पसल / आफ्नो फोटो राख्नुहोस्')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        playTapSound();
                        photoInputRef.current?.click();
                      }}
                      disabled={photoProcessing}
                      className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{activePhotoPreview ? p('Change', 'बदलें', 'बदलीं', 'बदलू', 'बदल्नुहोस्') : p('Upload Photo', 'फ़ोटो चुनें', 'फोटो चुनीं', 'फोटो चुनू', 'फोटो छान्नुहोस्')}</span>
                    </button>
                  </div>

                  {/* Full Name Input */}
                  <div>
                    <label className="block text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {p('Shop / Full Name', 'दुकान / पूरा नाम', 'दुकान / पूरा नाम', 'दोकान / पूरा नाम', 'पसल / पूरा नाम')}
                    </label>
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => {
                        setDraftName(e.target.value);
                        setIdentityError(null);
                      }}
                      placeholder={p('Enter your name or shop name', 'अपना नाम या दुकान का नाम लिखें', 'आपन नाम भा दुकान के नाम लिखीं', 'अपन नाम वा दोकानक नाम लिखू', 'आफ्नो नाम वा पसलको नाम लेख्नुहोस्')}
                      className="w-full h-10 px-3 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] outline-none"
                    />
                  </div>

                  {/* Phone Input */}
                  <div>
                    <label className="block text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {p('Phone Number', 'फ़ोन नंबर', 'फोन नंबर', 'फोन नंबर', 'फोन नम्बर')}
                    </label>
                    {ver.isPhoneLocked ? (
                      <div className="w-full h-10 px-3 rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 text-xs font-bold text-emerald-800 dark:text-emerald-200 flex items-center justify-between">
                        <span className="tabular-nums">{formatPhoneDisplay(user.phoneNumber || '')}</span>
                        <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      </div>
                    ) : (
                      <div className="flex gap-1.5">
                        <select
                          value={draftDialCode}
                          onChange={(e) => {
                            setDraftDialCode(e.target.value);
                            setIdentityError(null);
                          }}
                          className="h-10 px-2 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] outline-none"
                        >
                          {COUNTRY_CODES.map((c) => (
                            <option key={c.code} value={c.dial}>
                              {c.flag} {c.dial}
                            </option>
                          ))}
                        </select>
                        <input
                          type="tel"
                          value={draftPhone}
                          onChange={(e) => {
                            setDraftPhone(e.target.value);
                            setIdentityError(null);
                          }}
                          placeholder={p('Enter mobile number', 'मोबाइल नंबर दर्ज करें', 'मोबाइल नंबर डालीं', 'मोबाइल नंबर लिखू', 'मोबाइल नम्बर लेख्नुहोस्')}
                          className="flex-1 h-10 px-3 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] outline-none tabular-nums"
                        />
                      </div>
                    )}
                  </div>

                  {/* Address Input */}
                  <div>
                    <label className="block text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8] mb-1">
                      {p('Full Address', 'पूरा पता', 'पूरा पता', 'पूरा पता', 'पूरा ठेगाना')}
                    </label>
                    <input
                      type="text"
                      value={draftAddress}
                      onChange={(e) => {
                        setDraftAddress(e.target.value);
                        setIdentityError(null);
                      }}
                      placeholder={p('Village / City / Shop Address', 'गाँव / शहर / दुकान का पता', 'गाँव / शहर / दुकान के पता', 'गाम / शहर / दोकान के पता', 'गाउँ / सहर / पसलको ठेगाना')}
                      className="w-full h-10 px-3 rounded-lg border border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#0D1526] text-xs font-semibold text-[#172B4D] dark:text-[#EFF4FB] focus:border-[#155EEF] outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={identitySaving}
                    className="w-full min-h-[44px] rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {identitySaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <BadgeCheck className="w-4 h-4" />}
                    <span>
                      {p(
                        'Save Profile Offline',
                        'प्रोफ़ाइल ऑफलाइन सेव करें',
                        'प्रोफाइल ऑफलाइन सेव करीं',
                        'प्रोफाइल ऑफलाइन सेव करू',
                        'प्रोफाइल अफलाइन सेभ गर्नुहोस्'
                      )}
                    </span>
                  </button>
                </form>
              )
            )}
          </div>

          {/* Account & Privacy Summary Table */}
          <div className="w-full max-w-md first:mt-auto last:mb-auto bg-white dark:bg-[#111B2E] rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] divide-y divide-[#E4EAF2] dark:divide-[#22314F] text-xs">
            <div className="p-3.5 flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 font-semibold text-[#667085] dark:text-[#94A3B8]">
                <HardDrive className="w-3.5 h-3.5" />
                <span>{p('Account Mode', 'खाता मोड', 'खाता मोड', 'खाता मोड', 'खाता मोड')}</span>
              </span>
              <span className="font-bold text-xs text-emerald-700 dark:text-emerald-400">
                {isSignedIn
                  ? p('Google Account', 'गूगल खाता', 'गूगल खाता', 'गूगल खाता', 'गुगल खाता')
                  : p('Guest Mode (Offline)', 'गेस्ट मोड (ऑफलाइन)', 'गेस्ट मोड (ऑफलाइन)', 'गेस्ट मोड (ऑफलाइन)', 'अतिथि मोड (अफलाइन)')}
              </span>
            </div>

            <div className="p-3.5 flex items-center justify-between gap-3">
              <span className="font-semibold text-[#667085] dark:text-[#94A3B8]">
                {isSignedIn
                  ? p('Email', 'ईमेल', 'ईमेल', 'ईमेल', 'इमेल')
                  : p('Data Privacy', 'डेटा सुरक्षा', 'डेटा सुरक्षा', 'डेटा सुरक्षा', 'डेटा सुरक्षा')}
              </span>
              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 truncate max-w-[200px]" data-no-translate={isSignedIn ? 'true' : undefined}>
                {isSignedIn
                  ? user.email || p('Verified Google Account', 'सत्यापित गूगल खाता', 'सत्यापित गूगल खाता', 'सत्यापित गूगल खाता', 'प्रमाणित गुगल खाता')
                  : p('Saved safely on this device only', 'केवल आपके इसी फोन में सुरक्षित', 'केवल एही फोन में सुरक्षित', 'केवल एहि फोन मे सुरक्षित', 'तपाईंको यसै फोनमा मात्र सुरक्षित')}
              </span>
            </div>

            {isSignedIn && (
              <div className="p-3.5 flex items-center justify-between gap-3">
                <span className="font-semibold text-[#667085] dark:text-[#94A3B8]">
                  {p('Account Verification', 'खाता सत्यापन', 'खाता सत्यापन', 'खाता सत्यापन', 'खाता प्रमाणीकरण')}
                </span>
                {hasBlueTick ? (
                  <BlueTickBadge
                    size="xs"
                    showLabel
                    label={p('Blue Tick Verified', 'ब्लू टिक सत्यापित', 'ब्लू टिक सत्यापित', 'ब्लू टिक सत्यापित', 'ब्लू टिक प्रमाणित')}
                  />
                ) : (
                  <span className="text-[11px] font-semibold text-[#667085] dark:text-[#94A3B8]">
                    {p('Standard Account', 'सामान्य खाता', 'सामान्य खाता', 'सामान्य खाता', 'सामान्य खाता')}
                  </span>
                )}
              </div>
            )}
          </div>

          {onOpenFeedbackModal && (
            <button
              type="button"
              data-testid="profile-help-feedback-btn"
              onClick={() => {
                playTapSound();
                onClose();
                onOpenFeedbackModal();
              }}
              className="w-full max-w-md min-h-[48px] px-4 rounded-2xl bg-[#EFF4FF] dark:bg-[#162B52] hover:bg-[#DCE7FF] dark:hover:bg-[#1D3664] border border-[#C7D7FE] dark:border-[#2C4C86] text-[#12316B] dark:text-[#EFF4FB] font-extrabold text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <LifeBuoy className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD] shrink-0" />
                <span className="truncate">
                  {p(
                    'Help & Feedback / Report Problem',
                    'सहायता और फ़ीडबैक / समस्या रिपोर्ट करें',
                    'मदद आ समस्या रिपोर्ट करीं',
                    'सहायता आ समस्या रिपोर्ट करू',
                    'सहायता र प्रतिक्रिया / समस्या रिपोर्ट गर्नुहोस्'
                  )}
                </span>
              </span>
              {feedbackBadgeCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold tabular-nums shrink-0">
                  {feedbackBadgeCount}
                </span>
              )}
            </button>
          )}

          {onOpenAdminPanel && (
            <button
              type="button"
              data-testid="profile-admin-panel-btn"
              onClick={() => {
                playTapSound();
                onClose();
                onOpenAdminPanel();
              }}
              className="w-full max-w-md min-h-[48px] px-4 rounded-2xl bg-[#12316B] hover:bg-[#0E2654] text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-amber-300" />
              <span>{p('Open Admin Panel', 'एडमिन पैनल खोलें', 'एडमिन पैनल खोलीं', 'एडमिन पैनल खोलू', 'एडमिन प्यानल खोल्नुहोस्')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
