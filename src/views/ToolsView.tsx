import React, { useState, useEffect, useMemo } from 'react';
import { Search, X, Store, ChevronRight } from 'lucide-react';
import { Language, Currency, ToolCategory, ProtectedAppConfig } from '../types';
import { translations } from '../data/translations';
import { ALL_CALCULATORS, getToolName, getToolDesc } from '../data/calculatorList';
import { CalculatorIcon } from '../components/CalculatorIcon';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { localizeNumberString, devanagariToRoman, toAsciiDigits } from '../utils/universalTranslator';
import { appConfigManager } from '../utils/appConfigManager';
import { DirectAdSlot } from '../components/ads/DirectAdSlot';

interface ToolsViewProps {
  language: Language;
  currency: Currency;
  pinnedIds: string[];
  initialCategory?: ToolCategory;
  initialSearchQuery?: string;
  onTogglePin: (id: string, e: React.MouseEvent) => void;
  onSelectTool: (toolId: string) => void;
  onOpenHamroPasal?: () => void;
}

const KHATA_MOVED_TOOL_IDS = new Set<string>(['car-booking']);

export const ToolsView: React.FC<ToolsViewProps> = ({
  language,
  pinnedIds,
  initialCategory = 'all',
  initialSearchQuery = '',
  onTogglePin,
  onSelectTool,
  onOpenHamroPasal,
}) => {
  const t = translations[language];
  const [activeCategory, setActiveCategory] = useState<ToolCategory>(initialCategory);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [appConfig, setAppConfig] = useState<ProtectedAppConfig>(() => appConfigManager.getConfig());

  useEffect(() => {
    setActiveCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    if (initialSearchQuery) {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  useEffect(() => {
    return appConfigManager.subscribe((cfg) => setAppConfig(cfg));
  }, []);

  const enabledCalculators = useMemo(() => {
    return ALL_CALCULATORS.filter(
      (tool) =>
        !KHATA_MOVED_TOOL_IDS.has(tool.id) &&
        !appConfig.features.disabledToolIds.includes(tool.id) &&
        !appConfig.features.disabledCategories.includes(tool.category)
    );
  }, [appConfig]);

  const milkCount = enabledCalculators.filter((c) => c.category === 'milk').length;
  const shopCount = enabledCalculators.filter((c) => c.category === 'shop').length;
  const financeCount = enabledCalculators.filter((c) => c.category === 'finance').length;
  const constructionCount = enabledCalculators.filter((c) => c.category === 'construction').length;
  const datesCount = enabledCalculators.filter((c) => c.category === 'dates').length;
  const utilitiesCount = enabledCalculators.filter((c) => c.category === 'utilities').length;

  const allCategories: Array<{
    id: ToolCategory;
    label: string;
    count: number;
  }> = [
    {
      id: 'all',
      label: pick5(language, {
        en: 'All Tools',
        ne: 'सबै टुल',
        hi: 'सभी टूल्स',
        bho: 'सब टूल्स',
        mai: 'सभ टूल्स',
      }),
      count: enabledCalculators.length,
    },
    {
      id: 'milk',
      label: pick5(language, {
        en: 'Milk Ledger',
        ne: 'दूध हिसाब',
        hi: 'दूध हिसाब',
        bho: 'दूध के हिसाब',
        mai: 'दूध केर हिसाब',
      }),
      count: milkCount,
    },
    {
      id: 'shop',
      label: pick5(language, {
        en: 'Shop & Trade',
        ne: 'दुकान हिसाब',
        hi: 'दुकान हिसाब',
        bho: 'दुकान के हिसाब',
        mai: 'दोकान केर हिसाब',
      }),
      count: shopCount,
    },
    {
      id: 'finance',
      label: pick5(language, {
        en: 'Finance',
        ne: 'आर्थिक र गाउँले',
        hi: 'फाइनेंस व ग्रामीण',
        bho: 'फाइनेंस आ गाँव',
        mai: 'फाइनेंस आ गाम',
      }),
      count: financeCount,
    },
    {
      id: 'construction',
      label: pick5(language, {
        en: 'Construction & Land',
        ne: 'निर्माण र जग्गा',
        hi: 'निर्माण व जमीन',
        bho: 'निर्माण आ जमीन',
        mai: 'निर्माण आ जमीन',
      }),
      count: constructionCount,
    },
    {
      id: 'dates',
      label: pick5(language, {
        en: 'Dates & Patro',
        ne: 'मिति र पात्रो',
        hi: 'तारीख व पंचांग',
        bho: 'तारीख आ पंचांग',
        mai: 'तारीख आ पंचांग',
      }),
      count: datesCount,
    },
    {
      id: 'utilities',
      label: pick5(language, {
        en: 'Scanner & QR',
        ne: 'स्क्यानर र QR',
        hi: 'स्कैनर व QR',
        bho: 'स्कैनर आ QR',
        mai: 'स्कैनर आ QR',
      }),
      count: utilitiesCount,
    },
  ];
  const categories = allCategories.filter(
    (cat) => cat.id === 'all' || !appConfig.features.disabledCategories.includes(cat.id)
  );

  const q = toAsciiDigits(searchQuery).trim().toLowerCase();
  const filteredTools = enabledCalculators.filter((tool) => {
    const matchesCategory = activeCategory === 'all' || tool.category === activeCategory;
    if (!matchesCategory) return false;
    if (!q) return true;

    const hay = [
      tool.id,
      tool.nameEn,
      tool.nameNe,
      tool.descEn,
      tool.descNe,
      getToolName(tool, language),
      getToolDesc(tool, language),
      devanagariToRoman(tool.nameNe),
      devanagariToRoman(tool.descNe),
    ]
      .join(' ')
      .toLowerCase();
    return toAsciiDigits(hay).includes(q);
  });

  return (
    <div className="space-y-4 pb-2 select-none">
      {/* Neumorphic Search Input */}
      <div className="relative">
        <Search className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          inputMode="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t.searchToolsPlaceholder}
          data-no-translate="true"
          className="w-full min-h-[48px] neu-inset rounded-2xl py-3 pl-11 pr-11 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] placeholder-[#68758A] dark:placeholder-[#94A3B8] focus:ring-2 focus:ring-[#2455C5]/25 outline-none transition-all"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Category Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto py-1 px-0.5 scrollbar-none">
        {categories.map((cat) => {
          const isSel = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                playTapSound();
                setActiveCategory(cat.id);
              }}
              className={`min-h-[38px] flex items-center gap-1.5 py-2 px-3.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
                isSel
                  ? 'neu-btn-blue text-white'
                  : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              <span>{cat.label}</span>
              <span
                className={`text-[10px] tabular-nums font-extrabold ${
                  isSel ? 'text-white/85' : 'text-[#68758A] dark:text-[#94A3B8]'
                }`}
              >
                {localizeNumberString(cat.count, language)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Business Suites Quick Access (when viewing All and no search query) */}
      {activeCategory === 'all' &&
        !q &&
        !appConfig.features.disableHamroPasal &&
        onOpenHamroPasal && (
        <div className="grid grid-cols-1 gap-2.5 sm:gap-3">
          {!appConfig.features.disableHamroPasal && onOpenHamroPasal && (
            <button
              type="button"
              onClick={() => {
                playTapSound();
                onOpenHamroPasal();
              }}
              className="neu-pressable flex items-center justify-between gap-2 p-3.5 rounded-2xl text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center shrink-0">
                  <Store className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                    {pick5(language, {
                      en: 'Hamro Pasal',
                      hi: 'हमारी दुकान',
                      bho: 'हमर दुकान',
                      mai: 'हमर दोकान',
                      ne: 'हाम्रो पसल',
                    })}
                  </p>
                  <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] truncate">
                    {pick5(language, {
                      en: 'POS & Khata',
                      ne: 'पसल र उधारो',
                      hi: 'दुकान खाता',
                      bho: 'दुकान खाता',
                      mai: 'दोकान खाता',
                    })}
                  </p>
                </div>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-[#68758A] shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* Sub-header */}
      <div className="flex items-center justify-between px-1">
        <h2 className="text-[11px] font-extrabold text-[#68758A] dark:text-[#94A3B8] tracking-wider uppercase">
          {t.allAvailableTools}
        </h2>
        <span className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8] tabular-nums">
          {localizeNumberString(filteredTools.length, language)} {t.calculatorsCount}
        </span>
      </div>

      {/* Responsive Calculator Grid */}
      {filteredTools.length === 0 ? (
        <div className="neu-card rounded-2xl p-8 text-center space-y-3">
          <p className="text-xs font-semibold text-[#68758A] dark:text-[#94A3B8]">
            {pick5(language, {
              en: 'No calculators match your search.',
              ne: 'तपाईंको खोज अनुसार कुनै क्याल्कुलेटर भेटिएन।',
              hi: 'आपकी खोज के अनुसार कोई कैलकुलेटर नहीं मिला।',
              bho: 'राउर खोज से कवनो कैलकुलेटर ना मिलल।',
              mai: 'अहाँक खोज अनुसार कोनो कैलकुलेटर नहि भेटल।',
            })}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setActiveCategory('all');
            }}
            className="neu-btn-blue px-4 py-2 rounded-xl text-xs font-bold cursor-pointer"
          >
            {pick5(language, {
              en: 'Show all calculators',
              ne: 'सबै क्याल्कुलेटर देखाउनुहोस्',
              hi: 'सभी कैलकुलेटर दिखाएं',
              bho: 'सब कैलकुलेटर देखाईं',
              mai: 'सभ कैलकुलेटर देखाउ',
            })}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          {filteredTools.map((calc) => {
            const isPinned = pinnedIds.includes(calc.id);
            return (
              <div
                key={calc.id}
                onClick={() => {
                  playTapSound();
                  onSelectTool(calc.id);
                }}
                className="neu-pressable flex flex-col items-start p-3 sm:p-3.5 rounded-2xl cursor-pointer group min-w-0"
              >
                <CalculatorIcon
                  iconType={calc.iconType}
                  isPinned={isPinned}
                  size="sm"
                  onTogglePin={(e) => onTogglePin(calc.id, e)}
                />
                <span className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] mt-2.5 leading-snug group-hover:text-[#2455C5] dark:group-hover:text-[#7BA5FF] line-clamp-1 w-full">
                  {getToolName(calc, language)}
                </span>
                <span className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug line-clamp-2 mt-0.5 w-full">
                  {getToolDesc(calc, language)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Direct Sponsored Advertisement Slot (renders null when no active campaign) */}
      <DirectAdSlot placement="tools" />
    </div>
  );
};
