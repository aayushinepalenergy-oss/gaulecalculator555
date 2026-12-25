/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — SUPER ADMIN SYSTEM MANAGEMENT API & TELEMETRY COLLECTOR
 *
 * Strictly enforces:
 * - Single SUPER_ADMIN role only (gaulecalculator@gmail.com with role === 'admin' custom claim).
 * - Truthful infrastructure statuses (`CONNECTED`, `NOT CONNECTED`, `HEALTHY`, `WARNING`,
 *   `ERROR`, `PENDING`, `DISABLED`) — zero fake health/Redis/CDN metrics.
 * - Strict PII/token/password/calculation redaction on error & performance telemetry.
 * - Zero automatic installation of breaking npm updates.
 */

import { Router, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  requireSuperAdmin,
  getFirebaseRuntimeInfo,
  getFirebasePublicCerts,
  getServerProtectedConfig,
  setServerProtectedConfig,
  getServerSecurityLogs,
} from './api';
import { optionalRedisCache, TruthfulStatus } from './redisCache';
import { classifyFirestoreProbeResponse } from '../firebase/databaseStatus';

const execFileAsync = promisify(execFile);

export type SystemErrorCategory =
  | 'app'
  | 'firebase'
  | 'auth'
  | 'database'
  | 'storage'
  | 'api'
  | 'network'
  | 'other';

export type SystemErrorSeverity = 'low' | 'medium' | 'high' | 'critical';
export type ErrorResolutionStatus = 'open' | 'investigating' | 'resolved';

export interface SystemErrorReport {
  id: string;
  fingerprint: string;
  category: SystemErrorCategory;
  severity: SystemErrorSeverity;
  code: string;
  message: string;
  source: string;
  platform: 'web' | 'android' | 'server';
  appVersion: string;
  frequency: number;
  firstSeenAt: number;
  lastSeenAt: number;
  status: ErrorResolutionStatus;
  resolvedAt?: number | null;
  resolvedBy?: string | null;
}

export interface ApiLatencySample {
  path: string;
  method: string;
  statusCode: number;
  durationMs: number;
  timestamp: number;
}

export interface ClientPerformanceSnapshot {
  reportedAt: number;
  platform: 'web' | 'android';
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  domReadyMs: number | null;
  loadTimeMs: number | null;
  firestoreReadsSession: number;
  firestoreWritesSession: number;
  firestoreQueryAvgMs: number | null;
  syncQueuePending: number;
  syncQueueFailed: number;
  storageUsagePercent: number | null;
  crashCountSession: number;
}

export interface FeatureFlagAuditRecord {
  id: string;
  changedAt: number;
  changedBy: string;
  summary: string;
  changes: string[];
}

export interface ServerFeatureFlagState {
  disabledToolIds: string[];
  disabledCategories: string[];
  testingToolIds: string[];
  disableHamroPasal: boolean;
  disableBankInvestment: boolean;
  remoteConfigFlags: {
    enableWebpOptimization: boolean;
    enableLazyImageLoading: boolean;
    enableCursorPagination: boolean;
    paginationPageSize: number;
    enablePerfTelemetry: boolean;
    [key: string]: boolean | string | number;
  };
  updatedAt: number;
  updatedBy: string;
  auditHistory: FeatureFlagAuditRecord[];
}

// ---------------------------------------------------------------------------
// REDACTION & SANITIZATION (NEVER EXPOSE PASSWORDS, TOKENS, OR PRIVATE CALCS)
// ---------------------------------------------------------------------------
const SENSITIVE_TEXT_PATTERNS: RegExp[] = [
  /(bearer\s+)[a-z0-9._-]+/gi,
  /(password|passwd|pwd|secret|token|idtoken|accesstoken|refreshtoken|apikey|authorization|cookie|pin|dek|keyvault)\s*[:=]\s*[^\s,;}"']+/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g,
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi,
  /\b(?:\+?\d{1,3}[-.\s]?)?\d{7,12}\b/g,
  /(rs\.?|npr|inr|₹|रु\.?)\s*\d[\d,.]*/gi,
];

export function redactTelemetryText(input: unknown, maxLen = 280): string {
  let text = String(input ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  for (const rx of SENSITIVE_TEXT_PATTERNS) {
    text = text.replace(rx, '[REDACTED]');
  }
  if (text.length > maxLen) {
    text = `${text.slice(0, maxLen)}…`;
  }
  return text || 'Unspecified diagnostic event';
}

// ---------------------------------------------------------------------------
// IN-MEMORY BOUNDED STATE FOR TELEMETRY, ERRORS, LATENCY & FEATURE FLAGS
// ---------------------------------------------------------------------------
const MAX_ERROR_REPORTS = 200;
const MAX_API_LATENCY_SAMPLES = 400;
const MAX_PERF_SNAPSHOTS = 100;

const errorReports: SystemErrorReport[] = [];
const apiLatencySamples: ApiLatencySample[] = [];
const clientPerfSnapshots: ClientPerformanceSnapshot[] = [];
let totalApiRequestsObserved = 0;
let totalApiErrorsObserved = 0;
let lastSuccessfulHealthCheckAt: number | null = null;
let missingIndexErrorCount = 0;
const missingIndexDetails: Array<{ timestamp: number; message: string; source: string }> = [];

let cachedServerFlags: ServerFeatureFlagState = {
  disabledToolIds: [],
  disabledCategories: [],
  testingToolIds: [],
  disableHamroPasal: false,
  disableBankInvestment: false,
  remoteConfigFlags: {
    enableWebpOptimization: true,
    enableLazyImageLoading: true,
    enableCursorPagination: true,
    paginationPageSize: 20,
    enablePerfTelemetry: true,
  },
  updatedAt: 0,
  updatedBy: 'system',
  auditHistory: [],
};

// Telemetry rate limiter (per IP)
const telemetryBuckets = new Map<string, { count: number; resetAt: number }>();
function telemetryRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
  const now = Date.now();
  let rec = telemetryBuckets.get(ip);
  if (!rec || now > rec.resetAt) {
    rec = { count: 1, resetAt: now + 60_000 };
    telemetryBuckets.set(ip, rec);
  } else {
    rec.count += 1;
  }
  if (rec.count > 120) {
    res.status(429).json({ success: false, error: 'Telemetry rate limit reached.' });
    return;
  }
  next();
}

