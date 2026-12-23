/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Shop Settings & Test Suite Runner — Hamro Pasal
 * Allows editing shop profile, business type, and returning to calculator.
 */

import React from 'react';
import {
  Store,
  ArrowLeft,
} from 'lucide-react';
import { ShopProfile } from '../types';
import { playTapSound } from '../../utils/audio';

interface PasalSettingsViewProps {
  shop: ShopProfile;
  onEditShop: () => void;
  onReturnToCalculator: () => void;
}

export const PasalSettingsView: React.FC<PasalSettingsViewProps> = ({
  shop,
  onEditShop,
  onReturnToCalculator,
}) => {

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Return to Ghaule Calculator Banner */}
      <div className="p-4 rounded-2xl bg-[#12316B] dark:bg-[#0F1B33] text-white border border-[#0E2654] dark:border-[#1E325C] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center text-xl flex-shrink-0">
            🧮
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-sm leading-tight">Ghaule Calculator मा फर्कनुहोस्</h3>
            <p className="text-[11px] text-[#CBD8F5] font-medium">ब्याज, दूध, जग्गा तथा २८+ क्याल्कुलेटरहरू खोल्न यहाँ थिच्नुहोस्</p>
          </div>
        </div>

        <button
          onClick={() => {
            playTapSound();
            onReturnToCalculator();
          }}
          className="min-h-[38px] px-4 py-2 rounded-xl bg-white text-[#12316B] hover:bg-[#EFF4FF] active:scale-95 font-black text-xs transition flex items-center gap-1.5 cursor-pointer flex-shrink-0"
        >
          <ArrowLeft className="w-4 h-4 stroke-[3]" />
          <span>क्याल्कुलेटर खोल्नुहोस्</span>
        </button>
      </div>

      {/* Shop Profile Details Card */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] uppercase flex items-center gap-1.5">
            <Store className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
            <span>पसल प्रोफाइल (Shop Profile)</span>
          </span>
          <button
            onClick={() => {
              playTapSound();
              onEditShop();
            }}
            className="text-xs font-extrabold text-[#155EEF] dark:text-[#93C5FD] hover:underline cursor-pointer"
          >
            सम्पादन गर्नुहोस् (Edit) ›
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F]">
            <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-bold uppercase">पसलको नाम</p>
            <p className="font-black text-[#172B4D] dark:text-[#EFF4FB] mt-0.5">{shop.name}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F]">
            <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-bold uppercase">सञ्चालक</p>
            <p className="font-black text-[#172B4D] dark:text-[#EFF4FB] mt-0.5">{shop.ownerName}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F]">
            <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-bold uppercase">सम्पर्क नम्बर</p>
            <p className="font-black text-[#172B4D] dark:text-[#EFF4FB] mt-0.5 tabular-nums">{shop.mobile}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F]">
            <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-bold uppercase">व्यवसायको प्रकार</p>
            <p className="font-black text-[#155EEF] dark:text-[#93C5FD] mt-0.5 uppercase">{shop.businessType.replace('_', ' ')}</p>
          </div>
        </div>
      </div>
    </div>
  );
};
