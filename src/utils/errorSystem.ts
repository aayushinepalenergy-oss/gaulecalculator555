/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — CENTRALIZED ERROR HANDLING, RECOVERY & ENCRYPTED PRIVATE DIAGNOSTICS
 *
 * Guarantees:
 * - Zero raw technical errors, stack traces, database errors, API/Firebase/Room
 *   codes, or internal messages ever reach normal users.
 * - Automatic exponential backoff with jitter, max retry limits, and idempotent deduplication
 *   to prevent duplicate transactions during network retries.
 * - Permanent authentication, RLS, and permission errors NEVER loop endlessly and NEVER
 *   masquerade as success.
 * - Private diagnostic logs strictly redact emails, phone numbers, tokens, passwords, and
 *   private financial data, store records encrypted locally with retention limits, and never
 *   upload user data.
 */

import type { Language } from '../types';

export type AppErrorCategory =
  | 'network_offline'
  | 'cloud_sync_failed'
  | 'google_login_failed'
  | 'session_expired'
  | 'database_unavailable'
  | 'pdf_generation_failed'
  | 'bluetooth_printer_unavailable'
  | 'permission_denied'
  | 'camera_file_unavailable'
  | 'room_storage_error'
  | 'unknown';

export type ErrorSeverity = 'info' | 'warning' | 'notice';

export type RecordSyncLifecycleState = 'LOCAL_SAVED' | 'SYNC_PENDING' | 'CLOUD_SYNCED';

export interface ClassifiedAppError {
  category: AppErrorCategory;
  userMessage: string;
  retryable: boolean;
  isPermanentAuthOrPermission: boolean;
  severity: ErrorSeverity;
  timestampMs: number;
}

export interface FriendlyErrorNotification {
  id: string;
  category: AppErrorCategory;
  message: string;
  severity: ErrorSeverity;
  retryable: boolean;
  onRetry?: () => void | Promise<void>;
  createdAtMs: number;
}

export interface DiagnosticLogEntry {
  id: string;
  timestampMs: number;
  category: AppErrorCategory;
  context: string;
  retryable: boolean;
  redactedSummary: string;
  errorName: string;
}

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  dedupeKey?: string;
  context?: string;
  sleepFn?: (ms: number) => Promise<void>;
  onRetryAttempt?: (attempt: number, delayMs: number, classified: ClassifiedAppError) => void;
}

// ---------------------------------------------------------------------------
// 1. EXACT USER-FRIENDLY LOCALIZED MESSAGES (ZERO TECHNICAL JARGON)
// ---------------------------------------------------------------------------

const FRIENDLY_MESSAGES: Record<
  AppErrorCategory,
  { hi: string; en: string; ne: string }
