/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Ghaule Calendar — RESTful API System (v1)
 * Modular Express Router implementing:
 * - Versioning: /api/v1/calendar/...
 * - Comprehensive Input Validation
 * - Uniform JSON Error & Response Schemas
 * - In-memory Token-Bucket Rate Limiter
 * - API Key Authentication for Protected Endpoints
 */

import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  bsToAd,
  adToBs,
  getBSDaysInMonth,
  getBSYearMonthDays,
  BS_MIN_YEAR,
  BS_MAX_YEAR,
} from '../utils/nepaliCalendarData';
import { NEPALI_MONTHS, WEEKDAYS } from '../utils/nepaliCalendar';
import {
  calculatePanchang,
  calculateSunTimes,
  NEPAL_CITIES,
  getFestivalForDate,
} from '../utils/panchangEngine';
import { calculate24Horas } from '../utils/horaEngine';
import { patroDb } from '../utils/patroDatabase';
import {
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
} from './firebaseConfigResolver';

export const calendarApiRouter = Router();

// -------------------------------------------------------------
// RATE LIMITING & SECURITY MIDDLEWARE
// -------------------------------------------------------------
const requestCounts = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_MINUTE = 60;

function rateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  const now = Date.now();
  let clientRecord = requestCounts.get(ip);

  if (!clientRecord || now > clientRecord.resetTime) {
    clientRecord = { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS };
    requestCounts.set(ip, clientRecord);
  } else {
    clientRecord.count++;
  }

  res.setHeader('X-RateLimit-Limit', MAX_REQUESTS_PER_MINUTE);
  res.setHeader('X-RateLimit-Remaining', Math.max(0, MAX_REQUESTS_PER_MINUTE - clientRecord.count));
  res.setHeader('X-RateLimit-Reset', Math.ceil(clientRecord.resetTime / 1000));

  if (clientRecord.count > MAX_REQUESTS_PER_MINUTE) {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many requests. Please slow down and try again in 1 minute.',
      },
    });
    return;
  }
  next();
}

const adminRequestCounts = new Map<string, { count: number; resetTime: number }>();
const MAX_ADMIN_REQUESTS_PER_MINUTE = 240;

function adminRateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  const now = Date.now();
  let clientRecord = adminRequestCounts.get(ip);

  if (!clientRecord || now > clientRecord.resetTime) {
    clientRecord = { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS };
    adminRequestCounts.set(ip, clientRecord);
  } else {
    clientRecord.count++;
  }

  res.setHeader('X-RateLimit-Limit', MAX_ADMIN_REQUESTS_PER_MINUTE);
  res.setHeader('X-RateLimit-Remaining', Math.max(0, MAX_ADMIN_REQUESTS_PER_MINUTE - clientRecord.count));
  res.setHeader('X-RateLimit-Reset', Math.ceil(clientRecord.resetTime / 1000));

  if (clientRecord.count > MAX_ADMIN_REQUESTS_PER_MINUTE) {
    res.status(429).json({
      success: false,
      error: 'Too many admin requests. Please pause briefly and try again.',
    });
    return;
  }
  next();
}

calendarApiRouter.use(rateLimiter);

// -------------------------------------------------------------
// STANDARDIZED API RESPONSE HELPERS
// -------------------------------------------------------------
export function sendSuccess(res: Response, data: any, statusCode = 200) {
  res.status(statusCode).json({
    success: true,
    apiVersion: '1.0.0',
    timestamp: new Date().toISOString(),
    data,
  });
}

export function sendError(res: Response, code: string, message: string, statusCode = 400, details?: any) {
  res.status(statusCode).json({
    success: false,
    apiVersion: '1.0.0',
    timestamp: new Date().toISOString(),
    error: {
      code,
      message,
      details,
    },
  });
}

// -------------------------------------------------------------
// ENDPOINTS
// -------------------------------------------------------------

/**
 * GET /api/v1/calendar/today
 * Returns current Nepali date in BS and AD with weekday and quick tithi
 */
