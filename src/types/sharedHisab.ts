/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — READ-ONLY HISAB SHARING TYPES
 */

import { Currency } from '../types';

export type SharedHisabModuleType =
  | 'milk_hisab'
  | 'dairy_hisab'
  | 'customer_hisab'
  | 'shop_hisab'
  | 'byaj_hisab'
  | 'other_hisab';

export type SharedHisabStatus = 'active' | 'disabled' | 'revoked';

export type SharedHisabSyncState =
  | 'share_pending'
  | 'shared_successfully'
  | 'disabled'
  | 'expired'
  | 'revoked'
  | 'access_denied';

export interface SharedHisabSummary {
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  entryCount: number;
  totalQuantity?: number | null;
  quantityUnit?: string;
  rateLabel?: string;
  extraLabel?: string;
  extraValue?: string;
}

export interface SharedHisabEntry {
  id?: string;
  date?: string;
  bsDate?: string;
  description: string;
  quantity?: number;
  unit?: string;
  rate?: number;
  amount: number;
  paid?: number;
  balance?: number;
  type?: 'debit' | 'credit' | 'payment' | 'delivery' | 'interest' | 'item';
}

export interface SharedHisabDocument {
  shareId: string;
  ownerUid: string;
  ownerName: string;
  ownerShopName?: string;
  originalRecordId: string;
  moduleType: SharedHisabModuleType;
  status: SharedHisabStatus;
  readOnly: true;
  currency: Currency;
  recordTitle: string;
  customerName?: string;
  periodLabel?: string;
  summary: SharedHisabSummary;
  entries: SharedHisabEntry[];
  notes?: string;
  version: number;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
  lastSyncedAt?: number;
}

export interface SharedHisabAccessLog {
  id: string;
  shareId: string;
  ownerUid: string;
  viewerUid: string;
  viewerLabel: string;
  accessedAtMs: number;
}

export interface OwnerShareRecord extends SharedHisabDocument {
  syncState: 'share_pending' | 'shared_successfully';
  pendingAction?: 'create' | 'update_snapshot' | 'toggle_status' | 'update_expiry' | 'revoke' | null;
  viewCount?: number;
  lastViewedAtMs?: number | null;
}

export interface ViewerSavedShareBookmark {
  shareId: string;
  moduleType: SharedHisabModuleType;
  recordTitle: string;
  ownerName: string;
  ownerShopName?: string;
  expiresAtMs: number | null;
  lastViewedAtMs: number;
  lastKnownStatus: 'active' | 'expired' | 'revoked' | 'access_denied';
  isFavourite?: boolean;
}

export interface ShareRecordDraft {
  originalRecordId: string;
  moduleType: SharedHisabModuleType;
  currency: Currency;
  recordTitle: string;
  customerName?: string;
  periodLabel?: string;
  summary: SharedHisabSummary;
  entries: SharedHisabEntry[];
  notes?: string;
  ownerShopName?: string;
}

export type SharedHisabLookupOutcome =
  | { ok: true; status: 'shared_successfully'; record: SharedHisabDocument; isOwnerViewing: boolean }
  | { ok: false; status: 'expired' | 'revoked' | 'access_denied' | 'offline' | 'invalid_id' | 'auth_required'; message: string };