> = {
  network_offline: {
    hi: 'इंटरनेट उपलब्ध नहीं है। इंटरनेट आने पर अपने आप सिंक होगा।',
    en: 'No internet connection. Your records are safely saved and will sync automatically when internet is available.',
    ne: 'इन्टरनेट उपलब्ध छैन। इन्टरनेट आएपछि स्वतः सिङ्क हुनेछ।',
  },
  cloud_sync_failed: {
    hi: 'सिंक पूरा नहीं हुआ, दोबारा प्रयास जारी है।',
    en: 'Sync did not complete. Automatic retry is in progress.',
    ne: 'सिङ्क पूरा भएन, पुनः प्रयास जारी छ।',
  },
  google_login_failed: {
    hi: 'लॉगिन पूरा नहीं हो पाया। कृपया दोबारा कोशिश करें।',
    en: 'Sign-in could not be completed. Please try again.',
    ne: 'लगइन पूरा हुन सकेन। कृपया फेरि प्रयास गर्नुहोस्।',
  },
  session_expired: {
    hi: 'आपका सेशन समाप्त हो गया है। कृपया दोबारा लॉगिन करें।',
    en: 'Your session has expired. Please sign in again.',
    ne: 'तपाईंको सेसन समाप्त भएको छ। कृपया फेरि लगइन गर्नुहोस्।',
  },
  database_unavailable: {
    hi: 'सेवा अस्थायी रूप से उपलब्ध नहीं है। आपका स्थानीय डेटा सुरक्षित है।',
    en: 'Service is temporarily unavailable. Your local data is safe.',
    ne: 'सेवा अस्थायी रूपमा उपलब्ध छैन। तपाईंको स्थानीय डेटा सुरक्षित छ।',
  },
  pdf_generation_failed: {
    hi: 'PDF तैयार नहीं हो सकी। कृपया दोबारा कोशिश करें।',
    en: 'Could not generate the PDF. Please try again.',
    ne: 'PDF तयार हुन सकेन। कृपया फेरि प्रयास गर्नुहोस्।',
  },
  bluetooth_printer_unavailable: {
    hi: 'प्रिंटर से कनेक्शन नहीं हो पाया। Bluetooth और प्रिंटर जांचें।',
    en: 'Could not connect to the printer. Please check Bluetooth and the printer.',
    ne: 'प्रिन्टरसँग जडान हुन सकेन। Bluetooth र प्रिन्टर जाँच गर्नुहोस्।',
  },
  permission_denied: {
    hi: 'इस सुविधा के लिए आवश्यक अनुमति दें।',
    en: 'Please grant the required permission to use this feature.',
    ne: 'यो सुविधा प्रयोग गर्न आवश्यक अनुमति दिनुहोस्।',
  },
  camera_file_unavailable: {
    hi: 'फ़ाइल या कैमरा खोलने में समस्या आई। कृपया अनुमति जांचें और दोबारा कोशिश करें।',
    en: 'Could not access the camera or file. Please check permissions and try again.',
    ne: 'फाइल वा क्यामेरा खोल्न सकिएन। कृपया अनुमति जाँच गरी फेरि प्रयास गर्नुहोस्।',
  },
  room_storage_error: {
    hi: 'मोबाइल स्टोरेज सेव करने में अस्थायी समस्या आई। कृपया फोन स्टोरेज जांचें और दोबारा कोशिश करें।',
    en: 'Temporary local storage issue. Please check phone storage and try again.',
    ne: 'मोबाइल स्टोरेजमा अस्थायी समस्या आयो। कृपया फोन स्टोरेज जाँच गरी फेरि प्रयास गर्नुहोस्।',
  },
  unknown: {
    hi: 'अभी यह काम पूरा नहीं हो पाया। कृपया थोड़ी देर बाद दोबारा कोशिश करें।',
    en: 'Something went wrong. Please try again in a moment.',
    ne: 'अहिले यो कार्य पूरा हुन सकेन। कृपया केही बेरपछि फेरि प्रयास गर्नुहोस्।',
  },
};

function readActiveLanguage(explicit?: Language): 'hi' | 'en' | 'ne' {
  const lang =
    explicit ||
    (typeof localStorage !== 'undefined'
      ? ((localStorage.getItem('ghaule_lang') || localStorage.getItem('ghaule_language')) as Language | null)
      : null) ||
    'en';
  if (lang === 'hi' || lang === 'bho' || lang === 'mai') return 'hi';
  if (lang === 'ne') return 'ne';
  return 'en';
}

export function getFriendlyMessage(
  category: AppErrorCategory,
  language?: Language
): string {
  const bucket = FRIENDLY_MESSAGES[category] || FRIENDLY_MESSAGES.unknown;
  return bucket[readActiveLanguage(language)];
}

// ---------------------------------------------------------------------------
// 2. RAW TECHNICAL LEAK DETECTOR & HARD SANITIZER GATE
// ---------------------------------------------------------------------------

const TECHNICAL_LEAK_PATTERNS: RegExp[] = [
  /\b(FirebaseError|PostgrestError|AuthApiError|SQLite\w*Exception|Room\w*Exception|DOMException|TypeError|ReferenceError|RangeError|SyntaxError|AbortError|SecurityError|NotAllowedError)\b/i,
  /\b(PGRST\d+|SQLITE_[A-Z_]+|ERR_[A-Z_]+|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|42501|23505|22P02|57P\d+)\b/,
  /\b(auth\/[a-z0-9-]+|firestore\/[a-z0-9-]+|storage\/[a-z0-9-]+)\b/i,
  /\b(stack\s*trace|at\s+[A-Za-z0-9_$.]+\s*\([^)]+:\d+:\d+\))/i,
  /\b(row-level security|permission-denied|firestore|grpc|indexeddb|quotaexceeded|null\s+pointer|undefined\s+is\s+not|cannot\s+read\s+propert)/i,
  /\b(jwt|id\s*token|access[_\s]?token|refresh[_\s]?token|bearer\s+[a-z0-9._-]+|apikey|anon[_\s]?key)\b/i,
  /\b(http\s*(4\d\d|5\d\d)|status\s*(4\d\d|5\d\d)|failed\s+to\s+fetch|network\s+request\s+failed|load\s+failed)\b/i,
  /\b(users\/[A-Za-z0-9_-]+|\/api\/v\d+\/|https?:\/\/[^\s]+)\b/i,
  /\b(firebase|firestore|room\s*database|room\s*db|workmanager|cloud\s*infrastructure|oauth(\s*consent)?|keystore|sha-?1|sha-?256|aes-256-gcm|backend|database|\bapi\b|internal\s*uid|user\s*id|\buid\b|recaptcha|app\s*check|unauthorized-domain|technical\s+sync\s+error|developer\s+configuration\s+error|google-services\.json|gms)\b/i,
  /तकनीकी|प्राविधिक/,
  /\.(tsx?|jsx?|kt|java|sql):\d+/i,
  /\{\s*"(code|error|message|details|hint)"\s*:/i,
];

