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
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, CollectionReference } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  requireSuperAdmin,
  getFirebaseRuntimeInfo,
  getFirebasePublicCerts,
  getServerProtectedConfig,
  setServerProtectedConfig,
  getServerSecurityLogs,
} from './api';
import { optionalRedisCache, TruthfulStatus } from './redisCache';
import { isValidFirestoreDatabaseId } from './firebaseConfigResolver';
import { classifyFirestoreProbeResponse } from '../firebase/databaseStatus';
import {
  ServiceConnectionKey,
  getServiceSetupMetadata,
  maskConnectionUrl,
  parseCloudflareCdnInput,
  parseFirestoreConnectionInput,
  parseHttpsProbeUrl,
  parseRedisConnectionUrl,
  parseStorageBucketFromLink,
} from '../utils/serviceConnectionHelpers';
import {
  analyzeSystemError,
  ErrorDiagnosticReport,
} from '../utils/errorDiagnosticCatalog';
import {
  classifyFirestoreDocPath,
  classifyStorageObject,
  createEmptyFirestoreBreakdown,
  createEmptyStorageBreakdown,
  DetailedFirebaseStorageSummary,
  FIREBASE_DISPLAY_LIMIT_BYTES,
  FIREBASE_PLAN_QUOTAS,
  StorageMeasurementStatus,
  utf8JsonDocBytes,
} from '../utils/firebaseStorageMetrics';

const execFileAsync = promisify(execFile);

const FIREBASE_LIMIT_BYTES = FIREBASE_DISPLAY_LIMIT_BYTES; // 1 GB display limit
const SERVER_STORAGE_CACHE_TTL_MS = 60_000;
const MAX_SERVER_FIRESTORE_DOCS_SCAN = 20_000;
const MAX_SERVER_STORAGE_FILES_SCAN = 10_000;
const MAX_FIRESTORE_WALK_DEPTH = 6;

let cachedServerFirebaseStorage: DetailedFirebaseStorageSummary | null = null;
let customFirebaseStorageMeasurerForTesting:
  | (() => Promise<DetailedFirebaseStorageSummary>)
  | null = null;

export function setFirebaseStorageMeasurerForTesting(
  fn: (() => Promise<DetailedFirebaseStorageSummary>) | null
): void {
  customFirebaseStorageMeasurerForTesting = fn;
  cachedServerFirebaseStorage = null;
}

export function invalidateServerFirebaseStorageCache(): void {
  cachedServerFirebaseStorage = null;
}

function formatBackendMeasurementError(err: unknown): string {
  const raw = String((err as any)?.message || err || 'Measurement failed');
  if (/Could not load the default credentials|UNAUTHENTICATED|invalid-credential/i.test(raw)) {
    return 'Firebase Admin SDK credentials unavailable on server; privileged cross-user measurement cannot run.';
  }
  if (/PERMISSION_DENIED|permission-denied|Missing or insufficient permissions/i.test(raw)) {
    return 'Firebase IAM permission denied while measuring storage.';
  }
  if (/timeout|DEADLINE_EXCEEDED/i.test(raw)) {
    return 'Firebase measurement request timed out before completion.';
  }
  return redactTelemetryText(raw, 180);
}