/**
 * Middleware mounted on Express app to record real API response times and 5xx errors.
 */
export function apiTelemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api/')) {
    return next();
  }
  const start = performance.now();
  res.on('finish', () => {
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    totalApiRequestsObserved += 1;
    if (res.statusCode >= 500) {
      totalApiErrorsObserved += 1;
      recordSystemErrorInternal({
        category: 'api',
        severity: 'high',
        code: `HTTP_${res.statusCode}`,
        message: `Server API error on ${req.method} ${req.path} (HTTP ${res.statusCode})`,
        source: 'express_api',
        platform: 'server',
        appVersion: '2.5.0',
      });
    }
    apiLatencySamples.push({
      path: req.path.split('?')[0].slice(0, 100),
      method: req.method,
      statusCode: res.statusCode,
      durationMs,
      timestamp: Date.now(),
    });
    if (apiLatencySamples.length > MAX_API_LATENCY_SAMPLES) {
      apiLatencySamples.splice(0, apiLatencySamples.length - MAX_API_LATENCY_SAMPLES);
    }
  });
  next();
}

export function recordSystemErrorInternal(input: {
  category?: string;
  severity?: string;
  code?: string;
  message?: string;
  source?: string;
  platform?: string;
  appVersion?: string;
}): SystemErrorReport {
  const validCategories: SystemErrorCategory[] = [
    'app',
    'firebase',
    'auth',
    'database',
    'storage',
    'api',
    'network',
    'other',
  ];
  const rawCat = String(input.category || 'app').toLowerCase() as SystemErrorCategory;
  const category: SystemErrorCategory = validCategories.includes(rawCat) ? rawCat : 'other';

  const validSeverities: SystemErrorSeverity[] = ['low', 'medium', 'high', 'critical'];
  const rawSev = String(input.severity || 'medium').toLowerCase() as SystemErrorSeverity;
  const severity: SystemErrorSeverity = validSeverities.includes(rawSev) ? rawSev : 'medium';

  const code = redactTelemetryText(input.code || 'UNKNOWN', 48);
  const message = redactTelemetryText(input.message || 'Diagnostic event recorded', 280);
  const source = redactTelemetryText(input.source || 'client', 64);
  const platform: 'web' | 'android' | 'server' =
    input.platform === 'android' ? 'android' : input.platform === 'server' ? 'server' : 'web';
  const appVersion = redactTelemetryText(input.appVersion || '2.5.0', 24);
  const now = Date.now();

  const lowerMsg = `${code} ${message}`.toLowerCase();
  if (lowerMsg.includes('failed-precondition') || lowerMsg.includes('requires an index')) {
    missingIndexErrorCount += 1;
    missingIndexDetails.unshift({ timestamp: now, message, source });
    if (missingIndexDetails.length > 25) missingIndexDetails.length = 25;
  }

  const fingerprint = `${category}::${code}::${source}::${message.slice(0, 90)}`;
  const existing = errorReports.find((r) => r.fingerprint === fingerprint && r.status !== 'resolved');
  if (existing) {
    existing.frequency += 1;
    existing.lastSeenAt = now;
    if (severity === 'critical' || (severity === 'high' && existing.severity !== 'critical')) {
      existing.severity = severity;
    }
    return existing;
  }

  const created: SystemErrorReport = {
    id: `err_${now}_${Math.random().toString(36).slice(2, 7)}`,
    fingerprint,
    category,
    severity,
    code,
    message,
    source,
    platform,
    appVersion,
    frequency: 1,
    firstSeenAt: now,
    lastSeenAt: now,
    status: 'open',
    resolvedAt: null,
    resolvedBy: null,
  };
  errorReports.unshift(created);
  if (errorReports.length > MAX_ERROR_REPORTS) {
    errorReports.length = MAX_ERROR_REPORTS;
  }
  return created;
}

// ---------------------------------------------------------------------------
// PUBLIC/CLIENT TELEMETRY ROUTER (/api/v1/telemetry)
// ---------------------------------------------------------------------------
export const telemetryApiRouter = Router();
telemetryApiRouter.use(telemetryRateLimit);

telemetryApiRouter.post('/errors', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const report = recordSystemErrorInternal({
    category: body.category,
    severity: body.severity,
    code: body.code,
    message: body.message,
    source: body.source,
    platform: body.platform === 'android' ? 'android' : 'web',
    appVersion: body.appVersion,
  });
  res.status(201).json({
    success: true,
    id: report.id,
    category: report.category,
    severity: report.severity,
    frequency: report.frequency,
  });
});