calendarApiRouter.get('/today', (req: Request, res: Response) => {
  try {
    const now = new Date();
    const bs = adToBs(now);
    const p = calculatePanchang(now, bs.year);

    sendSuccess(res, {
      bsDate: {
        year: bs.year,
        month: bs.month,
        day: bs.day,
        monthName: NEPALI_MONTHS[bs.month - 1]?.nameNe,
        monthNameEn: NEPALI_MONTHS[bs.month - 1]?.nameEn,
        formatted: `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`,
      },
      adDate: {
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        day: now.getDate(),
        formatted: now.toISOString().slice(0, 10),
      },
      weekday: {
        index: bs.dayOfWeek,
        nameNe: WEEKDAYS[bs.dayOfWeek]?.fullNe,
        nameEn: WEEKDAYS[bs.dayOfWeek]?.fullEn,
        isHoliday: bs.dayOfWeek === 6,
      },
      quickPanchang: {
        tithi: p.tithi.ne,
        paksha: p.pakshaNe,
        nakshatra: p.nakshatra.ne,
        sunrise: p.sunriseTime,
        sunset: p.sunsetTime,
      },
    });
  } catch (err: any) {
    sendError(res, 'SERVER_ERROR', err?.message || 'Error resolving today date', 500);
  }
});

/**
 * GET /api/v1/calendar/convert
 * Query params:
 *   - from: 'bs' | 'ad' (default 'bs')
 *   - year, month, day (integers)
 */
calendarApiRouter.get('/convert', (req: Request, res: Response) => {
  const from = (req.query.from as string || 'bs').toLowerCase();
  const year = parseInt(req.query.year as string, 10);
  const month = parseInt(req.query.month as string, 10);
  const day = parseInt(req.query.day as string, 10);

  if (isNaN(year) || isNaN(month) || isNaN(day)) {
    return sendError(res, 'INVALID_QUERY', 'year, month, and day query parameters must be integers');
  }

  if (from === 'bs') {
    if (year < BS_MIN_YEAR || year > BS_MAX_YEAR) {
      return sendError(res, 'YEAR_OUT_OF_RANGE', `Year must be between ${BS_MIN_YEAR} and ${BS_MAX_YEAR} BS`);
    }
    if (month < 1 || month > 12) {
      return sendError(res, 'MONTH_OUT_OF_RANGE', 'Month must be between 1 and 12');
    }
    const maxDays = getBSDaysInMonth(year, month);
    if (day < 1 || day > maxDays) {
      return sendError(res, 'DAY_OUT_OF_RANGE', `Day must be between 1 and ${maxDays} for ${year} month ${month}`);
    }

    const ad = bsToAd(year, month, day);
    const dayOfWeek = ad.getUTCDay();

    sendSuccess(res, {
      input: { calendar: 'BS', year, month, day },
      output: {
        calendar: 'AD',
        year: ad.getUTCFullYear(),
        month: ad.getUTCMonth() + 1,
        day: ad.getUTCDate(),
        formatted: ad.toISOString().slice(0, 10),
        weekday: WEEKDAYS[dayOfWeek]?.fullEn,
        weekdayNe: WEEKDAYS[dayOfWeek]?.fullNe,
      },
    });
  } else if (from === 'ad') {
    if (year < 2003 || year > 2029) {
      return sendError(res, 'YEAR_OUT_OF_RANGE', 'AD Year must be between 2003 and 2029 (corresponding to BS 2060-2085)');
    }
    if (month < 1 || month > 12) {
      return sendError(res, 'MONTH_OUT_OF_RANGE', 'Month must be between 1 and 12');
    }
    if (day < 1 || day > 31) {
      return sendError(res, 'DAY_OUT_OF_RANGE', 'Day must be between 1 and 31');
    }

    const date = new Date(Date.UTC(year, month - 1, day));
    const bs = adToBs(date);

    sendSuccess(res, {
      input: { calendar: 'AD', year, month, day },
      output: {
        calendar: 'BS',
        year: bs.year,
        month: bs.month,
        day: bs.day,
        formatted: `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`,
        monthNameNe: NEPALI_MONTHS[bs.month - 1]?.nameNe,
        monthNameEn: NEPALI_MONTHS[bs.month - 1]?.nameEn,
        weekday: WEEKDAYS[bs.dayOfWeek]?.fullEn,
        weekdayNe: WEEKDAYS[bs.dayOfWeek]?.fullNe,
      },
    });
  } else {
    sendError(res, 'INVALID_FROM_PARAM', "Parameter 'from' must be either 'bs' or 'ad'");
  }
});

