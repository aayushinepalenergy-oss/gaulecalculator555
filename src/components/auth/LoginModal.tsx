import React, { useEffect, useRef, useState } from 'react';
import {
  Loader2,
  AlertCircle,
  X,
  Check,
  Eye,
  EyeOff,
  UserCheck,
  Globe,
  CheckCircle2,
  MailCheck,
  RefreshCw,
  Phone,
  ArrowLeft,
  ShieldCheck,
  KeyRound,
  Mail,
  Lock,
} from 'lucide-react';
import { Language, UserProfile } from '../../types';
import {
  authManager,
  AuthErrorInfo,
  COUNTRY_CODES,
  evaluatePasswordStrength,
  formatPhoneDisplay,
  isValidEmailFormat,
  isValidPhoneNumber,
  normalizePhoneNumber,
} from '../../utils/authManager';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import { SUPPORTED_LANGUAGES } from '../../utils/universalTranslator';
import { pick5 } from '../../utils/i18nHelper';
import { appConfigManager, DEFAULT_APP_LOGO } from '../../utils/appConfigManager';
import { reportAppError, sanitizeUserFacingMessage } from '../../utils/errorSystem';

interface LoginModalProps {
  isOpen: boolean;
  canClose?: boolean;
  initialMode?: 'login' | 'register' | 'phone';
  onClose: () => void;
  language: Language;
  onLanguageChange?: (lang: Language) => void;
  onLoginSuccess: (user: UserProfile) => void;
  onOpenPrivacyPolicy?: () => void;
  onOpenApkModal?: () => void;
}

type AuthScreen = 'login' | 'register' | 'phone' | 'phone_otp' | 'forgot' | 'verify' | 'reset';

const GoogleMark: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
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
);