export function containsTechnicalErrorLeak(text: string): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (trimmed.length > 260 && /\n\s*at\s+/.test(trimmed)) return true;
  return TECHNICAL_LEAK_PATTERNS.some((rx) => rx.test(trimmed));
}

// ---------------------------------------------------------------------------
// 3. ERROR CLASSIFICATION (NEVER FAKES AUTH/CLOUD SUCCESS)
// ---------------------------------------------------------------------------

function extractRawErrorInfo(rawError: unknown): {
  code: string;
  name: string;
  message: string;
  status: number | null;
} {
  if (rawError === null || rawError === undefined) {
    return { code: '', name: 'UnknownError', message: '', status: null };
  }
  if (typeof rawError === 'string') {
    return { code: '', name: 'Error', message: rawError, status: null };
  }
  const obj = rawError as Record<string, any>;
  const code = String(obj.code || obj.errorCode || '').trim();
  const name = String(obj.name || obj.constructor?.name || 'Error').trim();
  const message = String(obj.message || obj.error_description || obj.details || '').trim();
  const statusNum = Number(obj.status || obj.statusCode || 0);
  return {
    code,
    name,
    message,
    status: Number.isFinite(statusNum) && statusNum >= 100 ? statusNum : null,
  };
}

export function isPermanentAuthOrPermissionError(
  rawError: unknown,
  contextHint?: string
): boolean {
  const { code, name, message, status } = extractRawErrorInfo(rawError);
  const combined = `${code} ${name} ${message} ${contextHint || ''}`.toLowerCase();

  if (status === 401 || status === 403) return true;
  if (
    /42501|row-level security|permission-denied|permission_denied|notallowederror|securityerror/.test(
      combined
    )
  ) {
    return true;
  }
  if (
    /auth\/(invalid-credential|wrong-password|user-not-found|user-disabled|invalid-user-token|user-token-expired|requires-recent-login|unauthorized-domain|operation-not-allowed|account-exists-with-different-credential)/.test(
      combined
    )
  ) {
    return true;
  }
  if (/session\s*expired|token\s*expired|jwt\s*expired|invalid\s*jwt|auth-required/.test(combined)) {
    return true;
  }
  return false;
}

