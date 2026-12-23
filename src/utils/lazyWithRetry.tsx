import React, { ComponentType, lazy } from 'react';
import { RefreshCw } from 'lucide-react';

type ModuleFactory<T extends ComponentType<any>> = () => Promise<{ default: T }>;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const LazyLoadFallbackCard: React.FC = () => (
  <div className="py-12 px-4 flex items-center justify-center" data-no-translate="true">
    <div className="max-w-xs w-full neu-card rounded-3xl p-5 text-center space-y-3 border border-[#2455C5]/15">
      <p className="text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] leading-relaxed">
        स्क्रीन खुलने में थोड़ा समय लग रहा है। कृपया दोबारा कोशिश करें।
      </p>
      <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
        आपका सारा लोकल डेटा इसी डिवाइस पर सुरक्षित है।
      </p>
      <button
        type="button"
        onClick={() => {
          if (typeof window !== 'undefined') {
            window.location.reload();
          }
        }}
        className="w-full min-h-[42px] py-2 px-4 rounded-2xl neu-btn-blue text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
      >
        <RefreshCw className="w-4 h-4" />
        <span>दोबारा कोशिश करें</span>
      </button>
    </div>
  </div>
);

/**
 * Wraps React.lazy with automatic transient retries and a calm in-app fallback
 * so transient dev/network module fetch glitches never crash the root ErrorBoundary.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: ModuleFactory<T>,
  retries: number = 2
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await factory();
      } catch (err) {
        lastError = err;
        if (attempt < retries) {
          await wait(350 * (attempt + 1));
        }
      }
    }
    console.warn('[LazyLoad] Falling back safely after retries:', lastError);
    return {
      default: LazyLoadFallbackCard as unknown as T,
    };
  });
}
