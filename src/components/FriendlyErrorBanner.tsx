/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Calm, non-scary GAULE Calculator notification banner for user-friendly error messages.
 * - Never displays raw error codes, API errors, or stack traces.
 * - Shows a Retry action ONLY when the error is retryable and a retry callback exists.
 * - Never blocks unrelated calculator tools.
 */

import React, { useEffect, useState } from 'react';
import { WifiOff, RefreshCw, Info, AlertCircle, X } from 'lucide-react';
import { Language } from '../types';
import { appErrorBus, FriendlyErrorNotification } from '../utils/errorSystem';
import { pick5 } from '../utils/i18nHelper';
import { playTapSound } from '../utils/audio';

interface FriendlyErrorBannerProps {
  language: Language;
}

export const FriendlyErrorBanner: React.FC<FriendlyErrorBannerProps> = ({ language }) => {
  const [notice, setNotice] = useState<FriendlyErrorNotification | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);

  useEffect(() => {
    return appErrorBus.subscribe((next) => {
      setNotice(next);
      setIsRetrying(false);
    });
  }, []);

  if (!notice) return null;

  const Icon =
    notice.category === 'network_offline'
      ? WifiOff
      : notice.severity === 'warning'
      ? AlertCircle
      : Info;

  const iconWrapClass =
    notice.severity === 'warning'
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
      : 'bg-[#2455C5]/12 text-[#2455C5] dark:text-[#7BA5FF]';

  const handleRetry = async () => {
    if (!notice.onRetry || isRetrying) return;
    playTapSound();
    setIsRetrying(true);
    try {
      await notice.onRetry();
      appErrorBus.dismiss();
    } catch {
      setIsRetrying(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-[999] w-[calc(100%-1.5rem)] max-w-md pointer-events-auto"
    >
      <div className="neu-card bg-[#EAF0F8] dark:bg-[#1E293B] rounded-2xl p-3.5 border border-[#2455C5]/25 shadow-2xl flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconWrapClass}`}
        >
          <Icon className="w-4.5 h-4.5" />
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] leading-relaxed">
            {notice.message}
          </p>

          {notice.retryable && notice.onRetry && (
            <button
              type="button"
              disabled={isRetrying}
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl neu-btn-blue text-white text-[11px] font-bold cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRetrying ? 'animate-spin' : ''}`} />
              <span>
                {pick5(language, {
                  en: isRetrying ? 'Retrying...' : 'Retry',
                  hi: isRetrying ? 'कोशिश जारी है...' : 'दोबारा कोशिश करें',
                  bho: isRetrying ? 'कोशिश हो रहल बा...' : 'फिर से कोशिश करीं',
                  mai: isRetrying ? 'प्रयास जारी अछि...' : 'फेर सँ कोशिश करू',
                  ne: isRetrying ? 'प्रयास हुँदैछ...' : 'फेरि प्रयास गर्नुहोस्',
                })}
              </span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            playTapSound();
            appErrorBus.dismiss();
          }}
          aria-label="Close notification"
          className="w-7 h-7 rounded-xl neu-btn flex items-center justify-center text-[#68758A] dark:text-[#94A3B8] shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
