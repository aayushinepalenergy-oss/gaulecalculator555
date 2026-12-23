/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * First-Time Shop Setup View — Hamro Pasal
 * Professional onboarding form asking for Shop Name, Owner, Mobile, Address,
 * Business Type (10 Categories), PAN/VAT, and preferences.
 */

import React, { useState } from 'react';
import {
  Store,
  User,
  Phone,
  MapPin,
  ArrowRight,
  Building,
} from 'lucide-react';
import { ShopProfile, BusinessType } from '../types';
import { Language } from '../../types';
import { BUSINESS_TYPE_OPTIONS } from '../data/defaultMenu';
import { pasalStorage } from '../storage/pasalStorage';
import { pasalFirestoreSync } from '../storage/pasalFirestoreSync';
import { playTapSound, playSuccessSound } from '../../utils/audio';
import { pick5 } from '../../utils/i18nHelper';

interface PasalSetupViewProps {
  language?: Language;
  onSetupComplete: (shop: ShopProfile) => void;
  onCancel?: () => void;
  existingShop?: ShopProfile | null;
}

export const PasalSetupView: React.FC<PasalSetupViewProps> = ({
  language: appLanguage = 'ne',
  onSetupComplete,
  onCancel,
  existingShop,
}) => {
  const p = (en: string, hi: string, bho: string, mai: string, ne: string, ctx = 'PasalSetupView') =>
    pick5(appLanguage, { en, hi, bho, mai, ne }, ctx);

  const [shopName, setShopName] = useState<string>(existingShop?.name || '');
  const [ownerName, setOwnerName] = useState<string>(existingShop?.ownerName || '');
  const [mobile, setMobile] = useState<string>(existingShop?.mobile || '');
  const [address, setAddress] = useState<string>(existingShop?.address || '');
  const [businessType, setBusinessType] = useState<BusinessType>(existingShop?.businessType || 'hotel_restaurant');
  const [panNumber, setPanNumber] = useState<string>(existingShop?.panNumber || '');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!shopName.trim()) {
      setError(p('Please enter shop or business name', 'कृपया दुकान या व्यवसाय का नाम लिखें', 'कृपया दोकान भा कारोबार के नाम लिखीं', 'कृपया दोकान वा व्यवसाय के नाम लिखू', 'कृपया पसल वा व्यवसायको नाम लेख्नुहोस्'));
      return;
    }
    if (!ownerName.trim()) {
      setError(p('Please enter owner name', 'कृपया मालिक का नाम लिखें', 'कृपया मालिक के नाम लिखीं', 'कृपया मालिक के नाम लिखू', 'कृपया सञ्चालकको नाम लेख्नुहोस्'));
      return;
    }
    if (!mobile.trim()) {
      setError(p('Please enter mobile number', 'कृपया मोबाइल नंबर लिखें', 'कृपया मोबाइल नम्बर लिखीं', 'कृपया मोबाइल नम्बर लिखू', 'कृपया मोबाइल नम्बर लेख्नुहोस्'));
      return;
    }

    const shopLang: 'ne' | 'hi' | 'en' = appLanguage === 'en' ? 'en' : appLanguage === 'ne' ? 'ne' : 'hi';
    const shopToSave: ShopProfile = {
      id: existingShop?.id || 'shop_' + Date.now(),
      name: shopName.trim(),
      ownerName: ownerName.trim(),
      mobile: mobile.trim(),
      address: address.trim() || p('Local', 'स्थानीय', 'स्थानीय', 'स्थानीय', 'नेपाल'),
      businessType,
      panNumber: panNumber.trim() || undefined,
      currency: 'NPR',
      language: shopLang,
      vatPercent: 0,
      serviceChargePercent: 0,
      createdAt: existingShop?.createdAt || Date.now(),
      updatedAt: Date.now(),
      ownerUid: 'local_user',
    };

    const saved = pasalStorage.saveShop(shopToSave, !existingShop);
    pasalFirestoreSync.syncShopToCloud(saved);
    playSuccessSound();
    onSetupComplete(saved);
  };

  return (
    <div className="min-h-screen bg-[#F7F9FC] dark:bg-[#0B1220] text-[#172B4D] dark:text-[#EFF4FB] p-3 sm:p-5 flex items-center justify-center font-sans antialiased">
      <div className="w-full max-w-xl bg-white dark:bg-[#111B2E] rounded-2xl shadow-sm overflow-hidden border border-[#E4EAF2] dark:border-[#22314F]">
        {/* Banner Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-5 border-b border-[#0E2654] dark:border-[#1E325C] select-none">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center text-2xl flex-shrink-0">
              🏪
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-black text-lg tracking-tight text-white">
                  {p('MY SHOP KHATA', 'हमारा दुकान खाता', 'हमर दोकान खाता', 'हमर दोकान खाता', 'हाम्रो पसल')}
                </h1>
                <span className="text-[10px] bg-white/15 text-[#93C5FD] font-extrabold px-2 py-0.5 rounded-md uppercase">
                  {p('Setup', 'सेटअप', 'सेटअप', 'सेटअप', 'सेटअप')}
                </span>
              </div>
              <p className="text-xs text-[#CBD8F5] font-medium mt-0.5">
                {existingShop
                  ? p('Edit shop details', 'दुकान का विवरण संपादित करें', 'दोकान के विवरण सुधारीं', 'दोकानक विवरण सुधारू', 'पसलको विवरण सम्पादन गर्नुहोस्')
                  : p('Register your shop or restaurant', 'अपनी दुकान या रेस्टोरेंट रजिस्टर करें', 'आपन दोकान भा रेस्टुरेन्ट दर्ज करीं', 'अपन दोकान वा रेस्टुरेन्ट दर्ज करू', 'आफ्नो पसल वा रेस्टुरेन्ट दर्ता गर्नुहोस्')}
              </p>
            </div>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 text-xs">
          {/* 1. Basic Shop Info */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] mb-1.5 flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>
                  {p('Shop / Business Name', 'दुकान / व्यवसाय का नाम', 'दोकान / कारोबार के नाम', 'दोकान / व्यवसायक नाम', 'पसल / व्यवसायको नाम')}{' '}
                  <strong className="text-rose-600 dark:text-rose-400">*</strong>
                </span>
              </label>
              <input
                type="text"
                value={shopName}
                onChange={(e) => {
                  setShopName(e.target.value);
                  setError(null);
                }}
                placeholder={p('Enter shop or business name', 'दुकान या व्यवसाय का नाम लिखें', 'दोकान भा कारोबार के नाम लिखू', 'दोकान वा व्यवसायक नाम लिखू', 'पसल वा व्यवसायको नाम लेख्नुहोस्')}
                className="w-full min-h-[42px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl px-3 py-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6] transition"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] mb-1.5 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>
                    {p('Owner Name', 'मालिक का नाम', 'मालिक के नाम', 'मालिकक नाम', 'सञ्चालकको नाम')}{' '}
                    <strong className="text-rose-600 dark:text-rose-400">*</strong>
                  </span>
                </label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder={p('Your name', 'आपका नाम', 'राउर नाम', 'अहाँक नाम', 'तपाईंको नाम')}
                  className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] mb-1.5 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>
                    {p('Mobile Number', 'मोबाइल नंबर', 'मोबाइल नम्बर', 'मोबाइल नम्बर', 'सम्पर्क मोबाइल')}{' '}
                    <strong className="text-rose-600 dark:text-rose-400">*</strong>
                  </span>
                </label>
                <input
                  type="tel"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder={p('Mobile number', 'मोबाइल नंबर', 'मोबाइल नम्बर', 'मोबाइल नम्बर', 'मोबाइल नम्बर')}
                  className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] tabular-nums outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] mb-1.5 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>{p('Shop Address', 'दुकान का पता', 'दोकान के पता', 'दोकानक पता', 'पसलको ठेगाना')}</span>
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={p('City / Village', 'शहर / गाँव', 'गाँव / शहर', 'गाम / शहर', 'ठेगाना')}
                  className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] mb-1.5 flex items-center gap-1.5">
                  <Building className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                  <span>{p('PAN / VAT No. (Optional)', 'PAN / VAT नंबर (ऐच्छिक)', 'PAN / VAT नम्बर (जरूरी नइखे)', 'PAN / VAT नम्बर (ऐच्छिक)', 'PAN / VAT नम्बर (ऐच्छिक)')}</span>
                </label>
                <input
                  type="text"
                  value={panNumber}
                  onChange={(e) => setPanNumber(e.target.value)}
                  placeholder={p('PAN No. (Optional)', 'PAN नंबर (ऐच्छिक)', 'PAN नम्बर', 'PAN नम्बर', 'PAN नम्बर (ऐच्छिक)')}
                  className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2.5 text-xs text-[#172B4D] dark:text-[#EFF4FB] tabular-nums outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                />
              </div>
            </div>
          </div>

          {/* 2. Business Type Selector (10 Specific Categories) */}
          <div className="pt-2">
            <label className="block text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] mb-2">
              {p('Select Business Category:', 'व्यवसाय का प्रकार चुनें:', 'कारोबार के किसिम चुनीं:', 'व्यवसायक प्रकार चुनू:', 'व्यवसायको प्रकार छान्नुहोस्:')}
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-2 gap-2 max-h-[220px] overflow-y-auto pr-1">
              {BUSINESS_TYPE_OPTIONS.map((cat) => {
                const isSelected = businessType === cat.id;
                const title = pick5(
                  appLanguage,
                  { en: cat.titleEn, hi: cat.titleHi, bho: cat.titleBho, mai: cat.titleMai, ne: cat.titleNe },
                  `BusinessType.title.${cat.id}`
                );
                const desc = pick5(
                  appLanguage,
                  { en: cat.descEn, hi: cat.descHi, bho: cat.descBho, mai: cat.descMai, ne: cat.description },
                  `BusinessType.desc.${cat.id}`
                );
                return (
                  <div
                    key={cat.id}
                    onClick={() => {
                      playTapSound();
                      setBusinessType(cat.id);
                    }}
                    className={`p-2.5 rounded-xl border transition cursor-pointer flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    <span className="text-xl flex-shrink-0">{cat.icon}</span>
                    <div className="min-w-0">
                      <p className="font-extrabold text-xs text-[#172B4D] dark:text-[#EFF4FB] leading-tight">{title}</p>
                      <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] line-clamp-1 mt-0.5">{desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <p className="text-xs font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 p-2.5 rounded-xl border border-rose-200 dark:border-rose-800/50">
              {error}
            </p>
          )}

          {/* Action Buttons */}
          <div className="pt-3 border-t border-[#E4EAF2] dark:border-[#22314F] flex items-center gap-3">
            <button
              type="submit"
              className="flex-1 min-h-[44px] py-3 px-4 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-[0.98] text-white font-black text-sm transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>
                {existingShop
                  ? p('Update Shop Details', 'विवरण अपडेट करें', 'विवरण अपडेट करीं', 'विवरण अपडेट करू', 'विवरण अद्यावधिक गर्नुहोस्')
                  : p('Start Shop', 'दुकान शुरू करें', 'दोकान सुरु करीं', 'दोकान शुरू करू', 'पसल सुरु गर्नुहोस्')}
              </span>
              <ArrowRight className="w-4 h-4 stroke-[2.5]" />
            </button>

            {onCancel && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onCancel();
                }}
                className="min-h-[44px] py-3 px-5 rounded-xl bg-[#EEF2F7] dark:bg-[#17243D] hover:bg-[#E4EAF2] dark:hover:bg-[#1E2E4E] active:scale-[0.98] text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs cursor-pointer"
              >
                {p('Cancel', 'रद्द करें', 'बंद करीं', 'रद्द करू', 'रद्द')}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
