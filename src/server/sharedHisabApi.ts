/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — TRUSTED BACKEND API FOR READ-ONLY HISAB SHARING
 *
 * Security Guarantees (Server-Enforced — Never Trust Client UID or Permissions):
 * - Every protected route cryptographically verifies the caller's Firebase Auth
 *   ID Token (RS256 JWT) against Google's official x509 certificates for the
 *   configured GAULE Firebase project (`gen-lang-client-0255150793`).
 * - Strictly rejects unauthenticated, forged, expired, wrong-project, and
 *   anonymous guest tokens (HTTP 401).
 * - Owner UID is derived solely from the verified JWT `sub` claim — client-supplied
 *   `ownerUid` and permission flags are completely ignored.
 * - Strict Read-Only enforcement: viewers can ONLY call exact-ID lookup on active,
 *   non-expired shares; any viewer write/update/delete/log-read returns HTTP 403.
 * - Non-enumerable: no public or viewer list endpoint exists; `/mine` returns only
 *   records owned by the verified caller UID.
 * - Terminal revocation: once revoked, a Share ID stops working immediately for
 *   new & previously authorized viewers and can never be re-enabled.
 */

import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  SharedHisabAccessLog,
  SharedHisabDocument,
  SharedHisabModuleType,
  SharedHisabStatus,
} from '../types/sharedHisab';
import {
  buildSanitizedSharedDocument,
  evaluateEffectiveShareStatus,
  isValidShareIdFormat,
  normalizeShareIdInput,
} from '../utils/sharedHisabEngine';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const ALLOWED_MODULES = new Set<SharedHisabModuleType>([
  'milk_hisab',
  'dairy_hisab',
  'customer_hisab',
  'shop_hisab',
  'byaj_hisab',
  'other_hisab',
]);

export interface VerifiedFirebaseActor {
  uid: string;
  email?: string;
  name?: string;
  signInProvider?: string;
}

export interface SharedHisabStoreData {
  records: Record<string, SharedHisabDocument>;
  logs: Record<string, SharedHisabAccessLog[]>;
}

export interface SharedHisabRouterOptions {
  projectId?: string;
  storeFilePath?: string;
  /** Optional custom JWT verifier for unit tests (uses real Google x509 RS256 verification by default). */
  verifyTokenFn?: (idToken: string) => Promise<VerifiedFirebaseActor | null>;
  /** Optional custom clock for deterministic expiry testing. */
  nowFn?: () => number;
}

// ---------------------------------------------------------------------------
// FIREBASE ID TOKEN RS256 VERIFICATION (GOOGLE OFFICIAL x509 CERTS)
// ---------------------------------------------------------------------------
let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

function readConfiguredProjectId(): string {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
        return parsed.projectId.trim();
      }
    }
  } catch {
    // Fallback below
  }
  return 'gen-lang-client-0255150793';
}

