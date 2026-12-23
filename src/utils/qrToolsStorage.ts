/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE QR TOOLS — 100% LOCAL PER-ACCOUNT STORAGE
 *
 * Strictly local-only storage (zero Firebase / Firestore / Cloud Sync).
 * Scoped per active user UID / guest session via authManager.getActiveStoragePrefix().
 */

import { authManager } from './authManager';
import { QrContentType, QrRiskLevel } from './qrPayloadParser';

export interface SavedGeneratedQrItem {
  id: string;
  ownerScope: string;
  name: string;
  type: QrContentType;
  payload: string;
  fgColor: string;
  bgColor: string;
  sizePx: number;
  errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H';
  previewDataUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SavedScannedQrItem {
  id: string;
  ownerScope: string;
  type: QrContentType;
  displayTitle: string;
  rawPayload: string;
  riskLevel: QrRiskLevel;
  source: 'camera' | 'gallery';
  createdAt: number;
}

const GEN_KEY_SUFFIX = 'qr_generated_history_v1';
const SCAN_KEY_SUFFIX = 'qr_scanned_history_v1';

function getStorageKey(suffix: string, explicitPrefix?: string): string {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  return `${prefix}${suffix}`;
}

export function getGeneratedQrHistory(explicitPrefix?: string): SavedGeneratedQrItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(GEN_KEY_SUFFIX, explicitPrefix));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveGeneratedQrItem(
  item: Omit<SavedGeneratedQrItem, 'id' | 'ownerScope' | 'createdAt' | 'updatedAt'>,
  explicitPrefix?: string
): SavedGeneratedQrItem {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  const list = getGeneratedQrHistory(prefix);
  const now = Date.now();
  const newItem: SavedGeneratedQrItem = {
    ...item,
    id: `qrgen_${now}_${Math.random().toString(36).slice(2, 7)}`,
    ownerScope: prefix,
    createdAt: now,
    updatedAt: now,
  };
  const next = [newItem, ...list].slice(0, 120);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getStorageKey(GEN_KEY_SUFFIX, prefix), JSON.stringify(next));
  }
  return newItem;
}

export function renameGeneratedQrItem(
  id: string,
  newName: string,
  explicitPrefix?: string
): SavedGeneratedQrItem[] {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  const clean = newName.trim().slice(0, 80);
  if (!clean) return getGeneratedQrHistory(prefix);
  const next = getGeneratedQrHistory(prefix).map((item) =>
    item.id === id ? { ...item, name: clean, updatedAt: Date.now() } : item
  );
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getStorageKey(GEN_KEY_SUFFIX, prefix), JSON.stringify(next));
  }
  return next;
}

export function deleteGeneratedQrItem(id: string, explicitPrefix?: string): SavedGeneratedQrItem[] {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  const next = getGeneratedQrHistory(prefix).filter((item) => item.id !== id);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getStorageKey(GEN_KEY_SUFFIX, prefix), JSON.stringify(next));
  }
  return next;
}

export function getScannedQrHistory(explicitPrefix?: string): SavedScannedQrItem[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(SCAN_KEY_SUFFIX, explicitPrefix));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveScannedQrItem(
  item: Omit<SavedScannedQrItem, 'id' | 'ownerScope' | 'createdAt'>,
  explicitPrefix?: string
): SavedScannedQrItem {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  const list = getScannedQrHistory(prefix);
  const now = Date.now();

  // Deduplicate immediate identical consecutive scan within 10s
  const latest = list[0];
  if (latest && latest.rawPayload === item.rawPayload && now - latest.createdAt < 10_000) {
    return latest;
  }

  const newItem: SavedScannedQrItem = {
    ...item,
    id: `qrscan_${now}_${Math.random().toString(36).slice(2, 7)}`,
    ownerScope: prefix,
    createdAt: now,
  };
  const next = [newItem, ...list].slice(0, 200);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getStorageKey(SCAN_KEY_SUFFIX, prefix), JSON.stringify(next));
  }
  return newItem;
}

export function deleteScannedQrItem(id: string, explicitPrefix?: string): SavedScannedQrItem[] {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  const next = getScannedQrHistory(prefix).filter((item) => item.id !== id);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getStorageKey(SCAN_KEY_SUFFIX, prefix), JSON.stringify(next));
  }
  return next;
}

export function clearScannedQrHistory(explicitPrefix?: string): void {
  const prefix = explicitPrefix || authManager.getActiveStoragePrefix();
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getStorageKey(SCAN_KEY_SUFFIX, prefix), JSON.stringify([]));
  }
}
