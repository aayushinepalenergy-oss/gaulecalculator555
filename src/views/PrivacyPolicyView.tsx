import React, { useEffect, useState } from 'react';
import { ShieldCheck, Lock, Home, Languages, Mail, Phone, Globe } from 'lucide-react';
import { Language, PrivacyPolicyConfig } from '../types';
import { playTapSound } from '../utils/audio';
import { appConfigManager } from '../utils/appConfigManager';
import { normalizePrivacyPolicyConfig } from '../data/defaultPrivacyPolicy';

interface PrivacyPolicyViewProps {
  language: Language;
  onNavigateHome: () => void;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({
  language,
  onNavigateHome,
}) => {
  const [policyLang, setPolicyLang] = useState<'en' | 'hi'>(language === 'en' ? 'en' : 'hi');
  const [policy, setPolicy] = useState<PrivacyPolicyConfig>(() =>
    normalizePrivacyPolicyConfig(appConfigManager.getPrivacyPolicy())
  );

  useEffect(() => {
    const unsub = appConfigManager.subscribe((cfg) => {
      setPolicy(normalizePrivacyPolicyConfig(cfg.privacyPolicy));
    });
    return () => unsub();
  }, []);

  const isHi = policyLang === 'hi';
  const lastUpdatedText = isHi ? policy.lastUpdatedHi : policy.lastUpdatedEn;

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
                {isHi ? policy.titleHi : policy.titleEn}
              </h2>
              <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] inline-flex items-center gap-1 truncate max-w-full">
                <Languages className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {policy.appName} • {policy.officialWebsite}
                </span>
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

        <div className="neu-inset-sm rounded-xl p-3 text-xs text-[#68758A] dark:text-[#94A3B8] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span>{isHi ? 'ऐप नाम:' : 'Application:'}</span>
            <strong className="text-[#18243A] dark:text-[#EFF4FB]">{policy.appName}</strong>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{isHi ? 'डेवलपर:' : 'Developer:'}</span>
            <strong className="text-[#18243A] dark:text-[#EFF4FB]">
              {policy.developerName || 'RAJAN KUMAR THAKUR'}
            </strong>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{isHi ? 'अंतिम अपडेट:' : 'Last Updated:'}</span>
            <strong className="text-emerald-700 dark:text-emerald-400">
              {lastUpdatedText}
            </strong>
          </div>
          {(policy.contactEmail || policy.contactPhone || policy.officialWebsite) && (
            <div className="pt-1.5 mt-1.5 border-t border-slate-200/70 dark:border-slate-700/60 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
              {policy.officialWebsite && (
                <span className="inline-flex items-center gap-1">
                  <Globe className="w-3 h-3 text-[#2455C5] dark:text-[#7BA5FF]" aria-hidden="true" />
                  <span>{policy.officialWebsite}</span>
                </span>
              )}
              {policy.contactEmail && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="w-3 h-3 text-[#2455C5] dark:text-[#7BA5FF]" aria-hidden="true" />
                  <span>{policy.contactEmail}</span>
                </span>
              )}
              {policy.contactPhone && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-[#2455C5] dark:text-[#7BA5FF]" aria-hidden="true" />
                  <span>{policy.contactPhone}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <section className="neu-card rounded-2xl p-4 space-y-4 text-xs text-[#68758A] dark:text-[#94A3B8] leading-relaxed">
        {policy.sections.map((section) => {
          const title = isHi ? section.titleHi : section.titleEn;
          const intro = isHi ? section.introHi : section.introEn;
          const paragraphs = isHi ? section.paragraphsHi : section.paragraphsEn;
          const bullets = isHi ? section.bulletsHi : section.bulletsEn;
          const footerNotes = isHi ? section.footerNoteHi : section.footerNoteEn;
          const subsections = section.subsections || [];

          return (
            <div key={section.id} className="space-y-1.5">
              <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                {title}
              </h3>

              {intro && <p>{intro}</p>}

              {paragraphs &&
                paragraphs.map((p, idx) => (
                  <p key={`${section.id}-p-${idx}`}>{p}</p>
                ))}

              {bullets && bullets.length > 0 && (
                <ul className="list-disc pl-5 space-y-1">
                  {bullets.map((b, idx) => (
                    <li key={`${section.id}-b-${idx}`}>{b}</li>
                  ))}
                </ul>
              )}

              {subsections.map((sub, subIdx) => {
                const subHeading = isHi ? sub.headingHi : sub.headingEn;
                const subBullets = isHi ? sub.bulletsHi : sub.bulletsEn;
                return (
                  <div
                    key={sub.id || `${section.id}-sub-${subIdx}`}
                    className="pt-1 pl-2 border-l-2 border-[#2455C5]/25 dark:border-[#7BA5FF]/25 space-y-1"
                  >
                    {subHeading && (
                      <h4 className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
                        {subHeading}
                      </h4>
                    )}
                    {subBullets && subBullets.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1">
                        {subBullets.map((sb, sbIdx) => (
                          <li key={`${section.id}-sub-${subIdx}-b-${sbIdx}`}>{sb}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}

              {footerNotes &&
                footerNotes.length > 0 &&
                footerNotes.map((fn, fnIdx) => (
                  <p
                    key={`${section.id}-fn-${fnIdx}`}
                    className="font-semibold text-[#18243A] dark:text-[#EFF4FB]"
                  >
                    {fn}
                  </p>
                ))}
            </div>
          );
        })}

        <div className="p-3 rounded-xl neu-inset-sm flex items-center gap-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">
          <Lock className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p>{policy.brandTagline}</p>
            {policy.brandSubtitle && (
              <p className="text-[11px] font-medium text-[#68758A] dark:text-[#94A3B8]">
                {policy.brandSubtitle}
              </p>
            )}
          </div>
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