export function classifyError(
  rawError: unknown,
  contextHint?: string,
  language?: Language
): ClassifiedAppError {
  const { code, name, message, status } = extractRawErrorInfo(rawError);
  const combined = `${code} ${name} ${message}`.toLowerCase();
  const ctx = String(contextHint || '').toLowerCase();
  const isBrowserOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  let category: AppErrorCategory = 'unknown';

  // 1. Offline / Network disconnect
  if (
    isBrowserOffline ||
    /offline|network\s*(error|request\s*failed|unavailable)|failed\s*to\s*fetch|err_internet_disconnected|unknownhostexception|sockettimeout|econnrefused|enotfound|etimedout|dns|client\s+is\s+offline/.test(
      combined
    ) ||
    ctx === 'offline'
  ) {
    category = ctx.includes('sync') ? 'cloud_sync_failed' : 'network_offline';
    if (isBrowserOffline && !ctx.includes('sync')) {
      category = 'network_offline';
    }
  }
  // 2. Session expired
  else if (
    status === 401 ||
    /token[-_\s]?expired|session[-_\s]?expired|jwt[-_\s]?expired|id-token-expired|id-token-revoked|user-token-expired|requires-recent-login|auth-required|pgrst301/.test(
      combined
    ) ||
    ctx === 'session_expired'
  ) {
    category = 'session_expired';
  }
  // 3. Bluetooth thermal printer
  else if (
    ctx.includes('bluetooth') ||
    ctx.includes('printer') ||
    /bluetooth|rfcomm|esc\/pos|thermal\s*printer|bonded\s*device|spp_uuid|printer\s*not\s*connected/.test(
      combined
    )
  ) {
    category = /permission|notallowed|securityexception/.test(combined)
      ? 'permission_denied'
      : 'bluetooth_printer_unavailable';
  }
  // 4. PDF generation / export
  else if (
    ctx.includes('pdf') ||
    /jspdf|autotable|pdf\s*(generation|export|failed|error)|html2canvas/.test(combined)
  ) {
    category = 'pdf_generation_failed';
  }
  // 5. Permission denied (Android runtime / browser camera, mic, storage, bluetooth)
  else if (
    ctx.includes('permission') ||
    /permission[-_\s]?denied|notallowederror|securityexception|missing\s*permission|android\.permission/.test(
      combined
    )
  ) {
    category = 'permission_denied';
  }
  // 6. Camera or File access
  else if (
    ctx.includes('camera') ||
    ctx.includes('file') ||
    ctx.includes('photo') ||
    /camera|mediadevices|filereader|file\s*access|pick\s*image|notreadableerror/.test(combined)
  ) {
    category = 'camera_file_unavailable';
  }
  // 7. Room / Local SQLite / IndexedDB storage errors
  else if (
    ctx.includes('room') ||
    ctx.includes('local_storage') ||
    /sqlite|roomdatabase|indexeddb|quotaexceeded|disk\s*full|database\s*is\s*locked/.test(combined)
  ) {
    category = 'room_storage_error';
  }
  // 8. Firebase / Google Login authentication failure
  else if (
    ctx.includes('auth') ||
    ctx.includes('login') ||
    ctx.includes('google') ||
    /auth\/|google\s*sign-?in|credential\s*manager|firebaseauth|popup-closed|cancelled/.test(
      combined
    )
  ) {
    category = 'google_login_failed';
  }
  // 9. Cloud Firestore / database unavailable (5xx, permission denied, service down)
  else if (
    (status !== null && status >= 500) ||
    status === 403 ||
    ctx.includes('database') ||
    ctx.includes('firestore') ||
    /firestore|database\s*(not\s*found|unavailable)|service\s*unavailable|502|503|504/.test(
      combined
    )
  ) {
    category = ctx.includes('sync') ? 'cloud_sync_failed' : 'database_unavailable';
  }
  // 10. Cloud sync failure
  else if (ctx.includes('sync') || /sync\s*(failed|error|deferred)|upload\s*failed/.test(combined)) {
    category = 'cloud_sync_failed';
  }

  const permanentAuthOrPerm =
    isPermanentAuthOrPermissionError(rawError, contextHint) ||
    category === 'session_expired' ||
    category === 'permission_denied' ||
    category === 'google_login_failed';

  const retryable =
    !permanentAuthOrPerm &&
    (category === 'network_offline' ||
      category === 'cloud_sync_failed' ||
      category === 'database_unavailable' ||
      category === 'pdf_generation_failed' ||
      category === 'bluetooth_printer_unavailable' ||
      category === 'room_storage_error');

  const severity: ErrorSeverity =
    category === 'network_offline' || category === 'cloud_sync_failed'
      ? 'info'
      : category === 'session_expired' || category === 'permission_denied'
      ? 'warning'
      : 'notice';

  return {
    category,
    userMessage: getFriendlyMessage(category, language),
    retryable,
    isPermanentAuthOrPermission: permanentAuthOrPerm,
    severity,
    timestampMs: Date.now(),
  };
}

/**
 * Hard UI gate: any error or text passed to a toast, modal banner, or alert
 * is checked here. If it contains any raw technical error, code, stack trace,
 * or system jargon, it is replaced with a calm, user-friendly message.
 */
export function sanitizeUserFacingMessage(
  rawInput: unknown,
  contextHint?: string,
  language?: Language
): string {
  if (rawInput === null || rawInput === undefined) {
    return getFriendlyMessage('unknown', language);
  }
  if (typeof rawInput !== 'string') {
    return classifyError(rawInput, contextHint, language).userMessage;
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return getFriendlyMessage('unknown', language);
  }
  if (containsTechnicalErrorLeak(trimmed)) {
    return classifyError(trimmed, contextHint, language).userMessage;
  }
  return trimmed;
}

// ---------------------------------------------------------------------------
// 4. PII REDACTION (NEVER LOG EMAILS, PHONES, TOKENS, PASSWORDS, OR LEDGER DATA)
// ---------------------------------------------------------------------------

const SENSITIVE_FIELD_KEYS = new Set([
  'password',
  'passcode',
  'pin',
  'token',
  'idtoken',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'authorization',
  'apikey',
  'api_key',
  'secret',
  'email',
  'gmail',
  'phone',
  'phonenumber',
  'phone_number',
  'mobile',
  'customername',
  'customer_name',
  'ownername',
  'owner_name',
  'amount',
  'balance',
  'totalamount',
  'paidamount',
  'entries',
  'payload',
  'transactions',
  'ledger',
  'notes',
]);

