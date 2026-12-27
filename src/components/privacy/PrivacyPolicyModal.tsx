import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ShieldCheck,
  Mail,
  Globe,
  Languages,
  Pencil,
  Phone,
} from 'lucide-react';
import { Language, PrivacyPolicyConfig } from '../../types';
import { playTapSound } from '../../utils/audio';
import { appConfigManager } from '../../utils/appConfigManager';
import { adminRoleManager } from '../../utils/adminRoleManager';
import { normalizePrivacyPolicyConfig } from '../../data/defaultPrivacyPolicy';
import { PrivacyPolicyEditor } from '../admin/PrivacyPolicyEditor';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  language?: Language;
  showToast?: (msg: string) => void;
}

type PolicyLang = 'hi' | 'en';

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  language = 'en',
  showToast,
}) => {
  const [policyLang, setPolicyLang] = useState<PolicyLang>(language === 'en' ? 'en' : 'hi');
  const [policy, setPolicy] = useState<PrivacyPolicyConfig>(() =>
    normalizePrivacyPolicyConfig(appConfigManager.getPrivacyPolicy())
  );
  const [isVerifiedAdmin, setIsVerifiedAdmin] = useState<boolean>(() =>
    adminRoleManager.isSuperAdmin()
  );
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsubCfg = appConfigManager.subscribe((cfg) => {
      setPolicy(normalizePrivacyPolicyConfig(cfg.privacyPolicy));
    });
    const unsubRole = adminRoleManager.subscribe(() => {
      const ok = adminRoleManager.isSuperAdmin();
      setIsVerifiedAdmin(ok);
      if (!ok) setIsEditMode(false);
    });
    return () => {
      unsubCfg();
      unsubRole();
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      setPolicyLang(language === 'en' ? 'en' : 'hi');
      setIsEditMode(false);
      setLocalNotice(null);
    }
  }, [isOpen, language]);

  if (!isOpen) return null;

  const isHi = policyLang === 'hi';
  const handleToast = (msg: string) => {
    if (showToast) showToast(msg);
    setLocalNotice(msg);
    setTimeout(() => {
      setLocalNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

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
                  if (isEditMode) {
                    setIsEditMode(false);
                  } else {
                    onClose();
                  }
                }}
                className="p-2 -ml-1.5 text-white hover:bg-white/10 rounded-xl transition cursor-pointer shrink-0"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h2 className="text-base font-bold tracking-tight text-white leading-tight truncate">
                  {isEditMode
                    ? 'Edit Privacy Policy'
                    : isHi
                    ? 'गोपनीयता नीति'
                    : 'Privacy Policy'}
                </h2>
                <p className="text-[11px] text-[#93C5FD] font-medium leading-tight truncate">
                  {policy.appName || 'GAULE Calculator'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isVerifiedAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setIsEditMode((prev) => !prev);
                  }}
                  aria-label={isEditMode ? 'Preview Privacy Policy' : 'Edit Privacy Policy'}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                    isEditMode
                      ? 'bg-emerald-500 text-white'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  <span>{isEditMode ? 'View' : 'Edit'}</span>
                </button>
              )}

              {/* Hindi / English Language Switcher */}
              {!isEditMode && (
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
              )}
            </div>
          </div>
        </div>

        {/* Content Body (Focus Target) */}
        <div
          className="px-4 py-4 space-y-4 flex-1 overflow-y-auto select-text text-[#172B4D] dark:text-[#EFF4FB]"
          data-no-translate="true"
        >
          {localNotice && (
            <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-bold text-emerald-700 dark:text-emerald-300 text-center">
              {localNotice}
            </div>
          )}

          {isEditMode && isVerifiedAdmin ? (
            <PrivacyPolicyEditor
              variant="modal"
              showToast={handleToast}
              onSaved={() => setIsEditMode(false)}
              onCancel={() => setIsEditMode(false)}
            />
          ) : (
            <>
              {/* Shield Hero & Policy Title */}
              <div className="text-center pt-1 pb-1">
                <div className="w-14 h-14 mx-auto mb-2 rounded-2xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] flex items-center justify-center">
                  <ShieldCheck className="w-8 h-8 text-[#155EEF] dark:text-[#93C5FD]" />
                </div>

                <h3 className="text-lg font-extrabold text-[#172B4D] dark:text-[#EFF4FB] tracking-tight">
                  {isHi ? policy.titleHi : policy.titleEn}
                </h3>
                <p className="text-xs text-[#155EEF] dark:text-[#93C5FD] font-bold inline-flex items-center gap-1 mt-0.5">
                  <Languages className="w-3.5 h-3.5" />
                  <span>
                    {isHi
                      ? `अंतिम अपडेट: ${policy.lastUpdatedHi}`
                      : `Last Updated: ${policy.lastUpdatedEn}`}
                  </span>
                </p>
              </div>

              {/* Official Policy Metadata Card */}
              <div className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] text-[11px] text-[#667085] dark:text-[#94A3B8] space-y-1.5 font-medium">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{isHi ? 'ऐप का नाम:' : 'App Name:'}</span>
                  <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {policy.appName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {isHi ? 'डेवलपर / ऐप निर्माता:' : 'Developer / App Creator:'}
                  </span>
                  <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {policy.developerName || 'RAJAN KUMAR THAKUR'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1">
                    <Globe className="w-3 h-3" />
                    <span>{isHi ? 'आधिकारिक वेबसाइट:' : 'Official Website:'}</span>
                  </span>
                  <a
                    href={policy.officialWebsite}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline truncate"
                  >
                    {policy.officialWebsite}
                  </a>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1">
                    <Mail className="w-3 h-3" />
                    <span>{isHi ? 'संपर्क ईमेल:' : 'Contact Email:'}</span>
                  </span>
                  <a
                    href={`mailto:${policy.contactEmail}`}
                    className="font-bold text-[#155EEF] dark:text-[#93C5FD] hover:underline truncate"
                  >
                    {policy.contactEmail}
                  </a>
                </div>
                {policy.contactPhone && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold flex items-center gap-1">
                      <Phone className="w-3 h-3" />
                      <span>{isHi ? 'संपर्क फ़ोन:' : 'Support Phone:'}</span>
                    </span>
                    <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                      {policy.contactPhone}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{isHi ? 'अंतिम अपडेट:' : 'Last Updated:'}</span>
                  <span className="font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                    {isHi ? policy.lastUpdatedHi : policy.lastUpdatedEn}
                  </span>
                </div>
              </div>

              {/* Dynamic Editable Policy Sections */}
              <div className="space-y-3">
                {policy.sections.map((sec) => {
                  const title = isHi ? sec.titleHi : sec.titleEn;
                  const intro = isHi ? sec.introHi : sec.introEn;
                  const paragraphs = isHi ? sec.paragraphsHi : sec.paragraphsEn;
                  const bullets = isHi ? sec.bulletsHi : sec.bulletsEn;
                  const footerNotes = isHi ? sec.footerNoteHi : sec.footerNoteEn;

                  return (
                    <section
                      key={sec.id}
                      className="p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-2 text-[11px] text-[#475467] dark:text-[#CBD5E1] leading-relaxed font-medium"
                    >
                      <h4 className="text-xs font-extrabold text-[#172B4D] dark:text-[#EFF4FB]">
                        {title}
                      </h4>

                      {intro && <p>{intro}</p>}

                      {paragraphs?.map((para, idx) => (
                        <p key={idx}>{para}</p>
                      ))}

                      {bullets && bullets.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1">
                          {bullets.map((b, idx) => (
                            <li key={idx}>{b}</li>
                          ))}
                        </ul>
                      )}

                      {sec.subsections?.map((sub) => (
                        <div key={sub.id} className="pt-1 space-y-1">
                          <h5 className="text-[11px] font-bold text-[#172B4D] dark:text-[#EFF4FB]">
                            {isHi ? sub.headingHi : sub.headingEn}
                          </h5>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {(isHi ? sub.bulletsHi : sub.bulletsEn).map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      ))}

                      {footerNotes?.map((note, idx) => (
                        <p key={idx} className="text-[#667085] dark:text-[#94A3B8]">
                          {note}
                        </p>
                      ))}
                    </section>
                  );
                })}
              </div>

              {/* Brand Footer Card */}
              <div className="p-4 rounded-2xl bg-[#12316B] dark:bg-[#0F1B33] text-white text-center space-y-1 border border-[#0E2654] dark:border-[#1E325C]">
                <h5 className="text-sm font-extrabold tracking-wide">{policy.appName}</h5>
                <p className="text-[11px] text-[#DBEAFE] font-semibold">{policy.brandTagline}</p>
                <p className="text-[11px] text-[#93C5FD] font-medium">{policy.brandSubtitle}</p>
              </div>
            </>
          )}
        </div>

        {/* Footer with Last Updated Date */}
        <div className="p-3.5 text-center border-t border-[#E4EAF2] dark:border-[#22314F] flex-shrink-0 bg-white dark:bg-[#111B2E]">
          <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">
            {isHi
              ? `अंतिम अपडेट: ${policy.lastUpdatedHi} • ${policy.appName}`
              : `Last Updated: ${policy.lastUpdatedEn} • ${policy.appName}`}
          </p>
        </div>
      </div>
    </div>
  );
};
