/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Direct Advertisement Management Types
 * 100% separate from Google AdMob (`/app_config/admob`).
 * Backed by Firestore (`/direct_ad_requests`, `/direct_ad_campaigns`) and Firebase Storage (`/direct_ads/...`).
 */

export type DirectAdFormat = 'banner' | 'native' | 'sponsored_video';

export type DirectAdPlacement = 'home' | 'tools' | 'history' | 'all';

export type DirectAdMediaType = 'image' | 'video' | 'none';

export type DirectAdRequestStatus = 'pending' | 'approved' | 'rejected' | 'published';

export type DirectAdCurrency = 'NPR' | 'INR';

export type DirectAdCampaignLifecycle = 'active' | 'scheduled' | 'expired' | 'paused';

export interface DirectAdRequest {
  id: string;
  trackingCode: string; // e.g., AD-8F2K9M
  ownerUid: string;
  businessName: string;
  contactNumber: string;
  email: string;
  adTitle: string;
  adDetails: string;
  targetUrl: string;
  format: DirectAdFormat;
  placement: DirectAdPlacement;
  mediaType: DirectAdMediaType;
  mediaUrl: string;
  mediaStoragePath: string;
  requestedStartDate: string; // YYYY-MM-DD
  requestedEndDate: string; // YYYY-MM-DD
  budgetAmount: number;
  currency: DirectAdCurrency;
  status: DirectAdRequestStatus;
  adminNote: string;
  publishedCampaignId: string;
  createdAt: number;
  updatedAt: number;
}

export interface DirectAdCampaign {
  id: string;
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
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  enabled: boolean;
  agreedAmount: number;
  currency: DirectAdCurrency;
  impressions: number;
  clicks: number;
  priority: number; // 1–10
  createdAt: number;
  updatedAt: number;
  publishedBy: string;
}

export interface DirectAdValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface AdvertiserCampaignHistoryGroup {
  advertiserKey: string;
  businessName: string;
  advertiserEmail: string;
  contactNumber: string;
  totalCampaigns: number;
  activeCampaigns: number;
  totalImpressions: number;
  totalClicks: number;
  revenueNpr: number;
  revenueInr: number;
  campaigns: DirectAdCampaign[];
}

export interface DirectAdRevenueSummary {
  activeCampaigns: number;
  scheduledCampaigns: number;
  expiredCampaigns: number;
  pausedCampaigns: number;
  pendingRequests: number;
  totalImpressions: number;
  totalClicks: number;
  ctrPercent: number;
  revenueNpr: number;
  revenueInr: number;
}

export interface DirectAdServiceResult<T = void> {
  success: boolean;
  data?: T;
  error?: string;
}

export const DIRECT_AD_IMAGE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const DIRECT_AD_VIDEO_MAX_BYTES = 35 * 1024 * 1024; // 35 MB
export const DIRECT_AD_ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
] as const;