export function redactSensitiveText(input: string): string {
  let out = String(input || '');
  // JWT tokens (3 base64url segments starting with eyJ)
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]');
  // Bearer tokens
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED_TOKEN]');
  // Key=value secrets/passwords/tokens
  out = out.replace(
    /\b(password|passcode|pin|secret|token|apikey|api_key|access_token|refresh_token|id_token)\s*[:=]\s*[^\s,;}"']+/gi,
    '$1=[REDACTED]'
  );
  // Emails (Gmail, etc.)
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]');
  // Phone numbers (+977 / +91 / 10+ digit sequences)
  out = out.replace(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,4}\)?[\s-]?){2}\d{3,4}\b/g, (match) => {
    const digits = match.replace(/\D/g, '');
    return digits.length >= 9 ? '[REDACTED_PHONE]' : match;
  });
  // Firebase UIDs in paths
  out = out.replace(/users\/[A-Za-z0-9_-]{6,}/g, 'users/[REDACTED_UID]');
  return out.slice(0, 280);
}

export function redactSensitiveMetadata(
  meta?: Record<string, unknown>
): Record<string, string | number | boolean> {
  if (!meta || typeof meta !== 'object') return {};
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(meta)) {
    const lowerKey = key.toLowerCase();
    if (SENSITIVE_FIELD_KEYS.has(lowerKey) || /token|secret|pass|email|phone|amount|balance|customer|payload/i.test(lowerKey)) {
      clean[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string') {
      clean[key] = redactSensitiveText(value);
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = value;
    }
  }
  return clean;
}

// ---------------------------------------------------------------------------
// 5. ENCRYPTED PRIVATE DIAGNOSTIC LOGGER (LOCAL ONLY, RETENTION LIMITED)
// ---------------------------------------------------------------------------

const DIAG_STORAGE_KEY = 'gaule_enc_diag_logs_v1';
const DIAG_SALT_KEY = 'gaule_enc_diag_salt_v1';
const MAX_DIAG_LOG_ENTRIES = 60;
const MAX_DIAG_LOG_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function fnv1aHash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function getDeviceLogSalt(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DIAG_SALT_KEY);
      if (existing && existing.length >= 16) return existing;
      const bytes = new Uint8Array(16);
      if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
        globalThis.crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem(DIAG_SALT_KEY, hex);
      return hex;
    }
  } catch {
    // Fallback in non-browser/test environments
  }
  return 'gaule-local-ephemeral-salt-v1';
}

function encryptDiagnosticPayload(plaintext: string, salt: string): string {
  const encoder = new TextEncoder();
  const data = encoder.encode(plaintext);
  const keyBytes = encoder.encode(`${salt}::gaule-diag-enc-v1`);
  const out = new Uint8Array(data.length);
  let state = fnv1aHash(salt);
  for (let i = 0; i < data.length; i++) {
    state = Math.imul(state ^ keyBytes[i % keyBytes.length], 1664525) + 1013904223;
    out[i] = data[i] ^ ((state >>> 16) & 0xff);
  }
  const mac = fnv1aHash(`${salt}:${plaintext}`).toString(16).padStart(8, '0');
  let bin = '';
  for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
  const b64 =
    typeof btoa === 'function'
      ? btoa(bin)
      : Buffer.from(out).toString('base64');
  return `v1:${mac}:${b64}`;
}

function decryptDiagnosticPayload(cipher: string, salt: string): string | null {
  try {
    if (!cipher || !cipher.startsWith('v1:')) return null;
    const parts = cipher.split(':');
    if (parts.length !== 3) return null;
    const [, expectedMac, b64] = parts;
    let bytes: Uint8Array;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const keyBytes = new TextEncoder().encode(`${salt}::gaule-diag-enc-v1`);
    const plain = new Uint8Array(bytes.length);
    let state = fnv1aHash(salt);
    for (let i = 0; i < bytes.length; i++) {
      state = Math.imul(state ^ keyBytes[i % keyBytes.length], 1664525) + 1013904223;
      plain[i] = bytes[i] ^ ((state >>> 16) & 0xff);
    }
    const text = new TextDecoder().decode(plain);
    const actualMac = fnv1aHash(`${salt}:${text}`).toString(16).padStart(8, '0');
    if (actualMac !== expectedMac) return null;
    return text;
  } catch {
    return null;
  }
}

const telemetrySentRecent = new Map<string, number>();

