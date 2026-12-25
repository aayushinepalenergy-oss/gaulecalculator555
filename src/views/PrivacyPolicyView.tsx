import React, { useState } from 'react';
import { ShieldCheck, Lock, Home, Languages } from 'lucide-react';
import { Language } from '../types';
import { playTapSound } from '../utils/audio';

interface PrivacyPolicyViewProps {
  language: Language;
  onNavigateHome: () => void;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({
  language,
  onNavigateHome,
}) => {
  const [policyLang, setPolicyLang] = useState<'en' | 'hi'>(language === 'en' ? 'en' : 'hi');
  const isHi = policyLang === 'hi';

  return (
    <article className="space-y-4 pb-4">
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl neu-inset-sm text-[#2455C5] dark:text-[#7BA5FF] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                {isHi ? 'गोपनीयता नीति और शर्तें' : 'Privacy Policy & Data Control'}
              </h2>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] inline-flex items-center gap-1">
                <Languages className="w-3 h-3" aria-hidden="true" />
                <span>GAULE Calculator • https://gaulecalculator.com</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 neu-inset-sm p-1 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setPolicyLang('en');
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                !isHi
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setPolicyLang('hi');
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                isHi
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              हिंदी
            </button>
          </div>
        </div>

        <div className="neu-inset-sm rounded-xl p-3 text-xs text-[#68758A] dark:text-[#94A3B8] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span>{isHi ? 'वेबसाइट:' : 'Website:'}</span>
            <strong className="text-[#18243A] dark:text-[#EFF4FB]">GAULE Calculator</strong>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{isHi ? 'आर्किटेक्चर:' : 'Architecture:'}</span>
            <strong className="text-emerald-700 dark:text-emerald-400">
              {isHi ? 'ऑफलाइन-फर्स्ट स्थानीय स्टोरेज' : 'Offline-First Local Storage'}
            </strong>
          </div>
        </div>
      </div>

      <section className="neu-card rounded-2xl p-4 space-y-3 text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
        <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
          {isHi ? '1. ऑफलाइन प्राइवेसी और स्थानीय डेटा' : '1. Offline-First Storage & Privacy'}
        </h3>
        <p>
          {isHi
            ? 'GAULE Calculator बिना अनिवार्य लॉगिन के 100% ऑफलाइन काम करता है। आपके दूध का हिसाब, ब्याज कैलकुलेशन, दुकान का उधार खाता, रसीदें और नोट्स आपके अपने डिवाइस में सुरक्षित रहते हैं।'
            : 'GAULE Calculator works offline without requiring mandatory registration. Your daily calculations, milk ledgers, village interest records, shop ledgers, and notes are stored locally on your own device.'}
        </p>

        <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] pt-1">
          {isHi ? '2. वैकल्पिक Google साइन-इन और डेटा अलगाव' : '2. Optional Sign-In & Strict Isolation'}
        </h3>
        <p>
          {isHi
            ? 'यदि आप वैकल्पिक क्लाउड सिंक के लिए Google से साइन-इन करते हैं, तो आपके रिकॉर्ड केवल आपके निजी खाते से जुड़े रहते हैं। हम कभी भी आपका व्यक्तिगत या व्यापारिक डेटा किसी तीसरे पक्ष को नहीं बेचते।'
            : 'If you optionally sign in with Google for multi-device backup, your cloud records remain strictly isolated to your authenticated account. GAULE Calculator never sells, rents, or publicly exposes user calculations or Firebase user records.'}
        </p>

        <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] pt-1">
          {isHi ? '3. रीसायकल बिन और डिवाइस सुरक्षा' : '3. Recycle Bin & On-Device Lock'}
        </h3>
        <p>
          {isHi
            ? 'हटाए गए रिकॉर्ड 30 दिनों तक आपके स्थानीय Recycle Bin में रहते हैं। आप सेटिंग्स से पिन या बायोमेट्रिक लॉक चालू रख सकते हैं और कभी भी बैकअप एक्सपोर्ट या डेटा साफ़ कर सकते हैं।'
            : 'Deleted entries move to your local Recycle Bin for 30 days before automatic cleanup. You can enable App Lock PIN or biometric protection in Settings and export or clear your local data anytime.'}
        </p>

        <div className="p-3 rounded-xl neu-inset-sm flex items-center gap-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
          <Lock className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" aria-hidden="true" />
          <span>
            {isHi
              ? 'आपका निजी खाता, इतिहास और एडमिन पैनल सर्च इंजन इंडेक्सिंग से पूरी तरह बाहर रखे जाते हैं।'
              : 'Private user notebooks, calculation history, shared tokens, and admin routes are excluded from search engine indexing.'}
          </span>
        </div>
      </section>

      <div className="flex justify-center">
        <button
          type="button"
          onClick={() => {
            playTapSound();
            onNavigateHome();
          }}
          className="neu-btn-blue min-h-[42px] px-5 rounded-xl text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Home className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isHi ? 'होम पर वापस जाएं' : 'Back to Home'}</span>
        </button>
      </div>
    </article>
  );
};
