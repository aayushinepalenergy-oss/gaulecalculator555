/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRACKING_CODE_REGEX,
  calculateCtrPercent,
  generateTrackingCode,
  getDirectAdLifecycle,
  groupCampaignsByAdvertiser,
  isDirectAdActiveNow,
  sanitizeDirectAdHttpsUrl,
  selectActiveCampaignsForPlacement,
  summarizeDirectAds,
  validateDirectAdMediaFile,
  validateDirectAdRequestInput,
} from './directAdsEngine';
import type { DirectAdCampaign, DirectAdRequest } from '../types/directAds';

function makeCampaign(overrides: Partial<DirectAdCampaign> = {}): DirectAdCampaign {
  return {
    id: 'camp_1',
    requestId: 'req_1',
    advertiserUid: 'uid_adv',
    advertiserEmail: 'shop@example.com',
    businessName: 'Himalayan Dairy',
    contactNumber: '9800000000',
    adTitle: 'Fresh Ghee Offer',
    adDetails: 'Pure buffalo ghee available daily.',
    targetUrl: 'https://example.com',
    format: 'banner',
    placement: 'home',
    mediaType: 'image',
    mediaUrl: 'https://example.com/ad.png',
    mediaStoragePath: '',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    enabled: true,
    agreedAmount: 5000,
    currency: 'NPR',
    impressions: 200,
    clicks: 10,
    priority: 5,
    createdAt: 1000,
    updatedAt: 2000,
    publishedBy: 'gaulecalculator@gmail.com',
    ...overrides,
  };
}

test('generateTrackingCode creates AD-XXXXXX matching Firestore rule pattern', () => {
  const code = generateTrackingCode();
  assert.match(code, TRACKING_CODE_REGEX);
});

test('validateDirectAdRequestInput validates required fields, dates, budget, and HTTPS URL', () => {
  const valid = validateDirectAdRequestInput({
    businessName: 'Nepal Agro Traders',
    contactNumber: '+9779812345678',
    email: 'owner@agro.com',
    adTitle: 'Winter Seeds Sale',
    adDetails: '20% discount on vegetable seeds across Terai.',
    targetUrl: 'https://agro.example.com/offer',
    format: 'native',
    placement: 'home',
    requestedStartDate: '2026-12-21',
    requestedEndDate: '2027-01-10',
    budgetAmount: 3500,
    currency: 'NPR',
  });
  assert.equal(valid.valid, true);

  const invalid = validateDirectAdRequestInput({
    businessName: 'A',
    contactNumber: '12',
    email: 'bad-email',
    adTitle: 'X',
    adDetails: 'no',
    targetUrl: 'javascript:alert(1)',
    format: 'banner',
    placement: 'home',
    requestedStartDate: '2026-12-25',
    requestedEndDate: '2026-12-20',
    budgetAmount: -100,
    currency: 'NPR',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.businessName);
  assert.ok(invalid.errors.contactNumber);
  assert.ok(invalid.errors.email);
  assert.ok(invalid.errors.targetUrl);
  assert.ok(invalid.errors.requestedEndDate);
  assert.ok(invalid.errors.budgetAmount);
});

test('sanitizeDirectAdHttpsUrl blocks javascript: and upgrades safe URLs to https', () => {
  assert.equal(sanitizeDirectAdHttpsUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeDirectAdHttpsUrl('data:text/html,hi'), '');
  assert.equal(sanitizeDirectAdHttpsUrl('http://example.com'), '');
  assert.equal(sanitizeDirectAdHttpsUrl('https://example.com/path'), 'https://example.com/path');
});

test('validateDirectAdMediaFile enforces image/video mime types and size limits', () => {
  assert.equal(validateDirectAdMediaFile({ type: 'image/webp', size: 2 * 1024 * 1024 }).valid, true);
  assert.equal(validateDirectAdMediaFile({ type: 'image/png', size: 12 * 1024 * 1024 }).valid, false);
  assert.equal(validateDirectAdMediaFile({ type: 'video/mp4', size: 15 * 1024 * 1024 }).valid, true);
  assert.equal(validateDirectAdMediaFile({ type: 'video/mp4', size: 40 * 1024 * 1024 }).valid, false);
  assert.equal(validateDirectAdMediaFile({ type: 'application/pdf', size: 5000 }).valid, false);
});

test('getDirectAdLifecycle and selectActiveCampaignsForPlacement auto-expire campaigns past endDate', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const active = makeCampaign({ id: 'a', startDate: '2026-12-10', endDate: '2026-12-25', priority: 3 });
  const expired = makeCampaign({ id: 'b', startDate: '2026-11-01', endDate: '2026-12-20', priority: 10 });
  const scheduled = makeCampaign({ id: 'c', startDate: '2026-12-26', endDate: '2027-01-05', priority: 9 });
  const paused = makeCampaign({ id: 'd', enabled: false, startDate: '2026-12-10', endDate: '2026-12-25' });
  const allSlot = makeCampaign({ id: 'e', placement: 'all', priority: 8 });

  assert.equal(getDirectAdLifecycle(active, now), 'active');
  assert.equal(getDirectAdLifecycle(expired, now), 'expired');
  assert.equal(getDirectAdLifecycle(scheduled, now), 'scheduled');
  assert.equal(getDirectAdLifecycle(paused, now), 'paused');
  assert.equal(isDirectAdActiveNow(expired, now), false);

  const selected = selectActiveCampaignsForPlacement([active, expired, scheduled, paused, allSlot], 'home', {
    nowDate: now,
  });
  assert.deepEqual(
    selected.map((x) => x.id),
    ['e', 'a']
  );
});

