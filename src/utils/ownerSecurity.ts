/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * OWNER SAFE PIN SECURITY MANAGER (Hardened with Salted SHA-256)
 * Protects critical actions (delete customer, clear database, wipe ledger, app lock)
 * using SHA-256 salted verification while keeping backward compatibility with legacy PINs.
 */

import { ActionRateLimiter } from './securityHardening';
import { emitUnifiedNotification } from './unifiedNotifications';

const PIN_STORAGE_KEY = 'ghaule_owner_security_pin_v1';
const PIN_HASH_KEY = 'ghaule_owner_security_pin_hash_v2';
const PIN_ENABLED_KEY = 'ghaule_owner_pin_enabled_v1';

const pinRateLimiter = new ActionRateLimiter('owner_pin', 5, 30_000);

function fnvSaltedHash(salt: string, pin: string): string {
  const input = `ghaule_pin_v2:${salt}:${pin}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= (ch << 5) ^ (i + 1);
    h2 = Math.imul(h2, 2246822519);
  }
  return `v2:${salt}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

async function sha256SaltedHashAsync(salt: string, pin: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(`ghaule_pin_sha256_v2:${salt}:${pin}`);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sha256_v2:${salt}:${hex}`;
  }
  return fnvSaltedHash(salt, pin);
}

function generateSalt(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `${Date.now().toString(16)}_${Math.random().toString(16).slice(2, 10)}`;
}

export const ownerSecurity = {
  isPinSet(): boolean {
    if (typeof window === 'undefined') return false;
    return Boolean(localStorage.getItem(PIN_HASH_KEY) || localStorage.getItem(PIN_STORAGE_KEY));
  },

  isPinEnabled(): boolean {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(PIN_ENABLED_KEY) === 'true' && this.isPinSet();
  },

  getLockoutStatus(): { locked: boolean; remainingSeconds: number } {
    return pinRateLimiter.isLocked();
  },

  setPin(pin: string): boolean {
    if (!pin || pin.length < 4) return false;
    const salt = generateSalt();
    const syncVerifier = fnvSaltedHash(salt, pin);
    localStorage.setItem(PIN_HASH_KEY, syncVerifier);
    localStorage.setItem(PIN_ENABLED_KEY, 'true');
    // Remove legacy plaintext PIN once hashed verifier is stored
    localStorage.removeItem(PIN_STORAGE_KEY);
    pinRateLimiter.reset();

    // Upgrade asynchronously to full SHA-256 salted digest when WebCrypto is available
    void sha256SaltedHashAsync(salt, pin).then((sha) => {
      if (sha.startsWith('sha256_v2:') && localStorage.getItem(PIN_HASH_KEY) === syncVerifier) {
        localStorage.setItem(PIN_HASH_KEY, sha);
      }
    }).catch(() => {});

    emitUnifiedNotification({
      title: 'Security Settings Changed',
      message: 'Owner Security PIN has been updated and enabled.',
      type: 'security_settings_changed',
      relatedModule: 'settings',
      dedupKey: 'pin_set',
      dedupWindowMs: 5000,
      triggerOsPush: false,
      triggerAlertCue: false,
    });

    return true;
  },

  enableExistingPin(): boolean {
    if (!this.isPinSet()) return false;
    localStorage.setItem(PIN_ENABLED_KEY, 'true');
    emitUnifiedNotification({
      title: 'Security Settings Changed',
      message: 'Owner Security PIN lock was enabled.',
      type: 'security_settings_changed',
      relatedModule: 'settings',
      dedupKey: 'pin_enable',
      dedupWindowMs: 5000,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    return true;
  },

  disablePin(currentPin: string): boolean {
    if (this.verifyPin(currentPin)) {
      localStorage.setItem(PIN_ENABLED_KEY, 'false');
      emitUnifiedNotification({
        title: 'Security Settings Changed',
        message: 'Owner Security PIN lock was turned off.',
        type: 'security_settings_changed',
        relatedModule: 'settings',
        dedupKey: 'pin_disable',
        dedupWindowMs: 5000,
        triggerOsPush: false,
        triggerAlertCue: false,
      });
      return true;
    }
    return false;
  },

  verifyPin(inputPin: string): boolean {
    if (!this.isPinEnabled()) return true;
    const lock = pinRateLimiter.isLocked();
    if (lock.locked) return false;

    const hashed = localStorage.getItem(PIN_HASH_KEY);
    if (hashed) {
      const parts = hashed.split(':');
      if (parts[0] === 'v2' && parts.length === 3) {
        const expected = fnvSaltedHash(parts[1], inputPin);
        if (expected === hashed) {
          pinRateLimiter.reset();
          return true;
        }
        pinRateLimiter.recordFailure();
        return false;
      }
    }

    const legacySaved = localStorage.getItem(PIN_STORAGE_KEY);
    if (!legacySaved && !hashed) return true;
    if (legacySaved && legacySaved === inputPin) {
      // Automatically migrate legacy plaintext PIN to salted hash
      this.setPin(inputPin);
      return true;
    }

    pinRateLimiter.recordFailure();
    return false;
  },

  async verifyPinAsync(inputPin: string): Promise<{ ok: boolean; locked?: boolean; remainingSeconds?: number }> {
    if (!this.isPinEnabled()) return { ok: true };
    const lock = pinRateLimiter.isLocked();
    if (lock.locked) {
      return { ok: false, locked: true, remainingSeconds: lock.remainingSeconds };
    }

    const hashed = localStorage.getItem(PIN_HASH_KEY);
    if (hashed && hashed.startsWith('sha256_v2:')) {
      const parts = hashed.split(':');
      if (parts.length === 3) {
        const expected = await sha256SaltedHashAsync(parts[1], inputPin);
        if (expected === hashed) {
          pinRateLimiter.reset();
          return { ok: true };
        }
        const fail = pinRateLimiter.recordFailure();
        return { ok: false, locked: fail.locked, remainingSeconds: fail.remainingSeconds };
      }
    }

    const syncOk = this.verifyPin(inputPin);
    const nextLock = pinRateLimiter.isLocked();
    return {
      ok: syncOk,
      locked: !syncOk && nextLock.locked,
      remainingSeconds: !syncOk ? nextLock.remainingSeconds : 0,
    };
  },

  removePin(currentPin: string): boolean {
    if (this.verifyPin(currentPin)) {
      localStorage.removeItem(PIN_STORAGE_KEY);
      localStorage.removeItem(PIN_HASH_KEY);
      localStorage.removeItem(PIN_ENABLED_KEY);
      pinRateLimiter.reset();
      emitUnifiedNotification({
        title: 'Security Settings Changed',
        message: 'Owner Security PIN has been removed.',
        type: 'security_settings_changed',
        relatedModule: 'settings',
        dedupKey: 'pin_remove',
        dedupWindowMs: 5000,
        triggerOsPush: false,
        triggerAlertCue: false,
      });
      return true;
    }
    return false;
  },
};