export async function measureServerFirebaseStorageSummary(options: {
  forceRefresh?: boolean;
} = {}): Promise<DetailedFirebaseStorageSummary> {
  const now = Date.now();
  if (
    !options.forceRefresh &&
    cachedServerFirebaseStorage &&
    now - cachedServerFirebaseStorage.measuredAt < SERVER_STORAGE_CACHE_TTL_MS
  ) {
    return {
      ...cachedServerFirebaseStorage,
      isCached: true,
      cacheAgeMs: Math.max(0, now - cachedServerFirebaseStorage.measuredAt),
    };
  }

  if (customFirebaseStorageMeasurerForTesting) {
    const customResult = await customFirebaseStorageMeasurerForTesting();
    cachedServerFirebaseStorage = {
      ...customResult,
      isCached: false,
      cacheAgeMs: 0,
    };
    return cachedServerFirebaseStorage;
  }

  const fb = getFirebaseRuntimeInfo();
  const bucketName = String(
    runtimeServiceIntegrations?.firebase_storage?.customBucket || fb.storageBucket || ''
  ).trim();

  if (!fb.projectId) {
    const emptyRes: DetailedFirebaseStorageSummary = {
      status: 'Failed',
      isCached: false,
      measuredAt: now,
      cacheAgeMs: 0,
      warning: 'Firebase Project ID is not configured.',
      source: 'unavailable',
      serverMeasured: false,
      limitBytes: FIREBASE_LIMIT_BYTES,
      usedBytes: null,
      availableBytes: null,
      usedPercent: null,
      totalDocuments: null,
      totalFiles: null,
      firestore: createEmptyFirestoreBreakdown({ error: 'Firebase Project ID not configured.' }),
      storage: createEmptyStorageBreakdown(bucketName, { error: 'Firebase Project ID not configured.' }),
      quotas: FIREBASE_PLAN_QUOTAS,
    };
    cachedServerFirebaseStorage = emptyRes;
    return emptyRes;
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = fb.projectId;
  }
  const adminApp = getApps().length > 0 ? getApp() : initializeApp({ projectId: fb.projectId });
  const firestoreBreakdown = createEmptyFirestoreBreakdown();
  const storageBreakdown = createEmptyStorageBreakdown(bucketName);

  // A. Measure Firestore recursively across all root collections & nested subcollections
  try {
    const adminDb =
      isValidFirestoreDatabaseId(fb.databaseId) && fb.databaseId !== '(default)'
        ? getFirestore(adminApp, fb.databaseId)
        : getFirestore(adminApp);

    const rootCols = await Promise.race([
      adminDb.listCollections(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 3500)
      ),
    ]);

    const visitedNestedCols = new Set<string>();
    const walkCollection = async (col: CollectionReference, depth: number): Promise<void> => {
      if (depth > MAX_FIRESTORE_WALK_DEPTH) {
        firestoreBreakdown.truncated = true;
        return;
      }
      firestoreBreakdown.collectionCount += 1;
      if (depth >= 2 && !visitedNestedCols.has(col.path)) {
        visitedNestedCols.add(col.path);
        firestoreBreakdown.nestedSubcollectionCount += 1;
      }

      let lastDoc: any = null;
      while (firestoreBreakdown.documentCount < MAX_SERVER_FIRESTORE_DOCS_SCAN) {
        let q: any = col.limit(400);
        if (lastDoc) q = q.startAfter(lastDoc);
        const snap = await q.get();
        if (snap.empty) break;

        for (const docSnap of snap.docs) {
          if (firestoreBreakdown.documentCount >= MAX_SERVER_FIRESTORE_DOCS_SCAN) {
            firestoreBreakdown.truncated = true;
            break;
          }
          const bytes = utf8JsonDocBytes(docSnap.id, docSnap.data());
          const classified = classifyFirestoreDocPath(docSnap.ref.path);
          firestoreBreakdown.documentCount += 1;
          firestoreBreakdown.usedBytes += bytes;
          firestoreBreakdown.categories[classified.category].count += 1;
          firestoreBreakdown.categories[classified.category].bytes += bytes;
          if (classified.isRecycleBin) {
            firestoreBreakdown.recycleBinDocsCount += 1;
            firestoreBreakdown.recycleBinDocsBytes += bytes;
          }

          const subCols = await docSnap.ref.listCollections().catch(() => []);
          for (const subCol of subCols) {
            await walkCollection(subCol, depth + 1);
          }
        }

        if (snap.docs.length < 400) break;
        lastDoc = snap.docs[snap.docs.length - 1];
      }

      if (firestoreBreakdown.documentCount >= MAX_SERVER_FIRESTORE_DOCS_SCAN) {
        firestoreBreakdown.truncated = true;
      }
    };

    for (const rootCol of rootCols) {
      await walkCollection(rootCol, 1);
      if (firestoreBreakdown.documentCount >= MAX_SERVER_FIRESTORE_DOCS_SCAN) {
        firestoreBreakdown.truncated = true;
        break;
      }
    }

    firestoreBreakdown.accessible = true;
  } catch (err) {
    firestoreBreakdown.accessible = false;
    firestoreBreakdown.error = formatBackendMeasurementError(err);
  }

  // B. Measure Firebase Storage separately across all user/app prefixes
  if (!bucketName) {
    storageBreakdown.accessible = false;
    storageBreakdown.error = 'Firebase Storage bucket name is not configured.';
  } else {
    try {
      const bucket = getStorage(adminApp).bucket(bucketName);
      let pageToken: string | undefined = undefined;
      while (storageBreakdown.fileCount < MAX_SERVER_STORAGE_FILES_SCAN) {
        const [files, , apiResp] = await Promise.race([
          bucket.getFiles({
            maxResults: 500,
            autoPaginate: false,
            ...(pageToken ? { pageToken } : {}),
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), 3500)
          ),
        ]);
        const list = Array.isArray(files) ? files : [];
        for (const file of list) {
          if (storageBreakdown.fileCount >= MAX_SERVER_STORAGE_FILES_SCAN) {
            storageBreakdown.truncated = true;
            break;
          }
          const meta = (file as any).metadata || {};
          const fileSize = Math.max(0, Number(meta.size || 0));
          const cat = classifyStorageObject({
            name: String((file as any).name || ''),
            contentType: meta.contentType ? String(meta.contentType) : null,
            customMetadata: meta.metadata || null,
          });
          storageBreakdown.fileCount += 1;
          storageBreakdown.usedBytes += fileSize;
          storageBreakdown.categories[cat].count += 1;
          storageBreakdown.categories[cat].bytes += fileSize;
        }
        const nextToken = (apiResp as any)?.nextPageToken as string | undefined;
        if (!nextToken) break;
        pageToken = nextToken;
      }
      if (storageBreakdown.fileCount >= MAX_SERVER_STORAGE_FILES_SCAN) {
        storageBreakdown.truncated = true;
      }
      storageBreakdown.accessible = true;
    } catch (err) {
      storageBreakdown.accessible = false;
      storageBreakdown.error = formatBackendMeasurementError(err);
    }
  }

  const fsOk = firestoreBreakdown.accessible;
  const stOk = storageBreakdown.accessible;
  const anyOk = fsOk || stOk;
  const bothOk = fsOk && stOk;
  const anyTruncated = firestoreBreakdown.truncated || storageBreakdown.truncated;

  let status: StorageMeasurementStatus = 'Failed';
  if (bothOk && !anyTruncated) {
    status = 'Updated';
  } else if (anyOk) {
    status = 'Partial Measurement';
  }

  const warnings: string[] = [];
  if (firestoreBreakdown.error) warnings.push(`Firestore: ${firestoreBreakdown.error}`);
  if (storageBreakdown.error) warnings.push(`Storage: ${storageBreakdown.error}`);
  if (firestoreBreakdown.truncated) warnings.push('Firestore scan reached scan limit; totals are partial.');
  if (storageBreakdown.truncated) warnings.push('Storage scan reached object limit; totals are partial.');

  const totalUsedBytes = anyOk
    ? (fsOk ? firestoreBreakdown.usedBytes : 0) + (stOk ? storageBreakdown.usedBytes : 0)
    : null;
  const availableBytes =
    totalUsedBytes !== null ? Math.max(0, FIREBASE_LIMIT_BYTES - totalUsedBytes) : null;
  const usedPercent =
    totalUsedBytes !== null
      ? Math.min(100, Math.round((totalUsedBytes / FIREBASE_LIMIT_BYTES) * 10000) / 100)
      : null;

  const summary: DetailedFirebaseStorageSummary = {
    status,
    isCached: false,
    measuredAt: now,
    cacheAgeMs: 0,
    warning: warnings.length > 0 ? warnings.join(' ') : null,
    source: anyOk ? 'server_admin_sdk' : 'unavailable',
    serverMeasured: anyOk,
    limitBytes: FIREBASE_LIMIT_BYTES,
    usedBytes: totalUsedBytes,
    availableBytes,
    usedPercent,
    totalDocuments: fsOk ? firestoreBreakdown.documentCount : null,
    totalFiles: stOk ? storageBreakdown.fileCount : null,
    firestore: firestoreBreakdown,
    storage: storageBreakdown,
    quotas: FIREBASE_PLAN_QUOTAS,
  };

  cachedServerFirebaseStorage = summary;
  return summary;
}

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
  appCategory?: string;
  moduleHint?: string;
  toolHint?: string;
  endpointPath?: string;
  method?: string;
  httpStatus?: number | null;
  stackSnippet?: string;
  diagnostic?: ErrorDiagnosticReport;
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
const httpStatusCounts: Record<string, number> = {
  '400': 0,
  '401': 0,
  '403': 0,
  '404': 0,
  '408': 0,
  '429': 0,
  '500': 0,
  '502': 0,
  '503': 0,
  '504': 0,
  '5xx_other': 0,
};
let totalApiRequestsObserved = 0;
let totalApiErrorsObserved = 0;
let lastSuccessfulHealthCheckAt: number | null = null;
let missingIndexErrorCount = 0;
const missingIndexDetails: Array<{ timestamp: number; message: string; source: string }> = [];

export function getSystemTelemetrySnapshot() {
  return {
    totalApiRequestsObserved,
    totalApiErrorsObserved,
    httpStatusCounts: { ...httpStatusCounts },
    apiLatencySamples: [...apiLatencySamples],
    clientPerfSnapshots: [...clientPerfSnapshots],
    errorReports: [...errorReports],
    missingIndexErrorCount,
    missingIndexDetails: [...missingIndexDetails],
    lastSuccessfulHealthCheckAt,
    cachedPackageAudit: cachedPackageAudit ? { ...cachedPackageAudit } : null,
  };
}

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

const TRACKED_CLIENT_HTTP_ERRORS = new Set([400, 401, 403, 404, 408, 429]);

/**
 * Middleware mounted on Express app to record real API response times and HTTP 400/401/403/404/408/429 & 5xx errors.
 */
