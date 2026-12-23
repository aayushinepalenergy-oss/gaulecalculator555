/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Pure Direct Advertisement Rules, Validation & Analytics Engine
 * Zero DOM/Firebase side-effects — 100% deterministic and unit-testable.
 * Mirrors validation rules enforced in `firestore.rules` and `storage.rules`.
 */

import {
  AdvertiserCampaignHistoryGroup,
  DIRECT_AD_ALLOWED_VIDEO_TYPES,
  DIRECT_AD_IMAGE_MAX_BYTES,
  DIRECT_AD_VIDEO_MAX_BYTES,
  DirectAdCampaign,
  DirectAdCampaignLifecycle,
  DirectAdCurrency,
  DirectAdFormat,
  DirectAdMediaType,
  DirectAdPlacement,
  DirectAdRequest,
  DirectAdRevenueSummary,
  DirectAdValidationResult,
} from '../types/directAds';

export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const TRACKING_CODE_REGEX = /^AD-[A-Z0-9]{6}$/;
export const VALID_FORMATS: readonly DirectAdFormat[] = ['banner', 'native', 'sponsored_video'];
export const VALID_PLACEMENTS: readonly DirectAdPlacement[] = ['home', 'tools', 'history', 'all'];
export const VALID_CURRENCIES: readonly DirectAdCurrency[] = ['NPR', 'INR'];

export function generateTrackingCode(randomFn: () => number = Math.random): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(randomFn() * chars.length));
  }
  return `AD-${suffix}`;
}

