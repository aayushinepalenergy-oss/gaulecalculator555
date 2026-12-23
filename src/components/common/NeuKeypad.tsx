import React, { useState } from 'react';
import { Delete, RotateCcw, Calculator, ChevronDown, ChevronUp, History } from 'lucide-react';
import { Language } from '../../types';
import { playTapSound } from '../../utils/audio';
import { getStoredHistory } from '../../utils/storage';

interface NeuKeypadProps {
  language: Language;
  activeLabel?: string;
  activeValue: string;
  onChangeValue: (next: string) => void;
  onClear?: () => void;
  onReset?: () => void;
  onCalculate?: () => void;
  toolId?: string;
  defaultOpen?: boolean;
}

/**
 * Reusable Neumorphic Numeric Keypad + Clear / Reset / Calculate + Recent Tool History
 * Works seamlessly alongside direct input typing on every calculator screen.
 */
export const NeuKeypadDrawer: React.FC<NeuKeypadProps> = ({
  language,
  activeLabel,
  activeValue,
  onChangeValue,
  onClear,
  onReset,
  onCalculate,
  toolId,
  defaultOpen = false,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [showHistory, setShowHistory] = useState(false);

  const recentEntries = React.useMemo(() => {
    const all = getStoredHistory();
    return (toolId ? all.filter((h) => h.toolId === toolId) : all).slice(0, 4);
  }, [toolId, showHistory, isOpen]);

  const pressKey = (key: string) => {
    playTapSound();
    if (key === 'DEL') {
      const next = activeValue.length <= 1 ? '0' : activeValue.slice(0, -1);
      onChangeValue(next);
      return;
    }
    if (key === 'CLR') {
      if (onClear) {
        onClear();
      } else {
        onChangeValue('0');
      }
      return;
    }
    if (key === '.') {
      if (activeValue.includes('.')) return;
      onChangeValue((activeValue || '0') + '.');
      return;
    }
    if (key === '00') {
      if (activeValue === '0' || activeValue === '') {
        onChangeValue('0');
      } else {
        onChangeValue(activeValue + '00');
      }
      return;
    }
    if (activeValue === '0' || activeValue === '') {
      onChangeValue(key);
    } else {
      onChangeValue(activeValue + key);
    }
  };

  const keypadLabel =
    language === 'ne'
      ? 'न्यूमोर्फिक किप्याड'
      : language === 'hi'
      ? 'न्यूमोर्फिक कीपैड'
      : 'Numeric Keypad';

  const clearLabel = language === 'ne' ? 'सफा (Clear)' : language === 'hi' ? 'साफ (Clear)' : 'Clear';
  const resetLabel = language === 'ne' ? 'रिसेट (Reset)' : language === 'hi' ? 'रीसेट (Reset)' : 'Reset';
  const calcLabel = language === 'ne' ? 'हिसाब (Calculate)' : language === 'hi' ? 'गणना (Calculate)' : 'Calculate';

  return (
    <div className="neu-card rounded-2xl p-3.5 space-y-3 select-none">
      {/* Header / Toggle Row */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setIsOpen((p) => !p);
          }}
          className="flex items-center gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-xl neu-inset-sm flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF] shrink-0">
            <Calculator className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
              {keypadLabel}
            </div>
            <div className="text-[11px] text-[#68758A] dark:text-[#94A3B8] truncate tabular-nums">
              {activeLabel ? `${activeLabel}: ` : ''}
              <span className="font-bold text-[#2455C5] dark:text-[#7BA5FF]">{activeValue || '0'}</span>
            </div>
          </div>
          <div className="w-7 h-7 rounded-lg neu-btn flex items-center justify-center text-[#68758A] dark:text-[#94A3B8] shrink-0">
            {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            playTapSound();
            setShowHistory((h) => !h);
          }}
          className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0 ${
            showHistory ? 'neu-btn-blue' : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
          }`}
          title={language === 'ne' ? 'इतिहास' : 'History'}
        >
          <History className="w-3.5 h-3.5" />
          <span>{recentEntries.length > 0 ? recentEntries.length : ''}</span>
        </button>
      </div>

      {/* Quick Action Strip: Clear | Reset | Calculate */}
      <div className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => {
            playTapSound();
            if (onClear) onClear();
            else onChangeValue('0');
          }}
          className="neu-btn min-h-[40px] rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer"
        >
          {clearLabel}
        </button>
        <button
          type="button"
          onClick={() => {
            playTapSound();
            if (onReset) onReset();
          }}
          className="neu-btn min-h-[40px] rounded-xl text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] flex items-center justify-center gap-1 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
          <span>{resetLabel}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            playTapSound();
            if (onCalculate) onCalculate();
          }}
          className="neu-btn-blue min-h-[40px] rounded-xl text-xs font-bold cursor-pointer"
        >
          {calcLabel}
        </button>
      </div>

      {/* Expandable Soft Numeric Keypad */}
      {isOpen && (
        <div className="grid grid-cols-4 gap-2 pt-1">
          {['7', '8', '9', 'DEL', '4', '5', '6', 'CLR', '1', '2', '3', '00', '0', '.'].map((k) => {
            if (k === 'DEL') {
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => pressKey(k)}
                  className="neu-key min-h-[46px] rounded-xl flex items-center justify-center text-[#18243A] dark:text-[#EFF4FB] font-bold cursor-pointer"
                  aria-label="Backspace"
                >
                  <Delete className="w-4 h-4" />
                </button>
              );
            }
            if (k === 'CLR') {
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => pressKey(k)}
                  className="neu-key min-h-[46px] rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer"
                >
                  C
                </button>
              );
            }
            return (
              <button
                key={k}
                type="button"
                onClick={() => pressKey(k)}
                className="neu-key min-h-[46px] rounded-xl text-base font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums cursor-pointer"
              >
                {k}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              playTapSound();
              if (onCalculate) onCalculate();
            }}
            className="col-span-2 neu-btn-blue min-h-[46px] rounded-xl text-sm font-extrabold cursor-pointer"
          >
            = {calcLabel}
          </button>
        </div>
      )}

      {/* Calculation History Preview */}
      {showHistory && (
        <div className="neu-inset rounded-xl p-2.5 space-y-1.5">
          <div className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8] uppercase tracking-wider px-1">
            {language === 'ne' ? 'हालका हिसाबहरू (History)' : 'Recent Calculations'}
          </div>
          {recentEntries.length === 0 ? (
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] px-1 py-1">
              {language === 'ne' ? 'कुनै सेभ गरिएको हिसाब छैन।' : 'No saved entries for this calculator yet.'}
            </p>
          ) : (
            <div className="space-y-1.5">
              {recentEntries.map((item) => (
                <div
                  key={item.id}
                  className="neu-card-sm rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">{item.title}</p>
                    <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] truncate">{item.summary}</p>
                  </div>
                  <span className="text-[10px] font-semibold text-[#2455C5] dark:text-[#7BA5FF] shrink-0 tabular-nums">
                    {item.bsDate || item.date}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