/**
 * GET /api/v1/calendar/month
 * Query: year, month (BS)
 */
calendarApiRouter.get('/month', (req: Request, res: Response) => {
  const year = parseInt(req.query.year as string, 10);
  const month = parseInt(req.query.month as string, 10);

  if (isNaN(year) || isNaN(month)) {
    return sendError(res, 'INVALID_QUERY', 'year and month are required');
  }
  if (year < BS_MIN_YEAR || year > BS_MAX_YEAR) {
    return sendError(res, 'YEAR_OUT_OF_RANGE', `Year must be between ${BS_MIN_YEAR} and ${BS_MAX_YEAR} BS`);
  }
  if (month < 1 || month > 12) {
    return sendError(res, 'MONTH_OUT_OF_RANGE', 'Month must be between 1 and 12');
  }

  const daysCount = getBSDaysInMonth(year, month);
  const firstDayAd = bsToAd(year, month, 1);
  const lastDayAd = bsToAd(year, month, daysCount);
  const startWeekday = firstDayAd.getUTCDay();

  const days = [];
  for (let d = 1; d <= daysCount; d++) {
    const ad = bsToAd(year, month, d);
    const festival = getFestivalForDate(year, month, d);
    days.push({
      bsDay: d,
      adDate: ad.toISOString().slice(0, 10),
      weekday: ad.getUTCDay(),
      festival: festival ? { nameNe: festival.nameNe, nameEn: festival.nameEn, isHoliday: festival.isHoliday } : null,
    });
  }

  sendSuccess(res, {
    year,
    month,
    monthNameNe: NEPALI_MONTHS[month - 1]?.nameNe,
    monthNameEn: NEPALI_MONTHS[month - 1]?.nameEn,
    daysCount,
    startWeekday,
    startDateAd: firstDayAd.toISOString().slice(0, 10),
    endDateAd: lastDayAd.toISOString().slice(0, 10),
    days,
  });
});

/**
 * GET /api/v1/calendar/panchang
 * Query: year, month, day (BS) or adDate (YYYY-MM-DD), city (optional)
 */
calendarApiRouter.get('/panchang', (req: Request, res: Response) => {
  try {
    let adDate: Date;
    let bsYear: number;

    if (req.query.adDate) {
      adDate = new Date(`${req.query.adDate}T00:00:00Z`);
      if (isNaN(adDate.getTime())) {
        return sendError(res, 'INVALID_DATE', 'adDate must be valid YYYY-MM-DD');
      }
      bsYear = adToBs(adDate).year;
    } else {
      const year = parseInt(req.query.year as string, 10);
      const month = parseInt(req.query.month as string, 10);
      const day = parseInt(req.query.day as string, 10);

      if (isNaN(year) || isNaN(month) || isNaN(day)) {
        return sendError(res, 'INVALID_PARAMS', 'year, month, day or adDate is required');
      }
      if (year < BS_MIN_YEAR || year > BS_MAX_YEAR) {
        return sendError(res, 'YEAR_OUT_OF_RANGE', `Year must be between ${BS_MIN_YEAR} and ${BS_MAX_YEAR} BS`);
      }
      adDate = bsToAd(year, month, day);
      bsYear = year;
    }

    const cityId = (req.query.city as string || 'kathmandu').toLowerCase();
    const city = NEPAL_CITIES.find((c) => c.id === cityId) || NEPAL_CITIES[0];

    const p = calculatePanchang(adDate, bsYear, city);

    sendSuccess(res, {
      location: {
        city: city.nameEn,
        cityNe: city.nameNe,
        latitude: city.lat,
        longitude: city.lng,
      },
      tithi: {
        number: p.tithiNumber,
        nameNe: p.tithi.ne,
        nameEn: p.tithi.en,
        paksha: p.pakshaEn,
        pakshaNe: p.pakshaNe,
        endsAt: p.tithiEndTime,
      },
      nakshatra: {
        nameNe: p.nakshatra.ne,
        nameEn: p.nakshatra.en,
        pada: p.nakshatraPada,
        endsAt: p.nakshatraEndTime,
      },
      yoga: {
        nameNe: p.yoga.ne,
        nameEn: p.yoga.en,
        nature: p.yoga.nature,
      },
      karana: {
        nameNe: p.karana.ne,
        nameEn: p.karana.en,
        isBhadra: p.karana.isBhadra,
      },
      sunAndMoon: {
        sunrise: p.sunriseTime,
        sunset: p.sunsetTime,
        moonrise: p.moonriseTime,
        moonset: p.moonsetTime,
        dayDuration: p.dayDurationStr,
      },
      muhurats: {
        rahuKaal: p.rahuKaal,
        yamaganda: p.yamaganda,
        gulikaKaal: p.gulikaKaal,
        abhijitMuhurat: p.abhijitMuhurat,
        brahmaMuhurat: p.brahmaMuhurat,
        amritKaal: p.amritKaal,
      },
    });
  } catch (err: any) {
    sendError(res, 'PANCHANG_CALC_ERROR', err?.message || 'Error evaluating Panchang', 500);
  }
});

