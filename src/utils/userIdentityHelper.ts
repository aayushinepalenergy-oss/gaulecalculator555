/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * USER IDENTITY, 100% VERIFICATION & UNIVERSAL SLIP STAMP HELPER
 * Ensures once phone is set it cannot be changed, once Photo+Name+Phone+Address
 * are complete the profile shows "100% Verified" and locks all 4 fields, and every
 * Share / Print / Save output carries the user's photo, name, phone, and address.
 */

import type { jsPDF } from 'jspdf';
import { Language, UserProfile } from '../types';
import {
  dairyBranding,
  DEFAULT_DAIRY_PROFILE,
  sanitizeDemoMobile,
} from './dairyBranding';
import { pick5 } from './i18nHelper';

const ACTIVE_ACCOUNT_KEY = 'ghaule_active_account';
const cachedPhotoElements = new Map<string, HTMLImageElement>();

export interface ProfileVerificationState {
  hasName: boolean;
  hasPhone: boolean;
  hasAddress: boolean;
  hasPhoto: boolean;
  completedCount: number;
  percentage: 0 | 25 | 50 | 75 | 100;
  isPhoneLocked: boolean;
  isProfileLocked: boolean;
  is100Verified: boolean;
}

export interface UserSlipIdentity {
  name: string;
  phoneNumber: string;
  address: string;
  photoURL: string;
  is100Verified: boolean;
}

export function isMeaningfulName(name?: string): boolean {
  const clean = (name || '').trim();
  if (clean.length < 2) return false;
  const lower = clean.toLowerCase();
  if (lower === 'user' || lower === 'guest' || lower === 'guest user (अतिथि)') {
    return false;
  }
  return true;
}

export function getProfileVerificationState(user: UserProfile | null | undefined): ProfileVerificationState {
  if (!user) {
    return {
      hasName: false,
      hasPhone: false,
      hasAddress: false,
      hasPhoto: false,
      completedCount: 0,
      percentage: 0,
      isPhoneLocked: false,
      isProfileLocked: false,
      is100Verified: false,
    };
  }

  const hasName = isMeaningfulName(user.name);
  const hasPhone = Boolean(user.phoneNumber && user.phoneNumber.trim().length >= 7);
  const hasAddress = Boolean(user.address && user.address.trim().length >= 2);
  const hasPhoto = Boolean(user.photoURL && user.photoURL.trim().length > 0);

  const completedCount = [hasName, hasPhone, hasAddress, hasPhoto].filter(Boolean).length;
  const percentage = (completedCount * 25) as 0 | 25 | 50 | 75 | 100;
  const isPhoneLocked = Boolean(user.phoneLocked || hasPhone);
  const isProfileLocked = Boolean(user.profileLocked);
  const is100Verified = Boolean(isProfileLocked || (hasName && hasPhone && hasAddress && hasPhoto));

  return {
    hasName,
    hasPhone,
    hasAddress,
    hasPhoto,
    completedCount,
    percentage,
    isPhoneLocked,
    isProfileLocked,
    is100Verified,
  };
}

