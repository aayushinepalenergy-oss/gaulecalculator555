import React, { useEffect, useRef, useState } from 'react';
import { Mountain } from 'lucide-react';
import { Language } from '../types';
import { appConfigManager, DEFAULT_APP_LOGO } from '../utils/appConfigManager';
import { pick5 } from '../utils/i18nHelper';

export const WELCOME_SHOWN_SESSION_KEY = 'ghaule_welcome_shown_v1';

interface WelcomeSplashProps {
  language: Language;
  onComplete: () => void;
  durationMs?: number;
}

export const WelcomeSplash: React.FC<WelcomeSplashProps> = ({
  language,
  onComplete,
  durationMs = 750,
}) => {
  const branding = appConfigManager.getBranding();
  const [exiting, setExiting] = useState(false);
  const [progressStarted, setProgressStarted] = useState(false);
  const [logoFallbackIndex, setLogoFallbackIndex] = useState<number>(0);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const prefersReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effectiveDurationMs = prefersReduced ? Math.min(durationMs, 420) : durationMs;

  const finishSplash = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    try {
      sessionStorage.setItem(WELCOME_SHOWN_SESSION_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setExiting(true);
    setTimeout(() => {
      onCompleteRef.current();
    }, 180);
  };

  useEffect(() => {
    let rafId = 0;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(() => {
        setProgressStarted(true);
      });
    } else {
      setProgressStarted(true);
    }

    const timer = setTimeout(() => {
      finishSplash();
    }, effectiveDurationMs);

    return () => {
      if (rafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      clearTimeout(timer);
    };
  }, [effectiveDurationMs]);

  const title =
    branding.appTitle ||
    pick5(language, {
      en: 'GAULE CALCULATOR',
      ne: 'गाउले क्याल्कुलेटर',
      hi: 'गाउले कैलकुलेटर',
      bho: 'गाउले कैलकुलेटर',
      mai: 'गाउले कैलकुलेटर',
    });

  const subtitle =
    branding.appSubtitle ||
    pick5(language, {
      en: 'Smart Ledger, Dairy & Rural Calculators',
      ne: 'स्मार्ट खाता, दुध डेरी र गाउँले क्याल्कुलेटर',
      hi: 'स्मार्ट खाता, दूध डेयरी और ग्रामीण कैलकुलेटर',
      bho: 'स्मार्ट खाता, दूध आ ग्रामीण कैलकुलेटर',
      mai: 'स्मार्ट खाता, दूध आ ग्रामीण कैलकुलेटर',
    });

  const welcomeGreeting = pick5(language, {
    en: 'Welcome to GAULE',
    ne: 'गाउलेमा स्वागत छ',
    hi: 'गाउले में आपका स्वागत है',
    bho: 'गाउले में रउआ स्वागत बा',
    mai: 'गाउले मे अहाँक स्वागत अछि',
  });

  const continueLabel = pick5(language, {
    en: 'Open Dashboard',
    ne: 'ड्यासबोर्ड खोल्नुहोस्',
    hi: 'डैशबोर्ड खोलें',
    bho: 'डैशबोर्ड खोलीं',
    mai: 'डैशबोर्ड खोलू',
  });

  const offlineReadyNote = pick5(language, {
    en: 'Works seamlessly offline',
    ne: 'अफलाइनमा सहजै चल्छ',
    hi: 'ऑफलाइन में भी सहज कार्य',
    bho: 'ऑफलाइन में भी आसानी से चलेला',
    mai: 'ऑफलाइन मे सेहो सहज चलैत अछि',
  });

  const logoCandidates = [branding.logoUrl, DEFAULT_APP_LOGO, '/gaule-logo-192.png', '/pwa-192x192.png'].filter(
    (src, idx, arr): src is string => Boolean(src) && arr.indexOf(src) === idx
  );
  const activeLogoSrc = logoCandidates[logoFallbackIndex];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={title}
      data-testid="gaule-welcome-splash"
      className={`fixed inset-0 z-[85] bg-gradient-to-b from-[#12316B] via-[#1C47AA] to-[#2455C5] text-white flex flex-col items-center justify-between px-6 pt-[calc(2.5rem+env(safe-area-inset-top,0px))] pb-[calc(2.25rem+env(safe-area-inset-bottom,0px))] select-none overflow-hidden transition-opacity duration-200 ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Lightweight Radial Top Light Wash (zero GPU blur cost) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.16),transparent_70%)]"
      />

      {/* Top Welcome Greeting */}
      <div className="relative w-full max-w-sm flex items-center justify-center pt-2">
        <p className="text-sm font-semibold tracking-wide text-[#E6EEFF]">
          {welcomeGreeting}
        </p>
      </div>

      {/* Center Emblem & Identity */}
      <div className="relative flex flex-col items-center text-center max-w-sm space-y-5">
        <div className="relative w-28 h-28 rounded-[28px] bg-white/16 border border-white/30 shadow-xl p-2.5 flex items-center justify-center">
          <div className="w-full h-full rounded-[20px] bg-white flex items-center justify-center overflow-hidden p-1.5">
            {activeLogoSrc ? (
              <img
                src={activeLogoSrc}
                alt={title}
                width={84}
                height={84}
                decoding="async"
                onError={() => setLogoFallbackIndex((prev) => prev + 1)}
                className="w-full h-full object-contain rounded-xl"
              />
            ) : (
              <Mountain className="w-12 h-12 text-[#2455C5]" />
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white [text-wrap:balance]">
            {title}
          </h1>
          <p className="text-sm font-medium text-[#DCE7FF] leading-relaxed max-w-xs mx-auto">
            {subtitle}
          </p>
        </div>
      </div>

      {/* Bottom Smooth Progress & Direct Continue Button */}
      <div className="relative w-full max-w-[260px] flex flex-col items-center gap-3.5">
        <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
          <div
            className="h-full w-full rounded-full bg-white origin-left"
            style={{
              transform: progressStarted || exiting ? 'scaleX(1)' : 'scaleX(0.08)',
              transition: `transform ${effectiveDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`,
            }}
          />
        </div>
        <p className="text-xs font-medium text-[#DCE7FF]/90 text-center">
          {offlineReadyNote}
        </p>
        <button
          type="button"
          onClick={finishSplash}
          className="min-h-[44px] px-6 py-2 rounded-xl bg-white/15 hover:bg-white/22 active:scale-[0.98] border border-white/25 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        >
          {continueLabel}
        </button>
      </div>
    </div>
  );
};
