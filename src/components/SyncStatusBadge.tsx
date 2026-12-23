import React from 'react';
import { LogIn, ShieldCheck } from 'lucide-react';
import { Language, UserProfile } from '../types';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';

interface SyncStatusBadgeProps {
  language: Language;
  user?: UserProfile | null;
  onClick?: () => void;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({ language, user, onClick }) => {
  const isSignedIn = Boolean(user && !user.isGuest);

  const compactLabel = isSignedIn
    ? pick5(language, {
        en: 'Online',
        hi: 'ऑनलाइन',
        bho: 'ऑनलाइन',
        mai: 'ऑनलाइन',
        ne: 'अनलाइन',
      })
    : pick5(language, {
        en: 'Sign In',
        hi: 'लॉगिन',
        bho: 'लॉगिन',
        mai: 'लॉगिन',
        ne: 'लगइन',
      });

  const label = isSignedIn
    ? pick5(language, {
        en: 'Signed In',
        hi: 'लॉगिन है',
        bho: 'लॉगिन बा',
        mai: 'लॉगिन अछि',
        ne: 'लगइन छ',
      })
    : pick5(language, {
        en: 'Sign In',
        hi: 'लॉगिन करें',
        bho: 'लॉगिन करीं',
        mai: 'लॉगिन करू',
        ne: 'लगइन गर्नुहोस्',
      });

  const fullTitle = isSignedIn
    ? pick5(language, {
        en: `Signed in${user?.email ? ` as ${user.email}` : ''}`,
        hi: `लॉगिन है${user?.email ? ` (${user.email})` : ''}`,
        bho: `लॉगिन बा${user?.email ? ` (${user.email})` : ''}`,
        mai: `लॉगिन अछि${user?.email ? ` (${user.email})` : ''}`,
        ne: `लगइन भएको छ${user?.email ? ` (${user.email})` : ''}`,
      })
    : pick5(language, {
        en: 'Sign in with Google or continue in Guest mode',
        hi: 'गूगल से लॉगिन करें या गेस्ट मोड में जारी रखें',
        bho: 'गूगल से लॉगिन करीं भा गेस्ट मोड में रहीं',
        mai: 'गूगल सँ लॉगिन करू वा गेस्ट मोड मे रहू',
        ne: 'गुगलबाट लगइन गर्नुहोस् वा अतिथि मोडमा जारी राख्नुहोस्',
      });

  if (!onClick) {
    return (
      <div
        data-testid="network-status-badge"
        data-network-state={isSignedIn ? 'authenticated' : 'guest'}
        className="h-8 sm:h-9 px-2 sm:px-2.5 flex items-center gap-1 sm:gap-1.5 rounded-xl bg-white/12 border border-white/20 text-white text-[10px] font-bold shrink-0 max-w-[126px]"
        aria-label={fullTitle}
        title={fullTitle}
      >
        {isSignedIn ? (
          <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-300" />
        ) : (
          <LogIn className="w-3.5 h-3.5 shrink-0 text-[#DCE7FF]" />
        )}
        <span className="sm:hidden truncate">{compactLabel}</span>
        <span className="hidden sm:inline truncate">{label}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        playTapSound();
        onClick();
      }}
      data-testid="network-status-badge"
      data-network-state={isSignedIn ? 'authenticated' : 'guest'}
      className={`h-8 sm:h-9 px-2 sm:px-2.5 flex items-center gap-1 sm:gap-1.5 rounded-xl border text-white text-[10px] sm:text-[11px] font-extrabold shrink-0 max-w-[132px] active:scale-95 transition-all cursor-pointer ${
        isSignedIn
          ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-300/40'
          : 'bg-white/18 hover:bg-white/28 border-white/30'
      }`}
      aria-label={fullTitle}
      title={fullTitle}
    >
      {isSignedIn ? (
        <span className="w-2 h-2 rounded-full bg-emerald-300 shrink-0 shadow-[0_0_0_2px_rgba(110,231,183,0.3)]" />
      ) : (
        <LogIn className="w-3.5 h-3.5 shrink-0 text-[#DCE7FF]" />
      )}
      <span className="sm:hidden truncate">{compactLabel}</span>
      <span className="hidden sm:inline truncate">{label}</span>
    </button>
  );
};