export const LoginModal: React.FC<LoginModalProps> = ({
  isOpen,
  canClose = false,
  initialMode = 'login',
  onClose,
  language,
  onLanguageChange,
  onLoginSuccess,
  onOpenPrivacyPolicy,
}) => {
  const [branding, setBranding] = useState(() => appConfigManager.getBranding());
  useEffect(() => {
    return appConfigManager.subscribe((cfg) => setBranding(cfg.branding));
  }, []);

  const currentSessionUser = authManager.getCurrentUser();
  const isUpgradingGuest = Boolean(canClose && currentSessionUser?.isGuest);

  const [screen, setScreen] = useState<AuthScreen>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(() => authManager.getRememberedEmail());
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(() => authManager.getRememberMePreference());
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Phone Auth State
  const [countryCode, setCountryCode] = useState('+977');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [sentPhoneE164, setSentPhoneE164] = useState('');
  const [phoneResendCooldown, setPhoneResendCooldown] = useState(0);
  const [otpCooldown, setOtpCooldown] = useState(0);

  // Verification / Reset State
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState('');
  const [resetOobCode, setResetOobCode] = useState('');
  const [resetActionEmail, setResetActionEmail] = useState('');
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [emailResendCooldown, setEmailResendCooldown] = useState(0);
  const [loginCooldown, setLoginCooldown] = useState(() => authManager.getLoginCooldownRemainingSeconds());

  // Loading & Error States
  const [loadingMethod, setLoadingMethod] = useState<
    null | 'google' | 'phone' | 'email' | 'guest' | 'verify' | 'reset'
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<AuthErrorInfo | null>(authManager.getLastError());
  const [showOfflineFallback, setShowOfflineFallback] = useState(false);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  const isAndroidApk = typeof window !== 'undefined' && Boolean((window as any).AndroidAuth);
  const loading = loadingMethod !== null;

  useEffect(() => {
    if (!showLangMenu) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLangMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showLangMenu]);

  // Handle Firebase email action links (?mode=resetPassword&oobCode=... or ?mode=verifyEmail&oobCode=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const oobCode = params.get('oobCode');
    if (!mode || !oobCode) return;

    const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
    window.history.replaceState({}, document.title, cleanUrl);

    if (mode === 'resetPassword') {
      setLoadingMethod('reset');
      authManager.verifyPasswordResetOobCode(oobCode).then((res) => {
        setLoadingMethod(null);
        if (res.valid) {
          setResetOobCode(oobCode);
          setResetActionEmail(res.email || '');
          setPassword('');
          setConfirmPassword('');
          setErrorMessage(null);
          setScreen('reset');
        } else {
          setErrorMessage(
            sanitizeUserFacingMessage(
              res.error || 'Password reset link is invalid or expired.',
              'google_login',
              language
            )
          );
          setScreen('forgot');
        }
      });
    } else if (mode === 'verifyEmail') {
      setLoadingMethod('verify');
      authManager.applyEmailVerificationOobCode(oobCode).then((res) => {
        setLoadingMethod(null);
        if (res.success) {
          setStatusBanner('Email verified successfully! You can sign in now.');
          setScreen('login');
        } else {
          setErrorMessage(
            sanitizeUserFacingMessage(
              res.error || 'Verification link is invalid or expired.',
              'google_login',
              language
            )
          );
          setScreen('login');
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setScreen(initialMode);
    setLoginCooldown(authManager.getLoginCooldownRemainingSeconds());
    setPhoneResendCooldown(authManager.getPhoneResendRemainingSeconds());
    setOtpCooldown(authManager.getOtpCooldownRemainingSeconds());
    setShowOfflineFallback(false);
    setErrorMessage(null);
    setErrorInfo(null);
    setStatusBanner(null);

    const remembered = authManager.getRememberedEmail();
    if (remembered && !email) setEmail(remembered);

    const syncLastErr = authManager.getLastError();
    if (
      syncLastErr &&
      (syncLastErr.code === 'auth/user-token-expired' ||
        syncLastErr.code === 'auth/user-disabled' ||
        syncLastErr.code === 'auth/oauth-access-denied')
    ) {
      setErrorInfo(syncLastErr);
      setErrorMessage(sanitizeUserFacingMessage(syncLastErr.message, 'google_login', language));
      if (syncLastErr.code === 'auth/oauth-access-denied') {
        setShowOfflineFallback(true);
      }
      setScreen('login');
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (
      emailResendCooldown <= 0 &&
      loginCooldown <= 0 &&
      phoneResendCooldown <= 0 &&
      otpCooldown <= 0
    ) {
      return;
    }
    const timer = setInterval(() => {
      if (emailResendCooldown > 0) setEmailResendCooldown((s) => Math.max(0, s - 1));
      if (loginCooldown > 0) setLoginCooldown(authManager.getLoginCooldownRemainingSeconds());
      if (phoneResendCooldown > 0) setPhoneResendCooldown(authManager.getPhoneResendRemainingSeconds());
      if (otpCooldown > 0) setOtpCooldown(authManager.getOtpCooldownRemainingSeconds());
    }, 1000);
    return () => clearInterval(timer);
  }, [emailResendCooldown, loginCooldown, phoneResendCooldown, otpCooldown]);

  if (!isOpen) return null;

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'LoginModal');

  const strength = evaluatePasswordStrength(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const switchScreen = (next: AuthScreen) => {
    playTapSound();
    setErrorMessage(null);
    setErrorInfo(null);
    setStatusBanner(null);
    setShowOfflineFallback(false);
    if (next === 'login') {
      authManager.clearPhoneSessionState();
    }
    setScreen(next);
  };

  const finishAuthSuccess = (user: UserProfile) => {
    playSuccessSound();
    onLoginSuccess(user);
    setPassword('');
    setConfirmPassword('');
    setOtpCode('');
    setErrorMessage(null);
    setErrorInfo(null);
    setScreen('login');
    onClose();
  };

  // 1. GOOGLE SIGN-IN (OR GUEST UPGRADE -> GOOGLE)
  const handleGoogleAuth = async (_includeDriveScope: boolean = false) => {
    if (loading) return;
    playTapSound();
    setLoadingMethod('google');
    setErrorMessage(null);
    setErrorInfo(null);
    setStatusBanner(null);

    const res = isUpgradingGuest
      ? await authManager.upgradeGuestWithGoogle({ includeDriveScope: false })
      : await authManager.loginWithGoogle({ includeDriveScope: false });

    setLoadingMethod(null);

    if (res.success && res.user) {
      finishAuthSuccess(res.user);
    } else {
      reportAppError(res.errorInfo || res.error || 'google_login_failed', {
        context: 'google_login',
        language,
        silent: true,
      });
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(res.error || 'google_login_failed', 'google_login', language)
      );
      const code = res.errorInfo?.code || '';
      if (
        (isAndroidApk && code !== '12501' && code !== 'auth/popup-closed-by-user') ||
        code === 'auth/oauth-access-denied' ||
        code === 'auth/network-request-failed' ||
        code === 'auth/internal-error' ||
        code === 'auth/popup-closed-by-user'
      ) {
        setShowOfflineFallback(true);
      }
    }
  };

  const handleGoogleRedirectLogin = async (_includeDriveScope: boolean = false) => {
    if (loading) return;
    playTapSound();
    setLoadingMethod('google');
    setErrorMessage(null);
    setErrorInfo(null);
    try {
      await authManager.loginWithGoogleRedirect({ includeDriveScope: false });
    } catch (err: any) {
      setLoadingMethod(null);
      const parsed = authManager.parseAuthError(err);
      setErrorInfo(parsed);
      setErrorMessage(sanitizeUserFacingMessage(parsed.message, 'google_login', language));
    }
  };

  // 2. PHONE AUTH (SEND OTP & VERIFY OTP)
  const handleSendPhoneOtp = async (e?: React.FormEvent, isResend: boolean = false) => {
    if (e) e.preventDefault();
    if (loading) return;
    if (isResend && phoneResendCooldown > 0) return;

    playTapSound();
    const e164 = normalizePhoneNumber(countryCode, phoneNumber);
    if (!phoneNumber.trim()) {
      setErrorMessage(
        p(
          'Please enter your mobile number.',
          'कृपया अपना मोबाइल नंबर दर्ज करें।',
          'कृपया आपन मोबाइल नंबर डालीं।',
          'कृपया अपन मोबाइल नंबर लिखू।',
          'कृपया आफ्नो मोबाइल नम्बर लेख्नुहोस्।'
        )
      );
      return;
    }
    if (!isValidPhoneNumber(e164)) {
      setErrorMessage(
        p(
          'Enter a valid mobile number with country code.',
          'देश कोड के साथ सही मोबाइल नंबर दर्ज करें।',
          'सही मोबाइल नंबर डालीं।',
          'सही मोबाइल नंबर लिखू।',
          'सही मोबाइल नम्बर लेख्नुहोस्।'
        )
      );
      return;
    }

    setLoadingMethod('phone');
    setErrorMessage(null);
    setErrorInfo(null);
    setStatusBanner(null);

    const mode = isUpgradingGuest ? 'link' : 'signin';
    const res = await authManager.sendPhoneOtp(
      countryCode,
      phoneNumber,
      mode,
      'ghaule-recaptcha-container',
      isResend
    );
    setLoadingMethod(null);

    if (res.autoVerifiedUser) {
      finishAuthSuccess(res.autoVerifiedUser);
      return;
    }

    if (res.success && res.e164Phone) {
      playSuccessSound();
      setSentPhoneE164(res.e164Phone);
      setPhoneResendCooldown(authManager.getPhoneResendRemainingSeconds() || 60);
      setOtpCode('');
      setStatusBanner(
        p(
          `6-digit OTP sent to ${formatPhoneDisplay(res.e164Phone)}`,
          `${formatPhoneDisplay(res.e164Phone)} पर ६ अंकों का OTP भेजा गया है।`,
          `${formatPhoneDisplay(res.e164Phone)} पर OTP भेजल गइल बा।`,
          `${formatPhoneDisplay(res.e164Phone)} पर OTP पठाओल गेल अछि।`,
          `${formatPhoneDisplay(res.e164Phone)} मा ६ अंकको OTP पठाइएको छ।`
        )
      );
      setScreen('phone_otp');
    } else {
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Could not send OTP. Please check your mobile number.',
          'google_login',
          language
        )
      );
    }
  };

  const handleVerifyPhoneOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    playTapSound();

    const cleanOtp = otpCode.replace(/\D/g, '');
    if (cleanOtp.length !== 6) {
      setErrorMessage(
        p(
          'Please enter the complete 6-digit OTP code.',
          'कृपया पूरा ६ अंकों का OTP दर्ज करें।',
          'कृपया ६ अंक के OTP डालीं।',
          'कृपया ६ अंकक OTP दर्ज करू।',
          'कृपया ६ अंकको OTP कोड लेख्नुहोस्।'
        )
      );
      return;
    }

    setLoadingMethod('phone');
    setErrorMessage(null);
    setErrorInfo(null);

    const res = await authManager.verifyPhoneOtp(cleanOtp, fullName.trim() || undefined);
    setLoadingMethod(null);
    setOtpCooldown(authManager.getOtpCooldownRemainingSeconds());

    if (res.success && res.user) {
      finishAuthSuccess(res.user);
    } else {
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(res.error || 'OTP verification failed.', 'google_login', language)
      );
    }
  };

  // 3. EMAIL & PASSWORD AUTH
  const handleEmailLogin = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    playTapSound();

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMessage(
        p(
          'Please enter your email address.',
          'कृपया अपना ईमेल दर्ज करें।',
          'कृपया आपन ईमेल डालीं।',
          'कृपया अपन ईमेल दर्ज करू।',
          'कृपया आफ्नो इमेल ठेगाना लेख्नुहोस्।'
        )
      );
      return;
    }
    if (!isValidEmailFormat(cleanEmail)) {
      setErrorMessage(
        p(
          'Invalid email format. Example: name@gmail.com',
          'ईमेल का प्रारूप गलत है। उदाहरण: name@gmail.com',
          'ईमेल के फॉर्मेट गलत बा। उदाहरण: name@gmail.com',
          'ईमेल के प्रारूप गलत अछि। उदाहरण: name@gmail.com',
          'इमेल ढाँचा मिलेन। उदाहरण: name@gmail.com'
        )
      );
      return;
    }
    if (!password) {
      setErrorMessage(
        p(
          'Please enter your password.',
          'कृपया अपना पासवर्ड दर्ज करें।',
          'कृपया आपन पासवर्ड डालीं।',
          'कृपया अपन पासवर्ड दर्ज करू।',
          'कृपया आफ्नो पासवर्ड लेख्नुहोस्।'
        )
      );
      return;
    }

    setLoadingMethod('email');
    setErrorMessage(null);
    setErrorInfo(null);

    const res = await authManager.loginWithEmailPassword(cleanEmail, password, rememberMe);
    setLoadingMethod(null);
    setLoginCooldown(authManager.getLoginCooldownRemainingSeconds());

    if (res.success && res.user) {
      finishAuthSuccess(res.user);
    } else if (res.needsVerification) {
      setPendingVerifyEmail(res.email || cleanEmail);
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Email verification required.',
          'google_login',
          language
        )
      );
      setScreen('verify');
    } else {
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Login failed. Please check your email and password.',
          'google_login',
          language
        )
      );
      const code = res.errorInfo?.code || '';
      if (
        isAndroidApk &&
        (code === 'auth/network-request-failed' ||
          code === 'DEVELOPER_CONFIG_MISSING' ||
          code === 'auth/timeout' ||
          code === 'auth/operation-not-allowed')
      ) {
        setShowOfflineFallback(true);
      }
    }
  };

  const handleEmailRegister = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    playTapSound();

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();

    if (!cleanName || cleanName.length < 2) {
      setErrorMessage(
        p(
          'Please enter your full name (at least 2 characters).',
          'कृपया अपना पूरा नाम लिखें।',
          'कृपया आपन पूरा नाम लिखीं।',
          'कृपया अपन पूरा नाम लिखू।',
          'कृपया आफ्नो पूरा नाम लेख्नुहोस्।'
        )
      );
      return;
    }
    if (!cleanEmail || !isValidEmailFormat(cleanEmail)) {
      setErrorMessage(
        p(
          'Please enter a valid email address.',
          'कृपया सही ईमेल पता दर्ज करें।',
          'कृपया सही ईमेल पता डालीं।',
          'कृपया सही ईमेल पता दर्ज करू।',
          'कृपया सही इमेल ठेगाना लेख्नुहोस्।'
        )
      );
      return;
    }
    if (password.length < 6) {
      setErrorMessage(
        p(
          'Password is too weak. Minimum 6 characters required.',
          'पासवर्ड कमजोर है। कम से कम ६ अक्षर जरूरी हैं।',
          'पासवर्ड कमजोर बा। कम से कम ६ अक्षर चाहीं।',
          'पासवर्ड कमजोर अछि। कम सँ कम ६ अक्षर चाही।',
          'पासवर्ड कमजोर छ। कम्तिमा ६ अक्षर अनिवार्य छ।'
        )
      );
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(
        p(
          'Passwords do not match. Please re-enter.',
          'दोनों पासवर्ड मेल नहीं खा रहे हैं।',
          'दूनों पासवर्ड मिलत नइखे।',
          'दूनू पासवर्ड मेल नहि खा रहल अछि।',
          'दुवै पासवर्ड मिलेनन्। कृपया पुन: जाँच्नुहोस्।'
        )
      );
      return;
    }

    setLoadingMethod('email');
    setErrorMessage(null);
    setErrorInfo(null);

    const res = isUpgradingGuest
      ? await authManager.upgradeGuestWithEmailPassword(cleanName, cleanEmail, password, confirmPassword)
      : await authManager.registerWithEmailPassword(cleanName, cleanEmail, password, confirmPassword);

    setLoadingMethod(null);

    if (res.success && res.needsVerification) {
      playSuccessSound();
      setPendingVerifyEmail(res.email || cleanEmail);
      setPassword('');
      setConfirmPassword('');
      setEmailResendCooldown(30);
      setStatusBanner(
        p(
          'Verification email sent! Please open your inbox and click the verification link.',
          'सत्यापन ईमेल भेजा गया है! कृपया अपना ईमेल इनबॉक्स जांचें और लिंक पर क्लिक करें।',
          'वेरिफिकेशन ईमेल भेजल गइल बा! आपन ईमेल चेक करके लिंक पर क्लिक करीं।',
          'सत्यापन ईमेल पठाओल गेल अछि! अपन ईमेल जाँचि लिंक पर क्लिक करू।',
          'प्रमाणीकरण इमेल पठाइएको छ! कृपया आफ्नो इमेल खोली लिङ्कमा क्लिक गर्नुहोस्।'
        )
      );
      setScreen('verify');
    } else if (res.success && res.user) {
      finishAuthSuccess(res.user);
    } else {
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Registration failed. Please check your details.',
          'google_login',
          language
        )
      );
    }
  };

  const handleCheckVerified = async () => {
    playTapSound();
    setLoadingMethod('verify');
    setErrorMessage(null);
    setStatusBanner(null);

    const res = await authManager.checkEmailVerificationStatus();
    setLoadingMethod(null);

    if (res.verified && res.user) {
      finishAuthSuccess(res.user);
    } else {
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Email not verified yet. Please check your inbox.',
          'google_login',
          language
        )
      );
    }
  };

  const handleResendVerification = async () => {
    if (emailResendCooldown > 0 || loading) return;
    playTapSound();
    setLoadingMethod('verify');
    setErrorMessage(null);
    const res = await authManager.resendVerificationEmail();
    setLoadingMethod(null);
    if (res.success) {
      playSuccessSound();
      setEmailResendCooldown(30);
      setStatusBanner(
        p(
          'A fresh verification link has been sent to your email.',
          'आपके ईमेल पर नया सत्यापन लिंक भेजा गया है।',
          'राउर ईमेल पर नया वेरिफिकेशन लिंक भेजल गइल बा।',
          'अहाँक ईमेल पर नव सत्यापन लिंक पठाओल गेल अछि।',
          'तपाईंको इमेलमा नयाँ प्रमाणीकरण लिङ्क पठाइएको छ।'
        )
      );
    } else {
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Unable to resend verification email.',
          'google_login',
          language
        )
      );
    }
  };

  const handlePasswordReset = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    playTapSound();
    if (!email.trim() || !isValidEmailFormat(email)) {
      setErrorMessage(
        p(
          'Please enter a valid registered email address.',
          'कृपया सही पंजीकृत ईमेल दर्ज करें।',
          'कृपया सही रजिस्टर्ड ईमेल डालीं।',
          'कृपया सही पंजीकृत ईमेल दर्ज करू।',
          'कृपया दर्ता गरिएको सही इमेल लेख्नुहोस्।'
        )
      );
      return;
    }

    setLoadingMethod('reset');
    setErrorMessage(null);
    setStatusBanner(null);

    const res = await authManager.sendPasswordReset(email);
    setLoadingMethod(null);

    if (res.success) {
      playSuccessSound();
      setStatusBanner(
        p(
          'Password reset link sent to your email. Open the link in your inbox to set a new password, then login.',
          'पासवर्ड रीसेट लिंक आपके ईमेल पर भेजा गया है। इनबॉक्स के लिंक से नया पासवर्ड बनाएं और फिर लॉगिन करें।',
          'पासवर्ड रीसेट लिंक राउर ईमेल पर भेजल गइल बा। लिंक से नया पासवर्ड बना के लॉगिन करीं।',
          'पासवर्ड रीसेट लिंक अहाँक ईमेल पर पठाओल गेल अछि। लिंक सँ नव पासवर्ड बना लॉगिन करू।',
          'तपाईंको इमेलमा पासवर्ड रिसेट लिङ्क पठाइएको छ। लिङ्कबाट नयाँ पासवर्ड बनाई लगइन गर्नुहोस्।'
        )
      );
    } else {
      setErrorInfo(res.errorInfo || null);
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Unable to send reset email.',
          'google_login',
          language
        )
      );
    }
  };

  const handleConfirmPasswordReset = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    playTapSound();

    if (password.length < 6) {
      setErrorMessage(
        p(
          'Password must be at least 6 characters.',
          'पासवर्ड कम से कम ६ अक्षर का होना चाहिए।',
          'पासवर्ड कम से कम ६ अक्षर के होखे के चाहीं।',
          'पासवर्ड कम सँ कम ६ अक्षरक हेबाक चाही।',
          'पासवर्ड कम्तिमा ६ अक्षरको हुनुपर्छ।'
        )
      );
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(
        p(
          'Passwords do not match. Please re-enter.',
          'दोनों पासवर्ड मेल नहीं खा रहे हैं।',
          'दूनों पासवर्ड मिलत नइखे।',
          'दूनू पासवर्ड मेल नहि खा रहल अछि।',
          'दुवै पासवर्ड मिलेनन्।'
        )
      );
      return;
    }

    setLoadingMethod('reset');
    setErrorMessage(null);
    const res = await authManager.confirmResetPasswordWithCode(resetOobCode, password, confirmPassword);
    setLoadingMethod(null);

    if (res.success) {
      playSuccessSound();
      if (resetActionEmail) setEmail(resetActionEmail);
      setPassword('');
      setConfirmPassword('');
      setResetOobCode('');
      setStatusBanner(
        p(
          'Password updated! Please login with your new password.',
          'पासवर्ड सफलतापूर्वक बदल गया! अब नए पासवर्ड से लॉगिन करें।',
          'पासवर्ड बदल गइल! अब नया पासवर्ड से लॉगिन करीं।',
          'पासवर्ड बदलि गेल! आब नव पासवर्ड सँ लॉगिन करू।',
          'पासवर्ड परिवर्तन भयो! अब नयाँ पासवर्डबाट लगइन गर्नुहोस्।'
        )
      );
      setScreen('login');
    } else {
      setErrorMessage(
        sanitizeUserFacingMessage(
          res.error || 'Could not update password.',
          'google_login',
          language
        )
      );
    }
  };

  // 4. LOCAL GUEST MODE (Never requires Firebase Anonymous Auth)
  const handleContinueAsGuest = async () => {
    if (loading) return;
    playTapSound();
    const existingGuest = authManager.getCurrentUser();
    if (existingGuest?.isGuest) {
      setErrorMessage(null);
      setErrorInfo(null);
      setShowOfflineFallback(false);
      onClose();
      return;
    }

    setLoadingMethod('guest');
    setErrorMessage(null);
    setErrorInfo(null);
    setShowOfflineFallback(false);

    try {
      const guestUser = authManager.loginAsGuest();
      finishAuthSuccess(guestUser);
    } catch (err: any) {
      setErrorMessage(
        sanitizeUserFacingMessage(
          err?.message || 'Could not start guest session.',
          'google_login',
          language
        )
      );
    } finally {
      setLoadingMethod(null);
    }
  };

  const handleOfflineGuestFallback = () => {
    playTapSound();
    const existingGuest = authManager.getCurrentUser();
    if (existingGuest?.isGuest) {
      onClose();
      return;
    }
    const guestUser = authManager.loginAsGuest();
    finishAuthSuccess(guestUser);
  };

  const currentLangObj = SUPPORTED_LANGUAGES.find((l) => l.code === language);

  const strengthColor =
    strength.score <= 1
      ? 'bg-red-500'
      : strength.score === 2
      ? 'bg-amber-500'
      : strength.score === 3
      ? 'bg-[#2455C5]'
      : 'bg-emerald-600';

  const strengthTextColor =
    strength.score <= 1
      ? 'text-red-600 dark:text-red-400'
      : strength.score === 2
      ? 'text-amber-600 dark:text-amber-400'
      : strength.score === 3
      ? 'text-[#2455C5] dark:text-[#60A5FA]'
      : 'text-emerald-600 dark:text-emerald-400';

  const appDisplayName =
    branding.appTitle ||
    p(
      'Gaule Calculator',
      'गाउले कैलकुलेटर',
      'गाउले कैलकुलेटर',
      'गाउले कैलकुलेटर',
      'गाउँले क्याल्कुलेटर'
    );

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex justify-center items-start overflow-y-auto overflow-x-clip select-none">
      {/* Mobile Shell Container */}
      <div className="w-full max-w-lg min-h-[100dvh] bg-[#EAF0F8] dark:bg-[#0B1220] text-[#18243A] dark:text-[#EFF4FB] flex flex-col justify-between relative overflow-x-clip shadow-2xl">
        {/* TOP BLUE HEADER STRIP */}
        <header className="relative z-30 bg-gradient-to-br from-[#1C47AA] via-[#2455C5] to-[#2D67E8] text-white px-4 sm:px-5 pt-[calc(0.875rem+env(safe-area-inset-top,0px))] pb-5 sm:pb-7 rounded-b-[28px] shadow-[0_8px_24px_rgba(28,71,170,0.28)] shrink-0">
          {/* Top Utility Controls Row */}
          <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
            <div className="flex items-center gap-2">
              {screen !== 'login' ? (
                <button
                  type="button"
                  onClick={() => switchScreen('login')}
                  className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/20 flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{p('Back', 'वापस', 'पाछा', 'वापस', 'पछाडि')}</span>
                </button>
              ) : onLanguageChange ? (
                <div ref={langMenuRef} className="relative" data-no-translate="true">
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setShowLangMenu((v) => !v);
                    }}
                    aria-expanded={showLangMenu}
                    aria-haspopup="listbox"
                    data-testid="login-language-button"
                    className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/20 flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                    <span>{currentLangObj?.nativeName || 'English'}</span>
                  </button>

                  {showLangMenu && (
                    <div
                      role="listbox"
                      aria-label="Language Options"
                      data-testid="login-language-menu"
                      className="absolute left-0 mt-1.5 w-48 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] shadow-2xl py-1 z-[80]"
                    >
                      {SUPPORTED_LANGUAGES.map((opt) => (
                        <button
                          key={opt.code}
                          type="button"
                          role="option"
                          aria-selected={language === opt.code}
                          onClick={() => {
                            playTapSound();
                            onLanguageChange(opt.code);
                            setShowLangMenu(false);
                          }}
                          className={`w-full text-left px-3 py-2.5 text-xs font-semibold flex items-center justify-between cursor-pointer ${
                            language === opt.code
                              ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#2455C5] dark:text-[#93C5FD]'
                              : 'text-[#18243A] dark:text-[#EFF4FB] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D]'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span>{opt.flag}</span>
                            <span className="truncate">{opt.nativeName}</span>
                          </span>
                          {language === opt.code && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div />
              )}
            </div>

            {canClose && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onClose();
                }}
                aria-label="Close"
                className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* App Brand Identity + Welcome Back Heading */}
          <div className="flex items-center gap-3.5">
            <div
              className="w-14 h-14 rounded-2xl bg-white shadow-md flex items-center justify-center overflow-hidden p-1.5 shrink-0 cursor-default"
            >
              <img
                src={branding.logoUrl || DEFAULT_APP_LOGO}
                alt={appDisplayName}
                className="w-full h-full object-contain rounded-xl"
              />
            </div>

            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-100/90 truncate">
                {appDisplayName}
              </p>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                {isUpgradingGuest
                  ? p(
                      'Link & Upgrade Account',
                      'गेस्ट खाता सुरक्षित करें',
                      'गेस्ट खाता लिंक करीं',
                      'गेस्ट खाता सुरक्षित करू',
                      'अतिथि खाता स्तरोन्नति'
                    )
                  : screen === 'register'
                  ? p('Create Account', 'नया खाता बनाएं', 'नया खाता बनाईं', 'नव खाता बनाउ', 'नयाँ खाता खोल्नुहोस्')
                  : screen === 'phone' || screen === 'phone_otp'
                  ? p('Phone Sign-In', 'मोबाइल से लॉगिन', 'मोबाइल से लॉगिन', 'मोबाइल सँ लॉगिन', 'मोबाइलबाट लगइन')
                  : screen === 'forgot'
                  ? p('Forgot Password', 'पासवर्ड रीसेट', 'पासवर्ड रीसेट', 'पासवर्ड रीसेट', 'पासवर्ड रिसेट')
                  : screen === 'verify'
                  ? p('Verify Email', 'ईमेल सत्यापन', 'ईमेल वेरिफिकेशन', 'ईमेल सत्यापन', 'इमेल प्रमाणीकरण')
                  : screen === 'reset'
                  ? p('Set New Password', 'नया पासवर्ड बनाएं', 'नया पासवर्ड बनाईं', 'नव पासवर्ड बनाउ', 'नयाँ पासवर्ड सेट गर्नुहोस्')
                  : p('Welcome Back', 'स्वागत है', 'रउआ स्वागत बा', 'स्वागत अछि', 'फेरि स्वागत छ')}
              </h1>
              <p className="text-xs text-blue-100/85 mt-0.5 truncate">
                {isUpgradingGuest
                  ? p(
                      'All notes, Khata & Milk data will stay intact',
                      'आपका पूरा डेटा सुरक्षित रहेगा',
                      'राउर पूरा डेटा सुरक्षित रही',
                      'अहाँक पूरा डेटा सुरक्षित रहत',
                      'तपाईंको सबै डेटा जस्ताको तस्तै सुरक्षित रहनेछ'
                    )
                  : p(
                      'Smart Ledger, Dairy & Rural Calculators',
                      'स्मार्ट खाता, दूध डेयरी और ग्रामीण कैलकुलेटर',
                      'स्मार्ट खाता, दूध आ ग्रामीण कैलकुलेटर',
                      'स्मार्ट खाता, दूध आ ग्रामीण कैलकुलेटर',
                      'स्मार्ट खाता, दुध डेरी र गाउँले क्याल्कुलेटर'
                    )}
              </p>
            </div>
          </div>
        </header>

        {/* MAIN CARD BODY */}
        <main className="flex-1 relative z-10 px-3.5 sm:px-6 pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] flex flex-col justify-between gap-4">
          <div className="my-auto w-full bg-white dark:bg-[#111B2E] rounded-2xl border border-[#DCE5F2] dark:border-[#22314F] shadow-[0_10px_30px_rgba(24,36,58,0.08)] p-4 sm:p-5 space-y-4">
            {/* Guest Upgrade Security Assurance Banner */}
            {isUpgradingGuest && (
              <div className="p-3 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#254482] flex items-start gap-2.5 text-xs">
                <ShieldCheck className="w-4 h-4 text-[#2455C5] dark:text-[#93C5FD] shrink-0 mt-0.5" />
                <p className="text-[#1E3A8A] dark:text-[#DBEAFE] leading-snug font-medium">
                  {p(
                    'Link your Google Account below to securely save & keep your current Guest records safe.',
                    'अपने मौजूदा गेस्ट डेटा को सुरक्षित रखने के लिए नीचे अपना Google Account जोड़ें।',
                    'आपन मौजूदा गेस्ट डेटा सुरक्षित रखे खातिर नीचे आपन Google Account जोड़ीं।',
                    'अपन वर्तमान गेस्ट डेटा सुरक्षित रखबाक लेल नीचे अपन Google Account जोड़ू।',
                    'आफ्नो हालको अतिथि डेटा सुरक्षित राख्न तल आफ्नो Google Account जोड्नुहोस्।'
                  )}
                </p>
              </div>
            )}

            {/* Status / Success Banner */}
            {statusBanner && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusBanner}</span>
              </div>
            )}

            {/* SCREEN 1: UNIFIED LOGIN SCREEN */}
            {screen === 'login' && (
              <div className="space-y-4">
                {/* Primary Google Login Button */}
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => handleGoogleAuth(false)}
                    disabled={loading}
                    className="w-full min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#17243D] hover:bg-[#F7FAFF] dark:hover:bg-[#1E2E4E] border border-[#CFD9E8] dark:border-[#2C406B] text-[#18243A] dark:text-[#EFF4FB] font-bold text-sm shadow-xs flex items-center justify-center gap-3 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
                  >
                    {loadingMethod === 'google' ? (
                      <Loader2 className="w-5 h-5 animate-spin text-[#2455C5]" />
                    ) : (
                      <GoogleMark className="w-5 h-5 shrink-0" />
                    )}
                    <span>
                      {isUpgradingGuest
                        ? p('Link Google Account', 'गूगल खाता जोड़ें', 'गूगल खाता जोड़ीं', 'गूगल खाता जोड़ू', 'गुगल खाता जोड्नुहोस्')
                        : p('Continue with Google', 'गूगल से आगे बढ़ें', 'गूगल से आगे बढ़ीं', 'गूगल सँ आगू बढ़ू', 'गुगलबाट जारी राख्नुहोस्')}
                    </span>
                  </button>
                </div>

                {/* Continue as Guest (Always available so login is never compulsory) */}
                <button
                  type="button"
                  onClick={handleContinueAsGuest}
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-dashed border-[#B8C7DF] dark:border-[#2C406B] bg-[#F7FAFF] dark:bg-[#0E1729] hover:bg-[#EDF3FF] dark:hover:bg-[#17243D] text-xs font-bold text-[#334155] dark:text-[#CBD5E1] flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {loadingMethod === 'guest' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#2455C5]" />
                  ) : (
                    <UserCheck className="w-4 h-4 text-[#2455C5] dark:text-[#60A5FA]" />
                  )}
                  <span>
                    {p(
                      'Continue as Guest',
                      'अतिथि के रूप में जारी रखें (Guest)',
                      'गेस्ट के रूप में आगे बढ़ीं',
                      'अतिथि रूपेँ जारी राखू',
                      'अतिथि (Guest) का रूपमा जारी राख्नुहोस्'
                    )}
                  </span>
                </button>
              </div>
            )}

            {/* SCREEN 2A: PHONE NUMBER ENTRY */}
            {screen === 'phone' && (
              <form onSubmit={(e) => handleSendPhoneOtp(e, false)} className="space-y-4">
                <div className="space-y-1">
                  <h2 className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p(
                      'Enter Mobile Number',
                      'मोबाइल नंबर दर्ज करें',
                      'मोबाइल नंबर डालीं',
                      'मोबाइल नंबर दर्ज करू',
                      'मोबाइल नम्बर लेख्नुहोस्'
                    )}
                  </h2>
                  <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                    {p(
                      'We will send a 6-digit SMS verification code to verify your mobile number.',
                      'सत्यापन के लिए आपके नंबर पर ६ अंकों का SMS OTP भेजा जाएगा।',
                      'वेरिफिकेशन खातिर ६ अंक के SMS OTP भेजल जाई।',
                      'सत्यापन लेल अहाँक नंबर पर ६ अंकक SMS OTP पठाओल जायत।',
                      'प्रमाणीकरणका लागि तपाईंको नम्बरमा ६ अंकको SMS OTP पठाइनेछ।'
                    )}
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    {p('Country & Mobile Number', 'देश व मोबाइल नंबर', 'देश आ मोबाइल नंबर', 'देश आ मोबाइल नंबर', 'देश र मोबाइल नम्बर')}
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      aria-label="Country code"
                      className="h-12 px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] focus:border-[#2455C5] outline-none shrink-0"
                    >
                      {COUNTRY_CODES.map((c) => (
                        <option key={c.code} value={c.dial}>
                          {c.flag} {c.dial} ({c.code})
                        </option>
                      ))}
                    </select>

                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      value={phoneNumber}
                      onChange={(e) => {
                        setPhoneNumber(e.target.value.replace(/[^\d+\-\s]/g, ''));
                        setErrorMessage(null);
                      }}
                      placeholder={p(
                        'Enter mobile number',
                        'मोबाइल नंबर दर्ज करें',
                        'मोबाइल नंबर डालीं',
                        'मोबाइल नंबर लिखू',
                        'मोबाइल नम्बर लेख्नुहोस्'
                      )}
                      className="flex-1 min-w-0 h-12 px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm font-semibold text-[#18243A] dark:text-[#EFF4FB] placeholder-[#94A3B8] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#2455C5] focus:ring-2 focus:ring-[#2455C5]/15 outline-none tabular-nums"
                    />
                  </div>

                  {phoneNumber.trim().length > 0 && (
                    <p className="text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                      {p('Number:', 'नंबर:', 'नंबर:', 'नंबर:', 'नम्बर:')}{' '}
                      <span className="font-bold text-[#2455C5] dark:text-[#60A5FA]">
                        {formatPhoneDisplay(normalizePhoneNumber(countryCode, phoneNumber))}
                      </span>
                    </p>
                  )}
                </div>

                {/* Invisible reCAPTCHA mount node for Web Phone Auth */}
                <div id="ghaule-recaptcha-container" className="min-h-[1px]" />

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-[#1C47AA] to-[#2455C5] hover:from-[#163B8F] hover:to-[#1E48AE] text-white font-bold text-sm shadow-[0_6px_16px_rgba(36,85,197,0.28)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {loadingMethod === 'phone' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {p('Send OTP Code', 'OTP भेजें', 'OTP भेजीं', 'OTP पठाउ', 'OTP कोड पठाउनुहोस्')}
                  </span>
                </button>
              </form>
            )}

            {/* SCREEN 2B: PHONE OTP VERIFICATION */}
            {screen === 'phone_otp' && (
              <form onSubmit={handleVerifyPhoneOtp} className="space-y-4">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                      {p('Enter 6-Digit OTP', '६ अंकों का OTP दर्ज करें', '६ अंक के OTP डालीं', '६ अंकक OTP लिखू', '६ अंकको OTP लेख्नुहोस्')}
                    </h2>
                    <button
                      type="button"
                      onClick={() => switchScreen('phone')}
                      className="text-xs font-bold text-[#2455C5] dark:text-[#60A5FA] hover:underline cursor-pointer shrink-0"
                    >
                      {p('Change number', 'नंबर बदलें', 'नंबर बदलीं', 'नंबर बदलू', 'नम्बर बदल्नुहोस्')}
                    </button>
                  </div>
                  <p className="text-xs text-[#68758A] dark:text-[#94A3B8] tabular-nums">
                    {p('Verification code sent to', 'कोड इस नंबर पर भेजा गया:', 'कोड भेजल गइल:', 'कोड पठाओल गेल:', 'कोड पठाइएको नम्बर:')}{' '}
                    <span className="font-bold text-[#18243A] dark:text-[#EFF4FB]">
                      {formatPhoneDisplay(sentPhoneE164)}
                    </span>
                  </p>
                </div>

                {otpCooldown > 0 && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-200 tabular-nums">
                    {p(
                      `Too many failed attempts. Wait ${otpCooldown}s.`,
                      `कई गलत OTP। ${otpCooldown} सेकंड प्रतीक्षा करें।`,
                      `बहुत बेर गलत OTP। ${otpCooldown} सेकंड बाद कोशिश करीं।`,
                      `बहुत बेर गलत OTP। ${otpCooldown} सेकंड प्रतीक्षा करू।`,
                      `धेरै पटक गलत OTP। ${otpCooldown} सेकेन्ड पर्खनुहोस्।`
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5">
                    {p('6-Digit SMS Code', '६ अंकों का OTP कोड', '६ अंक के OTP कोड', '६ अंकक OTP कोड', '६ अंकको OTP कोड')}
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => {
                      setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setErrorMessage(null);
                    }}
                    placeholder="••••••"
                    className="w-full h-14 px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-center text-2xl font-extrabold tracking-[0.45em] text-[#18243A] dark:text-[#EFF4FB] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#2455C5] focus:ring-2 focus:ring-[#2455C5]/15 outline-none tabular-nums"
                  />
                </div>

                {/* Invisible reCAPTCHA mount node for resend */}
                <div id="ghaule-recaptcha-container" className="min-h-[1px]" />

                <button
                  type="submit"
                  disabled={loading || otpCooldown > 0}
                  className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-[#1C47AA] to-[#2455C5] hover:from-[#163B8F] hover:to-[#1E48AE] text-white font-bold text-sm shadow-[0_6px_16px_rgba(36,85,197,0.28)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {loadingMethod === 'phone' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {p('Verify & Continue', 'सत्यापित करें और आगे बढ़ें', 'वेरीफाई करीं आ आगे बढ़ीं', 'सत्यापित करू आ आगू बढ़ू', 'प्रमाणित गरी अगाडि बढ्नुहोस्')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSendPhoneOtp(undefined, true)}
                  disabled={loading || phoneResendCooldown > 0}
                  className="w-full min-h-[42px] rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#17243D] text-xs font-bold text-[#2455C5] dark:text-[#60A5FA] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 tabular-nums"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {phoneResendCooldown > 0
                      ? p(
                          `Resend OTP in ${phoneResendCooldown}s`,
                          `OTP पुनः भेजें (${phoneResendCooldown}s)`,
                          `फेर से OTP भेजीं (${phoneResendCooldown}s)`,
                          `पुनः OTP पठाउ (${phoneResendCooldown}s)`,
                          `पुन: OTP पठाउनुहोस् (${phoneResendCooldown}s)`
                        )
                      : p('Resend OTP', 'OTP पुनः भेजें', 'फेर से OTP भेजीं', 'पुनः OTP पठाउ', 'OTP पुन: पठाउनुहोस्')}
                  </span>
                </button>
              </form>
            )}

            {/* SCREEN 3: CREATE ACCOUNT (EMAIL & PASSWORD REGISTRATION) */}
            {screen === 'register' && (
              <form onSubmit={handleEmailRegister} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1">
                    {p('Full Name', 'पूरा नाम', 'पूरा नाम', 'पूरा नाम', 'पूरा नाम')}
                  </label>
                  <input
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setErrorMessage(null);
                    }}
                    placeholder={p('Enter full name', 'पूरा नाम दर्ज करें', 'पूरा नाम डालीं', 'पूरा नाम लिखू', 'पूरा नाम लेख्नुहोस्')}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] placeholder-[#94A3B8] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#2455C5] outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1">
                    {p('Email Address', 'ईमेल पता', 'ईमेल पता', 'ईमेल पता', 'इमेल ठेगाना')}
                  </label>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setErrorMessage(null);
                    }}
                    placeholder="name@gmail.com"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] placeholder-[#94A3B8] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#2455C5] outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1">
                    {p('Password', 'पासवर्ड', 'पासवर्ड', 'पासवर्ड', 'पासवर्ड')}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="••••••••"
                      className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] placeholder-[#94A3B8] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#2455C5] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[#68758A] dark:text-[#94A3B8] cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {password.length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      <div className="grid grid-cols-4 gap-1">
                        {[1, 2, 3, 4].map((idx) => (
                          <div
                            key={idx}
                            className={`h-1 rounded-full transition-colors ${
                              strength.score >= idx ? strengthColor : 'bg-[#E4EAF2] dark:bg-[#22314F]'
                            }`}
                          />
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span className={`font-bold ${strengthTextColor}`}>
                          {p('Strength:', 'मजबूती:', 'मजबूती:', 'मजबूती:', 'बलियोपन:')}{' '}
                          {strength.label}
                        </span>
                        <span className="text-[#68758A] dark:text-[#94A3B8]">
                          {p('Min 6 characters', 'कम से कम ६ अक्षर', 'कम से कम ६ अक्षर', 'कम सँ कम ६ अक्षर', 'कम्तिमा ६ अक्षर')}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1">
                    {p('Confirm Password', 'पासवर्ड की पुष्टि करें', 'पासवर्ड दुबारा डालीं', 'पासवर्डक पुष्टि करू', 'पासवर्ड पुन: लेख्नुहोस्')}
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="••••••••"
                      className={`w-full h-11 pl-3.5 pr-11 rounded-xl border bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] outline-none ${
                        passwordsMismatch
                          ? 'border-red-400 focus:border-red-500'
                          : passwordsMatch
                          ? 'border-emerald-500 focus:border-emerald-600'
                          : 'border-[#CBD5E1] dark:border-[#334155] focus:border-[#2455C5]'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[#68758A] dark:text-[#94A3B8] cursor-pointer"
                      aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {passwordsMismatch && (
                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-400 mt-1">
                      {p('Passwords do not match', 'पासवर्ड मेल नहीं खा रहा', 'पासवर्ड नइखे मिलत', 'पासवर्ड मेल नहि खा रहल', 'पासवर्ड मिलेन')}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-[#1C47AA] to-[#2455C5] hover:from-[#163B8F] hover:to-[#1E48AE] text-white font-bold text-sm shadow-[0_6px_16px_rgba(36,85,197,0.28)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 mt-1"
                >
                  {loadingMethod === 'email' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {isUpgradingGuest
                      ? p('Upgrade Account & Save Data', 'खाता अपग्रेड करें', 'खाता अपग्रेड करीं', 'खाता अपग्रेड करू', 'खाता स्तरोन्नति गर्नुहोस्')
                      : p('Create Account', 'खाता बनाएं', 'खाता बनाईं', 'खाता बनाउ', 'खाता खोल्नुहोस्')}
                  </span>
                </button>

                <div className="pt-2 flex items-center justify-between text-xs border-t border-[#EEF2F7] dark:border-[#1E2C47]">
                  <span className="text-[#68758A] dark:text-[#94A3B8]">
                    {p('Already have an account?', 'पहले से खाता है?', 'पहिले से खाता बा?', 'पहिने सँ खाता अछि?', 'पहिले नै खाता छ?')}
                  </span>
                  <button
                    type="button"
                    onClick={() => switchScreen('login')}
                    className="font-bold text-[#2455C5] dark:text-[#60A5FA] hover:underline cursor-pointer"
                  >
                    {p('Sign In', 'लॉगिन करें', 'लॉगिन करीं', 'लॉगिन करू', 'लगइन गर्नुहोस्')}
                  </button>
                </div>
              </form>
            )}

            {/* SCREEN 4: EMAIL VERIFICATION */}
            {screen === 'verify' && (
              <div className="space-y-4 py-1">
                <div className="w-12 h-12 rounded-2xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#BFDBFE] dark:border-[#23417A] text-[#2455C5] dark:text-[#60A5FA] flex items-center justify-center">
                  <MailCheck className="w-6 h-6" />
                </div>

                <div className="space-y-1">
                  <h2 className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {p('Verify Your Email', 'ईमेल सत्यापित करें', 'ईमेल वेरीफाई करीं', 'ईमेल सत्यापित करू', 'इमेल प्रमाणित गर्नुहोस्')}
                  </h2>
                  <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
                    {p(
                      `We sent a verification link to ${pendingVerifyEmail || email}. Open your inbox, click the link, and press Continue.`,
                      `${pendingVerifyEmail || email} पर सत्यापन लिंक भेजा गया है। लिंक पर क्लिक करने के बाद आगे बढ़ें।`,
                      `${pendingVerifyEmail || email} पर वेरिफिकेशन लिंक भेजल गइल बा। लिंक क्लिक क के आगे बढ़ीं।`,
                      `${pendingVerifyEmail || email} पर सत्यापन लिंक पठाओल गेल अछि। लिंक पर क्लिक कऽ आगू बढ़ू।`,
                      `${pendingVerifyEmail || email} मा प्रमाणीकरण लिङ्क पठाइएको छ। लिङ्क थिचेपछि अगाडि बढ्नुहोस्।`
                    )}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={handleCheckVerified}
                    disabled={loading}
                    className="w-full min-h-[46px] rounded-xl bg-[#2455C5] hover:bg-[#1C47AA] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loadingMethod === 'verify' && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {p(
                        "I've Verified — Continue",
                        'सत्यापन हो गया — आगे बढ़ें',
                        'वेरीफाई हो गइल — आगे बढ़ीं',
                        'सत्यापन भऽ गेल — आगू बढ़ू',
                        'प्रमाणित भयो — अगाडि बढ्नुहोस्'
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleResendVerification}
                    disabled={loading || emailResendCooldown > 0}
                    className="w-full min-h-[42px] rounded-xl border border-[#DCE5F2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#17243D] text-xs font-bold text-[#2455C5] dark:text-[#60A5FA] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 tabular-nums"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {emailResendCooldown > 0
                        ? p(
                            `Resend Link (${emailResendCooldown}s)`,
                            `पुनः भेजें (${emailResendCooldown}s)`,
                            `फेर से भेजीं (${emailResendCooldown}s)`,
                            `पुनः पठाउ (${emailResendCooldown}s)`,
                            `पुन: पठाउनुहोस् (${emailResendCooldown}s)`
                          )
                        : p(
                            'Resend Verification Email',
                            'सत्यापन ईमेल पुनः भेजें',
                            'वेरिफिकेशन ईमेल फेर से भेजीं',
                            'सत्यापन ईमेल पुनः पठाउ',
                            'प्रमाणीकरण इमेल पुन: पठाउनुहोस्'
                          )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await authManager.cancelPendingVerification();
                      switchScreen('login');
                    }}
                    className="w-full min-h-[40px] text-xs font-semibold text-[#68758A] dark:text-[#94A3B8] hover:text-[#2455C5] cursor-pointer"
                  >
                    ← {p('Back to Login', 'लॉगिन पर वापस', 'लॉगिन पर पाछा', 'लॉगिन पर वापस', 'लगइनमा फर्कनुहोस्')}
                  </button>
                </div>
              </div>
            )}

            {/* SCREEN 5: FORGOT PASSWORD */}
            {screen === 'forgot' && (
              <form onSubmit={handlePasswordReset} className="space-y-4">
                <div className="space-y-1">
                  <div className="w-11 h-11 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] text-[#2455C5] dark:text-[#60A5FA] flex items-center justify-center mb-2">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                    {p(
                      'Enter your registered email address to receive a password reset link.',
                      'रीसेट लिंक पाने के लिए अपना पंजीकृत ईमेल लिखें।',
                      'रीसेट लिंक खातिर आपन रजिस्टर्ड ईमेल लिखीं।',
                      'रीसेट लिंक लेल अपन पंजीकृत ईमेल लिखू।',
                      'रिसेट लिङ्क पाउन आफ्नो दर्ता गरिएको इमेल लेख्नुहोस्।'
                    )}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1.5">
                    {p('Email Address', 'ईमेल पता', 'ईमेल पता', 'ईमेल पता', 'इमेल ठेगाना')}
                  </label>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setErrorMessage(null);
                    }}
                    placeholder="name@gmail.com"
                    className="w-full h-12 px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] placeholder-[#94A3B8] focus:bg-white dark:focus:bg-[#111B2E] focus:border-[#2455C5] outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-xl bg-[#2455C5] hover:bg-[#1C47AA] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {loadingMethod === 'reset' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{p('Send Reset Link', 'रीसेट लिंक भेजें', 'रीसेट लिंक भेजीं', 'रीसेट लिंक पठाउ', 'रिसेट लिङ्क पठाउनुहोस्')}</span>
                </button>
              </form>
            )}

            {/* SCREEN 6: RESET PASSWORD VIA OOBCODE */}
            {screen === 'reset' && (
              <form onSubmit={handleConfirmPasswordReset} className="space-y-3.5">
                {resetActionEmail && (
                  <p className="text-xs font-semibold text-[#2455C5] dark:text-[#60A5FA]">
                    {resetActionEmail}
                  </p>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1">
                    {p('New Password', 'नया पासवर्ड', 'नया पासवर्ड', 'नव पासवर्ड', 'नयाँ पासवर्ड')}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setErrorMessage(null);
                      }}
                      placeholder="••••••••"
                      className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] focus:border-[#2455C5] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-[#68758A] cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {password.length > 0 && (
                    <p className={`text-[11px] font-bold mt-1 ${strengthTextColor}`}>
                      {p('Strength:', 'मजबूती:', 'मजबूती:', 'मजबूती:', 'बलियोपन:')} {strength.label}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] mb-1">
                    {p('Confirm New Password', 'पासवर्ड की पुष्टि करें', 'पासवर्ड दुबारा डालीं', 'पासवर्ड पुष्टि करू', 'पासवर्ड पुन: लेख्नुहोस्')}
                  </label>
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setErrorMessage(null);
                    }}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0D1526] text-sm text-[#18243A] dark:text-[#EFF4FB] focus:border-[#2455C5] outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-xl bg-[#2455C5] hover:bg-[#1C47AA] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {loadingMethod === 'reset' && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{p('Save Password', 'पासवर्ड सेव करें', 'पासवर्ड सेव करीं', 'पासवर्ड सेव करू', 'पासवर्ड सेभ गर्नुहोस्')}</span>
                </button>
              </form>
            )}
          </div>

          {/* Bottom Legal / Offline Calculator Assurance Footer */}
          <footer className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#68758A] dark:text-[#94A3B8]">
            <span>
              {p(
                'Protected by Google Account Security',
                'गूगल अकाउंट से सुरक्षित',
                'गूगल अकाउंट से सुरक्षित',
                'गूगल अकाउंट सँ सुरक्षित',
                'गुगल खाताद्वारा सुरक्षित'
              )}
            </span>

            {onOpenPrivacyPolicy && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onOpenPrivacyPolicy();
                }}
                className="font-semibold text-[#2455C5] dark:text-[#60A5FA] hover:underline cursor-pointer"
              >
                {p('Privacy Policy', 'गोपनीयता नीति', 'गोपनीयता नीति', 'गोपनीयता नीति', 'गोपनीयता नीति')}
              </button>
            )}
          </footer>
        </main>
      </div>
    </div>
  );
};
