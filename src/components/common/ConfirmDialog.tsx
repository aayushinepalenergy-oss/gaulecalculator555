import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Language } from '../../types';
import { pick5 } from '../../utils/i18nHelper';
import { playTapSound } from '../../utils/audio';

interface ConfirmDialogProps {
  isOpen: boolean;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  darkSurface?: boolean;
  language: Language;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive = true,
  darkSurface = false,
  language,
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  const defaultTitle = pick5(language, {
    en: 'Confirm Action',
    hi: 'पुष्टि करें',
    bho: 'पुष्टि करीं',
    mai: 'पुष्टि करू',
    ne: 'पुष्टि गर्नुहोस्',
  });

  const defaultConfirm = pick5(language, {
    en: 'Confirm',
    hi: 'हाँ, आगे बढ़ें',
    bho: 'हाँ, ठीक बा',
    mai: 'हँ, ठीक अछि',
    ne: 'हो, निश्चित छ',
  });

  const defaultCancel = pick5(language, {
    en: 'Cancel',
    hi: 'रद्द करें',
    bho: 'रद्द करीं',
    mai: 'रद्द करू',
    ne: 'रद्द गर्नुहोस्',
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={() => {
        playTapSound();
        onCancel();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm rounded-2xl p-5 shadow-2xl space-y-4 ${
          darkSurface
            ? 'bg-[#0B152A] border border-sky-400/25 text-slate-100'
            : 'bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F]'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              destructive
                ? darkSurface
                  ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                  : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-900/60'
                : darkSurface
                ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                : 'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A]'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <h3
              className={`text-sm font-bold ${
                darkSurface ? 'text-white' : 'text-[#172B4D] dark:text-[#EFF4FB]'
              }`}
            >
              {title || defaultTitle}
            </h3>
            <p
              className={`text-xs leading-relaxed ${
                darkSurface ? 'text-slate-300' : 'text-[#667085] dark:text-[#94A3B8]'
              }`}
            >
              {message}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onCancel();
            }}
            className={`min-h-[40px] px-4 rounded-xl border text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0 ${
              darkSurface
                ? 'border-slate-700 bg-[#091224] text-slate-200 hover:bg-[#13223F]'
                : 'border-[#E4EAF2] dark:border-[#22314F] bg-[#F7F9FC] dark:bg-[#17243D] text-[#172B4D] dark:text-[#EFF4FB] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4D]'
            }`}
          >
            {cancelLabel || defaultCancel}
          </button>
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onConfirm();
            }}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-bold text-white transition cursor-pointer whitespace-nowrap shrink-0 ${
              destructive
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
            }`}
          >
            {confirmLabel || defaultConfirm}
          </button>
        </div>
      </div>
    </div>
  );
};
