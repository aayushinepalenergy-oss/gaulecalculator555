import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  Star,
  Store,
  X,
  ArrowUpRight,
  ChevronRight,
  Milk,
  BadgePercent,
  Coins,
  Scale,
  Calculator,
} from 'lucide-react';
import { Language, Currency, CalculatorMeta, UserProfile, ToolCategory, ProtectedAppConfig } from '../types';
import { translations } from '../data/translations';
import { ALL_CALCULATORS, getToolName, getToolDesc, getCategoryName } from '../data/calculatorList';
import { CalculatorIcon } from '../components/CalculatorIcon';
import { playTapSound } from '../utils/audio';
import { pick5 } from '../utils/i18nHelper';
import { devanagariToRoman, toAsciiDigits, localizeNumberString } from '../utils/universalTranslator';
import { appConfigManager } from '../utils/appConfigManager';
import { DirectAdSlot } from '../components/ads/DirectAdSlot';

const SEARCH_LANGUAGES: Language[] = ['en', 'ne', 'hi', 'bho', 'mai'];

interface IndexedCalculator {
  tool: CalculatorMeta;
  namesText: string;
  descsText: string;
  categoriesText: string;
  romanText: string;
  allText: string;
  allNames: string[];
  allDescs: string[];
}

function normalizeSearchText(value: string): string {
  return toAsciiDigits(value).trim().toLowerCase();
}