/**
 * GET /api/v1/calendar/hora
 * Query: year, month, day (BS) or adDate
 */
calendarApiRouter.get('/hora', (req: Request, res: Response) => {
  try {
    let adDate: Date;
    let bsYear: number;

    if (req.query.adDate) {
      adDate = new Date(`${req.query.adDate}T00:00:00Z`);
      bsYear = adToBs(adDate).year;
    } else {
      const year = parseInt(req.query.year as string, 10);
      const month = parseInt(req.query.month as string, 10);
      const day = parseInt(req.query.day as string, 10);

      if (isNaN(year) || isNaN(month) || isNaN(day)) {
        return sendError(res, 'INVALID_PARAMS', 'year, month, day or adDate is required');
      }
      if (year < BS_MIN_YEAR || year > BS_MAX_YEAR) {
        return sendError(res, 'YEAR_OUT_OF_RANGE', `Year must be between ${BS_MIN_YEAR} and ${BS_MAX_YEAR} BS`);
      }
      adDate = bsToAd(year, month, day);
      bsYear = year;
    }

    const city = NEPAL_CITIES[0]; // Kathmandu
    const sun = calculateSunTimes(adDate, city.lat, city.lng);
    const dayOfWeek = adDate.getUTCDay();

    const horas = calculate24Horas(dayOfWeek, sun.sunrise, sun.sunset);

    sendSuccess(res, {
      date: adDate.toISOString().slice(0, 10),
      weekday: WEEKDAYS[dayOfWeek]?.fullEn,
      sunrise: sun.sunrise,
      sunset: sun.sunset,
      totalHoras: horas.length,
      horas,
    });
  } catch (err: any) {
    sendError(res, 'HORA_CALC_ERROR', err?.message || 'Error evaluating Hora', 500);
  }
});

// -------------------------------------------------------------
// SINGLE SUPER ADMIN ZERO-TRUST AUTHENTICATION (/api/v1/admin)
// -------------------------------------------------------------
export const adminApiRouter = Router();
adminApiRouter.use(adminRateLimiter);

function readAppletFirebaseConfig(): { projectId?: string; firestoreDatabaseId?: string } {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {}
  return {};
}

const APPLET_FIREBASE_CONFIG = readAppletFirebaseConfig();
const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'gaulecalculator@gmail.com')
  .trim()
  .toLowerCase();