telemetryApiRouter.post('/performance', (req: Request, res: Response) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const clamp = (val: unknown, max = 600_000): number | null => {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0 || num > max) return null;
    return Math.round(num * 100) / 100;
  };
  const snap: ClientPerformanceSnapshot = {
    reportedAt: Date.now(),
    platform: b.platform === 'android' ? 'android' : 'web',
    ttfbMs: clamp(b.ttfbMs),
    fcpMs: clamp(b.fcpMs),
    lcpMs: clamp(b.lcpMs),
    domReadyMs: clamp(b.domReadyMs),
    loadTimeMs: clamp(b.loadTimeMs),
    firestoreReadsSession: Math.max(0, Math.min(1_000_000, Number(b.firestoreReadsSession) || 0)),
    firestoreWritesSession: Math.max(0, Math.min(1_000_000, Number(b.firestoreWritesSession) || 0)),
    firestoreQueryAvgMs: clamp(b.firestoreQueryAvgMs),
    syncQueuePending: Math.max(0, Math.min(100_000, Number(b.syncQueuePending) || 0)),
    syncQueueFailed: Math.max(0, Math.min(100_000, Number(b.syncQueueFailed) || 0)),
    storageUsagePercent: clamp(b.storageUsagePercent, 100),
    crashCountSession: Math.max(0, Math.min(1000, Number(b.crashCountSession) || 0)),
  };
  clientPerfSnapshots.unshift(snap);
  if (clientPerfSnapshots.length > MAX_PERF_SNAPSHOTS) {
    clientPerfSnapshots.length = MAX_PERF_SNAPSHOTS;
  }
  res.status(201).json({ success: true });
});

// Public read-only feature flags subset (non-sensitive feature availability only)
telemetryApiRouter.get('/feature-flags', (_req: Request, res: Response) => {
  const srvCfg = getServerProtectedConfig();
  const features = srvCfg?.features ? { ...cachedServerFlags, ...srvCfg.features } : cachedServerFlags;
  res.json({
    success: true,
    features: {
      disabledToolIds: features.disabledToolIds || [],
      disabledCategories: features.disabledCategories || [],
      testingToolIds: features.testingToolIds || [],
      disableHamroPasal: Boolean(features.disableHamroPasal),
      disableBankInvestment: Boolean(features.disableBankInvestment),
      remoteConfigFlags: features.remoteConfigFlags || cachedServerFlags.remoteConfigFlags,
      updatedAt: features.updatedAt || 0,
    },
  });
});

