import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Lock,
  Phone,
  Languages,
} from 'lucide-react';
import { Language } from '../../types';
import { playTapSound } from '../../utils/audio';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  language?: Language;
}

type PolicyLang = 'hi' | 'en';

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  language = 'hi',
}) => {
  const [policyLang, setPolicyLang] = useState<PolicyLang>(language === 'en' ? 'en' : 'hi');

  useEffect(() => {
    if (isOpen) {
      setPolicyLang(language === 'en' ? 'en' : 'hi');
    }
  }, [isOpen, language]);

  if (!isOpen) return null;

  const isHi = policyLang === 'hi';

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 flex justify-center items-stretch animate-in fade-in duration-200 overflow-hidden">
      <div className="w-full max-w-md h-full bg-[#F7F9FC] dark:bg-[#0B1220] flex flex-col justify-between shadow-2xl relative select-none font-sans overflow-hidden border-x border-[#E4EAF2] dark:border-[#22314F]">
        {/* Top Navy Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white py-3 px-4 border-b border-[#0E2654] dark:border-[#1E325C] flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onClose();
                }}
                className="p-2 -ml-1.5 text-white hover:bg-white/10 rounded-xl transition cursor-pointer shrink-0"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base font-bold tracking-tight text-white leading-tight truncate">
                  {isHi ? 'गोपनीयता नीति और शर्तें' : 'Privacy Policy & Terms'}
                </h2>
                <p className="text-[11px] text-[#93C5FD] font-medium leading-tight">
                  GAULE CALCULATOR
                </p>
              </div>
            </div>

            {/* Hindi / English Language Switcher */}
            <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setPolicyLang('hi');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  isHi ? 'bg-white text-[#12316B]' : 'text-white/85 hover:text-white'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setPolicyLang('en');
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  !isHi ? 'bg-white text-[#12316B]' : 'text-white/85 hover:text-white'
                }`}
              >
                English
              </button>
            </div>
          </div>
        </div>

        {/* Content Body */}
        <div className="px-4 py-4 space-y-4 flex-1 overflow-y-auto select-text text-[#172B4D] dark:text-[#EFF4FB]">
          {/* Shield Hero & App Metadata */}
          <div className="text-center pt-1 pb-1">
            <div className="w-14 h-14 mx-auto mb-2 rounded-2xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] flex items-center justify-center">
              <ShieldCheck className="w-8 h-8 text-[#155EEF] dark:text-[#93C5FD]" />
            </div>

            <h3 className="text-lg font-extrabold text-[#172B4D] dark:text-[#EFF4FB] tracking-tight">
              GAULE CALCULATOR
            </h3>
            <p className="text-xs text-[#155EEF] dark:text-[#93C5FD] font-bold inline-flex items-center gap-1">
              <Languages className="w-3.5 h-3.5" />
              <span>{isHi ? '100% ऑफलाइन गोपनीयता नीति और डेटा नियंत्रण' : '100% Offline Privacy Policy & Data Control'}</span>
            </p>
          </div>

          {/* App Info Summary Card */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[11px] text-[#667085] dark:text-[#94A3B8] space-y-1.5 font-medium">
            <div className="flex items-center justify-between">
              <span className="font-semibold">{isHi ? 'ऐप का नाम:' : 'App Name:'}</span>
              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">GAULE CALCULATOR</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold">{isHi ? 'डेवलपर:' : 'Developer:'}</span>
              <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">RAJAN KUMAR THAKUR</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold">{isHi ? 'मोड:' : 'Mode:'}</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                {isHi ? '100% ऑफलाइन (बिना लॉगिन)' : '100% Offline (No Login)'}
              </span>
            </div>
          </div>

          {/* 1. PRIVACY POLICY */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 px-1 pt-1">
              <div className="w-7 h-7 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] text-white flex items-center justify-center flex-shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <h4 className="text-sm font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                {isHi ? '1. गोपनीयता नीति (100% ऑफलाइन)' : '1. Privacy Policy (100% Offline)'}
              </h4>
            </div>

            {isHi ? (
              <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-3 text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed font-medium">
                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.1 परिचय (बिना लॉगिन और बिना इंटरनेट)
                  </h5>
                  <p>
                    GAULE CALCULATOR पूरी तरह से 100% ऑफलाइन ऐप है। इसे चलाने के लिए किसी लॉगिन, पासवर्ड, या इंटरनेट कनेक्शन की आवश्यकता नहीं होती।
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.2 केवल डिवाइस पर लोकल स्टोरेज
                  </h5>
                  <p>
                    आपके ग्राहक खाता, दूध का हिसाब, ब्याज कैलकुलेशन, दुकान के रिकॉर्ड, खर्च, रसीदें, नोट्स और प्रोफ़ाइल जानकारी केवल आपके अपने फोन में सुरक्षित रूप से सेव रहते हैं।
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.3 कोई ऑनलाइन डेटा ट्रांसफर नहीं
                  </h5>
                  <p>
                    हम आपका कोई भी व्यक्तिगत या व्यापारिक डेटा किसी बाहरी सर्वर पर नहीं भेजते, न ही किसी तीसरे पक्ष के साथ साझा या विक्रय करते हैं।
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.4 ऑफलाइन पिन व फिंगरप्रिंट सुरक्षा
                  </h5>
                  <p>
                    आप ऐप की सेटिंग्स से पिन (PIN) या फिंगरप्रिंट लॉक चालू करके अपने फोन में सेव रिकॉर्ड को और अधिक सुरक्षित रख सकते हैं।
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-3 text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed font-medium">
                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.1 Introduction (No Login &amp; No Internet)
                  </h5>
                  <p>
                    GAULE CALCULATOR is a 100% offline application. It requires no sign-in, no account registration, and no internet connection to operate.
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.2 Device-Only Local Storage
                  </h5>
                  <p>
                    Your customer ledgers, milk records, interest calculations, shop entries, expenses, notes, receipts, and profile details stay saved locally on your own device.
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.3 Zero External Upload
                  </h5>
                  <p>
                    We never upload, transmit, track, or sell your personal or business records to any external server or third party.
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    1.4 On-Device Lock Protection
                  </h5>
                  <p>
                    You can enable App Lock PIN or biometric lock inside Settings to keep your locally saved records private on your device.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 2. LOCAL DATA DELETION & RECYCLE BIN */}
          <div className="space-y-2.5">
            {isHi ? (
              <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-3 text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed font-medium">
                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    2.1 रिकॉर्ड हटाना और 30-दिन का Recycle Bin
                  </h5>
                  <p>
                    जब आप ऐप में कोई रिकॉर्ड हटाते हैं, तो वह पहले आपके फोन के Recycle Bin में जाता है और 30 दिनों तक सुरक्षित रहता है। इस दौरान आप उसे वापस ला सकते हैं या स्थायी रूप से हटा सकते हैं।
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    2.2 फोन से पूरा डेटा नियंत्रण
                  </h5>
                  <p>
                    ऐप की सेटिंग्स से आप जब चाहें अपना सारा लोकल डेटा साफ़ कर सकते हैं या JSON बैकअप फ़ाइल के रूप में अपने फोन में सेव कर सकते हैं।
                  </p>
                  <p className="text-rose-800 dark:text-rose-300 font-bold flex items-center gap-1.5 bg-white dark:bg-[#111B2E] p-2.5 rounded-xl border border-rose-200 dark:border-rose-800/60">
                    <Lock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 flex-shrink-0" />
                    <span>अपना App Lock PIN किसी के साथ साझा न करें।</span>
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 space-y-3 text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed font-medium">
                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    2.1 Deleting Records &amp; 30-Day Recycle Bin
                  </h5>
                  <p>
                    Deleted items move to your on-device Recycle Bin for 30 days so you can restore them anytime or erase them permanently.
                  </p>
                </div>

                <div className="space-y-1">
                  <h5 className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    2.2 Full On-Device Control
                  </h5>
                  <p>
                    Because everything is stored offline on your device, you stay in 100% control—you can export a local file copy or clear device data anytime from Settings.
                  </p>
                  <p className="text-rose-800 dark:text-rose-300 font-bold flex items-center gap-1.5 bg-white dark:bg-[#111B2E] p-2.5 rounded-xl border border-rose-200 dark:border-rose-800/60">
                    <Lock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 flex-shrink-0" />
                    <span>Never share your App Lock PIN with anyone.</span>
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Offline Developer Card */}
          <div className="p-4 rounded-2xl bg-[#12316B] dark:bg-[#0F1B33] text-white space-y-2 border border-[#0E2654] dark:border-[#1E325C]">
            <h5 className="text-xs font-bold tracking-wide">GAULE CALCULATOR</h5>
            <p className="text-[11px] text-[#CBD8F5] font-medium">
              {isHi ? 'डेवलपर: ' : 'Developed by: '}
              <strong className="text-white">RAJAN KUMAR THAKUR</strong>
            </p>
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/10 text-[11px] font-bold text-white">
              <Phone className="w-3.5 h-3.5 shrink-0 text-[#93C5FD]" />
              <span>+9779845723493</span>
            </div>
          </div>
        </div>

        {/* Footer with Effective Date */}
        <div className="p-3.5 text-center border-t border-[#E4EAF2] dark:border-[#22314F] flex-shrink-0 bg-white dark:bg-[#111B2E]">
          <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">
            {isHi
              ? 'प्रभावी तिथि: 30 नवंबर 2026 • GAULE CALCULATOR'
              : 'Effective Date: November 30, 2026 • GAULE CALCULATOR'}
          </p>
        </div>
      </div>
    </div>
  );
};