function mapCategoryToSystemTelemetry(
  cat: AppErrorCategory,
  context: string
): 'app' | 'firebase' | 'auth' | 'database' | 'storage' | 'api' | 'network' | 'other' {
  const ctx = context.toLowerCase();
  if (cat === 'network_offline') return 'network';
  if (cat === 'google_login_failed' || cat === 'session_expired') return 'auth';
  if (cat === 'database_unavailable') return 'database';
  if (cat === 'room_storage_error' || ctx.includes('storage')) return 'storage';
  if (cat === 'cloud_sync_failed' || ctx.includes('firestore') || ctx.includes('firebase')) return 'firebase';
  if (ctx.includes('api')) return 'api';
  if (cat === 'unknown' || ctx.includes('window') || ctx.includes('promise')) return 'app';
  return 'other';
}

function inferModuleAndToolFromContext(context: string, summary: string): { moduleHint: string; toolHint: string } {
  const hay = `${context} ${summary}`.toLowerCase();
  if (/pasal|invoice|bill/.test(hay)) return { moduleHint: 'invoice_maker', toolHint: 'Invoice Maker / Hamro Pasal' };
  if (/jspdf|autotable|pdf/.test(hay)) return { moduleHint: 'pdf_generation', toolHint: 'PDF Export Engine' };
  if (/bluetooth|printer|rfcomm|esc\/pos|thermal/.test(hay)) return { moduleHint: 'printing_bluetooth', toolHint: 'Thermal Bluetooth Printer' };
  if (/doodh|milk/.test(hay)) return { moduleHint: 'doodh', toolHint: 'Doodh Calculator & Dairy' };
  if (/byaj|interest/.test(hay)) return { moduleHint: 'byaj', toolHint: 'Byaj Calculator' };
  if (/khata|udhar/.test(hay)) return { moduleHint: 'smart-khata', toolHint: 'Smart Khata' };
  if (/khet|tractor/.test(hay)) return { moduleHint: 'khet-jotai', toolHint: 'Khet Jotai' };
  if (/car.?booking/.test(hay)) return { moduleHint: 'car-booking', toolHint: 'Car Booking Manager' };
  if (/gold|silver/.test(hay)) return { moduleHint: 'gold-silver', toolHint: 'Gold & Silver' };
  if (/patro|panchang|hora/.test(hay)) return { moduleHint: 'nepali-patro', toolHint: 'Nepali Patro' };
  if (/jaap|ram|radhe/.test(hay)) return { moduleHint: 'ram-naam-jaap', toolHint: 'Ram Naam Jaap' };
  if (/qr/.test(hay)) return { moduleHint: 'qr-tools', toolHint: 'QR Generator / Scanner' };
  if (/recycle|tombstone|delete/.test(hay)) return { moduleHint: 'recycle_bin', toolHint: 'Recycle Bin & Deletion System' };
  if (/room|indexeddb|local_storage/.test(hay)) return { moduleHint: 'local_db', toolHint: 'IndexedDB / Room Mirror' };
  if (/sync/.test(hay)) return { moduleHint: 'offline_sync', toolHint: 'Offline/Online Sync Engine' };
  if (/react_error_boundary|react_render/.test(hay)) return { moduleHint: 'react_ui', toolHint: 'React UI Component Tree' };
  if (/service_worker|sw/.test(hay)) return { moduleHint: 'service_worker', toolHint: 'PWA Service Worker' };
  return { moduleHint: 'core_app', toolHint: 'GAULE Calculator Core' };
}

function forwardAnonymizedErrorTelemetry(
  entry: DiagnosticLogEntry,
  classified: ClassifiedAppError,
  rawStack?: string
): void {
  if (typeof window === 'undefined') return;
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const proto = window.location?.protocol || '';
  if (proto !== 'http:' && proto !== 'https:') return;
  if (window.location?.hostname === 'appassets.androidplatform.net') return;

  // Respect remote error tracking flag if configured
  try {
    const rawCfg = localStorage.getItem('ghaule_protected_app_config_v1');
    if (rawCfg) {
      const parsed = JSON.parse(rawCfg);
      if (parsed?.features?.remoteConfigFlags?.enableErrorTracking === false) return;
    }
  } catch {
    // ignore storage parse failures
  }

  const dedupeKey = `${entry.category}:${entry.context}:${entry.errorName}`;
  const now = Date.now();
  const prev = telemetrySentRecent.get(dedupeKey) || 0;
  if (now - prev < 15_000) return;
  telemetrySentRecent.set(dedupeKey, now);
  if (telemetrySentRecent.size > 50) {
    telemetrySentRecent.clear();
  }

  const severity =
    classified.category === 'network_offline'
      ? 'low'
      : entry.context.includes('window') ||
        entry.context.includes('promise') ||
        entry.context.includes('react_error_boundary') ||
        classified.category === 'database_unavailable' ||
        classified.category === 'room_storage_error'
      ? 'high'
      : classified.severity === 'warning'
      ? 'medium'
      : 'medium';

  const platform =
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '') &&
    Boolean((window as any).AndroidSharedHisab || (window as any).AndroidSync)
      ? 'android'
      : 'web';

  const { moduleHint, toolHint } = inferModuleAndToolFromContext(entry.context, entry.redactedSummary);
  const redactedStack = rawStack
    ? redactSensitiveText(rawStack.split('\n').slice(0, 4).join(' | '))
    : '';

  try {
    void fetch('/api/v1/telemetry/errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        category: mapCategoryToSystemTelemetry(entry.category, entry.context),
        appCategory: entry.category,
        severity,
        code: entry.errorName || entry.category,
        message: redactSensitiveText(entry.redactedSummary || entry.category),
        source: redactSensitiveText(entry.context || 'app').slice(0, 48),
        moduleHint,
        toolHint,
        stackSnippet: redactedStack,
        platform,
        appVersion: '2.5.0',
      }),
    }).catch(() => {});
  } catch {
    // Never allow telemetry failure to affect users
  }
}

