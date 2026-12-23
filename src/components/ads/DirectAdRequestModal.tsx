/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Contact for Advertisement Modal
 * Separate Direct Sponsorship portal for advertisers (100% separate from Google AdMob):
 *  - Tab 1: Submit Ad Request (Business details, Format, Dates, Budget, Image/Video Upload)
 *  - Tab 2: My Request Status (Live Pending / Approved / Rejected / Published tracking + metrics)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Film,
  Image as ImageIcon,
  LogIn,
  Megaphone,
  RefreshCw,
  Send,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';
import { Language, UserProfile } from '../../types';
import {
  DirectAdCampaign,
  DirectAdCurrency,
  DirectAdFormat,
  DirectAdPlacement,
  DirectAdRequest,
} from '../../types/directAds';
import {
  toIsoDateLocal,
  validateDirectAdMediaFile,
  validateDirectAdRequestInput,
} from '../../utils/directAdsEngine';
import { directAdsService } from '../../utils/directAdsService';
import { pick5 } from '../../utils/i18nHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';

interface DirectAdRequestModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  user: UserProfile | null;
  onOpenLoginModal?: () => void;
  showToast: (msg: string) => void;
}

const STATUS_STYLE: Record<
  DirectAdRequest['status'],
  { label: string; cls: string; icon: any }
> = {
  pending: {
    label: 'Pending Review',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
    icon: Clock,
  },
  approved: {
    label: 'Approved',
    cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300',
    icon: CheckCircle2,
  },
  rejected: {
    label: 'Rejected',
    cls: 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300',
    icon: XCircle,
  },
  published: {
    label: 'Published Live',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
    icon: CheckCircle2,
  },
};