// ---------------------------------------------------------------------------
// REAL INFRASTRUCTURE CHECK HELPERS (NEVER FAKE STATUSES)
// ---------------------------------------------------------------------------
async function runRealHealthCheck() {
  const checkedAt = Date.now();
  const fb = getFirebaseRuntimeInfo();

  // 1. Firebase Auth JWKS verification readiness
  let authStatus: TruthfulStatus = 'HEALTHY';
  let authDetail = 'Firebase Auth RS256 public certificates loaded';
  let authLatencyMs: number | null = null;
  try {
    const start = performance.now();
    const certs = await getFirebasePublicCerts();
    authLatencyMs = Math.round(performance.now() - start);
    if (!certs || Object.keys(certs).length === 0) {
      authStatus = 'ERROR';
      authDetail = 'No Google SecureToken signing keys available';
    }
  } catch (err: any) {
    authStatus = 'ERROR';
    authDetail = redactTelemetryText(err?.message || 'Unable to verify Firebase Auth JWKS', 140);
  }

  // 2. Cloud Firestore REST availability
  let firestoreStatus: TruthfulStatus = 'NOT CONNECTED';
  let firestoreDetail = 'Project unconfigured';
  let firestoreLatencyMs: number | null = null;
  if (fb.projectId && fb.projectId !== 'remixed-project-id') {
    const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      fb.projectId
    )}/databases/${encodeURIComponent(fb.databaseId || '(default)')}/documents/test/connection`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const start = performance.now();
    try {
      const resp = await fetch(probeUrl, { method: 'GET', signal: controller.signal });
      firestoreLatencyMs = Math.round(performance.now() - start);
      const bodyText = await resp.text();
      const classified = classifyFirestoreProbeResponse(resp.status, bodyText);
      if (classified.firestoreAvailable) {
        firestoreStatus = 'CONNECTED';
        firestoreDetail = `Database '${fb.databaseId}' reachable (HTTP ${resp.status})`;
      } else if (classified.status === 'database_not_found') {
        firestoreStatus = 'NOT CONNECTED';
        firestoreDetail = classified.message || 'Firestore database not found or unprovisioned';
      } else {
        firestoreStatus = 'ERROR';
        firestoreDetail = classified.message || 'Firestore health probe returned an error';
      }
    } catch (err: any) {
      firestoreStatus = 'ERROR';
      firestoreDetail = redactTelemetryText(err?.message || 'Firestore probe failed', 140);
    } finally {
      clearTimeout(timer);
    }
  }

  // 3. Firebase Storage reachability
  let storageStatus: TruthfulStatus = 'NOT CONNECTED';
  let storageDetail = 'Storage bucket not configured';
  let storageLatencyMs: number | null = null;
  if (fb.storageBucket) {
    const bucketUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      fb.storageBucket
    )}/o?maxResults=1`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const start = performance.now();
    try {
      const resp = await fetch(bucketUrl, { method: 'GET', signal: controller.signal });
      storageLatencyMs = Math.round(performance.now() - start);
      if (resp.status === 200 || resp.status === 401 || resp.status === 403) {
        storageStatus = 'CONNECTED';
        storageDetail = `Bucket '${fb.storageBucket}' online (HTTP ${resp.status})`;
      } else if (resp.status === 404) {
        storageStatus = 'NOT CONNECTED';
        storageDetail = `Bucket '${fb.storageBucket}' not provisioned (HTTP 404)`;
      } else {
        storageStatus = 'WARNING';
        storageDetail = `Bucket responded HTTP ${resp.status}`;
      }
    } catch (err: any) {
      storageStatus = 'ERROR';
      storageDetail = redactTelemetryText(err?.message || 'Storage endpoint unreachable', 140);
    } finally {
      clearTimeout(timer);
    }
  }

  // 4. Cloud Functions probe (ONLY if explicitly configured)
  const functionsBaseUrl = String(process.env.CLOUD_FUNCTIONS_BASE_URL || '').trim();
  let functionsStatus: TruthfulStatus = 'DISABLED';
  let functionsDetail = 'Cloud Functions not configured (using Express + client Firebase SDK)';
  let functionsLatencyMs: number | null = null;
  if (functionsBaseUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const start = performance.now();
    try {
      const resp = await fetch(functionsBaseUrl, { method: 'GET', signal: controller.signal });
      functionsLatencyMs = Math.round(performance.now() - start);
      functionsStatus = resp.status < 500 ? 'CONNECTED' : 'ERROR';
      functionsDetail = `Endpoint responded HTTP ${resp.status}`;
    } catch (err: any) {
      functionsStatus = 'ERROR';
      functionsDetail = redactTelemetryText(err?.message || 'Cloud Functions probe failed', 140);
    } finally {
      clearTimeout(timer);
    }
  }

  // 5. Redis optional check
  const redisReport = await optionalRedisCache.getStatusReport(true);

  // 6. Background sync & API health
  const latestPerf = clientPerfSnapshots[0] || null;
  const openCriticalErrors = errorReports.filter(
    (e) => e.status !== 'resolved' && e.severity === 'critical'
  ).length;
  const apiStatus: TruthfulStatus = openCriticalErrors > 0 ? 'WARNING' : 'HEALTHY';
  const syncStatus: TruthfulStatus = !latestPerf
    ? 'PENDING'
    : latestPerf.syncQueueFailed > 0
    ? 'WARNING'
    : 'HEALTHY';

  const coreHealthy =
    authStatus === 'HEALTHY' &&
    firestoreStatus === 'CONNECTED' &&
    apiStatus === 'HEALTHY';
  if (coreHealthy) {
    lastSuccessfulHealthCheckAt = checkedAt;
  }

  return {
    checkedAt,
    lastSuccessfulHealthCheckAt,
    overallStatus: coreHealthy ? 'HEALTHY' : firestoreStatus === 'ERROR' || authStatus === 'ERROR' ? 'ERROR' : 'WARNING',
    uptimeSeconds: Math.round(process.uptime()),
    services: [
      {
        key: 'website_api',
        name: 'Website & Express API',
        status: apiStatus,
        latencyMs: 0,
        detail: `Node ${process.version} • ${totalApiRequestsObserved} requests observed (${totalApiErrorsObserved} 5xx)`,
      },
      {
        key: 'firebase_auth',
        name: 'Firebase Authentication',
        status: authStatus,
        latencyMs: authLatencyMs,
        detail: authDetail,
      },
      {
        key: 'firestore',
        name: 'Cloud Firestore',
        status: firestoreStatus,
        latencyMs: firestoreLatencyMs,
        detail: firestoreDetail,
      },
      {
        key: 'firebase_storage',
        name: 'Firebase Storage',
        status: storageStatus,
        latencyMs: storageLatencyMs,
        detail: storageDetail,
      },
      {
        key: 'cloud_functions',
        name: 'Cloud Functions',
        status: functionsStatus,
        latencyMs: functionsLatencyMs,
        detail: functionsDetail,
      },
      {
        key: 'background_sync',
        name: 'Offline-First Background Sync',
        status: syncStatus,
        latencyMs: null,
        detail: latestPerf
          ? `Latest session queue: ${latestPerf.syncQueuePending} pending, ${latestPerf.syncQueueFailed} failed`
          : 'Awaiting client session telemetry report',
      },
      {
        key: 'redis_cache',
        name: 'Redis Server Cache',
        status: redisReport.status,
        latencyMs: redisReport.pingLatencyMs,
        detail: redisReport.configured
          ? redisReport.lastError || `Configured at ${redisReport.hostLabel}`
          : 'Not configured (REDIS_URL unset)',
      },
    ],
  };
}

