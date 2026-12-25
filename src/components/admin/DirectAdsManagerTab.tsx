/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Admin Panel: Direct Ads Manager
 * 100% separate from Google AdMob (`AdMobAdsManagerTab`).
 *
 * Modules:
 * - Separate Direct Revenue & Reporting KPIs (Zero fake stats, never mixed with AdMob)
 * - Requests Queue: Review, Approve, Reject (with Admin Note), Publish Live
 * - Published Campaigns: Create manually (with Image/Video upload), Edit, ON/OFF, Delete, Auto-Expiry
 * - Advertiser History: Grouped campaign & revenue history per advertiser
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  CheckCircle2,
  Clock,
  Edit3,
  Film,
  Image as ImageIcon,
  Layers,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Trash2,
  UploadCloud,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { Language, UserProfile } from '../../types';
import {
  DirectAdCampaign,
  DirectAdCurrency,
  DirectAdFormat,
  DirectAdMediaType,
  DirectAdPlacement,
  DirectAdRequest,
} from '../../types/directAds';
import {
  calculateCtrPercent,
  getDirectAdLifecycle,
  groupCampaignsByAdvertiser,
  summarizeDirectAds,
  toIsoDateLocal,
  validateDirectAdMediaFile,
} from '../../utils/directAdsEngine';
import { directAdsService } from '../../utils/directAdsService';
import { playSuccessSound, playTapSound } from '../../utils/audio';

interface DirectAdsManagerTabProps {
  language: Language;
  user: UserProfile;
  showToast: (msg: string) => void;
}

type SubTab = 'requests' | 'campaigns' | 'advertisers';