const FIREBASE_PROJECT_ID = resolveFirebaseProjectId(
  process.env.FIREBASE_PROJECT_ID,
  APPLET_FIREBASE_CONFIG.projectId
);
const FIRESTORE_DATABASE_ID = resolveFirestoreDatabaseId(
  process.env.FIREBASE_DATABASE_ID,
  APPLET_FIREBASE_CONFIG.firestoreDatabaseId
);
const SESSION_SECRET =
  process.env.ADMIN_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const MAX_FAILED_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 60 * 60 * 1000;

interface ServerLockoutEntry {
  attempts: number;
  lockoutUntil: number;
  lockCount: number;
}

const serverLockouts = new Map<string, ServerLockoutEntry>();
const revokedSessionIds = new Set<string>();
const serverSecurityLogs: any[] = [];
let serverProtectedConfig: any = null;

// Google SecureToken X.509 Certificate Cache
let cachedCerts: Record<string, string> = {};
let certsExpireAt = 0;

export function getFirebaseRuntimeInfo() {
  return {
    projectId: FIREBASE_PROJECT_ID,
    databaseId: FIRESTORE_DATABASE_ID,
    storageBucket: (APPLET_FIREBASE_CONFIG as any).storageBucket || '',
    authDomain: (APPLET_FIREBASE_CONFIG as any).authDomain || '',
    superAdminEmail: SUPER_ADMIN_EMAIL,
  };
}

export function getServerProtectedConfig() {
  return serverProtectedConfig;
}

export function setServerProtectedConfig(next: any) {
  serverProtectedConfig = { ...(next || {}), updatedAt: Date.now() };
  return serverProtectedConfig;
}

export function getServerSecurityLogs() {
  return serverSecurityLogs;
}

export async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (Object.keys(cachedCerts).length > 0 && now < certsExpireAt) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google public keys (${resp.status})`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpireAt = now + maxAgeMs;
  return cachedCerts;
}

function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export interface VerifiedFirebaseIdToken {
  valid: boolean;
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  phoneNumber?: string;
  photoURL?: string;
  roleClaim?: string;
  signInProvider?: string;
  error?: string;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseIdToken> {
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) return { valid: false, error: 'Malformed JWT' };

    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));

    if (header.alg !== 'RS256' || !header.kid) {
      return { valid: false, error: 'Invalid JWT algorithm or key id' };
    }

    const certs = await getFirebasePublicCerts();
    const cert = certs[header.kid];
    if (!cert) {
      return { valid: false, error: 'Unknown Firebase signing key id' };
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();

    const sigBuf = base64UrlDecode(sigB64);
    const sigValid = verifier.verify(cert, sigBuf);
    if (!sigValid) {
      return { valid: false, error: 'Invalid JWT cryptographic signature' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) {
      return { valid: false, error: 'Token audience mismatch' };
    }
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      return { valid: false, error: 'Token issuer mismatch' };
    }
    if (!payload.exp || Number(payload.exp) <= nowSec) {
      return { valid: false, error: 'Firebase ID token expired' };
    }
    if (!payload.sub || typeof payload.sub !== 'string') {
      return { valid: false, error: 'Missing token subject (uid)' };
    }

    const email = String(payload.email || '').trim().toLowerCase();
    const emailVerified = payload.email_verified === true;
    const roleClaim = typeof payload.role === 'string' ? payload.role.trim() : undefined;
    const signInProvider =
      typeof payload.firebase?.sign_in_provider === 'string'
        ? payload.firebase.sign_in_provider
        : undefined;
    const name = typeof payload.name === 'string' ? payload.name.trim() : undefined;
    const phoneNumber = typeof payload.phone_number === 'string' ? payload.phone_number.trim() : undefined;
    const photoURL = typeof payload.picture === 'string' ? payload.picture.trim() : undefined;

    return {
      valid: true,
      uid: payload.sub,
      email,
      emailVerified,
      name,
      phoneNumber,
      photoURL,
      roleClaim,
      signInProvider,
    };
  } catch (err: any) {
    return { valid: false, error: err?.message || 'Token verification error' };
  }
}

export function evaluateSuperAdminTokenClaims(token: VerifiedFirebaseIdToken): {
  authorized: boolean;
  status: 'authorized' | 'unverified_email' | 'missing_claim' | 'email_mismatch' | 'provider_mismatch';
  reason: string;
} {
  const email = (token.email || '').trim().toLowerCase();
  const hasSuperAdminClaim = token.roleClaim === 'admin';

  if (hasSuperAdminClaim && email !== SUPER_ADMIN_EMAIL) {
    return {
      authorized: false,
      status: 'email_mismatch',
      reason: `Security alert: role=admin claim detected on unauthorized email (${email || 'missing'}).`,
    };
  }
  if (!token.emailVerified) {
    return {
      authorized: false,
      status: hasSuperAdminClaim ? 'email_mismatch' : 'unverified_email',
      reason: 'Verified Google email is required for Admin authorization.',
    };
  }
  if (token.signInProvider !== 'google.com') {
    return {
      authorized: false,
      status: hasSuperAdminClaim ? 'email_mismatch' : 'provider_mismatch',
      reason: 'Google Sign-In authentication is required for Admin authorization.',
    };
  }
  if (email !== SUPER_ADMIN_EMAIL) {
    return {
      authorized: false,
      status: 'missing_claim',
      reason: 'Account is not authorized for Admin access.',
    };
  }
  if (!hasSuperAdminClaim) {
    return {
      authorized: false,
      status: 'missing_claim',
      reason: "Missing required Firebase Custom Claim role='admin'.",
    };
  }
  return {
    authorized: true,
    status: 'authorized',
    reason: 'Verified Admin Google account with admin custom claim.',
  };
}

export function recordServerSecurityEvent(
  eventType: string,
  details: string,
  email: string,
  uid: string
) {
  serverSecurityLogs.unshift({
    id: `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    eventType,
    email: email || 'unknown',
    uid: uid || 'unknown',
    details,
    timestamp: Date.now(),
    source: 'server',
  });
  if (serverSecurityLogs.length > 200) serverSecurityLogs.length = 200;
}

