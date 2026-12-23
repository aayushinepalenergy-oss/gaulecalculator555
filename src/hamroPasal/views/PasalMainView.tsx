/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * HAMRO PASAL (हाम्रो पसल) — Master Application Shell
 * Completely separate shop management module inside Ghaule Calculator APK.
 * 
 * Tabs:
 * 1. 🍽️ अर्डर (Fast Restaurant / Retail POS)
 * 2. 📖 ग्राहक खाता (Customer Search & Permanent Ledger)
 * 3. 📊 ड्यासबोर्ड (Real-time Analytics & Sales)
 * 4. 📦 मेनु / सामान (Menu & Inventory)
 * 5. 💰 खर्च / नाफा (Expenses & Profit)
 * 6. ⚙️ पसल सेटिङ (Shop Settings & Test Suite)
 */

import React, { useState, useEffect } from 'react';
import { ArrowLeft, BookOpen, ShoppingBag, Users, Package, Wallet, BarChart3, Globe } from 'lucide-react';
import { CustomerRecord, ShopProfile } from '../types';
import { Language } from '../../types';
import { pasalStorage } from '../storage/pasalStorage';
import { pasalFirestoreSync } from '../storage/pasalFirestoreSync';
import { PasalSetupView } from './PasalSetupView';
import { UdharKhataView } from './UdharKhataView';
import { RestaurantOrderView } from './RestaurantOrderView';
import { CustomerKhataView } from './CustomerKhataView';
import { ProductInventoryView } from './ProductInventoryView';
import { ExpenseTrackerView } from './ExpenseTrackerView';
import { PasalDashboardView } from './PasalDashboardView';
import { playTapSound } from '../../utils/audio';
import { pick5 } from '../../utils/i18nHelper';
import { SUPPORTED_LANGUAGES, translateUserData } from '../../utils/universalTranslator';

type PasalTab = 'udhar_khata' | 'order' | 'customers' | 'inventory' | 'expenses' | 'dashboard';

interface PasalMainViewProps {
  language?: Language;
  onLanguageChange?: (lang: Language) => void;
  onReturnToCalculator: () => void;
}