export function apiTelemetryMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api/')) {
    return next();
  }
  const start = performance.now();
  res.on('finish', () => {
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    const cleanPath = req.path.split('?')[0].slice(0, 100);
    const status = res.statusCode;
    totalApiRequestsObserved += 1;

    if ((TRACKED_CLIENT_HTTP_ERRORS.has(status) || status >= 500) && !res.locals.skipBackendFaultTelemetry) {
      const bucketKey =
        status >= 500
          ? status === 500 || status === 502 || status === 503 || status === 504
            ? String(status)
            : '5xx_other'
          : String(status);
      httpStatusCounts[bucketKey] = (httpStatusCounts[bucketKey] || 0) + 1;

      if (status >= 500) {
        totalApiErrorsObserved += 1;
      }

      const category = status === 401 || status === 403 ? 'auth' : 'api';
      const severity =
        status >= 500
          ? status === 503
            ? 'critical'
            : 'high'
          : status === 401 || status === 403 || status === 429
          ? 'medium'
          : 'low';

      recordSystemErrorInternal({
        category,
        severity,
        code: `HTTP_${status}`,
        message: `Express API ${req.method} ${cleanPath} returned HTTP ${status}`,
        source: `express_api:${req.method}:${cleanPath}`,
        platform: 'server',
        appVersion: '2.5.0',
        httpStatus: status,
        endpointPath: cleanPath,
        method: req.method,
      });
    }

    apiLatencySamples.push({
      path: cleanPath,
      method: req.method,
      statusCode: status,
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
  appCategory?: string;
  severity?: string;
  code?: string;
  message?: string;
  source?: string;
  platform?: string;
  appVersion?: string;
  httpStatus?: number | null;
  endpointPath?: string;
  method?: string;
  moduleHint?: string;
  toolHint?: string;
  stackSnippet?: string;
  syncPendingCount?: number | null;
  syncFailedCount?: number | null;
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
  const source = redactTelemetryText(input.source || 'client', 80);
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

  const appCategory = input.appCategory ? redactTelemetryText(input.appCategory, 48) : undefined;
  const moduleHint = input.moduleHint ? redactTelemetryText(input.moduleHint, 48) : undefined;
  const toolHint = input.toolHint ? redactTelemetryText(input.toolHint, 80) : undefined;
  const endpointPath = input.endpointPath ? redactTelemetryText(input.endpointPath, 120) : undefined;
  const method = input.method ? redactTelemetryText(input.method, 16) : undefined;
  const httpStatus = typeof input.httpStatus === 'number' ? input.httpStatus : null;
  const stackSnippet = input.stackSnippet ? redactTelemetryText(input.stackSnippet, 280) : undefined;

  const diagnostic = analyzeSystemError({
    category,
    appCategory,
    severity,
    code,
    message,
    source,
    platform,
    endpointPath,
    method,
    httpStatus,
    moduleHint,
    toolHint,
    stackSnippet,
  });

  const fingerprint = `${category}::${code}::${source}::${message.slice(0, 90)}`;
  const existing = errorReports.find((r) => r.fingerprint === fingerprint && r.status !== 'resolved');
  if (existing) {
    existing.frequency += 1;
    existing.lastSeenAt = now;
    if (severity === 'critical' || (severity === 'high' && existing.severity !== 'critical')) {
      existing.severity = severity;
    }
    if (stackSnippet && !existing.stackSnippet) existing.stackSnippet = stackSnippet;
    if (toolHint && !existing.toolHint) existing.toolHint = toolHint;
    if (moduleHint && !existing.moduleHint) existing.moduleHint = moduleHint;
    if (endpointPath && !existing.endpointPath) existing.endpointPath = endpointPath;
    existing.diagnostic = diagnostic;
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
    appCategory,
    moduleHint,
    toolHint,
    endpointPath,
    method,
    httpStatus,
    stackSnippet,
    diagnostic,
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
    appCategory: typeof body.appCategory === 'string' ? body.appCategory : undefined,
    severity: body.severity,
    code: body.code,
    message: body.message,
    source: body.source,
    platform: body.platform === 'android' ? 'android' : 'web',
    appVersion: body.appVersion,
    httpStatus: typeof body.httpStatus === 'number' ? body.httpStatus : null,
    moduleHint: typeof body.moduleHint === 'string' ? body.moduleHint : undefined,
    toolHint: typeof body.toolHint === 'string' ? body.toolHint : undefined,
    stackSnippet: typeof body.stackSnippet === 'string' ? body.stackSnippet : undefined,
    syncPendingCount: typeof body.syncPendingCount === 'number' ? body.syncPendingCount : null,
    syncFailedCount: typeof body.syncFailedCount === 'number' ? body.syncFailedCount : null,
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
// REAL INFRASTRUCTURE CHECK HELPERS & RUNTIME INTEGRATIONS (NEVER FAKE)
// ---------------------------------------------------------------------------
interface RuntimeServiceIntegrationState {
  website_api: { disabled: boolean; customProbeUrl: string | null; maskedUrl: string | null };
  firebase_auth: { disabled: boolean; customAuthDomainUrl: string | null; maskedUrl: string | null };
  firestore: {
    disabled: boolean;
    customProjectId: string | null;
    customDatabaseId: string | null;
    maskedUrl: string | null;
  };
  firebase_storage: { disabled: boolean; customBucket: string | null; maskedUrl: string | null };
  cloud_functions: { disabled: boolean; customBaseUrl: string | null; maskedUrl: string | null };
  background_sync: { disabled: boolean; customSyncUrl: string | null; maskedUrl: string | null };
  cdn_cloudflare: {
    disabled: boolean;
    customDomain: string | null;
    customUrl: string | null;
    maskedUrl: string | null;
  };
}

const runtimeServiceIntegrations: RuntimeServiceIntegrationState = {
  website_api: { disabled: false, customProbeUrl: null, maskedUrl: null },
  firebase_auth: { disabled: false, customAuthDomainUrl: null, maskedUrl: null },
  firestore: { disabled: false, customProjectId: null, customDatabaseId: null, maskedUrl: null },
  firebase_storage: { disabled: false, customBucket: null, maskedUrl: null },
  cloud_functions: { disabled: false, customBaseUrl: null, maskedUrl: null },
  background_sync: { disabled: false, customSyncUrl: null, maskedUrl: null },
  cdn_cloudflare: { disabled: false, customDomain: null, customUrl: null, maskedUrl: null },
};

const serviceConnectionEvents: Array<{
  id: string;
  type: 'success' | 'warning' | 'info';
  title: string;
  timestamp: number;
  source: string;
}> = [];

function recordServiceConnectionEvent(
  type: 'success' | 'warning' | 'info',
  title: string
) {
  serviceConnectionEvents.unshift({
    id: `svc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    title: redactTelemetryText(title, 180),
    timestamp: Date.now(),
    source: 'services',
  });
  if (serviceConnectionEvents.length > 25) {
    serviceConnectionEvents.length = 25;
  }
}

async function probeHttpEndpoint(
  url: string,
  timeoutMs = 4000
): Promise<{
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  cfRay: string | null;
  serverHeader: string | null;
  error: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  try {
    const resp = await fetch(url, { method: 'GET', signal: controller.signal });
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: resp.status < 500,
      statusCode: resp.status,
      latencyMs,
      cfRay: resp.headers.get('cf-ray'),
      serverHeader: resp.headers.get('server'),
      error: resp.status >= 500 ? `Endpoint returned HTTP ${resp.status}` : null,
    };
  } catch (err: any) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: null,
      cfRay: null,
      serverHeader: null,
      error: redactTelemetryText(err?.message || 'HTTP probe failed', 140),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runRealHealthCheck() {
  const checkedAt = Date.now();
  const fb = getFirebaseRuntimeInfo();

  // 1. Firebase Auth JWKS verification readiness
  let authStatus: TruthfulStatus = 'HEALTHY';
  let authDetail = 'Firebase Auth RS256 public certificates loaded';
  let authLatencyMs: number | null = null;
  const authMaskedLink =
    runtimeServiceIntegrations.firebase_auth.maskedUrl ||
    (fb.authDomain ? `https://${fb.authDomain}` : null);
  if (runtimeServiceIntegrations.firebase_auth.disabled) {
    authStatus = 'DISABLED';
    authDetail = 'Disconnected by Admin — click to reconnect';
  } else {
    try {
      const start = performance.now();
      const certs = await getFirebasePublicCerts();
      authLatencyMs = Math.round(performance.now() - start);
      if (!certs || Object.keys(certs).length === 0) {
        authStatus = 'ERROR';
        authDetail = 'No Google SecureToken signing keys available';
      } else if (runtimeServiceIntegrations.firebase_auth.customAuthDomainUrl) {
        const probe = await probeHttpEndpoint(
          runtimeServiceIntegrations.firebase_auth.customAuthDomainUrl
        );
        authLatencyMs = probe.latencyMs ?? authLatencyMs;
        if (probe.ok) {
          authStatus = 'CONNECTED';
          authDetail = `JWKS ready · Auth domain responded HTTP ${probe.statusCode}`;
        } else {
          authStatus = 'WARNING';
          authDetail = `JWKS ready · Auth domain probe: ${probe.error || 'failed'}`;
        }
      }
    } catch (err: any) {
      authStatus = 'ERROR';
      authDetail = redactTelemetryText(err?.message || 'Unable to verify Firebase Auth JWKS', 140);
    }
  }

  // 2. Cloud Firestore REST availability
  let firestoreStatus: TruthfulStatus = 'NOT CONNECTED';
  let firestoreDetail = 'Project unconfigured';
  let firestoreLatencyMs: number | null = null;
  const effProj = runtimeServiceIntegrations.firestore.customProjectId || fb.projectId;
  const effDb = runtimeServiceIntegrations.firestore.customDatabaseId || fb.databaseId || '(default)';
  const firestoreMaskedLink =
    runtimeServiceIntegrations.firestore.maskedUrl ||
    (effProj ? `projects/${effProj}/databases/${effDb}` : null);
  if (runtimeServiceIntegrations.firestore.disabled) {
    firestoreStatus = 'DISABLED';
    firestoreDetail = 'Disconnected by Admin — click to reconnect';
  } else if (effProj && effProj !== 'remixed-project-id') {
    const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      effProj
    )}/databases/${encodeURIComponent(effDb)}/documents/test/connection`;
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
        firestoreDetail = `Database '${effDb}' reachable (HTTP ${resp.status})`;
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
  let storageDetail = 'Storage bucket not configured — paste gs:// bucket link to connect';
  let storageLatencyMs: number | null = null;
  const effBucket = runtimeServiceIntegrations.firebase_storage.customBucket || fb.storageBucket;
  const storageMaskedLink =
    runtimeServiceIntegrations.firebase_storage.maskedUrl ||
    (effBucket ? `gs://${effBucket}` : null);
  if (runtimeServiceIntegrations.firebase_storage.disabled) {
    storageStatus = 'DISABLED';
    storageDetail = 'Disconnected by Admin — click to reconnect';
  } else if (effBucket) {
    const bucketUrl = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      effBucket
    )}/o?maxResults=1`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const start = performance.now();
    try {
      const resp = await fetch(bucketUrl, { method: 'GET', signal: controller.signal });
      storageLatencyMs = Math.round(performance.now() - start);
      if (resp.status === 200 || resp.status === 401 || resp.status === 403) {
        storageStatus = 'CONNECTED';
        storageDetail = `Bucket '${effBucket}' online (HTTP ${resp.status})`;
      } else if (resp.status === 404) {
        storageStatus = 'NOT CONNECTED';
        storageDetail = `Bucket '${effBucket}' not provisioned in Firebase Console (HTTP 404)`;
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
  const functionsBaseUrl = runtimeServiceIntegrations.cloud_functions.disabled
    ? ''
    : runtimeServiceIntegrations.cloud_functions.customBaseUrl ||
      String(process.env.CLOUD_FUNCTIONS_BASE_URL || '').trim();
  const functionsMaskedLink = runtimeServiceIntegrations.cloud_functions.disabled
    ? null
    : runtimeServiceIntegrations.cloud_functions.maskedUrl ||
      (functionsBaseUrl ? maskConnectionUrl(functionsBaseUrl) : null);
  let functionsStatus: TruthfulStatus = 'DISABLED';
  let functionsDetail = runtimeServiceIntegrations.cloud_functions.disabled
    ? 'Disconnected by Admin — click to paste Cloud Functions URL'
    : 'Cloud Functions not configured — click to paste HTTPS URL';
  let functionsLatencyMs: number | null = null;
  if (functionsBaseUrl) {
    const probe = await probeHttpEndpoint(functionsBaseUrl);
    functionsLatencyMs = probe.latencyMs;
    if (probe.ok) {
      functionsStatus = 'CONNECTED';
      functionsDetail = `Endpoint responded HTTP ${probe.statusCode}`;
    } else {
      functionsStatus = 'ERROR';
      functionsDetail = probe.error || 'Cloud Functions probe failed';
    }
  }

  // 5. Redis optional check
  const redisReport = await optionalRedisCache.getStatusReport(true);

  // 6. Background sync & API health
  const latestPerf = clientPerfSnapshots[0] || null;
  const openCriticalErrors = errorReports.filter(
    (e) => e.status !== 'resolved' && e.severity === 'critical'
  ).length;
  let apiStatus: TruthfulStatus = openCriticalErrors > 0 ? 'WARNING' : 'HEALTHY';
  let apiDetail = `Node ${process.version} • ${totalApiRequestsObserved} requests observed (${totalApiErrorsObserved} 5xx)`;
  let apiLatencyMs: number | null = 0;
  let apiMaskedLink = runtimeServiceIntegrations.website_api.maskedUrl;

  if (runtimeServiceIntegrations.website_api.disabled) {
    apiStatus = 'DISABLED';
    apiDetail = 'Disconnected by Admin — click to reconnect';
    apiLatencyMs = null;
  } else if (runtimeServiceIntegrations.website_api.customProbeUrl) {
    const probe = await probeHttpEndpoint(runtimeServiceIntegrations.website_api.customProbeUrl);
    apiLatencyMs = probe.latencyMs;
    if (probe.ok) {
      apiStatus = 'CONNECTED';
      apiDetail = `External probe responded HTTP ${probe.statusCode} · Node ${process.version}`;
    } else {
      apiStatus = 'ERROR';
      apiDetail = probe.error || 'Custom Website API probe failed';
    }
  }

  let syncStatus: TruthfulStatus = !latestPerf
    ? 'PENDING'
    : latestPerf.syncQueueFailed > 0
    ? 'WARNING'
    : 'HEALTHY';
  let syncDetail = latestPerf
    ? `Latest session queue: ${latestPerf.syncQueuePending} pending, ${latestPerf.syncQueueFailed} failed`
    : 'Awaiting client session telemetry report';
  let syncLatencyMs: number | null = null;
  const syncMaskedLink = runtimeServiceIntegrations.background_sync.maskedUrl;

  if (runtimeServiceIntegrations.background_sync.disabled) {
    syncStatus = 'DISABLED';
    syncDetail = 'Disconnected by Admin — click to reconnect';
  } else if (runtimeServiceIntegrations.background_sync.customSyncUrl) {
    const probe = await probeHttpEndpoint(runtimeServiceIntegrations.background_sync.customSyncUrl);
    syncLatencyMs = probe.latencyMs;
    if (probe.ok) {
      syncStatus = 'CONNECTED';
      syncDetail = `Sync endpoint responded HTTP ${probe.statusCode}`;
    } else {
      syncStatus = 'ERROR';
      syncDetail = probe.error || 'Sync endpoint probe failed';
    }
  }

  const coreHealthy =
    (authStatus === 'HEALTHY' || authStatus === 'CONNECTED') &&
    firestoreStatus === 'CONNECTED' &&
    (apiStatus === 'HEALTHY' || apiStatus === 'CONNECTED');
  if (coreHealthy) {
    lastSuccessfulHealthCheckAt = checkedAt;
  }

  return {
    checkedAt,
    lastSuccessfulHealthCheckAt,
    overallStatus: coreHealthy
      ? 'HEALTHY'
      : firestoreStatus === 'ERROR' || authStatus === 'ERROR'
      ? 'ERROR'
      : 'WARNING',
    uptimeSeconds: Math.round(process.uptime()),
    services: [
      {
        key: 'website_api',
        name: 'Website & Express API',
        status: apiStatus,
        latencyMs: apiLatencyMs,
        detail: apiDetail,
        maskedLink: apiMaskedLink,
        customConfigured: Boolean(runtimeServiceIntegrations.website_api.customProbeUrl),
      },
      {
        key: 'firebase_auth',
        name: 'Firebase Authentication',
        status: authStatus,
        latencyMs: authLatencyMs,
        detail: authDetail,
        maskedLink: authMaskedLink,
        customConfigured: Boolean(runtimeServiceIntegrations.firebase_auth.customAuthDomainUrl),
      },
      {
        key: 'firestore',
        name: 'Cloud Firestore',
        status: firestoreStatus,
        latencyMs: firestoreLatencyMs,
        detail: firestoreDetail,
        maskedLink: firestoreMaskedLink,
        customConfigured: Boolean(runtimeServiceIntegrations.firestore.customDatabaseId),
      },
      {
        key: 'firebase_storage',
        name: 'Firebase Storage',
        status: storageStatus,
        latencyMs: storageLatencyMs,
        detail: storageDetail,
        maskedLink: storageMaskedLink,
        customConfigured: Boolean(runtimeServiceIntegrations.firebase_storage.customBucket),
      },
      {
        key: 'cloud_functions',
        name: 'Cloud Functions',
        status: functionsStatus,
        latencyMs: functionsLatencyMs,
        detail: functionsDetail,
        maskedLink: functionsMaskedLink,
        customConfigured: Boolean(runtimeServiceIntegrations.cloud_functions.customBaseUrl),
      },
      {
        key: 'background_sync',
        name: 'Offline-First Background Sync',
        status: syncStatus,
        latencyMs: syncLatencyMs,
        detail: syncDetail,
        maskedLink: syncMaskedLink,
        customConfigured: Boolean(runtimeServiceIntegrations.background_sync.customSyncUrl),
      },
      {
        key: 'redis_cache',
        name: 'Redis Server Cache',
        status: redisReport.status,
        latencyMs: redisReport.pingLatencyMs,
        detail: redisReport.configured
          ? redisReport.lastError || `Configured at ${redisReport.hostLabel}`
          : 'Not configured — click to paste REDIS_URL',
        maskedLink: redisReport.maskedUrl,
        customConfigured: redisReport.connectionSource === 'runtime_link',
      },
    ],
  };
}

async function inspectCdnAndSsl(req: Request) {
  const domain =
    runtimeServiceIntegrations.cdn_cloudflare.customDomain ||
    String(process.env.CLOUDFLARE_ZONE_DOMAIN || 'gaulecalculator.com').trim();
  const targetUrl =
    runtimeServiceIntegrations.cdn_cloudflare.customUrl || `https://${domain}/`;

  if (runtimeServiceIntegrations.cdn_cloudflare.disabled) {
    return {
      domain,
      maskedLink: null,
      customConfigured: false,
      integrationStatus: 'DISABLED' as TruthfulStatus,
      detail: 'Disconnected by Admin — click to paste CDN domain/URL and reconnect',
      edgeHeadersDetected: {
        cfRayPresent: false,
        cfCacheStatus: 'none',
        cfConnectingIpPresent: false,
        forwardedProto: req.header('x-forwarded-proto') || req.protocol,
      },
      dns: {
        status: 'DISABLED' as TruthfulStatus,
        aRecords: [] as string[],
        nameservers: [] as string[],
        cloudflareNameserversDetected: false,
      },
      ssl: {
        status: 'DISABLED' as TruthfulStatus,
        issuer: null,
        protocol: null,
        validTo: null,
        daysRemaining: null,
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

  // Also probe target domain directly to inspect edge Cloudflare headers
  const remoteProbe = await probeHttpEndpoint(targetUrl, 3500);
  const remoteCfRay = Boolean(
    remoteProbe.cfRay ||
      (remoteProbe.serverHeader && remoteProbe.serverHeader.toLowerCase().includes('cloudflare'))
  );

  const edgeConnected = Boolean(cfRay || cfConnectingIp || remoteCfRay);
  const integrationStatus: TruthfulStatus = edgeConnected
    ? 'CONNECTED'
    : isCloudflareDns
    ? 'WARNING'
    : 'NOT CONNECTED';

  const detail = edgeConnected
    ? `Cloudflare edge verified for ${domain}${remoteProbe.statusCode ? ` (HTTP ${remoteProbe.statusCode})` : ''}`
    : isCloudflareDns
    ? `Cloudflare DNS detected for ${domain}, awaiting Orange Cloud proxy headers`
    : dnsARecords.length > 0
    ? `DNS resolves for ${domain}, but Cloudflare proxy headers not detected`
    : `No Cloudflare DNS or edge response detected for ${domain}`;

  return {
    domain,
    maskedLink: runtimeServiceIntegrations.cdn_cloudflare.maskedUrl || targetUrl,
    customConfigured: Boolean(runtimeServiceIntegrations.cdn_cloudflare.customDomain),
    integrationStatus,
    detail,
    latencyMs: remoteProbe.latencyMs,
    edgeHeadersDetected: {
      cfRayPresent: Boolean(cfRay || remoteProbe.cfRay),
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

export async function inspectPackages(runLiveNpmCheck = false) {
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

export function inspectDatabaseIndexes() {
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
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const [health, cdn, redis, firebaseStorageSummary] = await Promise.all([
    runRealHealthCheck(),
    inspectCdnAndSsl(req),
    optionalRedisCache.getStatusReport(false),
    measureServerFirebaseStorageSummary({ forceRefresh }),
  ]);
  const indexes = inspectDatabaseIndexes();
  const openErrors = errorReports.filter((e) => e.status !== 'resolved').length;
  const resolvedErrors = errorReports.filter((e) => e.status === 'resolved').length;
  const criticalErrors = errorReports.filter(
    (e) => e.status !== 'resolved' && e.severity === 'critical'
  ).length;
  const secLogs = getServerSecurityLogs();
  const unauthorizedAttempts = secLogs.filter((l) => l.eventType === 'UNAUTHORIZED_ACCESS').length;

  const durations = apiLatencySamples.map((s) => s.durationMs).sort((a, b) => a - b);
  const avgApiMs =
    durations.length > 0
      ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 100) / 100
      : null;
  const p95Ms =
    durations.length > 0
      ? Math.round(durations[Math.min(durations.length - 1, Math.floor(0.95 * durations.length))] * 100) / 100
      : null;
  const mem = process.memoryUsage();
  const latestClient = clientPerfSnapshots[0] || null;
  const totalReads = clientPerfSnapshots.reduce((s, c) => s + c.firestoreReadsSession, 0);
  const totalWrites = clientPerfSnapshots.reduce((s, c) => s + c.firestoreWritesSession, 0);

  const recentActivities = [
    ...serviceConnectionEvents.slice(0, 6),
    ...secLogs.slice(0, 8).map((l) => ({
      id: `sec_${l.id}`,
      type: l.eventType === 'UNAUTHORIZED_ACCESS' ? 'warning' : 'success',
      title: l.summary || l.eventType,
      timestamp: l.timestamp,
      source: 'security',
    })),
    ...cachedServerFlags.auditHistory.slice(0, 6).map((a) => ({
      id: `ff_${a.id}`,
      type: 'info',
      title: a.summary,
      timestamp: a.changedAt,
      source: 'feature_flags',
    })),
  ]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 10);

  res.json({
    success: true,
    checkedAt: Date.now(),
    rolePolicy: {
      singleRoleOnly: true,
      allowedRole: 'ADMIN',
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
    cdnSummary: {
      key: 'cdn_cloudflare',
      name: 'CDN (Cloudflare)',
      status: cdn.integrationStatus,
      detail: cdn.detail,
      latencyMs: (cdn as any).latencyMs ?? null,
      maskedLink: cdn.maskedLink,
      customConfigured: cdn.customConfigured,
    },
    healthSummary: {
      overallStatus: health.overallStatus,
      checkedAt: health.checkedAt,
      services: health.services,
    },
    errorSummary: {
      totalUnique: errorReports.length,
      open: openErrors,
      resolved: resolvedErrors,
      critical: criticalErrors,
      latestOpenError: errorReports.find((e) => e.status !== 'resolved') || null,
    },
    httpStatusCounts: { ...httpStatusCounts },
    performanceSummary: {
      uptimeSeconds: Math.round(process.uptime()),
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      heapTotalMb: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
      totalRequests: totalApiRequestsObserved,
      total5xx: totalApiErrorsObserved,
      avgMs: avgApiMs,
      p95Ms,
      firebaseReads: totalReads,
      firebaseWrites: totalWrites,
      latestStoragePercent: latestClient?.storageUsagePercent ?? null,
      recentLatencySeries: apiLatencySamples.slice(-16),
    },
    firebaseStorageSummary,
    recentActivities,
  });
});

systemManagementAdminRouter.get('/firebase-storage', async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const summary = await measureServerFirebaseStorageSummary({ forceRefresh });
  return res.json({
    success: true,
    firebaseStorageSummary: summary,
  });
});

systemManagementAdminRouter.post('/firebase-storage/refresh', async (_req: Request, res: Response) => {
  invalidateServerFirebaseStorageCache();
  const summary = await measureServerFirebaseStorageSummary({ forceRefresh: true });
  return res.json({
    success: true,
    firebaseStorageSummary: summary,
  });
});

systemManagementAdminRouter.post('/firebase-storage/invalidate', (_req: Request, res: Response) => {
  invalidateServerFirebaseStorageCache();
  return res.json({
    success: true,
    invalidatedAt: Date.now(),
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
  const toolFilter = String(req.query.tool || 'all').toLowerCase();
  const searchQuery = String(req.query.q || '').trim().toLowerCase();

  const enrichedReports = errorReports.map((item) => {
    const diagnostic =
      item.diagnostic ||
      analyzeSystemError({
        category: item.category,
        appCategory: item.appCategory,
        severity: item.severity,
        code: item.code,
        message: item.message,
        source: item.source,
        platform: item.platform,
        endpointPath: item.endpointPath,
        method: item.method,
        httpStatus: item.httpStatus,
        moduleHint: item.moduleHint,
        toolHint: item.toolHint,
        stackSnippet: item.stackSnippet,
      });
    return { ...item, diagnostic };
  });

  const filtered = enrichedReports.filter((item) => {
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (toolFilter !== 'all' && item.diagnostic.toolId.toLowerCase() !== toolFilter) return false;
    if (searchQuery) {
      const haystack = [
        item.code,
        item.message,
        item.source,
        item.endpointPath,
        item.diagnostic.affectedTool,
        item.diagnostic.codeLocation,
        item.diagnostic.plainProblem,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchQuery)) return false;
    }
    return true;
  });

  const byCategory: Record<string, number> = {};
  const byToolMap = new Map<
    string,
    { toolId: string; toolName: string; totalHits: number; openCount: number; criticalCount: number }
  >();

  for (const r of enrichedReports) {
    byCategory[r.category] = (byCategory[r.category] || 0) + r.frequency;
    const tid = r.diagnostic.toolId;
    const prev = byToolMap.get(tid) || {
      toolId: tid,
      toolName: r.diagnostic.affectedTool,
      totalHits: 0,
      openCount: 0,
      criticalCount: 0,
    };
    prev.totalHits += r.frequency;
    if (r.status !== 'resolved') prev.openCount += 1;
    if (r.status !== 'resolved' && (r.severity === 'critical' || r.severity === 'high')) {
      prev.criticalCount += 1;
    }
    byToolMap.set(tid, prev);
  }

  const byTool = Array.from(byToolMap.values()).sort((a, b) => {
    if (b.openCount !== a.openCount) return b.openCount - a.openCount;
    return b.totalHits - a.totalHits;
  });

  res.json({
    success: true,
    totalUnique: enrichedReports.length,
    openCount: enrichedReports.filter((e) => e.status !== 'resolved').length,
    criticalOpenCount: enrichedReports.filter((e) => e.status !== 'resolved' && e.severity === 'critical')
      .length,
    byCategory,
    byTool,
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
    status === 'resolved' ? String((req as any).superAdmin?.email || 'ADMIN') : null;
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
      policyEnforced: 'ADMIN_OWNER_ONLY',
      secondaryRolesAllowed: false,
      disallowedRoles: ['Super Admin', 'Manager', 'Moderator', 'Staff'],
      authorizedEmail: fb.superAdminEmail,
      requiredCustomClaim: { role: 'admin' },
      verifiedVia: 'Firebase Auth RS256 ID Token + Custom Claims',
      currentSession: {
        uid: currentActor.uid || null,
        email: currentActor.email || fb.superAdminEmail,
        role: 'admin',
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

// ---------------------------------------------------------------------------
// 10. SERVICE CONNECT / DISCONNECT & LINK PASTE VERIFICATION
// ---------------------------------------------------------------------------
const VALID_SERVICE_KEYS = new Set<ServiceConnectionKey>([
  'website_api',
  'firebase_auth',
  'firestore',
  'firebase_storage',
  'cloud_functions',
  'background_sync',
  'redis_cache',
  'cdn_cloudflare',
]);

function isValidServiceKey(raw: string): raw is ServiceConnectionKey {
  return VALID_SERVICE_KEYS.has(raw as ServiceConnectionKey);
}

systemManagementAdminRouter.get('/services/connections', async (req: Request, res: Response) => {
  const [health, cdn, redis] = await Promise.all([
    runRealHealthCheck(),
    inspectCdnAndSsl(req),
    optionalRedisCache.getStatusReport(false),
  ]);

  const services = [
    ...health.services.map((s) => ({
      ...s,
      setup: getServiceSetupMetadata(s.key as ServiceConnectionKey),
    })),
    {
      key: 'cdn_cloudflare',
      name: 'CDN (Cloudflare)',
      status: cdn.integrationStatus,
      latencyMs: (cdn as any).latencyMs ?? null,
      detail: cdn.detail,
      maskedLink: cdn.maskedLink,
      customConfigured: cdn.customConfigured,
      setup: getServiceSetupMetadata('cdn_cloudflare'),
    },
  ];

  res.json({
    success: true,
    services,
    redis,
    cdn,
    health,
  });
});

systemManagementAdminRouter.post('/services/:key/connect', async (req: Request, res: Response) => {
  const rawKey = String(req.params.key || '').trim();
  if (!isValidServiceKey(rawKey)) {
    return res.status(400).json({ success: false, error: `Unknown service key: ${rawKey}` });
  }
  const linkUrl = typeof req.body?.linkUrl === 'string' ? req.body.linkUrl.trim() : '';

  if (rawKey === 'redis_cache') {
    const parsed = parseRedisConnectionUrl(linkUrl);
    if (!parsed.ok || !parsed.normalizedUrl) {
      return res.status(400).json({ success: false, error: parsed.error || 'Invalid Redis URL' });
    }
    const probe = await optionalRedisCache.connectWithUrl(parsed.normalizedUrl);
    if (probe.connected) {
      recordServiceConnectionEvent('success', `Redis Cache connected (${probe.hostLabel})`);
    } else {
      recordServiceConnectionEvent('warning', `Redis connect attempt failed: ${probe.error || 'error'}`);
    }
    const [health, redis] = await Promise.all([
      runRealHealthCheck(),
      optionalRedisCache.getStatusReport(false),
    ]);
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected: probe.connected,
      status: probe.status,
      detail: probe.connected
        ? `Connected to ${probe.hostLabel} (${probe.latencyMs ?? 0} ms PING)`
        : probe.error || 'Redis connection failed',
      maskedLink: probe.maskedUrl,
      error: probe.error,
      health,
      redis,
    });
  }

  if (rawKey === 'cdn_cloudflare') {
    const parsed = parseCloudflareCdnInput(linkUrl || 'https://gaulecalculator.com');
    if (!parsed.ok || !parsed.domain || !parsed.normalizedUrl) {
      return res.status(400).json({ success: false, error: parsed.error || 'Invalid CDN URL' });
    }
    const prev = { ...runtimeServiceIntegrations.cdn_cloudflare };
    runtimeServiceIntegrations.cdn_cloudflare = {
      disabled: false,
      customDomain: parsed.domain,
      customUrl: parsed.normalizedUrl,
      maskedUrl: parsed.normalizedUrl,
    };
    const cdn = await inspectCdnAndSsl(req);
    const connected = cdn.integrationStatus === 'CONNECTED';
    if (cdn.dns.status === 'WARNING' && cdn.dns.aRecords.length === 0 && cdn.ssl.status !== 'HEALTHY') {
      runtimeServiceIntegrations.cdn_cloudflare = prev;
    }
    recordServiceConnectionEvent(
      connected ? 'success' : 'info',
      `CDN check for ${parsed.domain}: ${cdn.integrationStatus}`
    );
    const health = await runRealHealthCheck();
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected,
      status: cdn.integrationStatus,
      detail: cdn.detail,
      maskedLink: cdn.maskedLink,
      error: connected ? null : cdn.detail,
      cdn,
      health,
    });
  }

  if (rawKey === 'firebase_storage') {
    const fb = getFirebaseRuntimeInfo();
    const targetInput = linkUrl || (fb.storageBucket ? `gs://${fb.storageBucket}` : '');
    const parsed = parseStorageBucketFromLink(targetInput);
    if (!parsed.ok || !parsed.bucket) {
      return res.status(400).json({ success: false, error: parsed.error || 'Invalid Storage link' });
    }
    const prev = { ...runtimeServiceIntegrations.firebase_storage };
    runtimeServiceIntegrations.firebase_storage = {
      disabled: false,
      customBucket: parsed.bucket,
      maskedUrl: parsed.maskedLink || `gs://${parsed.bucket}`,
    };
    const health = await runRealHealthCheck();
    const svc = health.services.find((s) => s.key === 'firebase_storage')!;
    const connected = svc.status === 'CONNECTED' || svc.status === 'HEALTHY';
    if (!connected && linkUrl && prev.customBucket !== parsed.bucket) {
      // Keep error truthful; revert custom bucket override if 404/error and admin pasted non-working bucket
      runtimeServiceIntegrations.firebase_storage = prev;
    }
    recordServiceConnectionEvent(
      connected ? 'success' : 'warning',
      `Firebase Storage check (${parsed.bucket}): ${svc.status}`
    );
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected,
      status: svc.status,
      detail: svc.detail,
      maskedLink: svc.maskedLink,
      error: connected ? null : svc.detail,
      health,
    });
  }

  if (rawKey === 'cloud_functions') {
    const parsed = parseHttpsProbeUrl(linkUrl, 'Cloud Functions');
    if (!parsed.ok || !parsed.normalizedUrl) {
      return res.status(400).json({ success: false, error: parsed.error || 'Invalid Cloud Functions URL' });
    }
    const prev = { ...runtimeServiceIntegrations.cloud_functions };
    runtimeServiceIntegrations.cloud_functions = {
      disabled: false,
      customBaseUrl: parsed.normalizedUrl,
      maskedUrl: parsed.maskedUrl || maskConnectionUrl(parsed.normalizedUrl),
    };
    const health = await runRealHealthCheck();
    const svc = health.services.find((s) => s.key === 'cloud_functions')!;
    const connected = svc.status === 'CONNECTED' || svc.status === 'HEALTHY';
    if (!connected) {
      runtimeServiceIntegrations.cloud_functions = prev;
    }
    recordServiceConnectionEvent(
      connected ? 'success' : 'warning',
      `Cloud Functions check: ${svc.status}`
    );
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected,
      status: svc.status,
      detail: svc.detail,
      maskedLink: connected ? svc.maskedLink : prev.maskedUrl,
      error: connected ? null : svc.detail,
      health: connected ? health : await runRealHealthCheck(),
    });
  }

  if (rawKey === 'firestore') {
    if (linkUrl) {
      const parsed = parseFirestoreConnectionInput(linkUrl);
      if (!parsed.ok || !parsed.databaseId) {
        return res.status(400).json({ success: false, error: parsed.error || 'Invalid Firestore link' });
      }
      runtimeServiceIntegrations.firestore = {
        disabled: false,
        customProjectId: parsed.projectId || null,
        customDatabaseId: parsed.databaseId,
        maskedUrl: parsed.maskedLink || parsed.databaseId,
      };
    } else {
      runtimeServiceIntegrations.firestore.disabled = false;
    }
    const health = await runRealHealthCheck();
    const svc = health.services.find((s) => s.key === 'firestore')!;
    const connected = svc.status === 'CONNECTED' || svc.status === 'HEALTHY';
    recordServiceConnectionEvent(
      connected ? 'success' : 'warning',
      `Cloud Firestore status: ${svc.status}`
    );
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected,
      status: svc.status,
      detail: svc.detail,
      maskedLink: svc.maskedLink,
      error: connected ? null : svc.detail,
      health,
    });
  }

  if (rawKey === 'firebase_auth') {
    if (linkUrl) {
      const parsed = parseHttpsProbeUrl(linkUrl, 'Firebase Auth Domain');
      if (!parsed.ok || !parsed.normalizedUrl) {
        return res.status(400).json({ success: false, error: parsed.error || 'Invalid Auth domain URL' });
      }
      runtimeServiceIntegrations.firebase_auth = {
        disabled: false,
        customAuthDomainUrl: parsed.normalizedUrl,
        maskedUrl: parsed.maskedUrl || maskConnectionUrl(parsed.normalizedUrl),
      };
    } else {
      runtimeServiceIntegrations.firebase_auth.disabled = false;
    }
    const health = await runRealHealthCheck();
    const svc = health.services.find((s) => s.key === 'firebase_auth')!;
    const connected = svc.status === 'CONNECTED' || svc.status === 'HEALTHY';
    recordServiceConnectionEvent(
      connected ? 'success' : 'warning',
      `Firebase Auth status: ${svc.status}`
    );
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected,
      status: svc.status,
      detail: svc.detail,
      maskedLink: svc.maskedLink,
      error: connected ? null : svc.detail,
      health,
    });
  }

  if (rawKey === 'website_api') {
    if (linkUrl) {
      const parsed = parseHttpsProbeUrl(linkUrl, 'Website API Health');
      if (!parsed.ok || !parsed.normalizedUrl) {
        return res.status(400).json({ success: false, error: parsed.error || 'Invalid Website API URL' });
      }
      runtimeServiceIntegrations.website_api = {
        disabled: false,
        customProbeUrl: parsed.normalizedUrl,
        maskedUrl: parsed.maskedUrl || maskConnectionUrl(parsed.normalizedUrl),
      };
    } else {
      runtimeServiceIntegrations.website_api = {
        disabled: false,
        customProbeUrl: null,
        maskedUrl: null,
      };
    }
    const health = await runRealHealthCheck();
    const svc = health.services.find((s) => s.key === 'website_api')!;
    const connected = svc.status === 'CONNECTED' || svc.status === 'HEALTHY';
    recordServiceConnectionEvent(
      connected ? 'success' : 'warning',
      `Website & Express API status: ${svc.status}`
    );
    return res.json({
      success: true,
      serviceKey: rawKey,
      connected,
      status: svc.status,
      detail: svc.detail,
      maskedLink: svc.maskedLink,
      error: connected ? null : svc.detail,
      health,
    });
  }

  // background_sync
  if (linkUrl) {
    const parsed = parseHttpsProbeUrl(linkUrl, 'Background Sync');
    if (!parsed.ok || !parsed.normalizedUrl) {
      return res.status(400).json({ success: false, error: parsed.error || 'Invalid Sync URL' });
    }
    runtimeServiceIntegrations.background_sync = {
      disabled: false,
      customSyncUrl: parsed.normalizedUrl,
      maskedUrl: parsed.maskedUrl || maskConnectionUrl(parsed.normalizedUrl),
    };
  } else {
    runtimeServiceIntegrations.background_sync = {
      disabled: false,
      customSyncUrl: null,
      maskedUrl: null,
    };
  }
  const health = await runRealHealthCheck();
  const svc = health.services.find((s) => s.key === 'background_sync')!;
  const connected = svc.status === 'CONNECTED' || svc.status === 'HEALTHY';
  recordServiceConnectionEvent(
    connected ? 'success' : 'info',
    `Background Sync status: ${svc.status}`
  );
  return res.json({
    success: true,
    serviceKey: rawKey,
    connected,
    status: svc.status,
    detail: svc.detail,
    maskedLink: svc.maskedLink,
    error: connected || svc.status === 'PENDING' ? null : svc.detail,
    health,
  });
});

systemManagementAdminRouter.post('/services/:key/disconnect', async (req: Request, res: Response) => {
  const rawKey = String(req.params.key || '').trim();
  if (!isValidServiceKey(rawKey)) {
    return res.status(400).json({ success: false, error: `Unknown service key: ${rawKey}` });
  }

  if (rawKey === 'redis_cache') {
    optionalRedisCache.disconnect();
  } else if (rawKey === 'cdn_cloudflare') {
    runtimeServiceIntegrations.cdn_cloudflare = {
      disabled: true,
      customDomain: null,
      customUrl: null,
      maskedUrl: null,
    };
  } else if (rawKey === 'cloud_functions') {
    runtimeServiceIntegrations.cloud_functions = {
      disabled: true,
      customBaseUrl: null,
      maskedUrl: null,
    };
  } else if (rawKey === 'firebase_storage') {
    runtimeServiceIntegrations.firebase_storage = {
      disabled: true,
      customBucket: null,
      maskedUrl: null,
    };
  } else if (rawKey === 'firestore') {
    runtimeServiceIntegrations.firestore = {
      disabled: true,
      customProjectId: null,
      customDatabaseId: null,
      maskedUrl: null,
    };
  } else if (rawKey === 'firebase_auth') {
    runtimeServiceIntegrations.firebase_auth = {
      disabled: true,
      customAuthDomainUrl: null,
      maskedUrl: null,
    };
  } else if (rawKey === 'website_api') {
    runtimeServiceIntegrations.website_api = {
      disabled: true,
      customProbeUrl: null,
      maskedUrl: null,
    };
  } else if (rawKey === 'background_sync') {
    runtimeServiceIntegrations.background_sync = {
      disabled: true,
      customSyncUrl: null,
      maskedUrl: null,
    };
  }

  const meta = getServiceSetupMetadata(rawKey);
  recordServiceConnectionEvent('warning', `${meta.title} disconnected by Admin`);

  const [health, cdn, redis] = await Promise.all([
    runRealHealthCheck(),
    inspectCdnAndSsl(req),
    optionalRedisCache.getStatusReport(false),
  ]);

  const status =
    rawKey === 'cdn_cloudflare'
      ? cdn.integrationStatus
      : rawKey === 'redis_cache'
      ? redis.status
      : health.services.find((s) => s.key === rawKey)?.status || 'DISABLED';

  return res.json({
    success: true,
    disconnected: true,
    serviceKey: rawKey,
    status,
    health,
    cdn,
    redis,
  });
});