function decodeBase64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(GOOGLE_CERTS_URL, { signal: controller.signal });
    if (!resp.ok) {
      throw new Error(`Google certs fetch failed (${resp.status})`);
    }
    const cacheControl = resp.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(86400, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
    const certs = (await resp.json()) as Record<string, string>;
    cachedCerts = certs;
    cachedCertsExpiresAt = Date.now() + maxAgeSec * 1000;
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyFirebaseIdTokenWithCerts(
  idToken: string,
  expectedProjectId: string,
  getCerts: (forceRefresh?: boolean) => Promise<Record<string, string>> = fetchGooglePublicCerts,
  nowMs: number = Date.now()
): Promise<VerifiedFirebaseActor | null> {
  if (!idToken || typeof idToken !== 'string') return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  let header: Record<string, any>;
  let payload: Record<string, any>;
  try {
    header = JSON.parse(decodeBase64UrlToBuffer(headerB64).toString('utf8'));
    payload = JSON.parse(decodeBase64UrlToBuffer(payloadB64).toString('utf8'));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const nowSec = Math.floor(nowMs / 1000);
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;

  if (payload.aud !== expectedProjectId) return null;
  if (payload.iss !== expectedIssuer) return null;
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

  const signInProvider =
    typeof payload.firebase?.sign_in_provider === 'string'
      ? payload.firebase.sign_in_provider
      : undefined;

  // Reject unauthenticated anonymous guest sessions so strict account isolation holds
  if (signInProvider === 'anonymous') {
    return null;
  }

  let certs = await getCerts(false);
  let pemCert = certs[header.kid];
  if (!pemCert) {
    certs = await getCerts(true);
    pemCert = certs[header.kid];
  }
  if (!pemCert) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = decodeBase64UrlToBuffer(sigB64);

  let isValid = false;
  try {
    isValid = verifier.verify(pemCert, signature);
  } catch {
    isValid = false;
  }
  if (!isValid) return null;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    signInProvider,
  };
}

// ---------------------------------------------------------------------------
// ATOMIC FILE-BACKED STORE (FIXED SERVER PATH — NO USER PATH INPUT)
// ---------------------------------------------------------------------------
class FileBackedSharedHisabStore {
  private readonly filePath: string;
  private state: SharedHisabStoreData = { records: {}, logs: {} };
  private writeChain: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          this.state = {
            records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
            logs: parsed.logs && typeof parsed.logs === 'object' ? parsed.logs : {},
          };
        }
      }
    } catch {
      this.state = { records: {}, logs: {} };
    }
  }

  private async persist(): Promise<void> {
    const dir = path.dirname(this.filePath);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const serialized = JSON.stringify(this.state);

    this.writeChain = this.writeChain
      .then(async () => {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
        await fs.promises.rename(tmpPath, this.filePath);
      })
      .catch(() => {
        // Keep in-memory state intact even if filesystem write transiently fails
      });

    await this.writeChain;
  }

  getRecord(shareId: string): SharedHisabDocument | null {
    return this.state.records[shareId] || null;
  }

  listByOwner(ownerUid: string): SharedHisabDocument[] {
    return Object.values(this.state.records)
      .filter((r) => r.ownerUid === ownerUid)
      .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))
      .slice(0, 100);
  }

  async putRecord(doc: SharedHisabDocument): Promise<void> {
    this.state.records[doc.shareId] = doc;
    await this.persist();
  }

  async deleteRecord(shareId: string): Promise<void> {
    delete this.state.records[shareId];
    delete this.state.logs[shareId];
    await this.persist();
  }

  async appendLog(log: SharedHisabAccessLog): Promise<void> {
    const list = this.state.logs[log.shareId] || [];
    this.state.logs[log.shareId] = [log, ...list].slice(0, 50);
    await this.persist();
  }

  getLogs(shareId: string): SharedHisabAccessLog[] {
    return (this.state.logs[shareId] || []).slice(0, 30);
  }
}

// ---------------------------------------------------------------------------
// ROUTER FACTORY
// ---------------------------------------------------------------------------
interface AuthenticatedRequest extends Request {
  verifiedActor?: VerifiedFirebaseActor;
}