export function issueSuperAdminSessionToken(uid: string, email: string): string {
  const jti = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const claims = {
    jti,
    uid,
    email,
    role: 'admin',
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifySuperAdminSessionToken(
  token: string
): { valid: boolean; jti?: string; uid?: string; email?: string; error?: string } {
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, error: 'Malformed session token' };
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, error: 'Invalid session signature' };
  }

  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (!claims.jti || revokedSessionIds.has(claims.jti)) {
    return { valid: false, error: 'Session revoked' };
  }
  if (!claims.exp || Date.now() > Number(claims.exp)) {
    return { valid: false, error: 'Session expired' };
  }
  const normalizedEmail = String(claims.email || '').trim().toLowerCase();
  if (claims.role !== 'admin' || normalizedEmail !== SUPER_ADMIN_EMAIL) {
    return { valid: false, error: 'Unauthorized session role or email' };
  }
  return { valid: true, jti: claims.jti, uid: claims.uid, email: normalizedEmail };
}

function getClientLockKey(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  return `sa_${ip}`;
}

function recordServerFailedAttempt(key: string): number {
  const rec = serverLockouts.get(key) || { attempts: 0, lockoutUntil: 0, lockCount: 0 };
  rec.attempts += 1;
  if (rec.attempts >= MAX_FAILED_ATTEMPTS) {
    rec.lockCount += 1;
    const mult = Math.min(4, rec.lockCount);
    rec.lockoutUntil = Date.now() + BASE_LOCKOUT_MS * mult;
    rec.attempts = 0;
  }
  serverLockouts.set(key, rec);
  const rem = Math.ceil((rec.lockoutUntil - Date.now()) / 1000);
  return rem > 0 ? rem : 0;
}