export const DirectAdRequestModal: React.FC<DirectAdRequestModalProps> = ({
  isOpen,
  onClose,
  language,
  user,
  onOpenLoginModal,
  showToast,
}) => {
  const [tab, setTab] = useState<'form' | 'status'>('form');
  const today = useMemo(() => toIsoDateLocal(), []);
  const nextWeek = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return toIsoDateLocal(d);
  }, []);

  const [businessName, setBusinessName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [email, setEmail] = useState(() => (user && !user.isGuest && user.email ? user.email : ''));
  const [adTitle, setAdTitle] = useState('');
  const [adDetails, setAdDetails] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [format, setFormat] = useState<DirectAdFormat>('banner');
  const [placement, setPlacement] = useState<DirectAdPlacement>('home');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(nextWeek);
  const [budgetAmount, setBudgetAmount] = useState('');
  const [currency, setCurrency] = useState<DirectAdCurrency>('NPR');

  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdRequest, setCreatedRequest] = useState<DirectAdRequest | null>(null);

  const [myRequests, setMyRequests] = useState<DirectAdRequest[]>([]);
  const [campaigns, setCampaigns] = useState<DirectAdCampaign[]>(() =>
    directAdsService.getCachedCampaigns()
  );
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const isSignedInReal = Boolean(user && !user.isGuest);

  useEffect(() => {
    if (user && !user.isGuest && user.email && !email) setEmail(user.email);
  }, [user, email]);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = directAdsService.subscribeCampaigns(setCampaigns);
    return unsub;
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    };
  }, [mediaPreviewUrl]);

  const loadMyRequests = async () => {
    if (!isSignedInReal) return;
    setLoadingStatus(true);
    setStatusError(null);
    const res = await directAdsService.fetchMyRequests();
    setLoadingStatus(false);
    if (res.success && res.data) {
      setMyRequests(res.data);
    } else {
      setStatusError(res.error || 'Could not load requests.');
    }
  };

  useEffect(() => {
    if (isOpen && tab === 'status' && isSignedInReal) {
      void loadMyRequests();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, tab, isSignedInReal]);

  if (!isOpen) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const check = validateDirectAdMediaFile({ type: file.type, size: file.size });
    if (!check.valid) {
      setMediaError(check.error || 'Invalid file.');
      setMediaFile(null);
      if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
      setMediaPreviewUrl(null);
      return;
    }
    setMediaError(null);
    setMediaFile(file);
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setMediaPreviewUrl(URL.createObjectURL(file));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    playTapSound();
    setFormError(null);
    setCreatedRequest(null);

    if (!isSignedInReal) {
      setFormError('Request bhejne ke liye pehle Google Account se Sign In karein.');
      return;
    }

    const numericBudget = Number(budgetAmount || 0);
    const check = validateDirectAdRequestInput({
      businessName,
      contactNumber,
      email,
      adTitle,
      adDetails,
      targetUrl,
      format,
      placement,
      requestedStartDate: startDate,
      requestedEndDate: endDate,
      budgetAmount: numericBudget,
      currency,
    });
    if (!check.valid) {
      setFormError(Object.values(check.errors)[0]);
      return;
    }

    setSubmitting(true);
    setUploadPct(0);
    try {
      const res = await directAdsService.submitAdRequest({
        businessName,
        contactNumber,
        email,
        adTitle,
        adDetails,
        targetUrl,
        format,
        placement,
        requestedStartDate: startDate,
        requestedEndDate: endDate,
        budgetAmount: numericBudget,
        currency,
        mediaFile,
        onUploadProgress: setUploadPct,
      });
      if (res.success && res.data) {
        playSuccessSound();
        setCreatedRequest(res.data);
        setBusinessName('');
        setContactNumber('');
        setAdTitle('');
        setAdDetails('');
        setTargetUrl('');
        setBudgetAmount('');
        setMediaFile(null);
        if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
        setMediaPreviewUrl(null);
        setUploadPct(0);
        showToast(`Request submitted! Code: ${res.data.trackingCode}`);
      } else {
        setFormError(res.error || 'Submission failed.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const campaignById = new Map<string, DirectAdCampaign>(campaigns.map((c) => [c.id, c]));

  return (
    <div className="fixed inset-0 z-[80] bg-[#0F172A]/65 flex items-center justify-center p-3 sm:p-4">
      <div
        data-no-translate="true"
        className="w-full max-w-lg max-h-[82dvh] bg-[#EAF0F8] dark:bg-[#151E2E] rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="neu-blue-panel px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <Megaphone className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold leading-tight truncate">
                {pick5(language, {
                  en: 'Contact for Advertisement',
                  hi: 'विज्ञापन के लिए संपर्क करें',
                  bho: 'विज्ञापन खातिर संपर्क करीं',
                  mai: 'विज्ञापन लेल संपर्क करू',
                  ne: 'विज्ञापनको लागि सम्पर्क गर्नुहोस्',
                })}
              </h2>
              <p className="text-[10px] text-[#DCE7FF] truncate">
                Direct Sponsorship • Image, Native &amp; Sponsored Video
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-3 shrink-0">
          <div className="neu-inset rounded-2xl p-1 grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setTab('form');
              }}
              className={`min-h-[38px] rounded-xl text-xs font-extrabold cursor-pointer ${
                tab === 'form'
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              Ad Request Form
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setTab('status');
              }}
              className={`min-h-[38px] rounded-xl text-xs font-extrabold cursor-pointer ${
                tab === 'status'
                  ? 'neu-btn-blue text-white'
                  : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              My Request Status
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {!isSignedInReal && (
            <div className="neu-card rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 border border-amber-300/70 dark:border-amber-800/60">
              <div className="text-[11px] text-[#18243A] dark:text-[#E2E8F0] leading-snug">
                <strong>Google Sign-In Zaroori Hai:</strong> Request bhejne, Image/Video upload karne aur apna live approval status dekhne ke liye login karein.
              </div>
              {onOpenLoginModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLoginModal();
                  }}
                  className="neu-btn-blue min-h-[36px] px-3.5 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Sign In
                </button>
              )}
            </div>
          )}

          {tab === 'form' && (
            <form onSubmit={handleSubmit} className="space-y-3">
              {createdRequest && (
                <div className="rounded-2xl p-3.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Request Submitted Successfully!
                  </div>
                  <p className="text-[11px] text-emerald-800 dark:text-emerald-300 leading-snug">
                    Tracking Code:{' '}
                    <span className="font-mono font-extrabold bg-white/80 dark:bg-slate-900 px-1.5 py-0.5 rounded">
                      {createdRequest.trackingCode}
                    </span>
                    <br />
                    Admin approval ke baad aapka advertisement live publish hoga. Status &quot;My Request Status&quot; tab me dekhein.
                  </p>
                </div>
              )}

              {formError && (
                <div className="rounded-xl p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 flex items-start gap-2 text-[11px] font-semibold text-red-900 dark:text-red-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Business Name *
                  </span>
                  <input
                    required
                    type="text"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="e.g. Himalayan Dairy"
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Contact Number *
                  </span>
                  <input
                    required
                    type="tel"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    placeholder="+977 98XXXXXXXX"
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                  />
                </label>
              </div>

              <label className="space-y-1 block">
                <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                  Email Address *
                </span>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="business@example.com"
                  className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                  Advertisement Headline / Title *
                </span>
                <input
                  required
                  type="text"
                  value={adTitle}
                  onChange={(e) => setAdTitle(e.target.value)}
                  placeholder="e.g. Fresh Ghee & Paneer Offer"
                  className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                  Advertisement Details *
                </span>
                <textarea
                  required
                  rows={3}
                  value={adDetails}
                  onChange={(e) => setAdDetails(e.target.value)}
                  placeholder="Offer details, location, target audience ya call-to-action..."
                  className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none resize-none"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                  Website / WhatsApp Link (Optional, https://)
                </span>
                <input
                  type="url"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://wa.me/97798XXXXXXXX"
                  className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Ad Format
                  </span>
                  <select
                    value={format}
                    onChange={(e) => setFormat(e.target.value as DirectAdFormat)}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-[#EAF0F8] dark:bg-[#151E2E] outline-none"
                  >
                    <option value="banner">Banner Ad</option>
                    <option value="native">Native Sponsored Card</option>
                    <option value="sponsored_video">Sponsored Video</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Preferred Placement
                  </span>
                  <select
                    value={placement}
                    onChange={(e) => setPlacement(e.target.value as DirectAdPlacement)}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-[#EAF0F8] dark:bg-[#151E2E] outline-none"
                  >
                    <option value="home">Home Screen</option>
                    <option value="tools">All Tools Screen</option>
                    <option value="history">History Screen</option>
                    <option value="all">All Eligible Screens</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Start Date
                  </span>
                  <input
                    required
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    End Date
                  </span>
                  <input
                    required
                    type="date"
                    value={endDate}
                    min={startDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <label className="col-span-2 space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Proposed Budget
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={budgetAmount}
                    onChange={(e) => setBudgetAmount(e.target.value)}
                    placeholder="e.g. 5000"
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-transparent outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0]">
                    Currency
                  </span>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as DirectAdCurrency)}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-xs bg-[#EAF0F8] dark:bg-[#151E2E] outline-none"
                  >
                    <option value="NPR">NPR</option>
                    <option value="INR">INR</option>
                  </select>
                </label>
              </div>

              {/* Image / Video Upload */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-[#18243A] dark:text-[#E2E8F0] block">
                  Upload Ad Image (≤10MB) or Video (MP4/WebM ≤35MB)
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/mp4,video/webm,video/quicktime"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[54px] rounded-2xl neu-btn border border-dashed border-[#2455C5]/40 p-3 flex items-center justify-center gap-2 text-xs font-bold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
                >
                  <UploadCloud className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {mediaFile ? mediaFile.name : 'Choose Image or Sponsored Video'}
                  </span>
                </button>
                {mediaError && (
                  <p className="text-[10px] font-semibold text-red-600 dark:text-red-400">
                    {mediaError}
                  </p>
                )}
                {mediaPreviewUrl && mediaFile && (
                  <div className="rounded-xl overflow-hidden border border-slate-300 dark:border-slate-700 bg-black/5 relative">
                    {mediaFile.type.startsWith('video/') ? (
                      <video
                        src={mediaPreviewUrl}
                        controls
                        className="w-full max-h-44 object-contain bg-black"
                      />
                    ) : (
                      <img
                        src={mediaPreviewUrl}
                        alt="Preview"
                        className="w-full max-h-44 object-contain"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMediaFile(null);
                        URL.revokeObjectURL(mediaPreviewUrl);
                        setMediaPreviewUrl(null);
                      }}
                      className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      aria-label="Remove media"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {submitting && uploadPct > 0 && uploadPct < 100 && (
                  <div className="space-y-1">
                    <div className="h-2 rounded-full bg-slate-300 dark:bg-slate-700 overflow-hidden">
                      <div
                        className="h-full bg-[#2455C5] transition-all"
                        style={{ width: `${uploadPct}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-center font-bold text-[#2455C5]">
                      Uploading creative... {uploadPct}%
                    </p>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || !isSignedInReal}
                className="neu-btn-blue w-full min-h-[44px] rounded-2xl text-xs font-extrabold text-white flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                {submitting ? 'Submitting Request...' : 'Submit Advertisement Request'}
              </button>
            </form>
          )}

          {tab === 'status' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8]">
                  Aapke submitted advertisement requests
                </p>
                <button
                  type="button"
                  onClick={() => void loadMyRequests()}
                  disabled={loadingStatus || !isSignedInReal}
                  className="neu-btn min-h-[32px] px-2.5 rounded-xl text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingStatus ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {statusError && (
                <div className="rounded-xl p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                  {statusError}
                </div>
              )}

              {!loadingStatus && isSignedInReal && myRequests.length === 0 && (
                <div className="neu-card rounded-2xl p-6 text-center text-xs text-[#68758A] dark:text-[#94A3B8]">
                  Abhi tak aapne koi advertisement request submit nahi ki hai.
                </div>
              )}

              {myRequests.map((req) => {
                const badge = STATUS_STYLE[req.status];
                const Icon = badge.icon;
                const liveCamp = req.publishedCampaignId
                  ? campaignById.get(req.publishedCampaignId)
                  : undefined;
                return (
                  <div key={req.id} className="neu-card rounded-2xl p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                          {req.adTitle}
                        </div>
                        <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                          {req.businessName} • Code:{' '}
                          <span className="font-mono font-bold">{req.trackingCode}</span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${badge.cls}`}
                      >
                        <Icon className="w-3 h-3" />
                        {badge.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                      <span className="inline-flex items-center gap-1 uppercase font-bold">
                        {req.format === 'sponsored_video' ? (
                          <Film className="w-3 h-3" />
                        ) : (
                          <ImageIcon className="w-3 h-3" />
                        )}
                        {req.format.replace('_', ' ')}
                      </span>
                      <span>• {req.requestedStartDate} to {req.requestedEndDate}</span>
                      <span>• {req.currency} {req.budgetAmount}</span>
                    </div>

                    {req.adminNote && (
                      <div className="rounded-xl p-2 bg-white/50 dark:bg-slate-800/60 text-[11px] text-[#18243A] dark:text-slate-200">
                        <strong>Admin Note:</strong> {req.adminNote}
                      </div>
                    )}

                    {liveCamp && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div className="rounded-xl p-2 bg-emerald-50 dark:bg-emerald-950/40 text-center">
                          <div className="text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                            Impressions
                          </div>
                          <div className="text-sm font-extrabold text-emerald-900 dark:text-emerald-100">
                            {liveCamp.impressions}
                          </div>
                        </div>
                        <div className="rounded-xl p-2 bg-blue-50 dark:bg-blue-950/40 text-center">
                          <div className="text-[9px] font-bold text-blue-700 dark:text-blue-300">
                            Clicks
                          </div>
                          <div className="text-sm font-extrabold text-blue-900 dark:text-blue-100">
                            {liveCamp.clicks}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