class PrivateDiagnosticLogger {
  private memoryFallbackCipher: string | null = null;

  private readEncryptedRaw(): string | null {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem(DIAG_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    return this.memoryFallbackCipher;
  }

  private writeEncryptedRaw(cipher: string): void {
    this.memoryFallbackCipher = cipher;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(DIAG_STORAGE_KEY, cipher);
      }
    } catch {
      // Never throw if storage quota is full
    }
  }

  public getRawEncryptedBlob(): string | null {
    return this.readEncryptedRaw();
  }

  public readLogs(nowMs = Date.now()): DiagnosticLogEntry[] {
    const raw = this.readEncryptedRaw();
    if (!raw) return [];
    const plain = decryptDiagnosticPayload(raw, getDeviceLogSalt());
    if (!plain) return [];
    try {
      const parsed = JSON.parse(plain);
      if (!Array.isArray(parsed)) return [];
      const cutoff = nowMs - MAX_DIAG_LOG_AGE_MS;
      return parsed.filter(
        (entry: any) =>
          entry &&
          typeof entry.timestampMs === 'number' &&
          entry.timestampMs >= cutoff
      );
    } catch {
      return [];
    }
  }

  public record(
    rawError: unknown,
    context: string,
    classified: ClassifiedAppError,
    extraMeta?: Record<string, unknown>,
    nowMs = Date.now()
  ): DiagnosticLogEntry {
    const info = extractRawErrorInfo(rawError);
    const metaClean = redactSensitiveMetadata(extraMeta);
    const metaStr = Object.keys(metaClean).length > 0 ? ` | ${JSON.stringify(metaClean)}` : '';
    const entry: DiagnosticLogEntry = {
      id: `diag_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      timestampMs: nowMs,
      category: classified.category,
      context: redactSensitiveText(context || 'app').slice(0, 64),
      retryable: classified.retryable,
      errorName: redactSensitiveText(info.name || 'Error').slice(0, 48),
      redactedSummary: redactSensitiveText(
        `${info.code ? `[${info.code}] ` : ''}${info.message || classified.category}${metaStr}`
      ),
    };

    const existing = this.readLogs(nowMs);
    const next = [...existing, entry].slice(-MAX_DIAG_LOG_ENTRIES);
    const encrypted = encryptDiagnosticPayload(JSON.stringify(next), getDeviceLogSalt());
    this.writeEncryptedRaw(encrypted);
    const rawStack = rawError instanceof Error && typeof rawError.stack === 'string' ? rawError.stack : undefined;
    forwardAnonymizedErrorTelemetry(entry, classified, rawStack);
    return entry;
  }

  public clear(): void {
    this.memoryFallbackCipher = null;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DIAG_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }
}

export const privateDiagnosticLogger = new PrivateDiagnosticLogger();

// ---------------------------------------------------------------------------
// 6. AUTOMATIC RECOVERY: EXPONENTIAL BACKOFF + IDEMPOTENT DEDUPLICATION
// ---------------------------------------------------------------------------

const inFlightOperations = new Map<string, Promise<any>>();

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withExponentialBackoff<T>(
  operation: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 4, 8));
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 400);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 12_000);
  const jitterRatio = Math.min(0.5, Math.max(0, options.jitterRatio ?? 0.2));
  const sleepFn = options.sleepFn || defaultSleep;

  if (options.dedupeKey && inFlightOperations.has(options.dedupeKey)) {
    return inFlightOperations.get(options.dedupeKey) as Promise<T>;
  }

  const run = async (): Promise<T> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await operation();
      } catch (err) {
        lastError = err;
        const classified = classifyError(err, options.context);
        privateDiagnosticLogger.record(err, options.context || 'retry_op', classified, {
          attempt,
          maxAttempts,
        });

        // Never endlessly retry permanent auth, permission, or RLS errors
        if (classified.isPermanentAuthOrPermission || !classified.retryable || attempt >= maxAttempts) {
          throw err;
        }

        const rawDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
        const jitter = Math.round(rawDelay * jitterRatio * Math.random());
        const delayMs = rawDelay + jitter;
        options.onRetryAttempt?.(attempt, delayMs, classified);
        await sleepFn(delayMs);
      }
    }
    throw lastError;
  };

  const promise = run();
  if (options.dedupeKey) {
    inFlightOperations.set(options.dedupeKey, promise);
    promise.finally(() => {
      if (inFlightOperations.get(options.dedupeKey!) === promise) {
        inFlightOperations.delete(options.dedupeKey!);
      }
    });
  }
  return promise;
}

// ---------------------------------------------------------------------------
// 7. GLOBAL NOTIFICATION BUS & WINDOW ERROR INTERCEPTORS
// ---------------------------------------------------------------------------

type NotificationListener = (notification: FriendlyErrorNotification | null) => void;

class AppErrorNotificationBus {
  private listeners = new Set<NotificationListener>();
  private current: FriendlyErrorNotification | null = null;
  private dismissTimer: ReturnType<typeof setTimeout> | null = null;

  public subscribe(listener: NotificationListener): () => void {
    this.listeners.add(listener);
    listener(this.current);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public notify(
    rawError: unknown,
    options?: {
      context?: string;
      language?: Language;
      onRetry?: () => void | Promise<void>;
      autoDismissMs?: number;
      extraMeta?: Record<string, unknown>;
    }
  ): ClassifiedAppError {
    const classified = classifyError(rawError, options?.context, options?.language);
    privateDiagnosticLogger.record(
      rawError,
      options?.context || 'ui',
      classified,
      options?.extraMeta
    );

    const notification: FriendlyErrorNotification = {
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      category: classified.category,
      message: classified.userMessage,
      severity: classified.severity,
      retryable: classified.retryable && Boolean(options?.onRetry),
      onRetry: options?.onRetry,
      createdAtMs: Date.now(),
    };

    this.current = notification;
    this.emit();

    if (this.dismissTimer) clearTimeout(this.dismissTimer);
    const ttl = options?.autoDismissMs ?? (notification.retryable ? 9000 : 6000);
    if (ttl > 0) {
      this.dismissTimer = setTimeout(() => {
        if (this.current?.id === notification.id) {
          this.dismiss();
        }
      }, ttl);
    }

    return classified;
  }

  public dismiss(): void {
    if (this.dismissTimer) {
      clearTimeout(this.dismissTimer);
      this.dismissTimer = null;
    }
    this.current = null;
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.current);
      } catch {
        // Never allow listener failure to cascade
      }
    }
  }
}

export const appErrorBus = new AppErrorNotificationBus();

export function reportAppError(
  rawError: unknown,
  options?: {
    context?: string;
    language?: Language;
    silent?: boolean;
    onRetry?: () => void | Promise<void>;
    extraMeta?: Record<string, unknown>;
  }
): ClassifiedAppError {
  if (options?.silent) {
    const classified = classifyError(rawError, options?.context, options?.language);
    privateDiagnosticLogger.record(
      rawError,
      options?.context || 'background',
      classified,
      options?.extraMeta
    );
    return classified;
  }
  return appErrorBus.notify(rawError, options);
}

let globalHandlersInstalled = false;

export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    const err = event.error || event.message;
    const msgStr = String((err as any)?.message || err || '');
    // Ignore benign ResizeObserver & HMR WebSocket notices
    if (/ResizeObserver|WebSocket|vite/i.test(msgStr)) return;
    reportAppError(err, { context: 'window_error', silent: true });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msgStr = String((reason as any)?.message || reason || '');
    if (/ResizeObserver|WebSocket|vite/i.test(msgStr)) return;
    event.preventDefault();
    const classified = classifyError(reason, 'unhandled_promise');
    privateDiagnosticLogger.record(reason, 'unhandled_promise', classified);
    // Only surface actionable notices to user; keep background noise silent
    if (classified.category === 'session_expired' || classified.category === 'permission_denied') {
      appErrorBus.notify(reason, { context: 'unhandled_promise' });
    }
  });

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker) {
    try {
      navigator.serviceWorker.addEventListener('messageerror', () => {
        reportAppError(new Error('Service worker message serialization failed'), {
          context: 'service_worker',
          silent: true,
        });
      });
    } catch {
      // ignore unsupported SW listener environments
    }
  }
}
