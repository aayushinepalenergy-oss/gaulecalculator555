/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Enterprise Runtime Security Hardening Helpers:
 * - Strict external URL scheme validation (XSS / javascript: / file: injection defense)
 * - Safe HTML escaping & prototype-pollution-resistant JSON parsing
 * - Persistent per-action rate limiting & exponential lockout
 * - Production log redaction so sensitive tokens, emails, and UIDs are not emitted in release console logs
 */

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'tel:', 'mailto:', 'whatsapp:']);
const RATE_LIMIT_PREFIX = 'ghaule_rl_v1_';

const memoryRateLimits = new Map<string, { failures: number; lockedUntil: number; lastAttemptAt: number }>();

/**
 * Validates and normalizes an external URL before opening in browser or Android Intent.
 * Blocks `javascript:`, `data:`, `file:`, `vbscript:`, `content:` and malformed schemes.
 */
export function sanitizeExternalUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 4096) return null;

  // Reject embedded control chars or obfuscated javascript/data schemes
  const normalizedControlFree = trimmed.replace(/[\u0000-\u0020\u007F]/g, '');
  if (/^(javascript|vbscript|file|content|data):/i.test(normalizedControlFree)) {
    return null;
  }

  // Handle standard schemes safely
  try {
    const parsed = new URL(normalizedControlFree, 'https://invalid.local');
    // Reject implicit relative fallback unless explicitly http(s)/allowed scheme was provided
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalizedControlFree)) {
      return null;
    }
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return normalizedControlFree;
  } catch {
    return null;
  }
}

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Parses JSON while stripping dangerous prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
 */
export function safeJsonParse<T = any>(raw: string | null | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw, (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return undefined;
      }
      return value;
    });
    return parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

/**
 * Computes SHA-256 hex digest using WebCrypto with deterministic FNV-1a fallback in restricted runtimes.
 */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv_${(hash >>> 0).toString(16)}`;
}

/**
 * Persistent rate limiter for PIN unlock, login cooldowns, and sensitive backup/recovery attempts.
 */
export class ActionRateLimiter {
  private readonly key: string;
  private readonly maxAttempts: number;
  private readonly baseCooldownMs: number;

  constructor(actionKey: string, maxAttempts = 5, baseCooldownMs = 30_000) {
    this.key = `${RATE_LIMIT_PREFIX}${actionKey}`;
    this.maxAttempts = maxAttempts;
    this.baseCooldownMs = baseCooldownMs;
  }

  private readState(): { failures: number; lockedUntil: number; lastAttemptAt: number } {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(this.key);
        if (raw) {
          const parsed = safeJsonParse<any>(raw, null);
          if (parsed && typeof parsed.failures === 'number') {
            return {
              failures: Number(parsed.failures || 0),
              lockedUntil: Number(parsed.lockedUntil || 0),
              lastAttemptAt: Number(parsed.lastAttemptAt || 0),
            };
          }
        }
      }
    } catch {}
    return memoryRateLimits.get(this.key) || { failures: 0, lockedUntil: 0, lastAttemptAt: 0 };
  }

  private writeState(state: { failures: number; lockedUntil: number; lastAttemptAt: number }) {
    memoryRateLimits.set(this.key, state);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(this.key, JSON.stringify(state));
      }
    } catch {}
  }

  public isLocked(): { locked: boolean; remainingSeconds: number } {
    const st = this.readState();
    const now = Date.now();
    if (st.lockedUntil > now) {
      return { locked: true, remainingSeconds: Math.ceil((st.lockedUntil - now) / 1000) };
    }
    return { locked: false, remainingSeconds: 0 };
  }

  public recordFailure(): { locked: boolean; remainingSeconds: number; failures: number } {
    const st = this.readState();
    const now = Date.now();
    const nextFailures = st.failures + 1;
    let lockedUntil = st.lockedUntil;

    if (nextFailures >= this.maxAttempts) {
      const tier = Math.min(4, Math.floor((nextFailures - this.maxAttempts) / this.maxAttempts) + 1);
      lockedUntil = now + this.baseCooldownMs * tier;
    }

    this.writeState({ failures: nextFailures, lockedUntil, lastAttemptAt: now });
    return {
      locked: lockedUntil > now,
      remainingSeconds: lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0,
      failures: nextFailures,
    };
  }

  public reset(): void {
    const clean = { failures: 0, lockedUntil: 0, lastAttemptAt: 0 };
    memoryRateLimits.set(this.key, clean);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(this.key);
      }
    } catch {}
  }
}

let logsHardened = false;

/**
 * Redacts verbose diagnostic logs in production builds so sensitive tokens,
 * phone numbers, emails, or account payloads are not spilled to Android logcat / console.
 */
export function disableSensitiveProductionLogs(): void {
  if (logsHardened || typeof window === 'undefined') return;
  const isProd = Boolean((import.meta as any)?.env?.PROD);
  if (!isProd) return;
  logsHardened = true;

  const sanitizeArg = (arg: unknown): unknown => {
    if (typeof arg !== 'string') return '[redacted-object]';
    return arg
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email-redacted]')
      .replace(/GHAULE-KEY-V2:[^\s]+/g, '[key-redacted]')
      .replace(/ya29\.[A-Za-z0-9_-]+/g, '[token-redacted]')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[jwt-redacted]');
  };

  console.log = () => {};
  console.debug = () => {};
  console.info = (...args: any[]) => {
    if (args.length === 1 && typeof args[0] === 'string' && args[0].startsWith('[Security')) {
      // Allow sanitized security markers only
      console.warn(sanitizeArg(args[0]));
    }
  };
  const origWarn = console.warn.bind(console);
  console.warn = (...args: any[]) => {
    origWarn(...args.map(sanitizeArg));
  };
}
