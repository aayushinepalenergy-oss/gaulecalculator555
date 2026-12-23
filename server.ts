/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Ghaule Calculator - Full-Stack Server & Express REST API
 * Mounts:
 * - /api/v1/calendar/* REST endpoints
 * - Vite dev middleware in development OR static dist serving in production
 * - Port 3000
 */

import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { calendarApiRouter, adminApiRouter } from './src/server/api';
import {
  userAccountsAdminRouter,
  accountGovernanceUserRouter,
} from './src/server/userAccountsAdminApi';
import { sharedHisabApiRouter } from './src/server/sharedHisabApi';
import {
  classifyFirestoreProbeResponse,
  FirestoreAvailabilityInfo,
} from './src/firebase/databaseStatus';
import { resolveServerListenConfig } from './src/server/serverConfig';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const { port: PORT, host: HOST } = resolveServerListenConfig();
const isProduction = process.env.NODE_ENV === 'production';

// Body parsers with bounded payload sizes
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Security & hardening headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=*, microphone=*, payment=()');
  next();
});

// Health check endpoint
app.get('/api/health', (req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    app: 'Ghaule Calculator',
    timestamp: new Date().toISOString(),
    version: '5.0.0',
    mode: isProduction ? 'production' : 'development',
  });
});

// Server-side Firestore database availability probe (avoids noisy browser 404 & retry loops when DB isn't created yet)
let cachedFirebaseStatus: FirestoreAvailabilityInfo | null = null;
const FIREBASE_STATUS_TTL_MS = 60_000;

app.get('/api/firebase/status', async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseStatus && now - cachedFirebaseStatus.checkedAt < FIREBASE_STATUS_TTL_MS) {
    res.json(cachedFirebaseStatus);
    return;
  }

  let projectId = '';
  let databaseId = '(default)';
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
      if (typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
        databaseId = parsed.firestoreDatabaseId.trim();
      }
    }
  } catch {
    // Fallback below
  }

  if (!projectId || projectId === 'remixed-project-id') {
    const info: FirestoreAvailabilityInfo = {
      firestoreAvailable: false,
      status: 'database_not_found',
      projectId: projectId || 'unconfigured',
      databaseId,
      message: 'Firebase project is not configured.',
      checkedAt: now,
    };
    cachedFirebaseStatus = info;
    res.json(info);
    return;
  }

  const probeUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/test/connection`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(probeUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    const bodyText = await response.text();
    const classified = classifyFirestoreProbeResponse(response.status, bodyText);
    const info: FirestoreAvailabilityInfo = {
      firestoreAvailable: classified.firestoreAvailable,
      status: classified.status,
      projectId,
      databaseId,
      message: classified.message,
      checkedAt: Date.now(),
    };
    cachedFirebaseStatus = info;
    res.json(info);
  } catch (err: any) {
    const info: FirestoreAvailabilityInfo = {
      firestoreAvailable: false,
      status: 'unreachable',
      projectId,
      databaseId,
      message: err?.message || 'Unable to reach Firestore endpoint.',
      checkedAt: Date.now(),
    };
    res.json(info);
  } finally {
    clearTimeout(timeout);
  }
});

// Mount Calendar REST API v1
app.use('/api/v1/calendar', calendarApiRouter);

// Mount Admin & RBAC Security REST API v1
app.use('/api/v1/admin', adminApiRouter);
app.use('/api/v1/admin', userAccountsAdminRouter);

// Mount Authenticated User Operational Heartbeat & Status API v1
app.use('/api/v1/account', accountGovernanceUserRouter);

// Mount Trusted Read-Only Shared Hisab API v1 (Firebase RS256 ID Token verified)
app.use('/api/v1/shared-hisab', sharedHisabApiRouter);

function mountStaticDist(distPath: string) {
  // Ensure PWA manifest & service worker are accessible to PWABuilder / browsers with proper headers
  app.use((req, res, next) => {
    if (
      req.path === '/manifest.webmanifest' ||
      req.path === '/manifest.json' ||
      req.path === '/sw.js' ||
      req.path === '/registerSW.js' ||
      req.path.startsWith('/pwa-') ||
      req.path === '/apple-touch-icon.png'
    ) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    if (req.path === '/manifest.webmanifest' || req.path === '/manifest.json') {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    } else if (req.path === '/sw.js' || req.path === '/registerSW.js') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
    next();
  });

  app.get('/manifest.json', (_req: Request, res: Response) => {
    const manifestFile = path.resolve(distPath, 'manifest.webmanifest');
    if (fs.existsSync(manifestFile)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.sendFile(manifestFile);
      return;
    }
    res.status(404).json({ error: 'Manifest not found' });
  });

  app.use(express.static(distPath));
  app.get('*', (_req: Request, res: Response) => {
    res.sendFile(path.resolve(distPath, 'index.html'));
  });
}

// Development / Production Frontend Serving
async function startServer() {
  const distPath = path.resolve(__dirname, 'dist');
  const hasDistBuild = fs.existsSync(path.resolve(distPath, 'index.html'));
  const forceStatic = isProduction || (process.env.npm_lifecycle_event === 'start' && hasDistBuild);

  const { default: http } = await import('node:http');
  const httpServer = http.createServer(app);
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;

  if (!forceStatic) {
    try {
      const enableHmr = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
      if (!enableHmr) {
        process.env.DISABLE_HMR = 'true';
      }
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: enableHmr ? { server: httpServer } : false,
          ws: enableHmr ? undefined : false,
          watch: enableHmr ? undefined : { ignored: ['**/*'] },
        },
        appType: 'spa',
      });
      if (!enableHmr) {
        app.get('/@vite/client', async (_req, res, next) => {
          try {
            const result = await vite.transformRequest('/@vite/client');
            if (!result?.code) return next();
            const patched = result.code.replace(
              /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
              'const transport = { async connect() {}, async disconnect() {}, async send() {}, async invoke() {} };'
            );
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.send(patched);
          } catch {
            next();
          }
        });
      }
      app.use(vite.middlewares);
      console.log('⚡ Vite dev server middleware mounted');
    } catch (e) {
      console.warn('Vite middleware could not be loaded directly, falling back to static/API mode', e);
      if (hasDistBuild) {
        mountStaticDist(distPath);
      }
    }
  } else {
    // Serve static files from dist
    mountStaticDist(distPath);
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`❌ Server failed to listen on http://${HOST}:${PORT}:`, err.message);
    process.exit(1);
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(`🚀 Ghaule Full-Stack Server listening on http://${HOST}:${PORT}`);
    console.log(`📡 Calendar REST API ready at http://${HOST}:${PORT}/api/v1/calendar`);
  });
}

// Start if executed directly
if (process.env.NODE_ENV !== 'test') {
  startServer();
}

export default app;