export async function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized: Missing Admin token.',
    });
  }

  // Path 1: Verify short-lived HMAC session token
  if (token.split('.').length === 2) {
    const verified = verifySuperAdminSessionToken(token);
    if (verified.valid) {
      (req as any).superAdmin = verified;
      return next();
    }
    return res.status(403).json({
      success: false,
      error: verified.error || 'Forbidden: Invalid Admin session.',
    });
  }

  // Path 2: Verify cryptographic RS256 Firebase ID token directly (survives server restarts)
  const idTokenResult = await verifyFirebaseIdToken(token);
  if (!idTokenResult.valid || !idTokenResult.uid) {
    return res.status(403).json({
      success: false,
      error: idTokenResult.error || 'Forbidden: Invalid Firebase ID token.',
    });
  }

  const evalResult = evaluateSuperAdminTokenClaims(idTokenResult);
  if (!evalResult.authorized) {
    recordServerSecurityEvent(
      'UNAUTHORIZED_ACCESS',
      evalResult.reason,
      idTokenResult.email || 'unknown',
      idTokenResult.uid
    );
    return res.status(403).json({
      success: false,
      error: evalResult.reason,
    });
  }

  (req as any).superAdmin = {
    valid: true,
    uid: idTokenResult.uid,
    email: idTokenResult.email,
  };
  return next();
}

adminApiRouter.get('/auth/status', (req: Request, res: Response) => {
  const key = getClientLockKey(req);
  const rec = serverLockouts.get(key);
  const lockoutSeconds = rec ? Math.max(0, Math.ceil((rec.lockoutUntil - Date.now()) / 1000)) : 0;
  res.json({
    success: true,
    singleAdminOnly: true,
    lockoutSeconds,
    remainingAttempts: rec ? Math.max(0, MAX_FAILED_ATTEMPTS - rec.attempts) : MAX_FAILED_ATTEMPTS,
  });
});

