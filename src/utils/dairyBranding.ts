/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * DAIRY / SHOP PROFILE & BILL BRANDING MANAGER
 * Gaule Calculator Single Source of Truth for Receipts, Bills, and Exports
 * Now user-isolated & cloud-synced to Firestore users/{uid}/settings/branding.
 */

import { syncEngine } from '../firebase/syncEngine';

export interface DairyBrandingProfile {
  dairyName: string;
  proprietorName: string;
  mobile: string;
  alternateMobile?: string;
  address: string;
  slogan?: string;
  panVatNumber?: string;
  logoUrl?: string; // base64 or custom image URL
  shopType?: 'dairy' | 'kirana' | 'jeweler' | 'finance' | 'restaurant' | 'hardware' | 'general';
  updatedAt?: number;
}

const BRANDING_STORAGE_KEY = 'ghaule_dairy_branding_profile_v1';
const ACTIVE_ACCOUNT_KEY = 'ghaule_active_account';

export const DEMO_PLACEHOLDER_MOBILES = new Set([
  '९८००००००००',
  '9800000000',
  '98xxxxxxxx',
  '98XXXXXXXX',
  '98...',
]);

export function isDemoPlaceholderMobile(mobile?: string | null): boolean {
  const trimmed = (mobile || '').trim();
  if (!trimmed) return false;
  return DEMO_PLACEHOLDER_MOBILES.has(trimmed);
}

export function sanitizeDemoMobile(mobile?: string | null): string {
  const trimmed = (mobile || '').trim();
  if (!trimmed || isDemoPlaceholderMobile(trimmed)) return '';
  return trimmed;
}

export const DEFAULT_DAIRY_PROFILE: DairyBrandingProfile = {
  dairyName: 'हाम्रो दुध डेरी तथा संकलन केन्द्र',
  proprietorName: 'डेयरी सञ्चालक',
  mobile: '',
  alternateMobile: '',
  address: 'स्थानीय बजार, नेपाल',
  slogan: 'शुद्ध दुध, स्वस्थ जीवन',
  panVatNumber: '',
  shopType: 'dairy',
};

const listeners = new Set<(profile: DairyBrandingProfile) => void>();

function getActiveUserInfo(): { uid?: string; isGuest?: boolean } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function getScopedBrandingKey(): string {
  const user = getActiveUserInfo();
  if (user?.uid && !user.isGuest) {
    return `ghaule_u_${user.uid}_dairy_branding_profile_v1`;
  }
  if (user?.isGuest && (user as any).guestSessionId) {
    return `ghaule_gst_${(user as any).guestSessionId}_dairy_branding_profile_v1`;
  }
  return BRANDING_STORAGE_KEY;
}

function notifyAllBrandingListeners(updated: DairyBrandingProfile) {
  listeners.forEach((fn) => {
    try {
      fn(updated);
    } catch (e) {
      console.error('Error in branding listener', e);
    }
  });
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('ghaule_branding_changed', { detail: updated }));
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('ghaule_branding_cloud_applied', (ev: any) => {
    if (ev?.detail) {
      notifyAllBrandingListeners(ev.detail as DairyBrandingProfile);
    }
  });
}

export const dairyBranding = {
  getProfile(): DairyBrandingProfile {
    if (typeof window === 'undefined') return DEFAULT_DAIRY_PROFILE;
    try {
      const scopedKey = getScopedBrandingKey();
      const raw = localStorage.getItem(scopedKey);
      if (!raw) return DEFAULT_DAIRY_PROFILE;
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_DAIRY_PROFILE,
        ...parsed,
        mobile: sanitizeDemoMobile(parsed?.mobile),
        alternateMobile: sanitizeDemoMobile(parsed?.alternateMobile),
      };
    } catch {
      return DEFAULT_DAIRY_PROFILE;
    }
  },

  saveProfile(profile: DairyBrandingProfile): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const user = getActiveUserInfo();
      const updated: DairyBrandingProfile = {
        ...DEFAULT_DAIRY_PROFILE,
        ...profile,
        mobile: sanitizeDemoMobile(profile.mobile),
        alternateMobile: sanitizeDemoMobile(profile.alternateMobile),
        ...(user?.uid && !user.isGuest ? { ownerUid: user.uid } : {}),
        updatedAt: Date.now(),
      } as DairyBrandingProfile;
      const scopedKey = getScopedBrandingKey();
      localStorage.setItem(scopedKey, JSON.stringify(updated));
      if (!user || user.isGuest) {
        localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(updated));
      }

      notifyAllBrandingListeners(updated);

      // Push branding profile to Cloud Firestore for logged-in Google users
      if (user?.uid && !user.isGuest) {
        syncEngine.pushItemChange(user.uid, 'settings', 'branding', updated, 'set');
      }

      // Also sync to scoped HamroPasal profile if stored
      try {
        const pasalKey =
          user?.uid && !user.isGuest
            ? `ghaule_u_${user.uid}_hamro_pasal_profile_v1`
            : 'ghaule_hamro_pasal_profile_v1';
        const rawPasal = localStorage.getItem(pasalKey);
        if (rawPasal) {
          const p = JSON.parse(rawPasal);
          p.name = updated.dairyName;
          p.ownerName = updated.proprietorName;
          p.mobile = updated.mobile;
          p.address = updated.address;
          if (updated.panVatNumber) p.panNumber = updated.panVatNumber;
          if (updated.logoUrl) p.logoUrl = updated.logoUrl;
          localStorage.setItem(pasalKey, JSON.stringify(p));
        }
      } catch {}

      return true;
    } catch (e) {
      console.error('Failed to save dairy branding profile:', e);
      return false;
    }
  },

  /**
   * Hydrates branding received from Firestore without triggering a redundant push back.
   */
  applyCloudBranding(remoteProfile: DairyBrandingProfile | null | undefined, uid?: string): boolean {
    if (typeof window === 'undefined' || !remoteProfile || !remoteProfile.dairyName) return false;
    try {
      const targetKey =
        uid && !uid.startsWith('guest_')
          ? `ghaule_u_${uid}_dairy_branding_profile_v1`
          : getScopedBrandingKey();

      const localRaw = localStorage.getItem(targetKey);
      const localParsed: DairyBrandingProfile | null = localRaw ? JSON.parse(localRaw) : null;
      const localUpdated = Number(localParsed?.updatedAt || 0);
      const remoteUpdated = Number(remoteProfile.updatedAt || 0);

      if (!localParsed || remoteUpdated >= localUpdated) {
        const merged: DairyBrandingProfile = {
          ...DEFAULT_DAIRY_PROFILE,
          ...remoteProfile,
          mobile: sanitizeDemoMobile(remoteProfile.mobile),
          alternateMobile: sanitizeDemoMobile(remoteProfile.alternateMobile),
        };
        localStorage.setItem(targetKey, JSON.stringify(merged));
        notifyAllBrandingListeners(merged);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },

  refreshForActiveAccount(): void {
    notifyAllBrandingListeners(this.getProfile());
  },

  subscribe(listener: (profile: DairyBrandingProfile) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
