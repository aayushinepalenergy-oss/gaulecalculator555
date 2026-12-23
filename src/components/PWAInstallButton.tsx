import React, { useState } from 'react';
import { Download, Share, PlusSquare, CheckCircle2, RefreshCw, X } from 'lucide-react';
import { Language } from '../types';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';

interface PWAInstallButtonProps {
  language: Language;
  compact?: boolean;
  onInstalled?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  language,
  compact = false,
  onInstalled,
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroidApp, isOfflineReady, needRefresh, install, applyUpdate } =
    usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'PWAInstallButton');

  if (isAndroidApp || (isInstalled && !needRefresh)) {
    return null;
  }

  return (
    <div className="space-y-2">
      {needRefresh && (
        <button
          type="button"
          onClick={() => {
            playTapSound();
            void applyUpdate();
          }}
          className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all active:scale-[0.99]"
        >
          <RefreshCw className="w-4 h-4 shrink-0" />
          <span>
            {p(
              'New App Version Ready — Tap to Update',
              'नया ऐप वर्ज़न तैयार है — अपडेट करें',
              'नया ऐप वर्जन तैयार बा — अपडेट करीं',
              'नव ऐप वर्जन तैयार अछि — अपडेट करू',
              'नयाँ एप संस्करण तयार छ — अपडेट गर्नुहोस्'
            )}
          </span>
        </button>
      )}

      {!isInstalled && (isInstallable || isIOS) && (
        <button
          type="button"
          onClick={async () => {
            playTapSound();
            if (isInstallable) {
              const ok = await install();
              if (ok) onInstalled?.();
            } else if (isIOS) {
              setShowIOSGuide((v) => !v);
            }
          }}
          className={`w-full ${
            compact ? 'min-h-[44px] py-2 px-3' : 'min-h-[48px] py-2.5 px-4'
          } rounded-2xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-between gap-2.5 cursor-pointer transition-all active:scale-[0.99]`}
        >
          <span className="flex items-center gap-2 min-w-0">
            {isIOS ? (
              <Share className="w-4 h-4 shrink-0" />
            ) : (
              <Download className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">
              {isIOS
                ? p(
                    'Add to Home Screen (Offline App)',
                    'होम स्क्रीन पर जोड़ें (ऑफलाइन ऐप)',
                    'होम स्क्रीन पर जोड़ीं (ऑफलाइन ऐप)',
                    'होम स्क्रीन पर जोड़ू (ऑफलाइन ऐप)',
                    'होम स्क्रिनमा थप्नुहोस् (अफलाइन एप)'
                  )
                : p(
                    'Install App (Works 100% Offline)',
                    'ऐप इंस्टॉल करें (100% ऑफलाइन चलता है)',
                    'ऐप इंस्टॉल करीं (100% ऑफलाइन चलेला)',
                    'ऐप इंस्टॉल करू (100% ऑफलाइन चलैत अछि)',
                    'एप इन्स्टल गर्नुहोस् (१००% अफलाइन चल्छ)'
                  )}
            </span>
          </span>
          {isOfflineReady && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/20 text-[10px] font-bold shrink-0">
              <CheckCircle2 className="w-3 h-3" />
              <span>{p('Ready', 'तैयार', 'तैयार', 'तैयार', 'तयार')}</span>
            </span>
          )}
        </button>
      )}

      {showIOSGuide && isIOS && (
        <div className="p-3 rounded-2xl neu-inset-sm text-[11px] text-[#18243A] dark:text-[#EFF4FB] space-y-2 relative">
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            aria-label="Close iOS install instructions"
            className="absolute top-2.5 right-2.5 w-6 h-6 rounded-lg neu-btn flex items-center justify-center text-[#68758A] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
          <p className="font-extrabold pr-7">
            {p(
              'Install on iPhone / iPad (Safari):',
              'iPhone / iPad में जोड़ने के लिए (Safari):',
              'iPhone / iPad पर जोड़े खातिर (Safari):',
              'iPhone / iPad मे जोड़बाक लेल (Safari):',
              'iPhone / iPad मा थप्नको लागि (Safari):'
            )}
          </p>
          <ol className="list-decimal list-inside space-y-1 text-[#475569] dark:text-[#94A3B8] font-medium">
            <li className="flex items-center gap-1.5">
              <span>1.</span>
              <Share className="w-3.5 h-3.5 text-[#2455C5] shrink-0" />
              <span>
                {p(
                  'Tap Share button at the bottom',
                  'नीचे Share बटन पर टैप करें',
                  'नीचे Share बटन पर दबाईं',
                  'नीचाँ Share बटन पर टैप करू',
                  'तलको Share बटन थिच्नुहोस्'
                )}
              </span>
            </li>
            <li className="flex items-center gap-1.5">
              <span>2.</span>
              <PlusSquare className="w-3.5 h-3.5 text-[#2455C5] shrink-0" />
              <span>
                {p(
                  'Choose "Add to Home Screen"',
                  '"Add to Home Screen" चुनें',
                  '"Add to Home Screen" चुनीं',
                  '"Add to Home Screen" चुनू',
                  '"Add to Home Screen" छान्नुहोस्'
                )}
              </span>
            </li>
          </ol>
        </div>
      )}
    </div>
  );
};