adminApiRouter.post('/auth/failed-attempt', (req: Request, res: Response) => {
  const key = getClientLockKey(req);
  const lockSec = recordServerFailedAttempt(key);
  const email = String(req.body?.email || 'unknown').trim().toLowerCase();
  const reason = String(req.body?.reason || 'Failed login attempt');

  serverSecurityLogs.unshift({
    id: `srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    eventType: lockSec > 0 ? 'LOCKOUT_TRIGGERED' : 'LOGIN_FAILED',
    email,
    uid: 'unauthenticated',
    details: reason,
    timestamp: Date.now(),
    source: 'server',
  });
  if (serverSecurityLogs.length > 200) serverSecurityLogs.length = 200;

  res.status(lockSec > 0 ? 429 : 200).json({
    success: true,
    lockoutSeconds: lockSec,
  });
});

adminApiRouter.post('/auth/verify-token', async (req: Request, res: Response) => {
  const key = getClientLockKey(req);
  const rec = serverLockouts.get(key);
  if (rec && rec.lockoutUntil > Date.now()) {
    const lockoutSeconds = Math.ceil((rec.lockoutUntil - Date.now()) / 1000);
    return res.status(429).json({
      success: false,
      verified: false,
      lockoutSeconds,
      error: `Too many failed attempts. Locked for ${lockoutSeconds}s.`,
    });
  }

  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : String(req.body?.idToken || '').trim();

  if (!idToken) {
    return res.status(401).json({
      success: false,
      verified: false,
      error: 'Firebase ID token is required.',
    });
  }

  const result = await verifyFirebaseIdToken(idToken);
  if (!result.valid || !result.uid) {
    const lockSec = recordServerFailedAttempt(key);
    return res.status(401).json({
      success: false,
      verified: false,
      lockoutSeconds: lockSec > 0 ? lockSec : undefined,
      error: result.error || 'Token verification failed.',
    });
  }

  const evaluation = evaluateSuperAdminTokenClaims(result);
  if (!evaluation.authorized) {
    recordServerSecurityEvent(
      'UNAUTHORIZED_ACCESS',
      evaluation.reason,
      result.email || 'unknown',
      result.uid
    );
    const lockSec = recordServerFailedAttempt(key);
    return res.status(403).json({
      success: false,
      verified: false,
      role: 'user',
      reasonCode: evaluation.status,
      lockoutSeconds: lockSec > 0 ? lockSec : undefined,
      error: evaluation.reason,
    });
  }

  serverLockouts.delete(key);
  const sessionToken = issueSuperAdminSessionToken(result.uid, result.email || SUPER_ADMIN_EMAIL);

  recordServerSecurityEvent(
    'LOGIN_SUCCESS',
    'Cryptographic RS256 Google Sign-In verified for Admin.',
    result.email || SUPER_ADMIN_EMAIL,
    result.uid
  );

  return res.json({
    success: true,
    verified: true,
    role: 'admin',
    email: result.email,
    uid: result.uid,
    sessionToken,
    permissions: ['all', 'branding', 'features', 'security', 'backup_restore', 'maintenance', 'calendar'],
  });
});

adminApiRouter.post('/auth/logout', (req: Request, res: Response) => {
  const authHeader = String(req.headers.authorization || '');
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (token) {
    const verified = verifySuperAdminSessionToken(token);
    if (verified.valid && verified.jti) {
      revokedSessionIds.add(verified.jti);
      recordServerSecurityEvent(
        'LOGOUT',
        'Super Admin server session token revoked on logout.',
        verified.email || SUPER_ADMIN_EMAIL,
        verified.uid || 'unknown'
      );
    }
  }
  res.json({ success: true });
});

/**
 * Legacy endpoint hardened: NEVER trusts req.body.email. Requires Bearer Firebase ID Token
 * with verified Google email == gaulecalculator@gmail.com AND role == 'admin' custom claim.
 */
adminApiRouter.post('/verify-role', async (req: Request, res: Response) => {
  const authHeader = String(req.headers.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    return res.status(401).json({
      success: false,
      role: 'user',
      verified: false,
      error: 'Authorization Bearer Firebase ID token required.',
    });
  }
  const result = await verifyFirebaseIdToken(idToken);
  if (!result.valid) {
    return res.status(401).json({
      success: false,
      role: 'user',
      verified: false,
      error: result.error,
    });
  }

  const evaluation = evaluateSuperAdminTokenClaims(result);
  if (!evaluation.authorized && evaluation.status === 'email_mismatch') {
    recordServerSecurityEvent(
      'UNAUTHORIZED_ACCESS',
      evaluation.reason,
      result.email || 'unknown',
      result.uid || 'unknown'
    );
  }

  return res.json({
    success: true,
    role: evaluation.authorized ? 'admin' : 'user',
    email: result.email,
    uid: result.uid,
    verified: evaluation.authorized,
    reasonCode: evaluation.status,
    permissions: evaluation.authorized ? ['all'] : [],
  });
});

adminApiRouter.get('/config', (_req: Request, res: Response) => {
  res.json({ success: true, config: serverProtectedConfig });
});

adminApiRouter.put('/config', requireSuperAdmin, (req: Request, res: Response) => {
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ success: false, error: 'Invalid configuration payload' });
  }
  serverProtectedConfig = { ...req.body, updatedAt: Date.now() };
  res.json({ success: true, config: serverProtectedConfig });
});

adminApiRouter.get('/security-logs', requireSuperAdmin, (_req: Request, res: Response) => {
  res.json({ success: true, logs: serverSecurityLogs });
});

adminApiRouter.post('/security-logs', requireSuperAdmin, (req: Request, res: Response) => {
  const entry = req.body;
  if (!entry || !entry.eventType) {
    return res.status(400).json({ success: false, error: 'Invalid log entry' });
  }
  serverSecurityLogs.unshift(entry);
  if (serverSecurityLogs.length > 200) serverSecurityLogs.length = 200;
  res.json({ success: true });
});

adminApiRouter.post('/validate-calendar', requireSuperAdmin, (req: Request, res: Response) => {
  const dataset = req.body;
  if (!dataset || typeof dataset !== 'object') {
    return res.status(400).json({ success: false, error: 'Invalid calendar dataset payload' });
  }

  const errors: string[] = [];
  if (![2083, 2084, 2085].includes(dataset.year_bs)) {
    errors.push(`Invalid year: ${dataset.year_bs}. Must be 2083, 2084, or 2085`);
  }
  if (!Array.isArray(dataset.months) || dataset.months.length !== 12) {
    errors.push('Must contain exactly 12 months');
  }

  res.json({
    success: errors.length === 0,
    valid: errors.length === 0,
    errors,
  });
});