export const PasalMainView: React.FC<PasalMainViewProps> = ({
  language = 'ne',
  onLanguageChange,
  onReturnToCalculator,
}) => {
  const [activeShop, setActiveShop] = useState<ShopProfile | null>(pasalStorage.getActiveShop());
  const [isEditingShop, setIsEditingShop] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<PasalTab>('udhar_khata');
  const [preSelectedCustomer, setPreSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [preSelectedCustomerId, setPreSelectedCustomerId] = useState<string | null>(null);

  const p = (en: string, hi: string, bho: string, mai: string, ne: string, ctx = 'PasalMainView') =>
    pick5(language, { en, hi, bho, mai, ne }, ctx);

  useEffect(() => {
    const unsub = pasalStorage.subscribe(() => {
      setActiveShop(pasalStorage.getActiveShop());
    });
    return unsub;
  }, []);

  // Live Cloud sync when shop is active
  useEffect(() => {
    if (activeShop) {
      pasalFirestoreSync.startLiveShopSync(activeShop.id, () => {
        setActiveShop(pasalStorage.getActiveShop());
      });
    }
    return () => {
      pasalFirestoreSync.stopLiveShopSync();
    };
  }, [activeShop?.id]);

  // If no shop exists yet, show setup view first
  if (!activeShop || isEditingShop) {
    return (
      <PasalSetupView
        language={language}
        existingShop={activeShop}
        onSetupComplete={(shop) => {
          setActiveShop(shop);
          setIsEditingShop(false);
        }}
        onCancel={activeShop ? () => setIsEditingShop(false) : undefined}
      />
    );
  }

  return (
    <div className="min-h-[100dvh] bg-[#F7F9FC] dark:bg-[#0B1220] flex justify-center items-start text-[#172B4D] dark:text-[#EFF4FB] font-sans antialiased">
      {/* App Shell Container */}
      <div className="w-full max-w-2xl min-h-[100dvh] bg-[#F7F9FC] dark:bg-[#0B1220] flex flex-col relative overflow-x-clip">
        {/* HAMRO PASAL DEDICATED HEADER */}
        <header className="sticky top-0 w-full bg-[#12316B] dark:bg-[#0F1B33] text-white border-b border-[#0E2654] dark:border-[#1E325C] z-30 select-none pt-[env(safe-area-inset-top,0px)]">
          <div className="flex items-center justify-between px-3 sm:px-3.5 py-2.5 gap-2">
            {/* Left: Return to Calculator Button + Shop Brand */}
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button
                onClick={() => {
                  playTapSound();
                  onReturnToCalculator();
                }}
                className="min-h-[36px] sm:min-h-[38px] px-2.5 py-1.5 text-white hover:bg-white/10 active:scale-95 rounded-xl transition flex items-center gap-1.5 bg-white/10 border border-white/15 text-xs font-bold cursor-pointer shrink-0"
                title={p('Return to Calculator', 'कैलकुलेटर पर वापस जाएं', 'कैलकुलेटर पर वापस जाईं', 'कैलकुलेटर पर वापस जाउ', 'क्याल्कुलेटरमा फर्कनुहोस्')}
              >
                <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
                <span className="hidden sm:inline">{p('Calculator', 'कैलकुलेटर', 'कैलकुलेटर', 'कैलकुलेटर', 'क्याल्कुलेटर')}</span>
              </button>

              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-base flex-shrink-0">
                  📕
                </div>
                <div className="min-w-0">
                  <h1 className="text-xs sm:text-sm font-black text-white leading-tight truncate">
                    {translateUserData(activeShop.name, language)}
                  </h1>
                  <p className="text-[10px] sm:text-[11px] text-[#CBD8F5] font-medium leading-none truncate mt-0.5">
                    {p('My Shop • Udhar Khata', 'हमारा दुकान • उधार खाता', 'हमर दोकान • उधार खाता', 'हमर दोकान • उधार खाता', 'हाम्रो पसल • उधार खाता')}
                  </p>
                </div>
              </div>
            </div>

            {/* Right: Language Toggle + Edit Shop + Quick Return */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {onLanguageChange && (
                <button
                  type="button"
                  data-no-translate="true"
                  onClick={() => {
                    playTapSound();
                    const idx = SUPPORTED_LANGUAGES.findIndex((l) => l.code === language);
                    const next = SUPPORTED_LANGUAGES[(idx + 1) % SUPPORTED_LANGUAGES.length];
                    onLanguageChange(next.code);
                  }}
                  className="min-h-[36px] px-2 sm:px-2.5 rounded-xl bg-[#155EEF] hover:bg-[#1249C4] text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer transition"
                  aria-label="Switch Language"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>{SUPPORTED_LANGUAGES.find((l) => l.code === language)?.nativeName || language.toUpperCase()}</span>
                </button>
              )}
              <button
                onClick={() => {
                  playTapSound();
                  setIsEditingShop(true);
                }}
                className="min-h-[36px] px-2 sm:px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 border border-white/15 text-white transition text-xs flex items-center gap-1 font-bold cursor-pointer"
                title={p('Edit shop details', 'दुकान विवरण सुधारें', 'दोकान के विवरण सुधारीं', 'दोकानक विवरण सुधारू', 'पसल विवरण सच्याउनुहोस्')}
              >
                <span>⚙️</span>
                <span className="hidden sm:inline text-[11px]">{p('Settings', 'सेटिंग्स', 'सेटिंग', 'सेटिंग्स', 'सेटिङ')}</span>
              </button>
              <button
                onClick={() => {
                  playTapSound();
                  onReturnToCalculator();
                }}
                className="hidden min-[420px]:flex min-h-[36px] py-1.5 px-2.5 rounded-xl bg-white text-[#12316B] hover:bg-[#EFF4FF] text-xs font-extrabold transition active:scale-95 items-center gap-1 cursor-pointer"
              >
                <span>🧮</span>
                <span>{p('Calculator', 'कैलकुलेटर', 'कैलकुलेटर', 'कैलकुलेटर', 'क्याल्कुलेटर')}</span>
              </button>
            </div>
          </div>
        </header>

        {/* HAMRO PASAL NAVIGATION TABS */}
        <div className="bg-white dark:bg-[#111B2E] border-b border-[#E4EAF2] dark:border-[#22314F] px-3 py-2 flex items-center gap-1.5 overflow-x-auto scrollbar-none select-none">
          {[
            { id: 'udhar_khata' as PasalTab, icon: BookOpen, label: p('Credit Ledger', 'उधार खाता', 'उधार खाता', 'उधार खाता', 'उधार खाता') },
            { id: 'order' as PasalTab, icon: ShoppingBag, label: p('POS Order', 'नया बिल / ऑर्डर', 'नया ऑर्डर', 'नव ऑर्डर', 'नयाँ अर्डर') },
            { id: 'customers' as PasalTab, icon: Users, label: p('Customers', 'ग्राहक सूची', 'ग्राहक', 'ग्राहक', 'ग्राहक खाता') },
            { id: 'inventory' as PasalTab, icon: Package, label: p('Menu / Stock', 'सामान / स्टॉक', 'सामान / मेनु', 'सामान / स्टॉक', 'मेनु / सामान') },
            { id: 'expenses' as PasalTab, icon: Wallet, label: p('Expenses & P&L', 'खर्च व लाभ', 'खरच आ नफा', 'खर्च आ लाभ', 'खर्च / नाफा') },
            { id: 'dashboard' as PasalTab, icon: BarChart3, label: p('Summary', 'सारांश', 'सारांश', 'सारांश', 'ड्यासबोर्ड') },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  playTapSound();
                  setActiveTab(tab.id);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                    : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB] border border-[#E4EAF2] dark:border-[#22314F]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* MAIN BODY VIEW */}
        <main className="flex-1 min-w-0 p-3 sm:p-3.5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
          {activeTab === 'udhar_khata' && (
            <UdharKhataView
              shop={activeShop}
              appLanguage={language}
              initialCustomerId={preSelectedCustomerId ?? undefined}
            />
          )}

          {activeTab === 'order' && (
            <RestaurantOrderView
              shop={activeShop}
              initialCustomer={preSelectedCustomer}
              onOpenCustomerKhata={(cid) => {
                setPreSelectedCustomerId(cid || null);
                setActiveTab('customers');
              }}
            />
          )}

          {activeTab === 'customers' && (
            <CustomerKhataView
              shop={activeShop}
              preSelectedCustomerId={preSelectedCustomerId}
              onStartNewOrderForCustomer={(cust) => {
                setPreSelectedCustomer(cust);
                setActiveTab('order');
              }}
            />
          )}

          {activeTab === 'inventory' && <ProductInventoryView shop={activeShop} />}

          {activeTab === 'expenses' && <ExpenseTrackerView shop={activeShop} />}

          {activeTab === 'dashboard' && (
            <PasalDashboardView
              shop={activeShop}
              onNavigateToTab={(tab) => setActiveTab(tab)}
            />
          )}
        </main>
      </div>
    </div>
  );
};