export function isValidIsoDateString(val: string): boolean {
  if (!ISO_DATE_REGEX.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Formats a Date as YYYY-MM-DD in local time.
 */
export function toIsoDateLocal(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeDirectAdHttpsUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function validateDirectAdMediaFile(file: {
  type: string;
  size: number;
}): { valid: boolean; mediaType?: DirectAdMediaType; error?: string } {
  const mime = String(file.type || '').toLowerCase();
  const size = Number(file.size || 0);

  if (size <= 0) {
    return { valid: false, error: 'Selected file is empty.' };
  }

  if (mime.startsWith('image/')) {
    if (size > DIRECT_AD_IMAGE_MAX_BYTES) {
      return { valid: false, error: 'Image size 10 MB se kam hona chahiye.' };
    }
    return { valid: true, mediaType: 'image' };
  }

  if ((DIRECT_AD_ALLOWED_VIDEO_TYPES as readonly string[]).includes(mime)) {
    if (size > DIRECT_AD_VIDEO_MAX_BYTES) {
      return { valid: false, error: 'Video size 35 MB se kam hona chahiye (MP4/WebM/MOV).' };
    }
    return { valid: true, mediaType: 'video' };
  }

  return {
    valid: false,
    error: 'Sirf Image (PNG/JPG/WebP) ya Video (MP4/WebM/MOV) files allow hain.',
  };
}

export function validateDirectAdRequestInput(input: {
  businessName: string;
  contactNumber: string;
  email: string;
  adTitle: string;
  adDetails: string;
  targetUrl?: string;
  format: DirectAdFormat;
  placement: DirectAdPlacement;
  requestedStartDate: string;
  requestedEndDate: string;
  budgetAmount: number;
  currency: DirectAdCurrency;
}): DirectAdValidationResult {
  const errors: Record<string, string> = {};

  if (!input.businessName || input.businessName.trim().length < 2) {
    errors.businessName = 'Business name kam se kam 2 characters ka hona chahiye.';
  } else if (input.businessName.trim().length > 140) {
    errors.businessName = 'Business name 140 characters se kam rakhein.';
  }

  const digits = String(input.contactNumber || '').replace(/[^\d+]/g, '');
  if (digits.length < 6 || digits.length > 32) {
    errors.contactNumber = 'Sahi contact number dalein (kam se kam 6 digits).';
  }

  if (!EMAIL_REGEX.test(String(input.email || '').trim())) {
    errors.email = 'Valid email address dalein.';
  }

  if (!input.adTitle || input.adTitle.trim().length < 2) {
    errors.adTitle = 'Advertisement title kam se kam 2 characters ka hona chahiye.';
  }

  if (!input.adDetails || input.adDetails.trim().length < 5) {
    errors.adDetails = 'Advertisement details me kam se kam 5 characters likhein.';
  }

  if (input.targetUrl && input.targetUrl.trim() !== '') {
    const cleanUrl = sanitizeDirectAdHttpsUrl(input.targetUrl);
    if (!cleanUrl) {
      errors.targetUrl = 'Target link valid https:// URL hona chahiye.';
    }
  }

  if (!VALID_FORMATS.includes(input.format)) {
    errors.format = 'Format sirf banner, native, ya sponsored_video ho sakta hai.';
  }

  if (!VALID_PLACEMENTS.includes(input.placement)) {
    errors.placement = 'Invalid ad placement selected.';
  }

  if (!isValidIsoDateString(input.requestedStartDate)) {
    errors.requestedStartDate = 'Valid start date (YYYY-MM-DD) chunein.';
  }

  if (!isValidIsoDateString(input.requestedEndDate)) {
    errors.requestedEndDate = 'Valid end date (YYYY-MM-DD) chunein.';
  } else if (
    isValidIsoDateString(input.requestedStartDate) &&
    input.requestedEndDate < input.requestedStartDate
  ) {
    errors.requestedEndDate = 'End date, start date se pehle nahi ho sakti.';
  }

  if (
    !Number.isFinite(input.budgetAmount) ||
    input.budgetAmount < 0 ||
    input.budgetAmount > 100_000_000
  ) {
    errors.budgetAmount = 'Budget amount 0 ya usse zyada valid number hona chahiye.';
  }

  if (!VALID_CURRENCIES.includes(input.currency)) {
    errors.currency = 'Currency sirf NPR ya INR ho sakti hai.';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Evaluates a campaign's real-time lifecycle state using ISO date strings (YYYY-MM-DD).
 * Automatic expiry is derived purely from `todayIso > campaign.endDate`.
 */
export function getDirectAdLifecycle(
  campaign: Pick<DirectAdCampaign, 'enabled' | 'startDate' | 'endDate'>,
  nowDate: Date = new Date()
): DirectAdCampaignLifecycle {
  const todayIso = toIsoDateLocal(nowDate);
  if (campaign.endDate < todayIso) return 'expired';
  if (!campaign.enabled) return 'paused';
  if (campaign.startDate > todayIso) return 'scheduled';
  return 'active';
}

export function isDirectAdActiveNow(
  campaign: Pick<DirectAdCampaign, 'enabled' | 'startDate' | 'endDate'>,
  nowDate: Date = new Date()
): boolean {
  return getDirectAdLifecycle(campaign, nowDate) === 'active';
}

/**
 * Returns active, non-expired campaigns eligible for a screen placement,
 * sorted by priority (highest first) then newest updatedAt.
 */
export function selectActiveCampaignsForPlacement(
  campaigns: DirectAdCampaign[],
  placement: Exclude<DirectAdPlacement, 'all'>,
  options?: { format?: DirectAdFormat; nowDate?: Date }
): DirectAdCampaign[] {
  const nowDate = options?.nowDate || new Date();
  return campaigns
    .filter((c) => {
      if (!isDirectAdActiveNow(c, nowDate)) return false;
      if (c.placement !== 'all' && c.placement !== placement) return false;
      if (options?.format && c.format !== options.format) return false;
      return true;
    })
    .sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt);
}

export function calculateCtrPercent(impressions: number, clicks: number): number {
  if (!impressions || impressions <= 0 || !clicks || clicks <= 0) return 0;
  return Math.round((clicks / impressions) * 10000) / 100;
}

/**
 * Computes strictly real, separated Direct Advertisement revenue and engagement totals.
 * Never mixes Google AdMob earnings or invents fake statistics.
 */
export function summarizeDirectAds(
  campaigns: DirectAdCampaign[],
  requests: DirectAdRequest[],
  nowDate: Date = new Date()
): DirectAdRevenueSummary {
  let activeCampaigns = 0;
  let scheduledCampaigns = 0;
  let expiredCampaigns = 0;
  let pausedCampaigns = 0;
  let totalImpressions = 0;
  let totalClicks = 0;
  let revenueNpr = 0;
  let revenueInr = 0;

  for (const c of campaigns) {
    const lifecycle = getDirectAdLifecycle(c, nowDate);
    if (lifecycle === 'active') activeCampaigns += 1;
    else if (lifecycle === 'scheduled') scheduledCampaigns += 1;
    else if (lifecycle === 'expired') expiredCampaigns += 1;
    else pausedCampaigns += 1;

    totalImpressions += Math.max(0, Math.round(Number(c.impressions) || 0));
    totalClicks += Math.max(0, Math.round(Number(c.clicks) || 0));

    const amount = Math.max(0, Number(c.agreedAmount) || 0);
    if (c.currency === 'INR') revenueInr += amount;
    else revenueNpr += amount;
  }

  const pendingRequests = requests.filter((r) => r.status === 'pending').length;

  return {
    activeCampaigns,
    scheduledCampaigns,
    expiredCampaigns,
    pausedCampaigns,
    pendingRequests,
    totalImpressions,
    totalClicks,
    ctrPercent: calculateCtrPercent(totalImpressions, totalClicks),
    revenueNpr: Math.round(revenueNpr * 100) / 100,
    revenueInr: Math.round(revenueInr * 100) / 100,
  };
}

/**
 * Aggregates campaign history per advertiser (grouped by email or business name).
 */
export function groupCampaignsByAdvertiser(
  campaigns: DirectAdCampaign[],
  nowDate: Date = new Date()
): AdvertiserCampaignHistoryGroup[] {
  const map = new Map<string, AdvertiserCampaignHistoryGroup>();

  for (const c of campaigns) {
    const emailKey = (c.advertiserEmail || '').trim().toLowerCase();
    const key = emailKey || c.businessName.trim().toLowerCase();
    let group = map.get(key);
    if (!group) {
      group = {
        advertiserKey: key,
        businessName: c.businessName,
        advertiserEmail: c.advertiserEmail || '',
        contactNumber: c.contactNumber || '',
        totalCampaigns: 0,
        activeCampaigns: 0,
        totalImpressions: 0,
        totalClicks: 0,
        revenueNpr: 0,
        revenueInr: 0,
        campaigns: [],
      };
      map.set(key, group);
    }
    group.totalCampaigns += 1;
    if (isDirectAdActiveNow(c, nowDate)) group.activeCampaigns += 1;
    group.totalImpressions += Math.max(0, Math.round(Number(c.impressions) || 0));
    group.totalClicks += Math.max(0, Math.round(Number(c.clicks) || 0));
    const amount = Math.max(0, Number(c.agreedAmount) || 0);
    if (c.currency === 'INR') group.revenueInr += amount;
    else group.revenueNpr += amount;
    group.campaigns.push(c);
  }

  return Array.from(map.values())
    .map((g) => ({
      ...g,
      campaigns: g.campaigns.sort((a, b) => b.createdAt - a.createdAt),
    }))
    .sort((a, b) => b.totalCampaigns - a.totalCampaigns || b.revenueNpr - a.revenueNpr);
}