export function preloadUserPhotoForCanvas(photoUrl?: string): void {
  if (typeof window === 'undefined' || !photoUrl) return;
  const clean = photoUrl.trim();
  if (!clean || cachedPhotoElements.has(clean)) return;
  try {
    const img = new Image();
    if (!clean.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.src = clean;
    cachedPhotoElements.set(clean, img);
  } catch {
    // ignore preload errors
  }
}

export function getCachedUserPhotoElement(photoUrl?: string): HTMLImageElement | null {
  if (typeof window === 'undefined' || !photoUrl) return null;
  const clean = photoUrl.trim();
  if (!clean) return null;
  let img = cachedPhotoElements.get(clean);
  if (!img) {
    preloadUserPhotoForCanvas(clean);
    img = cachedPhotoElements.get(clean);
  }
  if (img && img.complete && img.naturalWidth > 0) {
    return img;
  }
  return null;
}

export function getStoredActiveUserProfile(): UserProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    if (parsed?.photoURL) {
      preloadUserPhotoForCanvas(parsed.photoURL);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getActiveUserSlipIdentity(): UserSlipIdentity {
  const user = getStoredActiveUserProfile();
  const brand = dairyBranding.getProfile();

  const brandProp =
    brand.proprietorName && brand.proprietorName !== DEFAULT_DAIRY_PROFILE.proprietorName
      ? brand.proprietorName
      : '';
  const cleanBrandMobile = sanitizeDemoMobile(brand.mobile);
  const brandMobile =
    cleanBrandMobile && cleanBrandMobile !== DEFAULT_DAIRY_PROFILE.mobile ? cleanBrandMobile : '';
  const brandAddr =
    brand.address && brand.address !== DEFAULT_DAIRY_PROFILE.address ? brand.address : '';

  const name = (user?.name && isMeaningfulName(user.name) ? user.name : brandProp || user?.name || '').trim();
  const phoneNumber = (sanitizeDemoMobile(user?.phoneNumber) || brandMobile || '').trim();
  const address = (user?.address || brandAddr || '').trim();
  const photoURL = (user?.photoURL || brand.logoUrl || '').trim();
  const ver = getProfileVerificationState(user);

  if (photoURL) {
    preloadUserPhotoForCanvas(photoURL);
  }

  return {
    name,
    phoneNumber,
    address,
    photoURL,
    is100Verified: ver.is100Verified,
  };
}

export function formatUserSlipTextBlock(language: Language = 'ne'): string {
  const id = getActiveUserSlipIdentity();
  if (!id.name && !id.phoneNumber && !id.address) return '';

  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'userSlipBlock');

  const lines: string[] = [];
  if (id.name) {
    lines.push(
      `👤 *${id.name}*${id.is100Verified ? ' (✅ 100% Verified)' : ''}`
    );
  }
  if (id.phoneNumber) {
    lines.push(`📱 ${p('Phone', 'फ़ोन', 'फोन', 'फोन', 'फोन')}: ${id.phoneNumber}`);
  }
  if (id.address) {
    lines.push(`📍 ${p('Address', 'पता', 'पता', 'पता', 'ठेगाना')}: ${id.address}`);
  }
  return lines.join('\n');
}

export function appendUserIdentityToShareText(baseText: string, language: Language = 'ne'): string {
  const block = formatUserSlipTextBlock(language);
  if (!block) return baseText;
  if (baseText.includes(block)) return baseText;
  return `${baseText}\n--------------------------------\n${block}`;
}

export function drawUserPhotoOnCanvas(
  ctx: CanvasRenderingContext2D,
  photoUrl: string | undefined,
  x: number,
  y: number,
  size: number,
  fallbackInitial = 'U'
): void {
  const img = getCachedUserPhotoElement(photoUrl);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  if (img) {
    try {
      ctx.drawImage(img, x, y, size, size);
    } catch {
      ctx.fillStyle = '#dbeafe';
      ctx.fillRect(x, y, size, size);
    }
  } else {
    ctx.fillStyle = '#eff6ff';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#1d4ed8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(size * 0.44)}px sans-serif`;
    ctx.fillText((fallbackInitial || 'U').charAt(0).toUpperCase(), x + size / 2, y + size / 2);
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

export function drawUserPhotoOnJsPdf(
  doc: jsPDF,
  photoUrl: string | undefined,
  xMm: number,
  yMm: number,
  sizeMm: number
): boolean {
  if (!photoUrl || typeof window === 'undefined') return false;
  try {
    if (photoUrl.startsWith('data:image/png')) {
      doc.addImage(photoUrl, 'PNG', xMm, yMm, sizeMm, sizeMm);
      return true;
    }
    if (photoUrl.startsWith('data:image/jpeg') || photoUrl.startsWith('data:image/jpg')) {
      doc.addImage(photoUrl, 'JPEG', xMm, yMm, sizeMm, sizeMm);
      return true;
    }
    if (photoUrl.startsWith('data:image/webp')) {
      doc.addImage(photoUrl, 'WEBP', xMm, yMm, sizeMm, sizeMm);
      return true;
    }
    const img = getCachedUserPhotoElement(photoUrl);
    if (img) {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 160;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, 160, 160);
        ctx.drawImage(img, 0, 0, 160, 160);
        const jpegData = canvas.toDataURL('image/jpeg', 0.85);
        doc.addImage(jpegData, 'JPEG', xMm, yMm, sizeMm, sizeMm);
        return true;
      }
    }
  } catch {
    // CORS or headless environment: skip photo cleanly without breaking PDF generation
  }
  return false;
}

export function compressAvatarImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format.'));
      img.onload = () => {
        const size = 240;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        // Center-crop square cover
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        preloadUserPhotoForCanvas(compressed);
        resolve(compressed);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
