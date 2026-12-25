import React from 'react';
import { Home, Grid3X3, Compass } from 'lucide-react';
import { Language } from '../types';
import { pick5 } from '../utils/i18nHelper';
import { playTapSound } from '../utils/audio';

interface NotFoundViewProps {
  language: Language;
  onNavigateHome: () => void;
  onNavigateTools: () => void;
  onSelectTool: (toolId: string) => void;
}

export const NotFoundView: React.FC<NotFoundViewProps> = ({
  language,
  onNavigateHome,
  onNavigateTools,
  onSelectTool,
}) => {
  const quickTools = [
    { id: 'doodh', label: 'Doodh Calculator' },
    { id: 'byaj', label: 'Byaj Calculator' },
    { id: 'gold-silver', label: 'Gold & Silver' },
    { id: 'price-weight', label: 'Price ↔ Weight' },
  ];

  return (
    <section
      aria-labelledby="not-found-heading"
      className="min-h-[62vh] flex flex-col items-center justify-center py-6 px-2"
    >
      <div className="neu-card rounded-3xl p-6 max-w-sm w-full text-center space-y-4">
        <div className="w-16 h-16 mx-auto rounded-2xl neu-inset-sm flex items-center justify-center text-[#2455C5] dark:text-[#7BA5FF]">
          <Compass className="w-8 h-8" aria-hidden="true" />
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-extrabold uppercase tracking-widest text-[#2455C5] dark:text-[#7BA5FF]">
            404
          </p>
          <h2
            id="not-found-heading"
            className="text-lg font-extrabold text-[#18243A] dark:text-[#EFF4FB]"
          >
            {pick5(language, {
              en: 'Page Not Found',
              ne: 'पृष्ठ फेला परेन',
              hi: 'पेज नहीं मिला',
              bho: 'पेज ना मिलल',
              mai: 'पृष्ठ नहि भेटल',
            })}
          </h2>
          <p className="text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
            {pick5(language, {
              en: 'The URL you requested does not exist on GAULE Calculator. Choose a calculator or return to the dashboard.',
              ne: 'तपाईंले खोज्नुभएको लिंक GAULE Calculator मा उपलब्ध छैन। होम वा टुल सूचीमा जानुहोस्।',
              hi: 'आपका अनुरोधित लिंक GAULE Calculator पर उपलब्ध नहीं है। होम या सभी टूल्स पर जाएं।',
              bho: 'रउआ खोजल लिंक GAULE Calculator पर नइखे। होम भा सभी टूल्स पर जाईं।',
              mai: 'अहाँक खोजल लिंक GAULE Calculator पर उपलब्ध नहि अछि। होम वा सभ टूल्स पर जाउ।',
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              playTapSound();
              onNavigateHome();
            }}
            className="neu-btn-blue min-h-[42px] px-4 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Home className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {pick5(language, {
                en: 'Go to Home',
                ne: 'होममा जानुहोस्',
                hi: 'होम पर जाएं',
                bho: 'होम पर जाईं',
                mai: 'होम पर जाउ',
              })}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              playTapSound();
              onNavigateTools();
            }}
            className="neu-btn min-h-[42px] px-4 rounded-xl text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Grid3X3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {pick5(language, {
                en: 'All Calculators',
                ne: 'सबै क्याल्कुलेटर',
                hi: 'सभी कैलकुलेटर',
                bho: 'सब कैलकुलेटर',
                mai: 'सभ कैलकुलेटर',
              })}
            </span>
          </button>
        </div>

        <div className="pt-2 border-t border-[#C5CFDD]/50 dark:border-white/10 space-y-2">
          <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
            Popular Calculators
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {quickTools.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  playTapSound();
                  onSelectTool(item.id);
                }}
                className="neu-btn py-2 px-2.5 rounded-xl text-[11px] font-bold text-[#18243A] dark:text-[#EFF4FB] truncate cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
