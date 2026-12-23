import React, { useEffect, useRef, useState } from 'react';
import { Menu, ArrowLeft, Sun, Moon, Mountain, Globe, Check, User } from 'lucide-react';
import { Language, UserProfile, AppBrandingConfig } from '../types';
import { translations } from '../data/translations';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { getStoredTheme, resolveTheme, setStoredTheme, subscribeTheme } from '../utils/theme';
import { appConfigManager, DEFAULT_APP_LOGO } from '../utils/appConfigManager';
import { SUPPORTED_LANGUAGES } from '../utils/universalTranslator';
import { SyncStatusBadge } from './SyncStatusBadge';

interface HeaderProps {
  currentView: string;
  activeToolTitle?: string;
  activeToolSubtitle?: string;
  onBack?: () => void;
  language: Language;
  onLanguageChange?: (lang: Language) => void;
  onOpenApkModal?: () => void;
  onOpenHamroPasal?: () => void;
  onOpenDrawer: () => void;
  user?: UserProfile | null;
  onOpenProfileModal?: () => void;
  onOpenLoginModal?: () => void;
}

const SHORT_LANG_CODE: Record<Language, string> = {
  en: 'EN',
  hi: 'हि',
  ne: 'ने',
  bho: 'भो',
  mai: 'मै',
};