test('summarizeDirectAds and groupCampaignsByAdvertiser keep NPR/INR revenue and CTR accurate', () => {
  const now = new Date('2026-12-21T10:00:00Z');
  const c1 = makeCampaign({ id: 'c1', agreedAmount: 4000, currency: 'NPR', impressions: 100, clicks: 5 });
  const c2 = makeCampaign({ id: 'c2', agreedAmount: 2500, currency: 'INR', impressions: 300, clicks: 15, endDate: '2026-12-15' });
  const c3 = makeCampaign({
    id: 'c3',
    advertiserEmail: 'dairy@two.com',
    businessName: 'Everest Sweets',
    agreedAmount: 6000,
    currency: 'NPR',
    impressions: 100,
    clicks: 0,
  });
  const pendingReq: DirectAdRequest = {
    id: 'r1',
    trackingCode: 'AD-ABC123',
    ownerUid: 'u1',
    businessName: 'Test Biz',
    contactNumber: '9800001111',
    email: 'biz@test.com',
    adTitle: 'Promo',
    adDetails: 'Promo details here',
    targetUrl: '',
    format: 'banner',
    placement: 'home',
    mediaType: 'none',
    mediaUrl: '',
    mediaStoragePath: '',
    requestedStartDate: '2026-12-22',
    requestedEndDate: '2026-12-30',
    budgetAmount: 2000,
    currency: 'NPR',
    status: 'pending',
    adminNote: '',
    publishedCampaignId: '',
    createdAt: 1,
    updatedAt: 1,
  };

  assert.equal(calculateCtrPercent(500, 20), 4);
  const summary = summarizeDirectAds([c1, c2, c3], [pendingReq], now);
  assert.equal(summary.activeCampaigns, 2);
  assert.equal(summary.expiredCampaigns, 1);
  assert.equal(summary.pendingRequests, 1);
  assert.equal(summary.totalImpressions, 500);
  assert.equal(summary.totalClicks, 20);
  assert.equal(summary.ctrPercent, 4);
  assert.equal(summary.revenueNpr, 10000);
  assert.equal(summary.revenueInr, 2500);

  const groups = groupCampaignsByAdvertiser([c1, c2, c3], now);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].businessName, 'Himalayan Dairy');
  assert.equal(groups[0].totalCampaigns, 2);
  assert.equal(groups[0].revenueNpr, 4000);
  assert.equal(groups[0].revenueInr, 2500);
});