export function createSharedHisabRouter(options: SharedHisabRouterOptions = {}): Router {
  const router = Router();
  const projectId = options.projectId || readConfiguredProjectId();
  const storePath =
    options.storeFilePath || path.resolve(process.cwd(), 'data', 'shared_hisab_store.json');
  const store = new FileBackedSharedHisabStore(storePath);
  const getNow = options.nowFn || (() => Date.now());
  const verifyToken =
    options.verifyTokenFn ||
    ((token: string) => verifyFirebaseIdTokenWithCerts(token, projectId, fetchGooglePublicCerts, getNow()));

  // Sliding-window rate limiter per IP + route class
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  const enforceRateLimit = (bucketName: string, maxPerMin: number) => {
    return (req: Request, res: Response, next: NextFunction) => {
      const ip = req.ip || req.socket.remoteAddress || '127.0.0.1';
      const key = `${bucketName}:${ip}`;
      const now = getNow();
      let bucket = rateBuckets.get(key);
      if (!bucket || now > bucket.resetAt) {
        bucket = { count: 1, resetAt: now + 60_000 };
        rateBuckets.set(key, bucket);
      } else {
        bucket.count += 1;
      }
      if (bucket.count > maxPerMin) {
        res.status(429).json({
          ok: false,
          code: 'rate_limited',
          message: 'Too many requests. Please wait a minute and try again.',
        });
        return;
      }
      next();
    };
  };

  // Prevent browser/proxy caching of authenticated shared hisab responses
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    next();
  });

  // Unauthenticated lightweight readiness check (leaks zero user data)
  router.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'shared_hisab_backend', projectId });
  });

  // Mandatory Firebase Auth JWT verification middleware for ALL other routes
  const requireFirebaseAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    const authHeader = String(req.headers.authorization || '');
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1]) {
      res.status(401).json({
        ok: false,
        code: 'auth_required',
        message: 'Sign in with your Google Account to access Shared Hisab.',
      });
      return;
    }

    try {
      const actor = await verifyToken(match[1].trim());
      if (!actor || !actor.uid) {
        res.status(401).json({
          ok: false,
          code: 'auth_required',
          message: 'Your sign-in session is invalid or expired. Please sign in again.',
        });
        return;
      }
      req.verifiedActor = actor;
      next();
    } catch {
      res.status(401).json({
        ok: false,
        code: 'auth_required',
        message: 'Your sign-in session could not be verified. Please sign in again.',
      });
    }
  };

  /**
   * GET /api/v1/shared-hisab/mine
   * Owner-only list of records shared by the verified authenticated user.
   * Strictly isolated by verified JWT `sub`.
   */
  router.get(
    '/mine',
    enforceRateLimit('mine', 60),
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.verifiedActor!;
      const records = store.listByOwner(actor.uid);
      res.json({ ok: true, records });
    }
  );

  /**
   * GET /api/v1/shared-hisab/lookup/:shareId
   * Exact-ID lookup for Viewer (Read-Only) or Owner.
   * Never enumerates; strictly enforces status === 'active' and expiresAt on server.
   */
  router.get(
    '/lookup/:shareId',
    enforceRateLimit('lookup', 30),
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.verifiedActor!;
      const shareId = normalizeShareIdInput(String(req.params.shareId || ''));
      if (!isValidShareIdFormat(shareId)) {
        res.status(400).json({
          ok: false,
          code: 'invalid_id',
          message: 'Invalid Share ID format. Example: MLK-58A5-K9X2-7P4M',
        });
        return;
      }

      const record = store.getRecord(shareId);
      if (!record) {
        res.status(404).json({
          ok: false,
          code: 'access_denied',
          message: 'Access Denied. Share ID not found, revoked, or expired.',
        });
        return;
      }

      const isOwner = record.ownerUid === actor.uid;
      const now = getNow();
      const effectiveStatus = evaluateEffectiveShareStatus(record, now);

      if (!isOwner) {
        if (effectiveStatus === 'revoked') {
          res.status(403).json({
            ok: false,
            code: 'revoked',
            message: 'This Share ID has been revoked by the owner.',
          });
          return;
        }
        if (effectiveStatus === 'expired') {
          res.status(403).json({
            ok: false,
            code: 'expired',
            message: 'This Share ID has expired and is no longer accessible.',
          });
          return;
        }
        if (effectiveStatus === 'disabled') {
          res.status(403).json({
            ok: false,
            code: 'access_denied',
            message: 'Sharing is currently disabled by the owner.',
          });
          return;
        }

        // Server-side immutable access log (only for non-owner authorized views)
        const viewerLabel = String(
          req.header('x-gaule-viewer-label') || actor.name || actor.email || 'GAULE Viewer'
        )
          .trim()
          .slice(0, 80);

        await store.appendLog({
          id: `view_${now}_${crypto.randomBytes(4).toString('hex')}`,
          shareId: record.shareId,
          ownerUid: record.ownerUid,
          viewerUid: actor.uid,
          viewerLabel: viewerLabel || 'GAULE Viewer',
          accessedAtMs: now,
        });
      }

      // Return strictly read-only authorized record snapshot
      res.json({
        ok: true,
        isOwnerViewing: isOwner,
        record: {
          ...record,
          readOnly: true,
        },
      });
    }
  );

  /**
   * POST /api/v1/shared-hisab
   * Owner creates a new shared read-only record.
   * Server enforces `ownerUid = verifiedActor.uid`, `status = 'active'`, `readOnly = true`.
   */
  router.post(
    '/',
    enforceRateLimit('write', 40),
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.verifiedActor!;
      const body = req.body && typeof req.body === 'object' ? req.body : null;
      if (!body) {
        res.status(400).json({ ok: false, code: 'invalid_payload', message: 'Invalid JSON body.' });
        return;
      }

      const shareId = normalizeShareIdInput(String(body.shareId || ''));
      if (!isValidShareIdFormat(shareId)) {
        res.status(400).json({
          ok: false,
          code: 'invalid_id',
          message: 'Share ID must be cryptographically secure (e.g. MLK-58A5-K9X2-7P4M).',
        });
        return;
      }

      const moduleType = String(body.moduleType || 'other_hisab') as SharedHisabModuleType;
      if (!ALLOWED_MODULES.has(moduleType)) {
        res.status(400).json({ ok: false, code: 'invalid_module', message: 'Unsupported Hisab module.' });
        return;
      }

      const originalRecordId = String(body.originalRecordId || '').trim();
      if (!originalRecordId || originalRecordId.length > 160) {
        res.status(400).json({ ok: false, code: 'invalid_record_id', message: 'Missing originalRecordId.' });
        return;
      }

      const existing = store.getRecord(shareId);
      if (existing && existing.ownerUid !== actor.uid) {
        res.status(403).json({
          ok: false,
          code: 'permission_denied',
          message: 'Share ID already belongs to another account.',
        });
        return;
      }
      if (existing && existing.status === 'revoked') {
        res.status(403).json({
          ok: false,
          code: 'revoked',
          message: 'Revoked Share IDs cannot be overwritten. Generate a new Share ID.',
        });
        return;
      }

      const now = getNow();
      const expiresAtMs =
        typeof body.expiresAtMs === 'number' && Number.isFinite(body.expiresAtMs) && body.expiresAtMs > 0
          ? Math.floor(body.expiresAtMs)
          : null;

      const ownerName =
        String(body.ownerName || actor.name || actor.email?.split('@')[0] || 'GAULE User')
          .trim()
          .slice(0, 80) || 'GAULE User';

      const sanitized = buildSanitizedSharedDocument({
        shareId,
        ownerUid: actor.uid, // STRICT: Always server-verified JWT UID, never client body.ownerUid
        ownerName,
        draft: {
          originalRecordId,
          moduleType,
          currency: body.currency === 'INR' ? 'INR' : 'NPR',
          recordTitle: String(body.recordTitle || 'Shared Hisab'),
          customerName: typeof body.customerName === 'string' ? body.customerName : undefined,
          ownerShopName: typeof body.ownerShopName === 'string' ? body.ownerShopName : undefined,
          periodLabel: typeof body.periodLabel === 'string' ? body.periodLabel : undefined,
          summary: body.summary && typeof body.summary === 'object' ? body.summary : {
            totalAmount: 0,
            paidAmount: 0,
            balanceAmount: 0,
            entryCount: 0,
          },
          entries: Array.isArray(body.entries) ? body.entries : [],
          notes: typeof body.notes === 'string' ? body.notes : undefined,
        },
        expiresAtMs,
        nowMs: now,
        version: existing ? existing.version + 1 : 1,
        status: 'active',
      });

      const finalDoc: SharedHisabDocument = {
        ...sanitized,
        createdAtMs: existing ? existing.createdAtMs : now,
        updatedAtMs: now,
        lastSyncedAt: now,
        readOnly: true,
      };

      await store.putRecord(finalDoc);
      res.status(existing ? 200 : 201).json({ ok: true, record: finalDoc });
    }
  );

  /**
   * PATCH /api/v1/shared-hisab/:shareId
   * Owner-only mutation: update snapshot, toggle active/disabled, revoke (terminal), or change expiry.
   * Strictly rejects viewers (HTTP 403) and rejects any edits to already-revoked shares.
   */
  router.patch(
    '/:shareId',
    enforceRateLimit('write', 40),
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.verifiedActor!;
      const shareId = normalizeShareIdInput(String(req.params.shareId || ''));
      const existing = store.getRecord(shareId);

      if (!existing) {
        res.status(404).json({ ok: false, code: 'not_found', message: 'Shared record not found.' });
        return;
      }

      // STRICT OWNER CHECK — viewers can NEVER mutate a shared record
      if (existing.ownerUid !== actor.uid) {
        res.status(403).json({
          ok: false,
          code: 'permission_denied',
          message: 'Read-only access: only the original owner can modify or revoke this Share ID.',
        });
        return;
      }

      // Terminal revocation check
      if (existing.status === 'revoked') {
        res.status(403).json({
          ok: false,
          code: 'revoked',
          message: 'Revoked Share IDs are permanently locked and cannot be modified or re-enabled.',
        });
        return;
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const now = getNow();

      // Reject attempts to spoof immutable identity/security fields
      if (body.ownerUid && body.ownerUid !== actor.uid) {
        res.status(403).json({ ok: false, code: 'permission_denied', message: 'ownerUid is immutable.' });
        return;
      }
      if (body.readOnly === false) {
        res.status(403).json({ ok: false, code: 'permission_denied', message: 'readOnly must remain true.' });
        return;
      }

      let nextStatus: SharedHisabStatus = existing.status;
      if (typeof body.status === 'string') {
        if (body.status === 'active' || body.status === 'disabled' || body.status === 'revoked') {
          nextStatus = body.status;
        } else {
          res.status(400).json({ ok: false, code: 'invalid_status', message: 'Invalid share status.' });
          return;
        }
      }

      const nextExpiresAtMs =
        body.expiresAtMs !== undefined
          ? typeof body.expiresAtMs === 'number' && Number.isFinite(body.expiresAtMs) && body.expiresAtMs > 0
            ? Math.floor(body.expiresAtMs)
            : null
          : existing.expiresAtMs;

      let updatedDoc: SharedHisabDocument = {
        ...existing,
        status: nextStatus,
        expiresAtMs: nextExpiresAtMs,
        updatedAtMs: now,
        lastSyncedAt: now,
        readOnly: true,
      };

      // If snapshot fields are provided, sanitize them strictly while preserving immutable fields
      if (body.summary || body.entries || body.recordTitle) {
        const sanitized = buildSanitizedSharedDocument({
          shareId: existing.shareId,
          ownerUid: existing.ownerUid,
          ownerName:
            typeof body.ownerName === 'string' && body.ownerName.trim()
              ? body.ownerName.trim()
              : existing.ownerName,
          draft: {
            originalRecordId: existing.originalRecordId,
            moduleType: existing.moduleType,
            currency: body.currency === 'INR' ? 'INR' : body.currency === 'NPR' ? 'NPR' : existing.currency,
            recordTitle: typeof body.recordTitle === 'string' ? body.recordTitle : existing.recordTitle,
            customerName:
              typeof body.customerName === 'string' ? body.customerName : existing.customerName,
            ownerShopName:
              typeof body.ownerShopName === 'string' ? body.ownerShopName : existing.ownerShopName,
            periodLabel:
              typeof body.periodLabel === 'string' ? body.periodLabel : existing.periodLabel,
            summary: body.summary && typeof body.summary === 'object' ? body.summary : existing.summary,
            entries: Array.isArray(body.entries) ? body.entries : existing.entries,
            notes: typeof body.notes === 'string' ? body.notes : existing.notes,
          },
          expiresAtMs: nextExpiresAtMs,
          nowMs: now,
          version: existing.version + 1,
          status: nextStatus,
        });

        updatedDoc = {
          ...sanitized,
          createdAtMs: existing.createdAtMs,
          updatedAtMs: now,
          lastSyncedAt: now,
          readOnly: true,
        };
      }

      await store.putRecord(updatedDoc);
      res.json({ ok: true, record: updatedDoc });
    }
  );

  /**
   * DELETE /api/v1/shared-hisab/:shareId
   * Owner-only permanent deletion. Viewers strictly denied (HTTP 403).
   */
  router.delete(
    '/:shareId',
    enforceRateLimit('write', 40),
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const actor = req.verifiedActor!;
      const shareId = normalizeShareIdInput(String(req.params.shareId || ''));
      const existing = store.getRecord(shareId);

      if (!existing) {
        res.status(404).json({ ok: false, code: 'not_found', message: 'Shared record not found.' });
        return;
      }
      if (existing.ownerUid !== actor.uid) {
        res.status(403).json({
          ok: false,
          code: 'permission_denied',
          message: 'Read-only access: viewers cannot delete shared records.',
        });
        return;
      }

      await store.deleteRecord(shareId);
      res.json({ ok: true, deleted: shareId });
    }
  );

  /**
   * GET /api/v1/shared-hisab/:shareId/logs
   * Owner-only sharing activity log (shows who viewed the Share ID & when).
   */
  router.get(
    '/:shareId/logs',
    enforceRateLimit('logs', 60),
    requireFirebaseAuth,
    (req: AuthenticatedRequest, res: Response) => {
      const actor = req.verifiedActor!;
      const shareId = normalizeShareIdInput(String(req.params.shareId || ''));
      const existing = store.getRecord(shareId);

      if (!existing) {
        res.status(404).json({ ok: false, code: 'not_found', message: 'Shared record not found.' });
        return;
      }
      if (existing.ownerUid !== actor.uid) {
        res.status(403).json({
          ok: false,
          code: 'permission_denied',
          message: 'Only the owner can view sharing activity logs.',
        });
        return;
      }

      res.json({ ok: true, logs: store.getLogs(shareId) });
    }
  );

  return router;
}

export const sharedHisabApiRouter = createSharedHisabRouter();