export const Header: React.FC<HeaderProps> = ({
  currentView,
  activeToolTitle,
  activeToolSubtitle,
  onBack,
  language,
  onLanguageChange,
  onOpenDrawer,
  user,
  onOpenProfileModal,
  onOpenLoginModal,
}) => {
  const t = translations[language];
  const isHome = currentView === 'home';

  const [isDark, setIsDark] = useState<boolean>(() => resolveTheme(getStoredTheme()) === 'dark');
  const [branding, setBranding] = useState<AppBrandingConfig>(() => appConfigManager.getBranding());
  const [isLangMenuOpen, setIsLangMenuOpen] = useState(false);

  const langMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubTheme = subscribeTheme((_, resolved) => {
      setIsDark(resolved === 'dark');
    });
    const unsubConfig = appConfigManager.subscribe((cfg) => {
      setBranding(cfg.branding);
    });
    return () => {
      unsubTheme();
      unsubConfig();
    };
  }, []);

  useEffect(() => {
    if (!isLangMenuOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(event.target as Node)) {
        setIsLangMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isLangMenuOpen]);

  const handleToggleTheme = () => {
    playTapSound();
    setStoredTheme(isDark ? 'light' : 'dark');
  };

  const displayTitle = branding.appTitle || t.appTitle;
  const displaySubtitle = branding.appSubtitle || t.appSubtitle;
  const displayLogo = branding.logoUrl || DEFAULT_APP_LOGO;
  const activeLangOption = SUPPORTED_LANGUAGES.find((opt) => opt.code === language);

  return (
    <header className="sticky top-0 w-full z-40 select-none px-2.5 sm:px-3 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] pb-1 bg-[#EAF0F8] dark:bg-[#151E2E]">
      <div className="neu-blue-panel rounded-2xl px-2.5 sm:px-3 min-h-[54px] py-1 flex items-center justify-between gap-1.5 sm:gap-2 relative">
        {/* Clipped Decorative Nepal Himalayan Crest Watermark Accent (never clips menus) */}
        <div className="absolute inset-0 rounded-2xl overflow-hidden pointer-events-none">
          <Mountain className="w-16 h-16 text-white/[0.06] absolute -bottom-3 right-20" />
        </div>

        {/* Left Side: Back or Hamburger + Title */}
        <div className="flex items-center gap-2 min-w-0 flex-1 relative z-10">
          {!isHome ? (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                if (onBack) onBack();
              }}
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 border border-white/20 text-white shadow-xs transition-all shrink-0 cursor-pointer"
              aria-label="Go Back"
            >
              <ArrowLeft className="w-4.5 h-4.5 sm:w-5 sm:h-5 stroke-[2.3]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onOpenDrawer();
              }}
              className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 border border-white/20 text-white shadow-xs transition-all shrink-0 cursor-pointer"
              aria-label="Open Menu"
            >
              <Menu className="w-4.5 h-4.5 sm:w-5 sm:h-5 stroke-[2.3]" />
            </button>
          )}

          {isHome ? (
            <div className="flex items-center gap-2 min-w-0">
              <div
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/20 border border-white/30 overflow-hidden shrink-0 shadow-inner"
              >
                <img
                  src={displayLogo}
                  alt={displayTitle}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[13px] sm:text-sm font-extrabold tracking-tight text-white leading-tight truncate">
                  {displayTitle}
                </span>
                <span className="text-[10px] sm:text-[11px] font-medium text-[#DCE7FF] leading-tight truncate flex items-center gap-1">
                  <span>🇳🇵</span>
                  <span className="truncate">{displaySubtitle}</span>
                </span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col min-w-0">
              <span className="text-[13px] sm:text-sm font-extrabold text-white leading-tight truncate">
                {activeToolTitle || t[currentView as keyof typeof t] || currentView}
              </span>
              <span className="text-[10px] sm:text-[11px] font-medium text-[#DCE7FF] leading-tight truncate">
                {activeToolSubtitle || displaySubtitle}
              </span>
            </div>
          )}
        </div>

        {/* Right Actions: Language Switcher + Offline Status + Theme Switch + Profile */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 relative z-30">
          {onLanguageChange && (
            <div ref={langMenuRef} className="relative" data-no-translate="true">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setIsLangMenuOpen((v) => !v);
                }}
                aria-label={t.appLanguage || 'Select Language'}
                aria-expanded={isLangMenuOpen}
                aria-haspopup="listbox"
                data-testid="header-language-button"
                className="h-8 sm:h-9 px-2 sm:px-2.5 flex items-center justify-center gap-1 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 border border-white/25 text-white text-[11px] font-extrabold transition-all cursor-pointer shrink-0"
                title={activeLangOption?.nativeName || 'Language'}
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">{SHORT_LANG_CODE[language]}</span>
                <span className="hidden sm:inline">{activeLangOption?.nativeName || SHORT_LANG_CODE[language]}</span>
              </button>

              {isLangMenuOpen && (
                <div
                  role="listbox"
                  aria-label="Language Options"
                  data-testid="header-language-menu"
                  className="absolute right-0 mt-2 w-48 max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-6rem)] overflow-y-auto rounded-2xl bg-white dark:bg-[#111B2E] border border-[#DCE5F2] dark:border-[#253657] shadow-2xl py-1.5 z-[80]"
                >
                  {SUPPORTED_LANGUAGES.map((opt) => {
                    const isSelected = language === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          playTapSound();
                          onLanguageChange(opt.code);
                          setIsLangMenuOpen(false);
                        }}
                        className={`w-full text-left px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#2455C5] dark:text-[#93C5FD]'
                            : 'text-[#18243A] dark:text-[#EFF4FB] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span>{opt.flag}</span>
                          <span className="truncate">{opt.nativeName}</span>
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <SyncStatusBadge
            language={language}
            user={user}
            onClick={
              user && !user.isGuest
                ? onOpenProfileModal
                : onOpenLoginModal || onOpenProfileModal
            }
          />

          <button
            type="button"
            onClick={handleToggleTheme}
            className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 border border-white/20 text-white transition-all cursor-pointer shrink-0"
            aria-label={
              isDark
                ? pick5(language, {
                    en: 'Switch to Light Mode',
                    hi: 'लाइट मोड चालू करें',
                    bho: 'लाइट मोड चालू करीं',
                    mai: 'लाइट मोड चालू करू',
                    ne: 'लाइट मोड खोल्नुहोस्',
                  })
                : pick5(language, {
                    en: 'Switch to Dark Mode',
                    hi: 'डार्क मोड चालू करें',
                    bho: 'डार्क मोड चालू करीं',
                    mai: 'डार्क मोड चालू करू',
                    ne: 'डार्क मोड खोल्नुहोस्',
                  })
            }
            title={isDark ? 'Light Mode' : 'Dark Mode'}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {onOpenProfileModal && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onOpenProfileModal();
              }}
              data-testid="header-profile-button"
              className="relative flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-full active:scale-95 transition-all cursor-pointer shrink-0"
              title={
                user && !user.isGuest
                  ? user.name || user.email || 'My Profile'
                  : pick5(language, {
                      en: 'Sign In / Profile',
                      hi: 'लॉगिन / प्रोफ़ाइल',
                      bho: 'लॉगिन / प्रोफाइल',
                      mai: 'लॉगिन / प्रोफाइल',
                      ne: 'लगइन / प्रोफाइल',
                    })
              }
              aria-label={
                user && !user.isGuest
                  ? pick5(language, {
                      en: 'My Profile',
                      hi: 'मेरा प्रोफ़ाइल',
                      bho: 'हमार प्रोफाइल',
                      mai: 'हमर प्रोफाइल',
                      ne: 'मेरो प्रोफाइल',
                    })
                  : pick5(language, {
                      en: 'Sign In',
                      hi: 'लॉगिन करें',
                      bho: 'लॉगिन करीं',
                      mai: 'लॉगिन करू',
                      ne: 'लगइन गर्नुहोस्',
                    })
              }
            >
              <span className="w-full h-full rounded-full bg-white/20 hover:bg-white/30 border-2 border-white/40 overflow-hidden flex items-center justify-center shadow-xs">
                {user?.photoURL ? (
                  <img src={user.photoURL} alt={user.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                ) : user?.name && !/^guest/i.test(user.name) ? (
                  <span className="font-extrabold text-xs text-white" data-no-translate="true">
                    {user.name.charAt(0).toUpperCase()}
                  </span>
                ) : (
                  <User className="w-4 h-4 text-white" />
                )}
              </span>
              {user && !user.isGuest && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-[#12316B]"
                />
              )}
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