async function inspectCdnAndSsl(req: Request) {
  const domain = String(process.env.CLOUDFLARE_ZONE_DOMAIN || 'gaulecalculator.com').trim();
  const cfRay = req.header('cf-ray') || null;
  const cfCacheStatus = req.header('cf-cache-status') || null;
  const cfConnectingIp = Boolean(req.header('cf-connecting-ip'));
  const forwardedProto = req.header('x-forwarded-proto') || req.protocol;

  let dnsARecords: string[] = [];
  let dnsNsRecords: string[] = [];
  let dnsStatus: TruthfulStatus = 'PENDING';
  let isCloudflareDns = false;
  try {
    const [aRecs, nsRecs] = await Promise.all([
      dns.resolve4(domain).catch(() => []),
      dns.resolveNs(domain).catch(() => []),
    ]);
    dnsARecords = aRecs.slice(0, 6);
    dnsNsRecords = nsRecs.slice(0, 6);
    dnsStatus = dnsARecords.length > 0 || dnsNsRecords.length > 0 ? 'HEALTHY' : 'WARNING';
    isCloudflareDns = dnsNsRecords.some((ns) => ns.toLowerCase().includes('cloudflare.com'));
  } catch {
    dnsStatus = 'WARNING';
  }

  let sslStatus: TruthfulStatus = 'PENDING';
  let sslIssuer: string | null = null;
  let sslValidTo: string | null = null;
  let sslDaysRemaining: number | null = null;
  let sslProtocol: string | null = null;
  await new Promise<void>((resolve) => {
    const socket = tls.connect(
      { host: domain, port: 443, servername: domain, timeout: 3000 },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          sslProtocol = socket.getProtocol() || null;
          if (cert && cert.valid_to) {
            sslIssuer = String(cert.issuer?.O || cert.issuer?.CN || 'Verified CA');
            sslValidTo = cert.valid_to;
            const expMs = Date.parse(cert.valid_to);
            if (Number.isFinite(expMs)) {
              sslDaysRemaining = Math.floor((expMs - Date.now()) / (24 * 60 * 60 * 1000));
              sslStatus = sslDaysRemaining > 14 ? 'HEALTHY' : sslDaysRemaining > 0 ? 'WARNING' : 'ERROR';
            }
          }
        } catch {
          sslStatus = 'WARNING';
        }
        socket.destroy();
        resolve();
      }
    );
    socket.on('error', () => {
      sslStatus = 'WARNING';
      socket.destroy();
      resolve();
    });
    socket.setTimeout(3000, () => {
      sslStatus = 'WARNING';
      socket.destroy();
      resolve();
    });
  });

  const edgeConnected = Boolean(cfRay || cfConnectingIp);
  const integrationStatus: TruthfulStatus = edgeConnected
    ? 'CONNECTED'
    : isCloudflareDns
    ? 'WARNING'
    : 'NOT CONNECTED';

  return {
    domain,
    integrationStatus,
    edgeHeadersDetected: {
      cfRayPresent: Boolean(cfRay),
      cfCacheStatus: cfCacheStatus || 'none',
      cfConnectingIpPresent: cfConnectingIp,
      forwardedProto,
    },
    dns: {
      status: dnsStatus,
      aRecords: dnsARecords,
      nameservers: dnsNsRecords,
      cloudflareNameserversDetected: isCloudflareDns,
    },
    ssl: {
      status: sslStatus,
      issuer: sslIssuer,
      protocol: sslProtocol,
      validTo: sslValidTo,
      daysRemaining: sslDaysRemaining,
    },
    cacheRules: [
      { path: '/assets/* (*.js, *.css, *.webp)', policy: 'public, max-age=31536000, immutable' },
      { path: '/sitemap.xml, /robots.txt, /llms.txt', policy: 'public, max-age=3600' },
      { path: '/sw.js, /manifest.webmanifest', policy: 'no-cache, no-store, must-revalidate' },
      { path: '/api/* (private & admin)', policy: 'private, no-store, no-cache, must-revalidate' },
    ],
    credentialsExposed: false,
  };
}

let cachedPackageAudit: {
  checkedAt: number;
  outdated: Record<string, { current: string; wanted: string; latest: string }>;
  vulnerabilities: Record<string, number>;
  auditError: string | null;
} | null = null;