const LIFECYCLE_BADGE = {
  active: { label: 'ACTIVE', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300' },
  scheduled: { label: 'SCHEDULED', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300' },
  expired: { label: 'EXPIRED', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300' },
  paused: { label: 'OFF / PAUSED', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300' },
} as const;

interface CampaignFormState {
  id?: string;
  requestId: string;
  advertiserUid: string;
  advertiserEmail: string;
  businessName: string;
  contactNumber: string;
  adTitle: string;
  adDetails: string;
  targetUrl: string;
  format: DirectAdFormat;
  placement: DirectAdPlacement;
  mediaType: DirectAdMediaType;
  mediaUrl: string;
  mediaStoragePath: string;
  startDate: string;
  endDate: string;
  enabled: boolean;
  agreedAmount: string;
  currency: DirectAdCurrency;
  priority: number;
  impressions: number;
  clicks: number;
  createdAt?: number;
}

function emptyCampaignForm(): CampaignFormState {
  const start = toIsoDateLocal();
  const endD = new Date();
  endD.setDate(endD.getDate() + 14);
  return {
    requestId: '',
    advertiserUid: '',
    advertiserEmail: '',
    businessName: '',
    contactNumber: '',
    adTitle: '',
    adDetails: '',
    targetUrl: '',
    format: 'banner',
    placement: 'home',
    mediaType: 'none',
    mediaUrl: '',
    mediaStoragePath: '',
    startDate: start,
    endDate: toIsoDateLocal(endD),
    enabled: true,
    agreedAmount: '0',
    currency: 'NPR',
    priority: 5,
    impressions: 0,
    clicks: 0,
  };
}

export const DirectAdsManagerTab: React.FC<DirectAdsManagerTabProps> = ({ showToast }) => {
  const [subTab, setSubTab] = useState<SubTab>('requests');
  const [requests, setRequests] = useState<DirectAdRequest[]>([]);
  const [campaigns, setCampaigns] = useState<DirectAdCampaign[]>(() =>
    directAdsService.getCachedCampaigns()
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});

  // Create/Edit campaign modal state
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<CampaignFormState>(() => emptyCampaignForm());
  const [formFile, setFormFile] = useState<File | null>(null);
  const [formUploadPct, setFormUploadPct] = useState(0);
  const [savingForm, setSavingForm] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const summary = useMemo(
    () => summarizeDirectAds(campaigns, requests),
    [campaigns, requests]
  );

  const advertiserGroups = useMemo(
    () => groupCampaignsByAdvertiser(campaigns),
    [campaigns]
  );

  const loadAll = async () => {
    setLoading(true);
    setErrorMsg(null);
    const [reqRes, campRes] = await Promise.all([
      directAdsService.fetchAllRequestsForAdmin(),
      directAdsService.fetchAllCampaigns(),
    ]);
    setLoading(false);
    if (reqRes.success && reqRes.data) setRequests(reqRes.data);
    else if (reqRes.error) setErrorMsg(reqRes.error);

    if (campRes.success && campRes.data) setCampaigns(campRes.data);
    else if (campRes.error && !reqRes.error) setErrorMsg(campRes.error);
  };

  useEffect(() => {
    void loadAll();
    const unsub = directAdsService.subscribeCampaigns(setCampaigns);
    return unsub;
  }, []);

  const handleReview = async (req: DirectAdRequest, decision: 'approved' | 'rejected') => {
    playTapSound();
    const note = adminNotes[req.id] ?? req.adminNote ?? '';
    const res = await directAdsService.reviewRequest(req.id, decision, note);
    if (res.success) {
      playSuccessSound();
      showToast(`Request marked ${decision}!`);
      await loadAll();
    } else {
      showToast(res.error || 'Action failed');
    }
  };

  const handlePublishRequest = async (req: DirectAdRequest) => {
    playTapSound();
    const note = adminNotes[req.id] ?? req.adminNote ?? '';
    const res = await directAdsService.publishRequestAsCampaign(req, { adminNote: note });
    if (res.success) {
      playSuccessSound();
      showToast(`Published live for ${req.businessName}!`);
      setSubTab('campaigns');
      await loadAll();
    } else {
      showToast(res.error || 'Publish failed');
    }
  };

  const openNewCampaign = () => {
    playTapSound();
    setForm(emptyCampaignForm());
    setFormFile(null);
    setFormUploadPct(0);
    setFormOpen(true);
  };

  const openEditCampaign = (c: DirectAdCampaign) => {
    playTapSound();
    setForm({
      id: c.id,
      requestId: c.requestId,
      advertiserUid: c.advertiserUid,
      advertiserEmail: c.advertiserEmail,
      businessName: c.businessName,
      contactNumber: c.contactNumber,
      adTitle: c.adTitle,
      adDetails: c.adDetails,
      targetUrl: c.targetUrl,
      format: c.format,
      placement: c.placement,
      mediaType: c.mediaType,
      mediaUrl: c.mediaUrl,
      mediaStoragePath: c.mediaStoragePath,
      startDate: c.startDate,
      endDate: c.endDate,
      enabled: c.enabled,
      agreedAmount: String(c.agreedAmount),
      currency: c.currency,
      priority: c.priority,
      impressions: c.impressions,
      clicks: c.clicks,
      createdAt: c.createdAt,
    });
    setFormFile(null);
    setFormUploadPct(0);
    setFormOpen(true);
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    playTapSound();
    if (form.businessName.trim().length < 2 || form.adTitle.trim().length < 2) {
      showToast('Business name aur Ad Title zaroori hai.');
      return;
    }
    if (form.endDate < form.startDate) {
      showToast('End Date, Start Date se pehle nahi ho sakti.');
      return;
    }
    setSavingForm(true);
    setFormUploadPct(0);
    try {
      const res = await directAdsService.saveCampaign(
        {
          id: form.id,
          requestId: form.requestId,
          advertiserUid: form.advertiserUid,
          advertiserEmail: form.advertiserEmail,
          businessName: form.businessName,
          contactNumber: form.contactNumber,
          adTitle: form.adTitle,
          adDetails: form.adDetails,
          targetUrl: form.targetUrl,
          format: form.format,
          placement: form.placement,
          mediaType: form.mediaType,
          mediaUrl: form.mediaUrl,
          mediaStoragePath: form.mediaStoragePath,
          startDate: form.startDate,
          endDate: form.endDate,
          enabled: form.enabled,
          agreedAmount: Number(form.agreedAmount) || 0,
          currency: form.currency,
          priority: form.priority,
          impressions: form.impressions,
          clicks: form.clicks,
          createdAt: form.createdAt,
        },
        formFile,
        setFormUploadPct
      );
      if (res.success) {
        playSuccessSound();
        showToast(form.id ? 'Campaign updated!' : 'Direct Ad campaign published!');
        setFormOpen(false);
        await loadAll();
      } else {
        showToast(res.error || 'Save failed');
      }
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggle = async (c: DirectAdCampaign) => {
    playTapSound();
    const res = await directAdsService.toggleCampaignEnabled(c.id, !c.enabled);
    if (res.success) {
      showToast(!c.enabled ? 'Campaign turned ON' : 'Campaign paused (OFF)');
      await loadAll();
    } else {
      showToast(res.error || 'Toggle failed');
    }
  };

  const handleDeleteCampaign = async (c: DirectAdCampaign) => {
    playTapSound();
    const res = await directAdsService.deleteCampaign(c);
    if (res.success) {
      showToast('Campaign deleted.');
      await loadAll();
    } else {
      showToast(res.error || 'Delete failed');
    }
  };

  const handleDeleteRequest = async (req: DirectAdRequest) => {
    playTapSound();
    const res = await directAdsService.deleteRequest(req);
    if (res.success) {
      showToast('Request deleted.');
      await loadAll();
    } else {
      showToast(res.error || 'Delete failed');
    }
  };

  return (
    <div data-no-translate="true" className="space-y-4">
      {/* Header & Separate Direct Revenue Summary */}
      <div className="neu-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[#2455C5] dark:text-[#7BA5FF] flex items-center gap-1.5">
              <Briefcase className="w-4 h-4 shrink-0" />
              Direct Ads Manager (Separate from AdMob)
            </h3>
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] mt-0.5">
              Direct sponsorships, Banner / Native / Sponsored Video campaigns aur alag revenue reporting.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="neu-btn min-h-[34px] px-3 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={openNewCampaign}
              className="neu-btn-blue min-h-[34px] px-3 rounded-xl text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Campaign
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Real Direct Ads KPIs (Zero fake stats; never mixed with AdMob) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div className="rounded-xl p-2.5 bg-white/50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
            <div className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Direct Revenue (NPR)</div>
            <div className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">
              रु {summary.revenueNpr.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl p-2.5 bg-white/50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
            <div className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Direct Revenue (INR)</div>
            <div className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">
              ₹ {summary.revenueInr.toLocaleString()}
            </div>
          </div>
          <div className="rounded-xl p-2.5 bg-white/50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
            <div className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Impressions / Clicks</div>
            <div className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] mt-0.5">
              {summary.totalImpressions.toLocaleString()} / {summary.totalClicks.toLocaleString()}
            </div>
            <div className="text-[9px] text-[#68758A] dark:text-[#94A3B8]">CTR: {summary.ctrPercent}%</div>
          </div>
          <div className="rounded-xl p-2.5 bg-white/50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
            <div className="text-[10px] font-bold text-[#68758A] dark:text-[#94A3B8]">Active / Pending / Expired</div>
            <div className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] mt-0.5">
              {summary.activeCampaigns} / {summary.pendingRequests} / {summary.expiredCampaigns}
            </div>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="neu-inset rounded-2xl p-1 grid grid-cols-3 gap-1">
        {(
          [
            { id: 'requests', icon: Clock, label: `Requests (${requests.length})` },
            { id: 'campaigns', icon: Layers, label: `Campaigns (${campaigns.length})` },
            { id: 'advertisers', icon: Users, label: `Advertisers (${advertiserGroups.length})` },
          ] as Array<{ id: SubTab; icon: any; label: string }>
        ).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                playTapSound();
                setSubTab(t.id);
              }}
              className={`min-h-[38px] rounded-xl text-[11px] font-extrabold flex items-center justify-center gap-1 cursor-pointer ${
                active ? 'neu-btn-blue text-white' : 'text-[#68758A] dark:text-[#94A3B8]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUBTAB 1: REQUESTS QUEUE */}
      {subTab === 'requests' && (
        <div className="space-y-3">
          {requests.length === 0 && !loading && (
            <div className="neu-card rounded-2xl p-6 text-center text-xs text-[#68758A] dark:text-[#94A3B8]">
              Abhi koi advertiser request nahi aayi hai.
            </div>
          )}

          {requests.map((req) => (
            <div key={req.id} className="neu-card rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                    {req.adTitle} — {req.businessName}
                  </div>
                  <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8] mt-0.5">
                    {req.email} • {req.contactNumber} • Code:{' '}
                    <span className="font-mono font-bold">{req.trackingCode}</span>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                    req.status === 'published'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : req.status === 'approved'
                      ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300'
                      : req.status === 'rejected'
                      ? 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                  }`}
                >
                  {req.status}
                </span>
              </div>

              <p className="text-[11px] text-[#18243A] dark:text-slate-200 leading-snug">
                {req.adDetails}
              </p>

              <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                <span className="font-bold uppercase inline-flex items-center gap-1">
                  {req.format === 'sponsored_video' ? (
                    <Film className="w-3 h-3" />
                  ) : (
                    <ImageIcon className="w-3 h-3" />
                  )}
                  {req.format.replace('_', ' ')}
                </span>
                <span>• Slot: {req.placement}</span>
                <span>• {req.requestedStartDate} → {req.requestedEndDate}</span>
                <span>• Budget: {req.currency} {req.budgetAmount}</span>
              </div>

              {req.mediaUrl && (
                <div className="rounded-xl overflow-hidden bg-black/5 border border-slate-200 dark:border-slate-700">
                  {req.mediaType === 'video' ? (
                    <video src={req.mediaUrl} controls className="w-full max-h-44 object-contain bg-black" />
                  ) : (
                    <img src={req.mediaUrl} alt={req.adTitle} loading="lazy" decoding="async" className="w-full max-h-40 object-contain" />
                  )}
                </div>
              )}

              <input
                type="text"
                value={adminNotes[req.id] ?? req.adminNote ?? ''}
                onChange={(e) => setAdminNotes((prev) => ({ ...prev, [req.id]: e.target.value }))}
                placeholder="Admin note / reason (optional, advertiser ko dikhega)"
                className="neu-inset w-full rounded-xl px-3 py-2 text-[11px] bg-transparent outline-none"
              />

              <div className="flex flex-wrap items-center gap-2">
                {req.status === 'pending' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleReview(req, 'approved')}
                      className="neu-btn min-h-[34px] px-3 rounded-xl text-[11px] font-bold text-blue-700 dark:text-blue-300 flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReview(req, 'rejected')}
                      className="neu-btn min-h-[34px] px-3 rounded-xl text-[11px] font-bold text-red-700 dark:text-red-400 flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </>
                )}
                {(req.status === 'approved' || req.status === 'pending') && (
                  <button
                    type="button"
                    onClick={() => void handlePublishRequest(req)}
                    className="neu-btn-blue min-h-[34px] px-3 rounded-xl text-[11px] font-bold text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5" /> Publish Live
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDeleteRequest(req)}
                  className="neu-btn min-h-[34px] px-2.5 rounded-xl text-[11px] font-bold text-red-700 dark:text-red-400 flex items-center gap-1 cursor-pointer ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* SUBTAB 2: PUBLISHED CAMPAIGNS */}
      {subTab === 'campaigns' && (
        <div className="space-y-3">
          {campaigns.length === 0 && !loading && (
            <div className="neu-card rounded-2xl p-6 text-center text-xs text-[#68758A] dark:text-[#94A3B8]">
              Abhi koi direct advertisement campaign publish nahi hua hai.
            </div>
          )}

          {campaigns.map((c) => {
            const life = getDirectAdLifecycle(c);
            const badge = LIFECYCLE_BADGE[life];
            const ctr = calculateCtrPercent(c.impressions, c.clicks);
            return (
              <div key={c.id} className="neu-card rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
                      {c.adTitle}
                    </div>
                    <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                      {c.businessName} • {c.format.replace('_', ' ')} • {c.placement} • Priority {c.priority}
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${badge.cls}`}>
                    {badge.label}
                  </span>
                </div>

                {c.mediaUrl && (
                  <div className="rounded-xl overflow-hidden bg-black/5 border border-slate-200 dark:border-slate-700">
                    {c.mediaType === 'video' ? (
                      <video src={c.mediaUrl} controls className="w-full max-h-40 object-contain bg-black" />
                    ) : (
                      <img src={c.mediaUrl} alt={c.adTitle} loading="lazy" decoding="async" className="w-full max-h-36 object-contain" />
                    )}
                  </div>
                )}

                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="rounded-lg p-1.5 bg-white/50 dark:bg-slate-800/60">
                    <div className="text-[9px] text-[#68758A]">Views</div>
                    <div className="text-xs font-extrabold">{c.impressions}</div>
                  </div>
                  <div className="rounded-lg p-1.5 bg-white/50 dark:bg-slate-800/60">
                    <div className="text-[9px] text-[#68758A]">Clicks</div>
                    <div className="text-xs font-extrabold">{c.clicks}</div>
                  </div>
                  <div className="rounded-lg p-1.5 bg-white/50 dark:bg-slate-800/60">
                    <div className="text-[9px] text-[#68758A]">CTR</div>
                    <div className="text-xs font-extrabold">{ctr}%</div>
                  </div>
                  <div className="rounded-lg p-1.5 bg-white/50 dark:bg-slate-800/60">
                    <div className="text-[9px] text-[#68758A]">Fee</div>
                    <div className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                      {c.currency} {c.agreedAmount}
                    </div>
                  </div>
                </div>

                <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                  Schedule: <strong>{c.startDate}</strong> to <strong>{c.endDate}</strong>
                  {life === 'expired' && ' (Auto-expired — users ko nahi dikh raha)'}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggle(c)}
                    className={`min-h-[34px] px-3 rounded-xl text-[11px] font-extrabold cursor-pointer ${
                      c.enabled
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {c.enabled ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditCampaign(c)}
                    className="neu-btn min-h-[34px] px-3 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCampaign(c)}
                    className="neu-btn min-h-[34px] px-3 rounded-xl text-[11px] font-bold text-red-700 dark:text-red-400 flex items-center gap-1 cursor-pointer ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* SUBTAB 3: ADVERTISER-WISE CAMPAIGN HISTORY */}
      {subTab === 'advertisers' && (
        <div className="space-y-3">
          {advertiserGroups.length === 0 && !loading && (
            <div className="neu-card rounded-2xl p-6 text-center text-xs text-[#68758A] dark:text-[#94A3B8]">
              Abhi koi advertiser history available nahi hai.
            </div>
          )}

          {advertiserGroups.map((g) => (
            <div key={g.advertiserKey} className="neu-card rounded-2xl p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5 text-[#2455C5]" />
                    {g.businessName}
                  </div>
                  <div className="text-[10px] text-[#68758A] dark:text-[#94A3B8]">
                    {g.advertiserEmail || 'Direct Admin Entry'} {g.contactNumber ? `• ${g.contactNumber}` : ''}
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 text-[10px] font-bold shrink-0">
                  {g.totalCampaigns} campaign(s)
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-[10px]">
                <div className="rounded-lg p-2 bg-white/50 dark:bg-slate-800/60">
                  <div className="text-[#68758A]">Views / Clicks</div>
                  <div className="font-extrabold mt-0.5">
                    {g.totalImpressions} / {g.totalClicks}
                  </div>
                </div>
                <div className="rounded-lg p-2 bg-white/50 dark:bg-slate-800/60">
                  <div className="text-[#68758A]">Active Now</div>
                  <div className="font-extrabold mt-0.5">{g.activeCampaigns}</div>
                </div>
                <div className="rounded-lg p-2 bg-white/50 dark:bg-slate-800/60">
                  <div className="text-[#68758A]">Total Fee</div>
                  <div className="font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">
                    {g.revenueNpr > 0 ? `रु ${g.revenueNpr}` : ''}
                    {g.revenueNpr > 0 && g.revenueInr > 0 ? ' + ' : ''}
                    {g.revenueInr > 0 ? `₹ ${g.revenueInr}` : g.revenueNpr === 0 ? '0' : ''}
                  </div>
                </div>
              </div>

              <div className="space-y-1 pt-1">
                {g.campaigns.map((camp) => (
                  <div
                    key={camp.id}
                    className="flex items-center justify-between text-[10px] px-2 py-1 rounded-lg bg-slate-100/80 dark:bg-slate-800/70"
                  >
                    <span className="font-semibold truncate">{camp.adTitle}</span>
                    <span className="text-[#68758A] shrink-0 ml-2">
                      {camp.startDate} → {camp.endDate} ({getDirectAdLifecycle(camp)})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CREATE / EDIT CAMPAIGN MODAL */}
      {formOpen && (
        <div className="fixed inset-0 z-[80] bg-[#0F172A]/65 flex items-center justify-center p-3">
          <form
            onSubmit={handleSaveCampaign}
            className="w-full max-w-lg max-h-[90dvh] bg-[#EAF0F8] dark:bg-[#151E2E] rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="neu-blue-panel px-4 py-3 text-white flex items-center justify-between shrink-0">
              <h4 className="text-sm font-extrabold">
                {form.id ? 'Edit Direct Campaign' : 'Create Direct Campaign'}
              </h4>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Business Name *"
                  value={form.businessName}
                  onChange={(e) => setForm((p) => ({ ...p, businessName: e.target.value }))}
                  className="neu-inset rounded-xl px-3 py-2 bg-transparent outline-none"
                />
                <input
                  placeholder="Contact Number"
                  value={form.contactNumber}
                  onChange={(e) => setForm((p) => ({ ...p, contactNumber: e.target.value }))}
                  className="neu-inset rounded-xl px-3 py-2 bg-transparent outline-none"
                />
              </div>
              <input
                type="email"
                placeholder="Advertiser Email"
                value={form.advertiserEmail}
                onChange={(e) => setForm((p) => ({ ...p, advertiserEmail: e.target.value }))}
                className="neu-inset w-full rounded-xl px-3 py-2 bg-transparent outline-none"
              />
              <input
                required
                placeholder="Ad Title *"
                value={form.adTitle}
                onChange={(e) => setForm((p) => ({ ...p, adTitle: e.target.value }))}
                className="neu-inset w-full rounded-xl px-3 py-2 bg-transparent outline-none"
              />
              <textarea
                rows={2}
                placeholder="Ad Details"
                value={form.adDetails}
                onChange={(e) => setForm((p) => ({ ...p, adDetails: e.target.value }))}
                className="neu-inset w-full rounded-xl px-3 py-2 bg-transparent outline-none resize-none"
              />
              <input
                type="url"
                placeholder="Target HTTPS URL (optional)"
                value={form.targetUrl}
                onChange={(e) => setForm((p) => ({ ...p, targetUrl: e.target.value }))}
                className="neu-inset w-full rounded-xl px-3 py-2 bg-transparent outline-none"
              />

              <div className="grid grid-cols-3 gap-2">
                <select
                  value={form.format}
                  onChange={(e) => setForm((p) => ({ ...p, format: e.target.value as DirectAdFormat }))}
                  className="neu-inset rounded-xl px-2 py-2 bg-[#EAF0F8] dark:bg-[#151E2E] outline-none"
                >
                  <option value="banner">Banner</option>
                  <option value="native">Native</option>
                  <option value="sponsored_video">Video</option>
                </select>
                <select
                  value={form.placement}
                  onChange={(e) => setForm((p) => ({ ...p, placement: e.target.value as DirectAdPlacement }))}
                  className="neu-inset rounded-xl px-2 py-2 bg-[#EAF0F8] dark:bg-[#151E2E] outline-none"
                >
                  <option value="home">Home</option>
                  <option value="tools">Tools</option>
                  <option value="history">History</option>
                  <option value="all">All</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={form.priority}
                  onChange={(e) => setForm((p) => ({ ...p, priority: Number(e.target.value) || 5 }))}
                  title="Priority 1-10"
                  className="neu-inset rounded-xl px-2 py-2 bg-transparent outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] font-bold">Start Date</span>
                  <input
                    required
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))}
                    className="neu-inset w-full rounded-xl px-2.5 py-2 bg-transparent outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-bold">End Date (Auto-Expiry)</span>
                  <input
                    required
                    type="date"
                    value={form.endDate}
                    min={form.startDate}
                    onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))}
                    className="neu-inset w-full rounded-xl px-2.5 py-2 bg-transparent outline-none"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min={0}
                  placeholder="Agreed Fee"
                  value={form.agreedAmount}
                  onChange={(e) => setForm((p) => ({ ...p, agreedAmount: e.target.value }))}
                  className="col-span-2 neu-inset rounded-xl px-3 py-2 bg-transparent outline-none"
                />
                <select
                  value={form.currency}
                  onChange={(e) => setForm((p) => ({ ...p, currency: e.target.value as DirectAdCurrency }))}
                  className="neu-inset rounded-xl px-2 py-2 bg-[#EAF0F8] dark:bg-[#151E2E] outline-none"
                >
                  <option value="NPR">NPR</option>
                  <option value="INR">INR</option>
                </select>
              </div>

              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const chk = validateDirectAdMediaFile({ type: f.type, size: f.size });
                  if (!chk.valid) {
                    showToast(chk.error || 'Invalid file');
                    return;
                  }
                  setFormFile(f);
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="w-full min-h-[42px] rounded-xl neu-btn flex items-center justify-center gap-2 font-bold text-[#2455C5] dark:text-[#7BA5FF] cursor-pointer"
              >
                <UploadCloud className="w-4 h-4" />
                {formFile ? formFile.name : form.mediaUrl ? 'Replace Image/Video' : 'Upload Image/Video (optional)'}
              </button>
              {savingForm && formUploadPct > 0 && formUploadPct < 100 && (
                <div className="text-[10px] font-bold text-center text-[#2455C5]">
                  Uploading media... {formUploadPct}%
                </div>
              )}

              <label className="flex items-center gap-2 font-bold">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm((p) => ({ ...p, enabled: e.target.checked }))}
                />
                Publish Active Immediately (ON)
              </label>
            </div>

            <div className="p-3.5 border-t border-slate-200 dark:border-slate-700 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="neu-btn min-h-[38px] px-4 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingForm}
                className="neu-btn-blue min-h-[38px] px-4 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingForm ? 'Saving...' : 'Save Campaign'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
