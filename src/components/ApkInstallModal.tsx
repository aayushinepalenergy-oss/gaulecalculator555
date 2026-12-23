import React, { useState } from 'react';
import {
  X,
  Download,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Share2,
  Wrench,
  Smartphone,
  Terminal,
  ShieldCheck,
} from 'lucide-react';
import { Language } from '../types';
import { playTapSound, playSuccessSound } from '../utils/audio';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isAndroidNativeApp } from '../utils/androidBridge';

interface ApkInstallModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  onDirectAccess?: () => void;
}

export const ApkInstallModal: React.FC<ApkInstallModalProps> = ({
  isOpen,
  onClose,
  language,
  onDirectAccess,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isNativeApk = isAndroidNativeApp();
  const nativeVersion =
    isNativeApk && typeof window !== 'undefined' && window.AndroidApp?.getAppVersion
      ? window.AndroidApp.getAppVersion()
      : null;
  const [installing, setInstalling] = useState(false);
  const [manualPromptHint, setManualPromptHint] = useState(false);
  const [activeTab, setActiveTab] = useState<'fix' | 'install' | 'dev'>('install');

  if (!isOpen) return null;

  const handleInstallClick = async () => {
    playTapSound();
    setInstalling(true);
    setManualPromptHint(false);
    const success = await install();
    setInstalling(false);
    if (success) {
      playSuccessSound();
    } else {
      setManualPromptHint(true);
      setActiveTab('install');
    }
  };

  const handleDirectAccessClick = () => {
    playTapSound();
    if (onDirectAccess) {
      onDirectAccess();
    }
    onClose();
  };

  const t = {
    ne: {
      title: 'APK खुल्न समस्या भयो? (समाधान)',
      subtitle: 'मोबाइलमा Ghaule क्याल्कुलेटर APK र WebApp इन्स्टल गर्ने सजिलो तरिका',
      tabFix: 'समस्या समाधान',
      tabInstall: '१-क्लिक इन्स्टल',
      tabDev: 'अफलाइन भण्डारण',
      whyNotOpening: 'APK किन खुलेन? मुख्य कारण र समाधानहरू:',
      reason1Title: '१. "Unknown Apps" अनुमति बन्द हुनु',
      reason1Desc: 'फोनको Settings > Apps > Chrome वा File Manager मा गई "Install unknown apps" लाई ON गर्नुहोस्।',
      reason2Title: '२. Google Play Protect ले रोक्नु',
      reason2Desc: 'यदि "Blocked by Play Protect" आएमा: "More details" (थप विवरण) मा थिचेर "Install anyway" (जसरी पनि स्थापना गर्नुहोस्) छान्नुहोस्।',
      reason3Title: '३. "Parse Error" वा फाइल अधुरो हुनु',
      reason3Desc: 'यदि फाइल खोल्दा "Problem parsing the package" आएमा, तलको १-क्लिक WebAPK इन्स्टल प्रयोग गर्नुहोस् (यसमा कुनै फाइल वा त्रुटिको झन्झट हुँदैन)।',
      bestSolutionBanner: 'सबैभन्दा उत्तम विकल्प: WebAPK',
      bestSolutionDesc: 'एन्ड्रोइड फोनमा कुनै बाहिरी APK डाउनलोड नगरी क्रोमबाट सिधै एप इन्स्टल गर्न सकिन्छ। यो अफलाइन चल्छ र एप आइकन होम स्क्रिनमा बस्छ।',
      installBtn: 'फोनमा एप इन्स्टल गर्नुहोस्',
      installedBadge: 'तपाईंको फोनमा एप पहिले नै इन्स्टल छ!',
      directBtn: 'सिधै क्याल्कुलेटर चलाउनुहोस् (अफलाइन)',
      chromeStepsTitle: 'गुगल क्रोम (Chrome) बाट कसरी इन्स्टल गर्ने?',
      step1: '१. यो वेबसाइट गुगल क्रोम (Google Chrome) मा खोल्नुहोस्।',
      step2: '२. माथि दायाँ कुनाको ३ थोप्ला (⋮) मा थिच्नुहोस्।',
      step3: '३. "Install app" (वा "Add to Home screen") मा थिच्नुहोस्।',
      devHeading: '१००% अफलाइन र सुरक्षित भण्डारण',
      devDesc: 'तपाईंको सबै हिसाब र डेटा बिना इन्टरनेट वा लगइन तपाईंको फोनमै सुरक्षित रहन्छ।',
    },
    hi: {
      title: 'APK नहीं खुल रहा? (समाधान)',
      subtitle: 'मोबाइल में Ghaule कैलकुलेटर APK और WebApp इंस्टॉल करने का आसान तरीका',
      tabFix: 'समस्या निवारण',
      tabInstall: '१-क्लिक इंस्टॉल',
      tabDev: 'ऑफलाइन स्टोरेज',
      whyNotOpening: 'APK क्यों नहीं खुल रहा? मुख्य कारण और समाधान:',
      reason1Title: '१. "Unknown Apps" परमिशन बंद होना',
      reason1Desc: 'फोन की Settings > Apps > Chrome या Files में जाकर "Install unknown apps" चालू (ON) करें।',
      reason2Title: '२. Google Play Protect चेतावनी',
      reason2Desc: 'यदि Play Protect ब्लॉक दिखाए, तो "More details" पर क्लिक करके "Install anyway" चुनें।',
      reason3Title: '३. "Parse Error" या अधूरी डाउनलोडिंग',
      reason3Desc: 'यदि "Problem parsing the package" आए, तो नीचे दिए गए 1-क्लिक WebAPK इंस्टॉल का उपयोग करें।',
      bestSolutionBanner: 'सबसे आसान तरीका: WebAPK',
      bestSolutionDesc: 'एंड्रॉइड फोन में बिना किसी परेशानी के क्रोम से सीधे ऐप इंस्टॉल करें। यह ऑफलाइन काम करता है और फोन की स्क्रीन पर ऐप आइकन बन जाता है।',
      installBtn: 'फोन में ऐप इंस्टॉल करें',
      installedBadge: 'ऐप आपके फोन में पहले से इंस्टॉल है!',
      directBtn: 'सीधे कैलकुलेटर खोलें (ऑफलाइन)',
      chromeStepsTitle: 'Google Chrome से सीधे कैसे इंस्टॉल करें?',
      step1: '१. इस वेबसाइट को Google Chrome में खोलें।',
      step2: '२. ऊपर दाईं ओर 3 डॉट्स (⋮) पर टैप करें।',
      step3: '३. "Install app" (या "Add to Home screen") पर टैप करें।',
      devHeading: '१००% ऑफलाइन व सुरक्षित स्टोरेज',
      devDesc: 'आपका सारा हिसाब और डेटा बिना इंटरनेट या लॉगिन के आपके फोन में सुरक्षित सेव रहता है।',
    },
    en: {
      title: 'APK Not Opening? (Quick Fix)',
      subtitle: 'How to install and open Ghaule Calculator App on your Android phone',
      tabFix: 'Troubleshooting',
      tabInstall: '1-Click Install',
      tabDev: 'Offline Storage',
      whyNotOpening: 'Common reasons why an APK does not open & fixes:',
      reason1Title: '1. "Install Unknown Apps" Permission is OFF',
      reason1Desc: 'Open Android Settings > Apps > Chrome (or Files) > Enable "Install unknown apps".',
      reason2Title: '2. Google Play Protect Warning',
      reason2Desc: 'If prompted with "Blocked by Play Protect", tap "More details" > "Install anyway".',
      reason3Title: '3. "Problem Parsing the Package" Error',
      reason3Desc: 'If the APK file was corrupted or incompatible, use the 1-Click WebAPK install below.',
      bestSolutionBanner: 'Recommended: Official 1-Click WebAPK',
      bestSolutionDesc: 'Install directly via Android Chrome. It creates a standalone app with a home-screen icon and offline support for all 28+ tools.',
      installBtn: 'Install App on Phone Now',
      installedBadge: 'Ghaule App is already installed on your device!',
      directBtn: 'Open Calculator Directly (Offline)',
      chromeStepsTitle: 'Manual Install via Android Chrome:',
      step1: '1. Open this website in Google Chrome.',
      step2: '2. Tap the three dots menu (⋮) at top right.',
      step3: '3. Tap "Install App" or "Add to Home Screen".',
      devHeading: '100% Pure Offline Storage',
      devDesc: 'All your calculators, Khata, Milk Ledger, Notes, and Bills work purely offline and stay saved safely on your device.',
    },
    bho: {
      title: 'APK नइखे खुलत? (समाधान)',
      subtitle: 'मोबाइल में Ghaule कैलकुलेटर APK आ WebApp इंस्टॉल करे के आसान तरीका',
      tabFix: 'समस्या समाधान',
      tabInstall: '१-क्लिक इंस्टॉल',
      tabDev: 'ऑफलाइन स्टोरेज',
      whyNotOpening: 'APK काहे नइखे खुलत? मुख्य कारण आ समाधान:',
      reason1Title: '१. "Unknown Apps" परमिशन बंद रहल',
      reason1Desc: 'फोन के Settings > Apps > Chrome भा Files में जाके "Install unknown apps" चालू (ON) करीं।',
      reason2Title: '२. Google Play Protect चेतावनी',
      reason2Desc: 'जदि Play Protect ब्लॉक देखावे, त "More details" पर क्लिक करके "Install anyway" चुनीं।',
      reason3Title: '३. "Parse Error" भा अधूरा फाइल',
      reason3Desc: 'जदि "Problem parsing the package" आवे, त नीचे दिहल 1-क्लिक WebAPK इंस्टॉल के उपयोग करीं।',
      bestSolutionBanner: 'सबसे आसान तरीका: WebAPK',
      bestSolutionDesc: 'एंड्रॉइड फोन में बिना कवनो परेशानी के क्रोम से सीधे ऐप इंस्टॉल करीं। ई ऑफलाइन चलेला।',
      installBtn: 'फोन में ऐप इंस्टॉल करीं',
      installedBadge: 'ऐप राउर फोन में पहिले से इंस्टॉल बा!',
      directBtn: 'सीधे कैलकुलेटर खोलीं (ऑफलाइन)',
      chromeStepsTitle: 'Google Chrome से सीधे कइसे इंस्टॉल करीं?',
      step1: '१. ई वेबसाइट Google Chrome में खोलीं।',
      step2: '२. ऊपर दायाँ ओर 3 डॉट्स (⋮) पर टैप करीं।',
      step3: '३. "Install app" (भा "Add to Home screen") पर टैप करीं।',
      devHeading: '१००% ऑफलाइन आ सुरक्षित स्टोरेज',
      devDesc: 'राउर सारा हिसाब आ डेटा बिना इंटरनेट भा लॉगिन के एही फोन में सुरक्षित रहेला।',
    },
    mai: {
      title: 'APK नहि खुजि रहल अछि? (समाधान)',
      subtitle: 'मोबाइल मे Ghaule कैलकुलेटर APK आ WebApp इंस्टॉल करबाक आसान तरीका',
      tabFix: 'समस्या निवारण',
      tabInstall: '१-क्लिक इंस्टॉल',
      tabDev: 'ऑफलाइन स्टोरेज',
      whyNotOpening: 'APK किएक नहि खुजि रहल अछि? मुख्य कारण आ समाधान:',
      reason1Title: '१. "Unknown Apps" अनुमति बंद रहनाय',
      reason1Desc: 'फोन के Settings > Apps > Chrome वा Files मे जाकए "Install unknown apps" चालू (ON) करू।',
      reason2Title: '२. Google Play Protect चेतावनी',
      reason2Desc: 'जँ Play Protect ब्लॉक देखाबय, त "More details" पर क्लिक कए "Install anyway" चुनू।',
      reason3Title: '३. "Parse Error" वा अधूरा डाउनलोड',
      reason3Desc: 'जँ "Problem parsing the package" आबय, त नीचाँ देल 1-क्लिक WebAPK इंस्टॉल उपयोग करू।',
      bestSolutionBanner: 'सबसँ आसान तरीका: WebAPK',
      bestSolutionDesc: 'एंड्रॉइड फोन मे बिना कोनो समस्या के क्रोम सँ सीधे ऐप इंस्टॉल करू। ई ऑफलाइन चलैत अछि।',
      installBtn: 'फोन मे ऐप इंस्टॉल करू',
      installedBadge: 'ऐप अहाँक फोन मे पहिने सँ इंस्टॉल अछि!',
      directBtn: 'सीधे कैलकुलेटर खोलू (ऑफलाइन)',
      chromeStepsTitle: 'Google Chrome सँ सीधे केना इंस्टॉल करू?',
      step1: '१. ई वेबसाइट Google Chrome मे खोलू।',
      step2: '२. ऊपर दहिन दिस 3 डॉट्स (⋮) पर टैप करू।',
      step3: '३. "Install app" (वा "Add to Home screen") पर टैप करू।',
      devHeading: '१००% ऑफलाइन आ सुरक्षित स्टोरेज',
      devDesc: 'अहाँक सभ हिसाब आ डेटा बिना इंटरनेट वा लॉगिन के एहि फोन मे सुरक्षित रहैत अछि।',
    },
  }[language];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-4 bg-black/60">
      <div className="relative w-full max-w-lg bg-white dark:bg-[#111B2E] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] border border-[#E4EAF2] dark:border-[#22314F]">
        {/* Header */}
        <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white p-5 flex items-start justify-between relative select-none border-b border-[#0E2654] dark:border-[#1E325C]">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-white/15 p-0.5 border border-white/25 flex items-center justify-center flex-shrink-0 overflow-hidden">
              <img
                src="/gaule-logo-192.webp"
                alt="Ghaule Calculator APK Logo"
                decoding="async"
                className="w-full h-full object-cover rounded-lg"
              />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-base sm:text-lg leading-tight tracking-tight">
                  {t.title}
                </h3>
                <span className="text-[10px] bg-white/15 text-[#93C5FD] font-bold px-2 py-0.5 rounded uppercase border border-white/20">
                  Android
                </span>
              </div>
              <p className="text-xs text-[#CBD8F5] font-medium mt-0.5">
                {t.subtitle}
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex bg-[#EEF2F7] dark:bg-[#17243D] p-1 border-b border-[#E4EAF2] dark:border-[#22314F] text-xs font-bold select-none gap-1">
          <button
            onClick={() => {
              playTapSound();
              setActiveTab('fix');
            }}
            className={`flex-1 py-2 px-2.5 min-h-[38px] rounded-lg transition text-center cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'fix'
                ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>{t.tabFix}</span>
          </button>
          <button
            onClick={() => {
              playTapSound();
              setActiveTab('install');
            }}
            className={`flex-1 py-2 px-2.5 min-h-[38px] rounded-lg transition text-center cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'install'
                ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{t.tabInstall}</span>
          </button>
          <button
            onClick={() => {
              playTapSound();
              setActiveTab('dev');
            }}
            className={`flex-1 py-2 px-2.5 min-h-[38px] rounded-lg transition text-center cursor-pointer flex items-center justify-center gap-1.5 ${
              activeTab === 'dev'
                ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>{t.tabDev}</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-[#172B4D] dark:text-[#EFF4FB] text-xs">
          {/* TAB 1: WHY APK DOES NOT OPEN & FIXES */}
          {activeTab === 'fix' && (
            <div className="space-y-3.5">
              {/* Highlight Recommendation Card */}
              <div className="p-3.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] space-y-2">
                <div className="flex items-center gap-2 text-[#155EEF] dark:text-[#93C5FD] font-extrabold text-xs">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>{t.bestSolutionBanner}</span>
                </div>
                <p className="text-[11px] text-[#667085] dark:text-[#CBD5E1] leading-relaxed font-medium">
                  {t.bestSolutionDesc}
                </p>
                {isInstalled ? (
                  <div className="flex items-center gap-2 text-xs font-bold text-[#155EEF] dark:text-[#93C5FD] bg-white dark:bg-[#111B2E] p-2.5 rounded-lg border border-[#C7D7FE] dark:border-[#23417A]">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{t.installedBadge}</span>
                  </div>
                ) : (
                  <button
                    onClick={handleInstallClick}
                    disabled={installing}
                    className="w-full py-2.5 px-3 min-h-[42px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t.installBtn}</span>
                  </button>
                )}
              </div>

              {/* Troubleshooting List */}
              <div className="space-y-2.5">
                <h4 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-xs flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>{t.whyNotOpening}</span>
                </h4>

                <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
                  <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] text-xs">{t.reason1Title}</p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed">{t.reason1Desc}</p>
                </div>

                <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
                  <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] text-xs">{t.reason2Title}</p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed">{t.reason2Desc}</p>
                </div>

                <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
                  <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] text-xs">{t.reason3Title}</p>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] leading-relaxed">{t.reason3Desc}</p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: 1-CLICK WEBAPK INSTALL GUIDE */}
          {activeTab === 'install' && (
            <div className="space-y-3.5">
              {/* PWA 1-Click Action */}
              <div className="p-4 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-center space-y-3">
                <div className="w-16 h-16 mx-auto rounded-xl bg-white dark:bg-[#111B2E] p-0.5 border border-[#E4EAF2] dark:border-[#22314F] flex items-center justify-center overflow-hidden">
                  <img
                    src="/gaule-logo-192.webp"
                    alt="Ghaule Calculator WebAPK Logo"
                    decoding="async"
                    className="w-full h-full object-cover rounded-lg"
                  />
                </div>
                <div>
                  <h4 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-sm">
                    Ghaule Calculator WebAPK
                  </h4>
                  <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] mt-1">
                    {language === 'ne'
                      ? '१००% अफलाइन, कुनै बाहिरी भाइरस वा चेतावनी बिना, सिधै फोनमा इन्स्टल हुन्छ।'
                      : language === 'hi'
                      ? '100% ऑफलाइन, बिना किसी चेतावनी के सीधे फोन की होम स्क्रीन पर इंस्टॉल होगा।'
                      : '100% offline, zero security warnings, standalone launcher icon.'}
                  </p>
                </div>

                {isNativeApk || isInstalled ? (
                  <div className="p-2.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border border-[#C7D7FE] dark:border-[#23417A] font-bold text-xs flex items-center justify-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {isNativeApk
                        ? `${t.installedBadge}${nativeVersion ? ` (APK ${nativeVersion})` : ' (Native APK)'}`
                        : t.installedBadge}
                    </span>
                  </div>
                ) : isIOS ? (
                  <div className="p-3 rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-left space-y-1.5 text-[11px] text-[#667085] dark:text-[#94A3B8]">
                    <p className="font-extrabold text-[#155EEF] dark:text-[#93C5FD] flex items-center gap-1.5">
                      <Share2 className="w-3.5 h-3.5" />
                      <span>
                        {language === 'ne'
                          ? 'iPhone / iPad (Safari) मा इन्स्टल गर्ने तरिका:'
                          : language === 'hi'
                          ? 'iPhone / iPad (Safari) में इंस्टॉल करने का तरीका:'
                          : 'Install on iPhone / iPad (Safari):'}
                      </span>
                    </p>
                    <p>
                      {language === 'ne'
                        ? '१. तलको Share बटनमा थिच्नुहोस् र "Add to Home Screen" छान्नुहोस्।'
                        : language === 'hi'
                        ? '1. नीचे Share बटन पर टैप करें और "Add to Home Screen" चुनें।'
                        : '1. Tap the Share button in Safari and select "Add to Home Screen".'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <button
                      onClick={handleInstallClick}
                      disabled={installing}
                      className="w-full py-3 px-4 min-h-[44px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {isInstallable
                          ? t.installBtn
                          : language === 'ne'
                          ? 'Chrome बाट WebAPK इन्स्टल गर्नुहोस्'
                          : language === 'hi'
                          ? 'Chrome से WebAPK इंस्टॉल करें'
                          : t.installBtn}
                      </span>
                    </button>
                    {manualPromptHint && !isInstallable && (
                      <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-300 font-medium text-left">
                        {language === 'ne'
                          ? 'ब्राउजर पपअप उपलब्ध नभएमा, तल दिइएको Chrome (⋮ → Install app) चरण प्रयोग गर्नुहोस्।'
                          : language === 'hi'
                          ? 'यदि ऑटो-प्रॉम्प्ट न खुले, तो नीचे दिए गए Chrome (⋮ → Install app) स्टेप्स अपनाएं।'
                          : 'If your browser did not show the auto prompt, follow the Chrome (⋮ → Install app) steps below.'}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Step-by-step Chrome instructions */}
              <div className="p-3.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
                <h5 className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] text-xs">
                  {t.chromeStepsTitle}
                </h5>
                <ul className="space-y-2 text-[11px] text-[#667085] dark:text-[#94A3B8]">
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold flex items-center justify-center flex-shrink-0 text-[10px] tabular-nums">
                      1
                    </span>
                    <span>{t.step1}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold flex items-center justify-center flex-shrink-0 text-[10px] tabular-nums">
                      2
                    </span>
                    <span>{t.step2}</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold flex items-center justify-center flex-shrink-0 text-[10px] tabular-nums">
                      3
                    </span>
                    <span>{t.step3}</span>
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* TAB 3: 100% OFFLINE STORAGE GUIDE */}
          {activeTab === 'dev' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] space-y-1.5">
                <p className="font-extrabold text-xs text-[#155EEF] dark:text-[#93C5FD] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 flex-shrink-0" />
                  <span>{t.devHeading}</span>
                </p>
                <p className="text-[11px] text-[#475467] dark:text-[#CBD8F5] leading-relaxed">
                  {t.devDesc}
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-[11px] space-y-2 text-[#475467] dark:text-[#CBD8F5]">
                <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                  {language === 'hi'
                    ? '100% ऑफलाइन स्टोरेज के फायदे:'
                    : language === 'ne'
                    ? '१००% अफलाइन भण्डारणका फाइदाहरू:'
                    : language === 'bho'
                    ? '१००% ऑफलाइन स्टोरेज के फायदा:'
                    : language === 'mai'
                    ? '१००% ऑफलाइन स्टोरेज के फायदा:'
                    : 'Benefits of 100% Pure Offline Storage:'}
                </p>
                <p>
                  •{' '}
                  {language === 'hi'
                    ? 'बिना इंटरनेट और बिना किसी लॉगिन के सभी 32 कैलकुलेटर व हिसाब-किताब तुरंत चलते हैं।'
                    : language === 'ne'
                    ? 'बिना इन्टरनेट र बिना लगइन सबै ३२ क्याल्कुलेटर र हिसाब-किताब तुरुन्तै चल्छन्।'
                    : 'All 32 calculators, Khata, Milk Diary, and Shop tools work instantly without internet or login.'}
                </p>
                <p>
                  •{' '}
                  {language === 'hi'
                    ? 'आपका सारा डेटा केवल आपके अपने फोन में सुरक्षित सेव रहता है।'
                    : language === 'ne'
                    ? 'तपाईंको सबै डेटा केवल तपाईंको आफ्नै फोनमा सुरक्षित सेभ रहन्छ।'
                    : 'All your records stay safely saved solely on your own phone.'}
                </p>
                <p>
                  •{' '}
                  {language === 'hi'
                    ? 'हटाए गए रिकॉर्ड 30 दिनों तक Recycle Bin में सुरक्षित रहते हैं जिन्हें कभी भी वापस लाया जा सकता है।'
                    : language === 'ne'
                    ? 'हटाइएका रेकर्ड ३० दिनसम्म रिसाइकल बिनमा सुरक्षित रहन्छन् जसलाई जुनसुकै बेला फिर्ता ल्याउन सकिन्छ।'
                    : 'Deleted items stay protected in the local Recycle Bin for 30 days for accidental recovery.'}
                </p>
                <p>
                  •{' '}
                  {language === 'hi'
                    ? 'ऐप पिन (PIN) या फिंगरप्रिंट लॉक से आप अपने ऑफलाइन डेटा को सुरक्षित रख सकते हैं।'
                    : language === 'ne'
                    ? 'एप पिन (PIN) वा फिंगरप्रिन्ट लकद्वारा तपाईंले आफ्नो अफलाइन डेटा सुरक्षित राख्न सक्नुहुन्छ।'
                    : 'Protect your offline device data anytime with App Lock PIN or biometric security.'}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer with Direct Access bypass */}
        <div className="p-4 bg-[#F7F9FC] dark:bg-[#17243D] border-t border-[#E4EAF2] dark:border-[#22314F] flex flex-col sm:flex-row items-center gap-2.5 select-none">
          <button
            onClick={handleDirectAccessClick}
            className="w-full sm:flex-1 py-2.5 px-4 min-h-[42px] rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>{t.directBtn}</span>
            <ArrowRight className="w-4 h-4" />
          </button>

          <button
            onClick={() => {
              playTapSound();
              onClose();
            }}
            className="w-full sm:w-auto py-2.5 px-5 min-h-[42px] rounded-xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] hover:bg-[#EEF2F7] dark:hover:bg-[#1E2E4E] active:scale-95 text-[#172B4D] dark:text-[#EFF4FB] font-bold text-xs transition cursor-pointer"
          >
            {language === 'ne' ? 'बन्द गर्नुहोस्' : language === 'hi' ? 'बंद करें' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