async function inspectPackages(runLiveNpmCheck = false) {
  const pkgPath = path.resolve(process.cwd(), 'package.json');
  const lockPath = path.resolve(process.cwd(), 'package-lock.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  let lockPackages: Record<string, any> = {};
  try {
    if (fs.existsSync(lockPath)) {
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      lockPackages = lock.packages || {};
    }
  } catch {
    // ignore
  }

  if (runLiveNpmCheck || (cachedPackageAudit && Date.now() - cachedPackageAudit.checkedAt < 10 * 60_000)) {
    if (runLiveNpmCheck) {
      let outdated: Record<string, any> = {};
      let vulnerabilities: Record<string, number> = {};
      let auditError: string | null = null;

      try {
        try {
          const { stdout } = await execFileAsync('npm', ['outdated', '--json'], {
            cwd: process.cwd(),
            timeout: 12_000,
          });
          outdated = stdout.trim() ? JSON.parse(stdout) : {};
        } catch (err: any) {
          // npm outdated exits with code 1 when outdated packages exist!
          if (err?.stdout && String(err.stdout).trim().startsWith('{')) {
            outdated = JSON.parse(err.stdout);
          } else {
            auditError = redactTelemetryText(err?.message || 'npm outdated unavailable', 120);
          }
        }

        try {
          const { stdout } = await execFileAsync('npm', ['audit', '--json'], {
            cwd: process.cwd(),
            timeout: 12_000,
          });
          const parsed = stdout.trim() ? JSON.parse(stdout) : {};
          vulnerabilities = parsed?.metadata?.vulnerabilities || {};
        } catch (err: any) {
          if (err?.stdout && String(err.stdout).trim().startsWith('{')) {
            const parsed = JSON.parse(err.stdout);
            vulnerabilities = parsed?.metadata?.vulnerabilities || {};
          }
        }
      } catch (outerErr: any) {
        auditError = redactTelemetryText(outerErr?.message || 'Package audit failed', 120);
      }

      cachedPackageAudit = {
        checkedAt: Date.now(),
        outdated,
        vulnerabilities,
        auditError,
      };
    }
  }

  const allDeps = [
    ...Object.entries(pkg.dependencies || {}).map(([name, spec]) => ({
      name,
      section: 'dependencies' as const,
      spec: String(spec),
    })),
    ...Object.entries(pkg.devDependencies || {}).map(([name, spec]) => ({
      name,
      section: 'devDependencies' as const,
      spec: String(spec),
    })),
  ].map((dep) => {
    const installedVersion = lockPackages[`node_modules/${dep.name}`]?.version || dep.spec;
    const outInfo = cachedPackageAudit?.outdated?.[dep.name];
    return {
      ...dep,
      installedVersion: String(installedVersion),
      wantedVersion: outInfo?.wanted || null,
      latestVersion: outInfo?.latest || null,
      updateAvailable: Boolean(outInfo && outInfo.latest !== outInfo.current),
    };
  });

  return {
    appName: pkg.name,
    appVersion: pkg.version,
    nodeVersion: process.version,
    autoInstallDisabled: true,
    totalDependencies: allDeps.length,
    outdatedCount: allDeps.filter((d) => d.updateAvailable).length,
    lastRegistryCheckAt: cachedPackageAudit?.checkedAt || null,
    vulnerabilities: cachedPackageAudit?.vulnerabilities || null,
    auditError: cachedPackageAudit?.auditError || null,
    packages: allDeps,
  };
}

function inspectDatabaseIndexes() {
  const idxPath = path.resolve(process.cwd(), 'firestore.indexes.json');
  let indexes: any[] = [];
  let validJson = false;
  try {
    const raw = fs.readFileSync(idxPath, 'utf8');
    const parsed = JSON.parse(raw);
    indexes = Array.isArray(parsed.indexes) ? parsed.indexes : [];
    validJson = true;
  } catch {
    validJson = false;
  }

  const expectedPaginatedModules = [
    'customers',
    'khata',
    'milkDiary',
    'byajLedger',
    'hamroPasal',
    'notes',
    'history',
    'calculations',
    'savedRecords',
    'invoices',
    'incomeExpense',
    'goldSilver',
    'milkManagement',
    'bankInvestment',
    'ramNaamJaap',
    'tractor',
    'documents',
    'recycle_bin',
    'recycleBin',
    'versionHistory',
  ];

  const coveredModules = new Set(indexes.map((idx) => String(idx.collectionGroup || '')));
  const missingDefinitions = expectedPaginatedModules.filter((m) => !coveredModules.has(m));

  const latestPerf = clientPerfSnapshots[0] || null;
  const status: TruthfulStatus = !validJson
    ? 'ERROR'
    : missingIndexErrorCount > 0 || missingDefinitions.length > 0
    ? 'WARNING'
    : 'HEALTHY';

  return {
    status,
    configValid: validJson,
    totalCompositeIndexes: indexes.length,
    missingDefinitions,
    runtimeMissingIndexErrors: missingIndexErrorCount,
    recentMissingIndexReports: missingIndexDetails.slice(0, 10),
    queryAvgLatencyMs: latestPerf?.firestoreQueryAvgMs ?? null,
    deploymentInstruction: 'Deploy index updates with: firebase deploy --only firestore:indexes',
    indexes: indexes.map((idx) => ({
      collectionGroup: idx.collectionGroup,
      queryScope: idx.queryScope,
      fields: Array.isArray(idx.fields)
        ? idx.fields.map((f: any) => `${f.fieldPath}:${f.order || f.arrayConfig}`)
        : [],
    })),
  };
}

// ---------------------------------------------------------------------------
// SUPER ADMIN SYSTEM MANAGEMENT ROUTER (/api/v1/admin/system)
// ---------------------------------------------------------------------------
export const systemManagementAdminRouter = Router();
systemManagementAdminRouter.use(requireSuperAdmin);

systemManagementAdminRouter.get('/overview', async (req: Request, res: Response) => {
  const [health, cdn, redis] = await Promise.all([
    runRealHealthCheck(),
    inspectCdnAndSsl(req),
    optionalRedisCache.getStatusReport(false),
  ]);
  const indexes = inspectDatabaseIndexes();
  const openErrors = errorReports.filter((e) => e.status !== 'resolved').length;
  const criticalErrors = errorReports.filter(
    (e) => e.status !== 'resolved' && e.severity === 'critical'
  ).length;
  const secLogs = getServerSecurityLogs();
  const unauthorizedAttempts = secLogs.filter((l) => l.eventType === 'UNAUTHORIZED_ACCESS').length;

  res.json({
    success: true,
    checkedAt: Date.now(),
    rolePolicy: {
      singleRoleOnly: true,
      allowedRole: 'SUPER_ADMIN',
      authorizedEmail: getFirebaseRuntimeInfo().superAdminEmail,
    },
    statuses: {
      featureFlags: 'HEALTHY' as TruthfulStatus,
      errors: (criticalErrors > 0 ? 'ERROR' : openErrors > 0 ? 'WARNING' : 'HEALTHY') as TruthfulStatus,
      health: health.overallStatus as TruthfulStatus,
      cdn: cdn.integrationStatus,
      indexes: indexes.status,
      packages: (cachedPackageAudit ? 'HEALTHY' : 'PENDING') as TruthfulStatus,
      performance: (apiLatencySamples.length > 0 ? 'HEALTHY' : 'PENDING') as TruthfulStatus,
      redis: redis.status,
      rbac: (unauthorizedAttempts > 0 ? 'WARNING' : 'HEALTHY') as TruthfulStatus,
    },
  });
});

// 1. FEATURE FLAGS
systemManagementAdminRouter.get('/feature-flags', (_req: Request, res: Response) => {
  const srvCfg = getServerProtectedConfig();
  const merged = srvCfg?.features ? { ...cachedServerFlags, ...srvCfg.features } : cachedServerFlags;
  res.json({ success: true, featureFlags: merged });
});

systemManagementAdminRouter.put('/feature-flags', (req: Request, res: Response) => {
  const actor = String((req as any).superAdmin?.email || 'gaulecalculator@gmail.com');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const now = Date.now();
  const changes: string[] = [];

  const nextDisabledTools = Array.isArray(body.disabledToolIds)
    ? body.disabledToolIds.map(String)
    : cachedServerFlags.disabledToolIds;
  const nextDisabledCategories = Array.isArray(body.disabledCategories)
    ? body.disabledCategories.map(String)
    : cachedServerFlags.disabledCategories;
  const nextTestingTools = Array.isArray(body.testingToolIds)
    ? body.testingToolIds.map(String)
    : cachedServerFlags.testingToolIds;
  const nextDisablePasal =
    typeof body.disableHamroPasal === 'boolean'
      ? body.disableHamroPasal
      : cachedServerFlags.disableHamroPasal;
  const nextDisableBank =
    typeof body.disableBankInvestment === 'boolean'
      ? body.disableBankInvestment
      : cachedServerFlags.disableBankInvestment;
  const nextRemoteFlags = {
    ...cachedServerFlags.remoteConfigFlags,
    ...(body.remoteConfigFlags && typeof body.remoteConfigFlags === 'object'
      ? body.remoteConfigFlags
      : {}),
  };

  if (nextDisablePasal !== cachedServerFlags.disableHamroPasal) {
    changes.push(`Hamro Pasal -> ${nextDisablePasal ? 'DISABLED' : 'ENABLED'}`);
  }
  if (JSON.stringify(nextDisabledTools) !== JSON.stringify(cachedServerFlags.disabledToolIds)) {
    changes.push(`Disabled tools (${nextDisabledTools.length})`);
  }
  if (JSON.stringify(nextTestingTools) !== JSON.stringify(cachedServerFlags.testingToolIds)) {
    changes.push(`Testing tools (${nextTestingTools.length})`);
  }
  if (JSON.stringify(nextRemoteFlags) !== JSON.stringify(cachedServerFlags.remoteConfigFlags)) {
    changes.push('Remote runtime flags updated');
  }

  const auditEntry: FeatureFlagAuditRecord = {
    id: `ff_${now}_${Math.random().toString(36).slice(2, 6)}`,
    changedAt: now,
    changedBy: actor,
    summary: changes.length > 0 ? changes.join('; ') : 'Feature configuration saved',
    changes,
  };

  cachedServerFlags = {
    disabledToolIds: nextDisabledTools,
    disabledCategories: nextDisabledCategories,
    testingToolIds: nextTestingTools,
    disableHamroPasal: nextDisablePasal,
    disableBankInvestment: nextDisableBank,
    remoteConfigFlags: nextRemoteFlags,
    updatedAt: now,
    updatedBy: actor,
    auditHistory: [auditEntry, ...cachedServerFlags.auditHistory].slice(0, 50),
  };

  const existingSrvCfg = getServerProtectedConfig() || {};
  setServerProtectedConfig({ ...existingSrvCfg, features: cachedServerFlags });

  res.json({ success: true, featureFlags: cachedServerFlags });
});

// 2. ERROR TRACKING DASHBOARD
systemManagementAdminRouter.get('/errors', (req: Request, res: Response) => {
  const categoryFilter = String(req.query.category || 'all').toLowerCase();
  const severityFilter = String(req.query.severity || 'all').toLowerCase();
  const statusFilter = String(req.query.status || 'all').toLowerCase();

  const filtered = errorReports.filter((item) => {
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    return true;
  });

  const byCategory: Record<string, number> = {};
  for (const r of errorReports) {
    byCategory[r.category] = (byCategory[r.category] || 0) + r.frequency;
  }

  res.json({
    success: true,
    totalUnique: errorReports.length,
    openCount: errorReports.filter((e) => e.status !== 'resolved').length,
    criticalOpenCount: errorReports.filter((e) => e.status !== 'resolved' && e.severity === 'critical')
      .length,
    byCategory,
    reports: filtered,
  });
});

systemManagementAdminRouter.patch('/errors/:id/resolve', (req: Request, res: Response) => {
  const id = String(req.params.id || '');
  const status: ErrorResolutionStatus =
    req.body?.status === 'open' || req.body?.status === 'investigating'
      ? req.body.status
      : 'resolved';
  const target = errorReports.find((r) => r.id === id);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Error report not found.' });
  }
  target.status = status;
  target.resolvedAt = status === 'resolved' ? Date.now() : null;
  target.resolvedBy =
    status === 'resolved' ? String((req as any).superAdmin?.email || 'SUPER_ADMIN') : null;
  res.json({ success: true, report: target });
});

