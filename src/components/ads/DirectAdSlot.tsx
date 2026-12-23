/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Direct Sponsored Advertisement Slot Renderer
 * Renders ONLY active, non-expired Direct Ad campaigns (`banner`, `native`, `sponsored_video`).
 * Completely independent from Google AdMob native banners.
 * Returns null (0px height) when no active campaign exists — zero empty spaces or fake ads.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { DirectAdCampaign, DirectAdPlacement } from '../../types/directAds';
import { selectActiveCampaignsForPlacement } from '../../utils/directAdsEngine';
import { directAdsService } from '../../utils/directAdsService';
import { openExternalUrl } from '../../utils/androidBridge';

interface DirectAdSlotProps {
  placement: Exclude<DirectAdPlacement, 'all'>;
}

export const DirectAdSlot: React.FC<DirectAdSlotProps> = ({ placement }) => {
  const [campaigns, setCampaigns] = useState<DirectAdCampaign[]>(() =>
    directAdsService.getCachedCampaigns()
  );
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    return directAdsService.subscribeCampaigns(setCampaigns);
  }, []);

  const activeCampaign = useMemo(() => {
    const eligible = selectActiveCampaignsForPlacement(campaigns, placement);
    return eligible.find((c) => !dismissedIds.has(c.id)) || null;
  }, [campaigns, placement, dismissedIds]);

  useEffect(() => {
    if (activeCampaign?.id) {
      directAdsService.recordImpression(activeCampaign.id);
    }
  }, [activeCampaign?.id]);

  if (!activeCampaign) return null;

  const handleOpenAd = () => {
    directAdsService.recordClick(activeCampaign.id);
    if (activeCampaign.targetUrl) {
      openExternalUrl(activeCampaign.targetUrl);
    }
  };

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(activeCampaign.id);
      return next;
    });
  };

  // Format: Banner
  if (activeCampaign.format === 'banner') {
    return (
      <div
        role="region"
        aria-label="Sponsored Banner"
        className="neu-card rounded-2xl overflow-hidden relative border border-[#2455C5]/20"
      >
        <div className="flex items-center justify-between px-2.5 py-1 bg-slate-100/90 dark:bg-slate-800/80 border-b border-slate-200/70 dark:border-slate-700/60">
          <span className="text-[9px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
            Sponsored • {activeCampaign.businessName}
          </span>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close sponsored ad"
            className="w-5 h-5 rounded-md flex items-center justify-center text-[#68758A] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleOpenAd}
          className="w-full text-left flex items-center gap-3 p-2.5 cursor-pointer"
        >
          {activeCampaign.mediaType === 'image' && activeCampaign.mediaUrl && (
            <img
              src={activeCampaign.mediaUrl}
              alt={activeCampaign.adTitle}
              loading="lazy"
              className="w-16 h-12 rounded-xl object-cover shrink-0 bg-slate-200 dark:bg-slate-700"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
              {activeCampaign.adTitle}
            </p>
            {activeCampaign.adDetails && (
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] line-clamp-1 mt-0.5">
                {activeCampaign.adDetails}
              </p>
            )}
          </div>
          {activeCampaign.targetUrl && (
            <ExternalLink className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
          )}
        </button>
      </div>
    );
  }

  // Format: Sponsored Video
  if (activeCampaign.format === 'sponsored_video') {
    return (
      <div
        role="region"
        aria-label="Sponsored Video"
        className="neu-card rounded-2xl overflow-hidden border border-[#2455C5]/20"
      >
        <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100/90 dark:bg-slate-800/80 border-b border-slate-200/70 dark:border-slate-700/60">
          <span className="text-[9px] font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
            Sponsored Video • {activeCampaign.businessName}
          </span>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Close sponsored video"
            className="w-5 h-5 rounded-md flex items-center justify-center text-[#68758A] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>

        {activeCampaign.mediaType === 'video' && activeCampaign.mediaUrl && (
          <video
            src={activeCampaign.mediaUrl}
            controls
            muted
            playsInline
            preload="metadata"
            className="w-full max-h-52 bg-black object-contain"
          />
        )}

        <div className="p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
              {activeCampaign.adTitle}
            </p>
            {activeCampaign.adDetails && (
              <p className="text-[10px] text-[#68758A] dark:text-[#94A3B8] line-clamp-2 mt-0.5">
                {activeCampaign.adDetails}
              </p>
            )}
          </div>
          {activeCampaign.targetUrl && (
            <button
              type="button"
              onClick={handleOpenAd}
              className="neu-btn-blue shrink-0 min-h-[34px] px-3 rounded-xl text-[10px] font-bold text-white flex items-center gap-1 cursor-pointer"
            >
              Visit <ExternalLink className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    );
  }

  // Format: Native Sponsored Card
  return (
    <div
      role="region"
      aria-label="Sponsored Card"
      className="neu-card rounded-2xl p-3 space-y-2 border border-[#2455C5]/20"
    >
      <div className="flex items-center justify-between">
        <span className="text-[9px] font-extrabold uppercase tracking-wider text-[#68758A] dark:text-[#94A3B8]">
          Sponsored • {activeCampaign.businessName}
        </span>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close sponsored card"
          className="w-5 h-5 rounded-md flex items-center justify-center text-[#68758A] hover:text-[#18243A] dark:hover:text-white cursor-pointer"
        >
          <X className="w-3 h-3" />
        </button>
      </div>

      {activeCampaign.mediaType === 'image' && activeCampaign.mediaUrl && (
        <img
          src={activeCampaign.mediaUrl}
          alt={activeCampaign.adTitle}
          loading="lazy"
          onClick={handleOpenAd}
          className="w-full max-h-44 rounded-xl object-cover cursor-pointer bg-slate-200 dark:bg-slate-700"
        />
      )}

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
            {activeCampaign.adTitle}
          </p>
          {activeCampaign.adDetails && (
            <p className="text-[11px] text-[#68758A] dark:text-[#94A3B8] line-clamp-2 mt-0.5 leading-snug">
              {activeCampaign.adDetails}
            </p>
          )}
        </div>
        {activeCampaign.targetUrl && (
          <button
            type="button"
            onClick={handleOpenAd}
            className="neu-btn-blue shrink-0 min-h-[34px] px-3 rounded-xl text-[10px] font-bold text-white flex items-center gap-1 cursor-pointer"
          >
            Open <ExternalLink className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
};
