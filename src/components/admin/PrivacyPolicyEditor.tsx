import React, { useEffect, useState } from 'react';
import {
  Save,
  RotateCcw,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  FileText,
  Globe,
  Calendar,
  AlertTriangle,
  X,
} from 'lucide-react';
import type {
  PrivacyPolicyConfig,
  PrivacyPolicySectionConfig,
  PrivacyPolicySubsectionConfig,
} from '../../types';
import { appConfigManager } from '../../utils/appConfigManager';
import {
  DEFAULT_PRIVACY_POLICY,
  normalizePrivacyPolicyConfig,
} from '../../data/defaultPrivacyPolicy';
import { playSuccessSound, playTapSound } from '../../utils/audio';

interface PrivacyPolicyEditorProps {
  showToast: (msg: string) => void;
  variant?: 'admin' | 'modal';
  onSaved?: () => void;
  onCancel?: () => void;
}

const linesToArray = (raw: string): string[] =>
  raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

const arrayToLines = (arr?: string[]): string => (Array.isArray(arr) ? arr.join('\n') : '');

export const PrivacyPolicyEditor: React.FC<PrivacyPolicyEditorProps> = ({
  showToast,
  variant = 'admin',
  onSaved,
  onCancel,
}) => {
  const [draft, setDraft] = useState<PrivacyPolicyConfig>(() =>
    normalizePrivacyPolicyConfig(appConfigManager.getPrivacyPolicy())
  );
  const [expandedSectionIds, setExpandedSectionIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    return appConfigManager.subscribe((cfg) => {
      setDraft(normalizePrivacyPolicyConfig(cfg.privacyPolicy));
    });
  }, []);

  const isModal = variant === 'modal';
  const cardCls = isModal
    ? 'p-3.5 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-3 text-xs text-[#172B4D] dark:text-[#EFF4FB]'
    : 'admin-glass-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs text-slate-100';
  const inputCls = isModal
    ? 'w-full min-h-[38px] px-3 py-2 rounded-xl bg-[#F7F9FC] dark:bg-[#0B1220] border border-[#D0D7E2] dark:border-[#263656] text-xs text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-blue-500'
    : 'neu-inset w-full min-h-[40px] px-3 py-2 rounded-xl text-xs text-slate-100 outline-none focus:border-sky-400';
  const labelCls = isModal
    ? 'block text-[11px] font-bold text-[#475467] dark:text-[#94A3B8] mb-1'
    : 'block text-[11px] font-bold text-slate-400 mb-1';

  const handleSetTodayDate = () => {
    playTapSound();
    const now = new Date();
    const enDate = now.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });
    const hiDate = now.toLocaleDateString('hi-IN', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    setDraft((prev) => ({
      ...prev,
      lastUpdatedEn: enDate,
      lastUpdatedHi: hiDate,
    }));
  };

  const updateSection = (
    idx: number,
    updater: (sec: PrivacyPolicySectionConfig) => PrivacyPolicySectionConfig
  ) => {
    setDraft((prev) => {
      const next = [...prev.sections];
      next[idx] = updater(next[idx]);
      return { ...prev, sections: next };
    });
  };

  const moveSection = (idx: number, dir: -1 | 1) => {
    playTapSound();
    setDraft((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.sections.length) return prev;
      const next = [...prev.sections];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return { ...prev, sections: next };
    });
  };

  const addSection = () => {
    playTapSound();
    const id = `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextNum = draft.sections.length + 1;
    const newSec: PrivacyPolicySectionConfig = {
      id,
      titleEn: `${nextNum}. New Policy Section`,
      titleHi: `${nextNum}. नया अनुभाग`,
      introEn: '',
      introHi: '',
      paragraphsEn: ['Write English policy details here.'],
      paragraphsHi: ['यहाँ हिंदी नीति विवरण लिखें।'],
      bulletsEn: [],
      bulletsHi: [],
      footerNoteEn: [],
      footerNoteHi: [],
      subsections: [],
    };
    setDraft((prev) => ({ ...prev, sections: [...prev.sections, newSec] }));
    setExpandedSectionIds((prev) => ({ ...prev, [id]: true }));
  };

  const removeSection = (idx: number) => {
    playTapSound();
    if (draft.sections.length <= 1) {
      showToast('At least 1 section is required in Privacy Policy');
      return;
    }
    setDraft((prev) => ({
      ...prev,
      sections: prev.sections.filter((_, i) => i !== idx),
    }));
  };

  const addSubsection = (secIdx: number) => {
    playTapSound();
    updateSection(secIdx, (sec) => {
      const subs = sec.subsections || [];
      const newSub: PrivacyPolicySubsectionConfig = {
        id: `sub_${Date.now()}_${subs.length + 1}`,
        headingEn: `Sub-section ${subs.length + 1}`,
        headingHi: `उप-अनुभाग ${subs.length + 1}`,
        bulletsEn: ['Point 1'],
        bulletsHi: ['बिंदु 1'],
      };
      return { ...sec, subsections: [...subs, newSub] };
    });
  };

  const updateSubsection = (
    secIdx: number,
    subIdx: number,
    updater: (sub: PrivacyPolicySubsectionConfig) => PrivacyPolicySubsectionConfig
  ) => {
    updateSection(secIdx, (sec) => {
      const subs = [...(sec.subsections || [])];
      subs[subIdx] = updater(subs[subIdx]);
      return { ...sec, subsections: subs };
    });
  };

  const removeSubsection = (secIdx: number, subIdx: number) => {
    playTapSound();
    updateSection(secIdx, (sec) => ({
      ...sec,
      subsections: (sec.subsections || []).filter((_, i) => i !== subIdx),
    }));
  };

  const handleSave = async () => {
    playTapSound();
    setSaving(true);
    try {
      const res = await appConfigManager.updatePrivacyPolicy(draft);
      if (res.success) {
        playSuccessSound();
        showToast('Privacy Policy saved & synced live!');
        onSaved?.();
      } else {
        showToast(res.error || 'Failed to save Privacy Policy');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    playTapSound();
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setSaving(true);
    try {
      const res = await appConfigManager.resetPrivacyPolicy();
      if (res.success) {
        setDraft(normalizePrivacyPolicyConfig(DEFAULT_PRIVACY_POLICY));
        setConfirmReset(false);
        playSuccessSound();
        showToast('Privacy Policy reset to default content');
      } else {
        showToast(res.error || 'Failed to reset Privacy Policy');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Top Action Bar */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className={`w-4 h-4 shrink-0 ${isModal ? 'text-blue-600' : 'text-sky-400'}`} />
            <div>
              <h3 className="text-sm font-extrabold">Privacy Policy Content Editor</h3>
              <p className={`text-[11px] ${isModal ? 'text-[#667085] dark:text-[#94A3B8]' : 'text-slate-400'}`}>
                Edit titles, contact details, dates, and all English &amp; Hindi sections.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onCancel && (
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  onCancel();
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                  isModal
                    ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    : 'bg-slate-800 border-slate-700 text-slate-200'
                }`}
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Privacy Policy'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* General & Contact Metadata */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className={`text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 ${isModal ? 'text-blue-600 dark:text-sky-400' : 'text-sky-400'}`}>
            <Globe className="w-4 h-4" />
            <span>Header, Contact &amp; Footer Info</span>
          </h4>
          <button
            type="button"
            onClick={handleSetTodayDate}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
              isModal
                ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                : 'bg-sky-500/15 border-sky-400/35 text-sky-300'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Set Today&apos;s Date</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>Title (English)</label>
            <input
              type="text"
              value={draft.titleEn}
              onChange={(e) => setDraft({ ...draft, titleEn: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Title (Hindi)</label>
            <input
              type="text"
              value={draft.titleHi}
              onChange={(e) => setDraft({ ...draft, titleHi: e.target.value })}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>App Name</label>
            <input
              type="text"
              value={draft.appName}
              onChange={(e) => setDraft({ ...draft, appName: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Developer / App Creator</label>
            <input
              type="text"
              value={draft.developerName}
              onChange={(e) => setDraft({ ...draft, developerName: e.target.value })}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Official Website URL</label>
            <input
              type="url"
              value={draft.officialWebsite}
              onChange={(e) => setDraft({ ...draft, officialWebsite: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Contact Email</label>
            <input
              type="email"
              value={draft.contactEmail}
              onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value })}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Contact Phone (Optional)</label>
            <input
              type="text"
              value={draft.contactPhone || ''}
              onChange={(e) => setDraft({ ...draft, contactPhone: e.target.value })}
              placeholder="+977..."
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelCls}>Last Updated (EN)</label>
              <input
                type="text"
                value={draft.lastUpdatedEn}
                onChange={(e) => setDraft({ ...draft, lastUpdatedEn: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Last Updated (HI)</label>
              <input
                type="text"
                value={draft.lastUpdatedHi}
                onChange={(e) => setDraft({ ...draft, lastUpdatedHi: e.target.value })}
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <label className={labelCls}>Brand Tagline</label>
            <input
              type="text"
              value={draft.brandTagline}
              onChange={(e) => setDraft({ ...draft, brandTagline: e.target.value })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Brand Subtitle</label>
            <input
              type="text"
              value={draft.brandSubtitle}
              onChange={(e) => setDraft({ ...draft, brandSubtitle: e.target.value })}
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Sections List */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className={`text-xs font-extrabold uppercase tracking-wider ${isModal ? 'text-blue-600 dark:text-sky-400' : 'text-sky-400'}`}>
            Policy Sections ({draft.sections.length})
          </h4>
          <button
            type="button"
            onClick={addSection}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Section</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {draft.sections.map((sec, idx) => {
            const isOpen = Boolean(expandedSectionIds[sec.id]);
            return (
              <div
                key={sec.id}
                className={`rounded-xl border p-3 space-y-3 ${
                  isModal
                    ? 'bg-[#F8FAFD] dark:bg-[#0D1628] border-[#E4EAF2] dark:border-[#22314F]'
                    : 'bg-[#070E1D] border-slate-800'
                }`}
              >
                {/* Section Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setExpandedSectionIds((prev) => ({ ...prev, [sec.id]: !isOpen }));
                    }}
                    className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                  >
                    <span className="px-2 py-0.5 rounded-md bg-blue-600/20 text-blue-500 dark:text-sky-300 text-[10px] font-extrabold shrink-0">
                      #{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{sec.titleEn}</p>
                      <p className={`text-[10px] truncate ${isModal ? 'text-[#667085] dark:text-[#94A3B8]' : 'text-slate-400'}`}>
                        {sec.titleHi}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveSection(idx, -1)}
                      disabled={idx === 0}
                      aria-label="Move section up"
                      className="p-1.5 rounded-lg border border-slate-600/30 hover:bg-slate-500/15 disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSection(idx, 1)}
                      disabled={idx === draft.sections.length - 1}
                      aria-label="Move section down"
                      className="p-1.5 rounded-lg border border-slate-600/30 hover:bg-slate-500/15 disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSection(idx)}
                      aria-label="Delete section"
                      className="p-1.5 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/15 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSectionIds((prev) => ({ ...prev, [sec.id]: !isOpen }))
                      }
                      className="px-2.5 py-1 rounded-lg bg-blue-600/15 text-blue-600 dark:text-sky-300 text-[11px] font-bold cursor-pointer"
                    >
                      {isOpen ? 'Hide' : 'Edit'}
                    </button>
                  </div>
                </div>

                {/* Expanded Section Fields */}
                {isOpen && (
                  <div className="pt-2 border-t border-slate-700/20 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className={labelCls}>Section Title (English)</label>
                        <input
                          type="text"
                          value={sec.titleEn}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({ ...s, titleEn: e.target.value }))
                          }
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Section Title (Hindi)</label>
                        <input
                          type="text"
                          value={sec.titleHi}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({ ...s, titleHi: e.target.value }))
                          }
                          className={inputCls}
                        />
                      </div>

                      <div>
                        <label className={labelCls}>Intro Line (English, Optional)</label>
                        <input
                          type="text"
                          value={sec.introEn || ''}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({ ...s, introEn: e.target.value }))
                          }
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Intro Line (Hindi, Optional)</label>
                        <input
                          type="text"
                          value={sec.introHi || ''}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({ ...s, introHi: e.target.value }))
                          }
                          className={inputCls}
                        />
                      </div>

                      <div>
                        <label className={labelCls}>Paragraphs (English — 1 per line)</label>
                        <textarea
                          rows={3}
                          value={arrayToLines(sec.paragraphsEn)}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({
                              ...s,
                              paragraphsEn: linesToArray(e.target.value),
                            }))
                          }
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Paragraphs (Hindi — 1 per line)</label>
                        <textarea
                          rows={3}
                          value={arrayToLines(sec.paragraphsHi)}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({
                              ...s,
                              paragraphsHi: linesToArray(e.target.value),
                            }))
                          }
                          className={inputCls}
                        />
                      </div>

                      <div>
                        <label className={labelCls}>Bullet Points (English — 1 per line)</label>
                        <textarea
                          rows={4}
                          value={arrayToLines(sec.bulletsEn)}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({
                              ...s,
                              bulletsEn: linesToArray(e.target.value),
                            }))
                          }
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Bullet Points (Hindi — 1 per line)</label>
                        <textarea
                          rows={4}
                          value={arrayToLines(sec.bulletsHi)}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({
                              ...s,
                              bulletsHi: linesToArray(e.target.value),
                            }))
                          }
                          className={inputCls}
                        />
                      </div>

                      <div>
                        <label className={labelCls}>Footer Notes (English — 1 per line)</label>
                        <textarea
                          rows={2}
                          value={arrayToLines(sec.footerNoteEn)}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({
                              ...s,
                              footerNoteEn: linesToArray(e.target.value),
                            }))
                          }
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Footer Notes (Hindi — 1 per line)</label>
                        <textarea
                          rows={2}
                          value={arrayToLines(sec.footerNoteHi)}
                          onChange={(e) =>
                            updateSection(idx, (s) => ({
                              ...s,
                              footerNoteHi: linesToArray(e.target.value),
                            }))
                          }
                          className={inputCls}
                        />
                      </div>
                    </div>

                    {/* Subsections Editor */}
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-bold">
                          Subsections ({(sec.subsections || []).length})
                        </p>
                        <button
                          type="button"
                          onClick={() => addSubsection(idx)}
                          className="px-2 py-1 rounded-lg bg-slate-700/20 hover:bg-slate-700/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Subsection</span>
                        </button>
                      </div>

                      {(sec.subsections || []).map((sub, subIdx) => (
                        <div
                          key={sub.id}
                          className="rounded-xl border border-slate-700/30 p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-extrabold text-sky-400">
                              Subsection #{subIdx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeSubsection(idx, subIdx)}
                              className="text-[11px] text-rose-500 font-bold hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={sub.headingEn}
                              placeholder="Heading (English)"
                              onChange={(e) =>
                                updateSubsection(idx, subIdx, (sb) => ({
                                  ...sb,
                                  headingEn: e.target.value,
                                }))
                              }
                              className={inputCls}
                            />
                            <input
                              type="text"
                              value={sub.headingHi}
                              placeholder="Heading (Hindi)"
                              onChange={(e) =>
                                updateSubsection(idx, subIdx, (sb) => ({
                                  ...sb,
                                  headingHi: e.target.value,
                                }))
                              }
                              className={inputCls}
                            />
                            <textarea
                              rows={3}
                              value={arrayToLines(sub.bulletsEn)}
                              placeholder="English bullets (1 per line)"
                              onChange={(e) =>
                                updateSubsection(idx, subIdx, (sb) => ({
                                  ...sb,
                                  bulletsEn: linesToArray(e.target.value),
                                }))
                              }
                              className={inputCls}
                            />
                            <textarea
                              rows={3}
                              value={arrayToLines(sub.bulletsHi)}
                              placeholder="Hindi bullets (1 per line)"
                              onChange={(e) =>
                                updateSubsection(idx, subIdx, (sb) => ({
                                  ...sb,
                                  bulletsHi: linesToArray(e.target.value),
                                }))
                              }
                              className={inputCls}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Save & Reset Controls */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              disabled={saving}
              className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                confirmReset
                  ? 'bg-rose-600 text-white border-rose-500'
                  : 'border-rose-500/35 text-rose-500 hover:bg-rose-500/10'
              }`}
            >
              {confirmReset ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>{confirmReset ? 'Click Again to Confirm Reset' : 'Reset to Default'}</span>
            </button>
            {confirmReset && (
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="text-xs font-bold text-slate-400 hover:underline cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save & Publish Privacy Policy'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
