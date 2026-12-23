import React from 'react';
import { Home, LayoutGrid, Clock, Settings, BookOpen } from 'lucide-react';
import { Language } from '../types';
import { translations } from '../data/translations';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';

interface BottomNavProps {
  currentView: string;
  onNavigate: (view: string) => void;
  language: Language;
}

export const BottomNav: React.FC<BottomNavProps> = ({ currentView, onNavigate, language }) => {
  const t = translations[language];

  const handleNav = (view: string) => {
    playTapSound();
    onNavigate(view);
  };

  const isHome = currentView === 'home';
  const isTools = currentView === 'tools' || currentView.startsWith('tool_');
  const isNotebook =
    currentView === 'notebook' ||
    currentView === 'notebook_dudh' ||
    currentView === 'notebook_car';
  const isHistory = currentView === 'history';
  const isSettings = currentView === 'settings';

  const notebookLabel = pick5(language, {
    en: 'Khata',
    hi: 'नोटबुक',
    bho: 'नोटबुक',
    mai: 'नोटबुक',
    ne: 'खाता',
  });

  const navItems = [
    { id: 'home', label: t.home, icon: Home, active: isHome, isCenter: false },
    { id: 'tools', label: t.tools, icon: LayoutGrid, active: isTools, isCenter: false },
    { id: 'notebook', label: notebookLabel, icon: BookOpen, active: isNotebook, isCenter: true },
    { id: 'history', label: t.history, icon: Clock, active: isHistory, isCenter: false },
    { id: 'settings', label: t.settings, icon: Settings, active: isSettings, isCenter: false },
  ];

  return (
    <nav
      className="fixed bottom-0 inset-x-0 neu-bottom-nav z-40 max-w-lg mx-auto rounded-t-3xl pb-[env(safe-area-inset-bottom,0px)]"
      aria-label="Bottom Navigation"
    >
      <div className="flex items-end justify-around h-[64px] sm:h-[68px] px-1.5 sm:px-2 pb-1.5">
        {navItems.map((item) => {
          const Icon = item.icon;

          if (item.isCenter) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                aria-current={item.active ? 'page' : undefined}
                className="flex-1 min-w-0 flex flex-col items-center justify-end gap-0.5 sm:gap-1 pb-0.5 cursor-pointer relative -top-2.5 sm:-top-3"
              >
                <span
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center transition-transform ${
                    item.active ? 'neu-fab-center scale-105' : 'neu-fab-center'
                  }`}
                >
                  <Icon className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.2] text-white" />
                </span>
                <span
                  className={`text-[10px] sm:text-[11px] leading-tight truncate max-w-full px-0.5 ${
                    item.active
                      ? 'font-extrabold text-[#2455C5] dark:text-[#7BA5FF]'
                      : 'font-bold text-[#18243A] dark:text-[#CBD5E1]'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.id)}
              aria-current={item.active ? 'page' : undefined}
              className="flex-1 min-w-0 min-h-[48px] flex flex-col items-center justify-center gap-1 py-1 transition-all cursor-pointer"
            >
              <span
                className={`w-11 h-8 rounded-xl flex items-center justify-center transition-all ${
                  item.active
                    ? 'neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF]'
                    : 'text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-[#EFF4FB]'
                }`}
              >
                <Icon className={`w-[18px] h-[18px] ${item.active ? 'stroke-[2.3]' : 'stroke-[1.9]'}`} />
              </span>
              <span
                className={`text-[11px] leading-tight truncate max-w-full px-1 ${
                  item.active
                    ? 'font-extrabold text-[#2455C5] dark:text-[#7BA5FF]'
                    : 'font-semibold text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