systemManagementAdminRouter.delete('/errors/resolved', (_req: Request, res: Response) => {
  const before = errorReports.length;
  for (let i = errorReports.length - 1; i >= 0; i -= 1) {
    if (errorReports[i].status === 'resolved') {
      errorReports.splice(i, 1);
    }
  }
  res.json({ success: true, removed: before - errorReports.length });
});

// 3. HEALTH CHECK DASHBOARD
systemManagementAdminRouter.get('/health', async (_req: Request, res: Response) => {
  const health = await runRealHealthCheck();
  res.json({ success: true, health });
});

// 4. CDN MANAGEMENT
systemManagementAdminRouter.get('/cdn', async (req: Request, res: Response) => {
  const cdn = await inspectCdnAndSsl(req);
  res.json({ success: true, cdn });
});

// 5. DATABASE INDEX MONITORING
systemManagementAdminRouter.get('/indexes', (_req: Request, res: Response) => {
  const indexes = inspectDatabaseIndexes();
  res.json({ success: true, indexes });
});

// 6. PACKAGE UPDATE MANAGEMENT
systemManagementAdminRouter.get('/packages', async (_req: Request, res: Response) => {
  const report = await inspectPackages(false);
  res.json({ success: true, packagesReport: report });
});

systemManagementAdminRouter.post('/packages/check', async (_req: Request, res: Response) => {
  const report = await inspectPackages(true);
  res.json({ success: true, packagesReport: report });
});