interface HomeViewProps {
  language: Language;
  currency: Currency;
  user?: UserProfile | null;
  pinnedIds: string[];
  recentIds?: string[];
  onTogglePin: (id: string, e: React.MouseEvent) => void;
  onSelectTool: (toolId: string, initialMetal?: 'gold' | 'silver') => void;
  onNavigate: (view: string) => void;
  onSelectCategory?: (category: ToolCategory) => void;
  onOpenProfileModal?: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  language,
  pinnedIds,
  onTogglePin,
  onSelectTool,
  onNavigate,
}) => {
  const t = translations[language];
  const [searchQuery, setSearchQuery] = useState('');
  const [appConfig, setAppConfig] = useState<ProtectedAppConfig>(() => appConfigManager.getConfig());

  useEffect(() => {
    return appConfigManager.subscribe((cfg) => setAppConfig(cfg));
  }, []);

  const enabledCalculators = useMemo(() => {
    return ALL_CALCULATORS.filter(
      (tool) =>
        !appConfig.features.disabledToolIds.includes(tool.id) &&
        !appConfig.features.disabledCategories.includes(tool.category)
    );
  }, [appConfig]);

  // Filter pinned tools (only currently enabled)
  const pinnedTools = enabledCalculators.filter((tool) => pinnedIds.includes(tool.id));

  const normalizedQuery = normalizeSearchText(searchQuery);
  const hasSearchQuery = normalizedQuery.length > 0;

  // Build multilingual search index lazily only when user types a query (speeds up initial Home screen launch)
  const searchIndex = useMemo<IndexedCalculator[]>(() => {
    if (!hasSearchQuery) return [];
    return enabledCalculators.map((tool) => {
      const allNames = Array.from(
        new Set([
          tool.id,
          tool.nameEn,
          tool.nameNe,
          ...SEARCH_LANGUAGES.map((lang) => getToolName(tool, lang)),
        ])
      ).map(normalizeSearchText);

      const allDescs = Array.from(
        new Set([
          tool.descEn,
          tool.descNe,
          ...SEARCH_LANGUAGES.map((lang) => getToolDesc(tool, lang)),
        ])
      ).map(normalizeSearchText);

      const allCategories = Array.from(
        new Set([
          tool.category,
          tool.categoryNameEn,
          tool.categoryNameNe,
          ...SEARCH_LANGUAGES.map((lang) => getCategoryName(tool, lang)),
        ])
      ).map(normalizeSearchText);

      const romanText = normalizeSearchText(
        [...allNames, ...allDescs, ...allCategories]
          .filter((s) => /[\u0900-\u097F]/.test(s))
          .map((s) => devanagariToRoman(s))
          .join(' ')
      );

      const namesText = allNames.join(' ');
      const descsText = allDescs.join(' ');
      const categoriesText = allCategories.join(' ');
      const allText = `${namesText} ${descsText} ${categoriesText} ${romanText}`;

      return {
        tool,
        namesText,
        descsText,
        categoriesText,
        romanText,
        allText,
        allNames,
        allDescs,
      };
    });
  }, [enabledCalculators, hasSearchQuery]);

  // Multi-language search filter by name, description, or category across all supported languages
  const filteredTools = useMemo(() => {
    if (!normalizedQuery) return [];
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];

    const scored: Array<{ tool: CalculatorMeta; score: number; index: number }> = [];

    searchIndex.forEach((entry, index) => {
      const matchesAllTokens = tokens.every((token) => entry.allText.includes(token));
      if (!matchesAllTokens) return;

      let score = 4;
      if (entry.allNames.some((n) => n.startsWith(normalizedQuery))) {
        score = 0;
      } else if (entry.allNames.some((n) => n.includes(normalizedQuery))) {
        score = 1;
      } else if (tokens.every((token) => entry.namesText.includes(token))) {
        score = 2;
      } else if (entry.allDescs.some((d) => d.includes(normalizedQuery))) {
        score = 3;
      }

      scored.push({ tool: entry.tool, score, index });
    });

    scored.sort((a, b) => a.score - b.score || a.index - b.index);
    return scored.map((item) => item.tool);
  }, [normalizedQuery, searchIndex]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && searchQuery) {
      setSearchQuery('');
      return;
    }
    if (e.key === 'Enter' && filteredTools.length > 0) {
      playTapSound();
      onSelectTool(filteredTools[0].id);
    }
  };

  const dailyEssentials = [
    {
      id: 'doodh',
      title: pick5(language, {
        en: 'Milk Ledger',
        ne: 'दुध हिसाब',
        hi: 'दूध कैलकुलेटर',
        bho: 'दूध कैलकुलेटर',
        mai: 'दूध कैलकुलेटर',
      }),
      sub: pick5(language, {
        en: 'Daily liter & rate bill',
        ne: 'दैनिक लिटर र बिल',
        hi: 'रोज़ का लीटर व बिल',
        bho: 'रोज के लीटर आ बिल',
        mai: 'दैनिक लीटर आ बिल',
      }),
      icon: Milk,
    },
    {
      id: 'byaj',
      title: pick5(language, {
        en: 'Byaj Calculator',
        ne: 'गाउँले ब्याज',
        hi: 'गाँव ब्याज',
        bho: 'गाँव ब्याज',
        mai: 'गामक ब्याज',
      }),
      sub: pick5(language, {
        en: 'Monthly & daily interest',
        ne: 'मासिक सैकडा ब्याज',
        hi: 'मासिक सैकड़ा ब्याज',
        bho: 'मासिक सैकड़ा ब्याज',
        mai: 'मासिक सैकड़ा ब्याज',
      }),
      icon: BadgePercent,
    },
    {
      id: 'calculator',
      title: pick5(language, {
        en: 'Smart Calculator',
        ne: 'साधारण क्याल्कुलेटर',
        hi: 'स्मार्ट कैलकुलेटर',
        bho: 'स्मार्ट कैलकुलेटर',
        mai: 'स्मार्ट कैलकुलेटर',
      }),
      sub: pick5(language, {
        en: 'Keypad & history tape',
        ne: 'छिटो हिसाब र इतिहास',
        hi: 'कीपैड व हिसाब टेप',
        bho: 'कीपैड आ हिसाब टेप',
        mai: 'कीपैड आ हिसाब टेप',
      }),
      icon: Calculator,
    },
    {
      id: 'gold-silver',
      title: pick5(language, {
        en: 'Gold & Silver',
        ne: 'सुन र चाँदी',
        hi: 'सोना-चाँदी भाव',
        bho: 'सोना-चाँदी दाम',
        mai: 'सोना-चान्ही भाव',
      }),
      sub: pick5(language, {
        en: 'Tola, Aana, Laal, Gram',
        ne: 'तोला, आना, लाल, ग्राम',
        hi: 'तोला, आना, लाल, ग्राम',
        bho: 'तोला, आना, लाल, ग्राम',
        mai: 'तोला, आना, लाल, ग्राम',
      }),
      icon: Coins,
    },
  ].filter((item) => enabledCalculators.some((c) => c.id === item.id));

  return (
    <div className="space-y-4 pb-2 select-none">
      {/* Multilingual Calculator Search Bar (Neumorphic Inset Well) */}
      <div className="relative">
        <Search
          className="w-4 h-4 text-[#68758A] dark:text-[#94A3B8] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="text"
          inputMode="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          placeholder={t.searchPlaceholder}
          aria-label={t.searchPlaceholder}
          className="w-full min-h-[48px] neu-inset rounded-2xl py-3 pl-11 pr-11 text-xs font-semibold text-[#18243A] dark:text-[#EFF4FB] placeholder-[#68758A] dark:placeholder-[#94A3B8] focus:ring-2 focus:ring-[#2455C5]/25 outline-none transition-all"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              playTapSound();
              setSearchQuery('');
            }}
            aria-label={pick5(language, {
              en: 'Clear search',
              ne: 'खोज सफा गर्नुहोस्',
              hi: 'खोज साफ़ करें',
              bho: 'खोज साफ करीं',
              mai: 'खोज साफ करू',
            })}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-xl neu-btn flex items-center justify-center text-[#68758A] dark:text-[#94A3B8] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {normalizedQuery ? (
        <div className="neu-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#C5CFDD]/60 dark:border-white/10">
            <h2 className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] tabular-nums">
              {pick5(language, {
                en: 'Search Results',
                ne: 'खोजिएका क्याल्कुलेटरहरू',
                hi: 'खोजे गए कैलकुलेटर',
                bho: 'खोजल गइल कैलकुलेटर',
                mai: 'खोजल गेल कैलकुलेटर',
              })}{' '}
              <span className="text-[#2455C5] dark:text-[#7BA5FF]">
                ({localizeNumberString(filteredTools.length, language)})
              </span>
            </h2>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setSearchQuery('');
              }}
              className="text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] hover:underline cursor-pointer"
            >
              {pick5(language, {
                en: 'Clear',
                ne: 'हटाउनुहोस्',
                hi: 'साफ़ करें',
                bho: 'हटाईं',
                mai: 'मेटाउ',
              })}
            </button>
          </div>

          {filteredTools.length === 0 ? (
            <div className="text-center py-6 space-y-3">
              <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                {pick5(language, {
                  en: 'No calculators found. Try another name.',
                  ne: 'कुनै क्याल्कुलेटर भेटिएन। अर्को नाम लेख्नुहोस्।',
                  hi: 'कोई कैलकुलेटर नहीं मिला। दूसरा नाम डालें।',
                  bho: 'कवनो कैलकुलेटर ना मिलल। दोसर नाम डालीं।',
                  mai: 'कोनो कैलकुलेटर नहि भेटल। दोसर नाम लिखू।',
                })}
              </p>
              <div className="flex items-center justify-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    onNavigate('tools');
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl neu-btn text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] cursor-pointer"
                >
                  <span>{t.allTools}</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredTools.map((calc) => (
                <div
                  key={calc.id}
                  onClick={() => {
                    playTapSound();
                    onSelectTool(calc.id);
                  }}
                  className="neu-pressable flex items-start gap-3 p-3 rounded-xl cursor-pointer group"
                >
                  <CalculatorIcon
                    iconType={calc.iconType}
                    isPinned={pinnedIds.includes(calc.id)}
                    size="sm"
                    onTogglePin={(e) => onTogglePin(calc.id, e)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] group-hover:text-[#2455C5] dark:group-hover:text-[#7BA5FF] truncate">
                        {getToolName(calc, language)}
                      </p>
                      <span className="shrink-0 text-[10px] font-semibold text-[#68758A] dark:text-[#94A3B8]">
                        {getCategoryName(calc, language)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug line-clamp-2 mt-0.5">
                      {getToolDesc(calc, language)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Important Calculators (Daily Essentials 2x2 Grid) */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                {pick5(language, {
                  en: 'Important Calculators',
                  ne: 'मुख्य क्याल्कुलेटरहरू',
                  hi: 'मुख्य कैलकुलेटर',
                  bho: 'मुख्य कैलकुलेटर',
                  mai: 'मुख्य कैलकुलेटर',
                })}
              </h2>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onSelectTool('price-weight');
                }}
                className="neu-btn px-2.5 py-1 rounded-xl text-[11px] font-bold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Scale className="w-3 h-3 shrink-0" />
                <span>
                  {pick5(language, {
                    en: 'Price ↔ Weight',
                    ne: 'दाम ↔ तौल',
                    hi: 'दाम ↔ तौल',
                    bho: 'दाम ↔ तौल',
                    mai: 'दाम ↔ तौल',
                  })}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              {dailyEssentials.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      onSelectTool(item.id);
                    }}
                    className="neu-pressable flex items-start gap-2 sm:gap-2.5 p-2.5 sm:p-3.5 rounded-2xl text-left cursor-pointer min-w-0"
                  >
                    <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] sm:text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] truncate">
                        {item.title}
                      </p>
                      <p className="text-[10px] sm:text-[11px] text-[#68758A] dark:text-[#94A3B8] leading-snug line-clamp-1 mt-0.5">
                        {item.sub}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Favorite / Pinned Calculators */}
          <section className="neu-card rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
                {t.pinnedFavorites}
              </h2>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onNavigate('tools');
                }}
                className="text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] hover:underline flex items-center gap-0.5 cursor-pointer shrink-0"
              >
                <span>{t.allTools}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {pinnedTools.length === 0 &&
            (!pinnedIds.includes('hamro_pasal') || appConfig.features.disableHamroPasal) ? (
              <div className="py-4 text-center neu-inset-sm rounded-xl px-3">
                <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
                  {pick5(language, {
                    en: 'Star any calculator in All Tools to pin it here for quick access.',
                    ne: 'छिटो प्रयोगका लागि सबै टुलबाट मनपर्ने क्याल्कुलेटरमा तारा (★) थिच्नुहोस्।',
                    hi: 'तुरंत उपयोग के लिए किसी भी कैलकुलेटर पर स्टार (★) दबाएं।',
                    bho: 'जल्दी खोले खातिर कवनो कैलकुलेटर पर स्टार (★) दबाईं।',
                    mai: 'तुरत उपयोगक लेल कोनो कैलकुलेटर पर स्टार (★) दबाउ।',
                  })}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5 pt-0.5">
                {pinnedIds.includes('hamro_pasal') && !appConfig.features.disableHamroPasal && (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      playTapSound();
                      onNavigate('hamro_pasal');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        playTapSound();
                        onNavigate('hamro_pasal');
                      }
                    }}
                    className="flex flex-col items-center text-center group cursor-pointer"
                  >
                    <div className="relative">
                      <div className="w-12 h-12 rounded-2xl neu-card-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center transition-transform active:scale-95">
                        <Store className="w-6 h-6 stroke-[1.9]" />
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePin('hamro_pasal', e);
                        }}
                        aria-label="Unpin Hamro Pasal"
                        className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-amber-500 text-white shadow-sm flex items-center justify-center cursor-pointer"
                      >
                        <Star className="w-3 h-3 fill-current" />
                      </button>
                    </div>
                    <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] mt-1.5 leading-tight line-clamp-2">
                      {pick5(language, {
                        en: 'Hamro Pasal',
                        hi: 'हमारी दुकान',
                        bho: 'हमर दुकान',
                        mai: 'हमर दोकान',
                        ne: 'हाम्रो पसल',
                      })}
                    </span>
                  </div>
                )}

                {pinnedTools.map((tool) => (
                  <div
                    key={tool.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      playTapSound();
                      onSelectTool(tool.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        playTapSound();
                        onSelectTool(tool.id);
                      }
                    }}
                    className="flex flex-col items-center text-center cursor-pointer group"
                  >
                    <CalculatorIcon
                      iconType={tool.iconType}
                      isPinned={true}
                      size="md"
                      onTogglePin={(e) => onTogglePin(tool.id, e)}
                    />
                    <span className="text-[11px] font-semibold text-[#18243A] dark:text-[#EFF4FB] mt-1.5 leading-tight line-clamp-2 group-hover:text-[#2455C5] dark:group-hover:text-[#7BA5FF]">
                      {getToolName(tool, language)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Direct Sponsored Advertisement Slot (renders null when no active campaign) */}
          <DirectAdSlot placement="home" />
        </>
      )}
    </div>
  );
};
