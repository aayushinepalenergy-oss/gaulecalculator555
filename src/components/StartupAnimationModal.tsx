import React, { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';
import { playStartupFanfare, playTapSound } from '../utils/audio';
import { Calculator, X, RotateCw, Check } from 'lucide-react';
import { Language } from '../types';

interface StartupAnimationModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
}

export const StartupAnimationModal: React.FC<StartupAnimationModalProps> = ({
  isOpen,
  onClose,
  language,
}) => {
  const [animStage, setAnimStage] = useState(0);

  const triggerCelebration = () => {
    setAnimStage(0);
    playStartupFanfare();

    setTimeout(() => setAnimStage(1), 100);
    setTimeout(() => setAnimStage(2), 600);
    setTimeout(() => {
      setAnimStage(3);
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
        colors: ['#155EEF', '#12316B', '#FDE68A', '#93C5FD', '#FFFFFF'],
      });
    }, 1100);
  };

  useEffect(() => {
    if (isOpen) {
      triggerCelebration();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="relative w-full max-w-sm bg-[#0F1B33] rounded-2xl p-6 text-center text-white shadow-2xl border border-[#1E325C] overflow-hidden">
        <button
          onClick={() => {
            playTapSound();
            onClose();
          }}
          className="absolute top-4 right-4 p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition cursor-pointer"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Calculator Emblem */}
        <div className="py-7 flex items-center justify-center">
          <div
            className={`w-36 h-36 rounded-2xl bg-[#12316B] p-2.5 shadow-xl border border-[#3B82F6]/60 transform transition-all duration-700 ${
              animStage === 0
                ? 'scale-0 rotate-[-30deg] opacity-0'
                : animStage === 1
                ? 'scale-105 rotate-[8deg] opacity-90'
                : animStage === 2
                ? 'scale-95 rotate-[-4deg] opacity-100'
                : 'scale-100 rotate-0 opacity-100'
            }`}
          >
            {/* LCD Screen */}
            <div className="w-full h-10 rounded-lg bg-[#0B1220] border border-[#1E325C] flex items-center justify-between px-2 mb-2 text-[#93C5FD] font-mono text-xs font-bold tabular-nums">
              <span className="text-[10px] text-[#CBD8F5]">GAULE</span>
              <span>रु 1,15,000</span>
            </div>

            {/* Keypad Grid */}
            <div className="grid grid-cols-4 gap-1.5 text-center text-white text-[11px] font-bold tabular-nums">
              <span className="p-1 rounded bg-white/15">7</span>
              <span className="p-1 rounded bg-white/15">8</span>
              <span className="p-1 rounded bg-white/15">9</span>
              <span className="p-1 rounded bg-[#155EEF]">÷</span>
              <span className="p-1 rounded bg-white/15">4</span>
              <span className="p-1 rounded bg-white/15">5</span>
              <span className="p-1 rounded bg-white/15">6</span>
              <span className="p-1 rounded bg-[#155EEF]">×</span>
              <span className="p-1 rounded bg-white/15">1</span>
              <span className="p-1 rounded bg-white/15">2</span>
              <span className="p-1 rounded bg-white/15">3</span>
              <span className="p-1 rounded bg-[#FDE68A] text-[#12316B] row-span-2 flex items-center justify-center font-extrabold text-sm">
                =
              </span>
              <span className="col-span-2 p-1 rounded bg-white/20">0</span>
              <span className="p-1 rounded bg-white/15">.</span>
            </div>
          </div>
        </div>

        {/* Title & Badge */}
        <div className="space-y-1.5 mb-6">
          <div className="inline-flex items-center gap-1.5 bg-white/15 text-[#93C5FD] border border-white/20 text-[10px] font-bold px-3 py-1 rounded-md uppercase tracking-wider">
            <Calculator className="w-3.5 h-3.5" />
            <span>Offline Utility Hub</span>
          </div>
          <h2 className="text-2xl font-black tracking-wide text-white">
            GHAULE CALCULATOR
          </h2>
          <p className="text-xs text-[#CBD8F5]">
            {language === 'ne'
              ? 'नेपालको पहिलो १००% अफलाइन स्मार्ट क्याल्कुलेटर हब'
              : language === 'hi'
              ? '१००% ऑफलाइन स्मार्ट कैलकुलेटर हब'
              : 'Nepal’s #1 All-in-One Offline Smart Calculator Hub'}
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => {
              playTapSound();
              triggerCelebration();
            }}
            className="flex-1 flex items-center justify-center gap-2 bg-[#155EEF] hover:bg-[#1249C4] active:scale-95 text-white py-2.5 px-4 min-h-[42px] rounded-xl text-xs font-bold transition cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>{language === 'ne' ? 'पुन: एनिमेसन' : language === 'hi' ? 'पुन: एनिमेशन' : 'Replay Intro'}</span>
          </button>
          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="flex items-center justify-center gap-1.5 bg-white/10 hover:bg-white/20 active:scale-95 text-white py-2.5 px-4 min-h-[42px] rounded-xl text-xs font-bold transition cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{language === 'ne' ? 'सुरु गरौं' : language === 'hi' ? 'शुरू करें' : 'Continue'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