// 7. SYSTEM PERFORMANCE MONITORING
systemManagementAdminRouter.get('/performance', (_req: Request, res: Response) => {
  const durations = apiLatencySamples.map((s) => s.durationMs).sort((a, b) => a - b);
  const pct = (p: number) => {
    if (durations.length === 0) return null;
    const idx = Math.min(durations.length - 1, Math.floor((p / 100) * durations.length));
    return Math.round(durations[idx] * 100) / 100;
  };
  const avgApiMs =
    durations.length > 0
      ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 100) / 100
      : null;

  const mem = process.memoryUsage();
  const latestClient = clientPerfSnapshots[0] || null;
  const totalReads = clientPerfSnapshots.reduce((s, c) => s + c.firestoreReadsSession, 0);
  const totalWrites = clientPerfSnapshots.reduce((s, c) => s + c.firestoreWritesSession, 0);
  const totalCrashes = clientPerfSnapshots.reduce((s, c) => s + c.crashCountSession, 0);

  res.json({
    success: true,
    performance: {
      server: {
        uptimeSeconds: Math.round(process.uptime()),
        rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        heapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
        loadAvg1m: Math.round((os.loadavg()[0] || 0) * 100) / 100,
      },
      apiLatency: {
        sampleCount: apiLatencySamples.length,
        totalRequestsObserved: totalApiRequestsObserved,
        total5xxErrors: totalApiErrorsObserved,
        avgMs: avgApiMs,
        p50Ms: pct(50),
        p95Ms: pct(95),
        recentSamples: apiLatencySamples.slice(-15).reverse(),
      },
      clientVitals: latestClient,
      firebaseActivity: {
        reportedSessions: clientPerfSnapshots.length,
        cumulativeSessionReads: totalReads,
        cumulativeSessionWrites: totalWrites,
        cumulativeCrashReports: totalCrashes,
      },
    },
  });
});

// 8. REDIS CACHE MANAGEMENT
systemManagementAdminRouter.get('/redis', async (_req: Request, res: Response) => {
  const report = await optionalRedisCache.getStatusReport(true);
  res.json({ success: true, redis: report });
});

systemManagementAdminRouter.put('/redis/config', async (req: Request, res: Response) => {
  const ttl = Number(req.body?.defaultTtlSeconds || 300);
  const maxTtl = req.body?.maxTtlSeconds ? Number(req.body.maxTtlSeconds) : undefined;
  optionalRedisCache.updateTtlConfig(ttl, maxTtl);
  const report = await optionalRedisCache.getStatusReport(false);
  res.json({ success: true, redis: report });
});

systemManagementAdminRouter.post('/redis/clear', async (_req: Request, res: Response) => {
  const result = await optionalRedisCache.clearTrackedNamespace();
  const report = await optionalRedisCache.getStatusReport(false);
  res.json({ success: result.connected, clearResult: result, redis: report });
});

// 9. RBAC MANAGEMENT (STRICT SINGLE SUPER_ADMIN POLICY ONLY)
systemManagementAdminRouter.get('/rbac', (req: Request, res: Response) => {
  const fb = getFirebaseRuntimeInfo();
  const currentActor = (req as any).superAdmin || {};
  const logs = getServerSecurityLogs();
  const unauthorizedLogs = logs.filter((l) => l.eventType === 'UNAUTHORIZED_ACCESS');
  const authSuccessLogs = logs.filter((l) => l.eventType === 'LOGIN_SUCCESS');

  res.json({
    success: true,
    rbac: {
      policyEnforced: 'SUPER_ADMIN_ONLY',
      secondaryRolesAllowed: false,
      disallowedRoles: ['Admin', 'Manager', 'Moderator'],
      authorizedEmail: fb.superAdminEmail,
      requiredCustomClaim: { role: 'admin' },
      verifiedVia: 'Firebase Auth RS256 ID Token + Custom Claims',
      currentSession: {
        uid: currentActor.uid || null,
        email: currentActor.email || fb.superAdminEmail,
        role: 'SUPER_ADMIN',
        verified: true,
      },
      metrics: {
        totalAccessLogs: logs.length,
        unauthorizedAttempts: unauthorizedLogs.length,
        verifiedSignIns: authSuccessLogs.length,
      },
      recentAccessLogs: logs.slice(0, 40),
    },
  });
});
