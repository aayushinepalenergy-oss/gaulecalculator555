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
import { feedbackUserRouter, feedbackAdminRouter } from './src/server/feedbackApi';
import {
  installationsUserRouter,
  announcementsAdminRouter,
} from './src/server/announcementsAndInstallationsApi';
import {
  apiTelemetryMiddleware,
  telemetryApiRouter,
  systemManagementAdminRouter,
} from './src/server/systemManagementApi';
import {
  classifyFirestoreProbeResponse,
  FirestoreAvailabilityInfo,
} from './src/firebase/databaseStatus';
import { resolveServerListenConfig } from './src/server/serverConfig';
import {
  generateAiTxt,
  generateLlmsTxt,
  generateRobotsTxt,
  generateSitemapXml,
} from './src/seo/seoConfig';
import { injectSeoIntoHtml, isPageHtmlRequest } from './src/seo/serverSeo';
import {
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
} from './src/server/firebaseConfigResolver';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const { port: PORT, host: HOST } = resolveServerListenConfig();
const isProduction = process.env.NODE_ENV === 'production';

// Body parsers with bounded payload sizes
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Security, private API no-store cache headers & real latency telemetry middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=*, microphone=*, payment=()');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});
app.use(apiTelemetryMiddleware);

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
      const rawProject = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
      projectId =
        rawProject === 'remixed-project-id'
          ? rawProject
          : resolveFirebaseProjectId(process.env.FIREBASE_PROJECT_ID, rawProject, '');
      databaseId = resolveFirestoreDatabaseId(
        process.env.FIREBASE_DATABASE_ID,
        parsed.firestoreDatabaseId
      );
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
app.use('/api/v1/admin', announcementsAdminRouter);
app.use('/api/v1/admin/system', systemManagementAdminRouter);

// Mount Client Redacted Error & Performance Telemetry API v1
app.use('/api/v1/telemetry', telemetryApiRouter);

// Mount Authenticated User Operational Heartbeat & Status API v1
app.use('/api/v1/account', accountGovernanceUserRouter);

// Mount Secure Installation Registration & Smart Notice Delivery API v1
app.use('/api/v1/installations', installationsUserRouter);

// Mount Trusted Read-Only Shared Hisab API v1 (Firebase RS256 ID Token verified)
app.use('/api/v1/shared-hisab', sharedHisabApiRouter);

// Mount User Feedback & Admin Support API v1
app.use('/api/v1/feedback', feedbackUserRouter);
app.use('/api/v1/admin/feedback', feedbackAdminRouter);

// Dynamic SEO & AI Crawler Endpoints (https://gaulecalculator.com)
app.get('/sitemap.xml', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(generateSitemapXml());
});

app.get('/robots.txt', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(generateRobotsTxt());
});

app.get('/llms.txt', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(generateLlmsTxt());
});

app.get('/ai.txt', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(generateAiTxt());
});

// Bing Webmaster Tools XML verification file support (only active when configured)
app.get('/BingSiteAuth.xml', (_req: Request, res: Response) => {
  const staticPath = path.resolve(__dirname, 'public', 'BingSiteAuth.xml');
  if (fs.existsSync(staticPath)) {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.sendFile(staticPath);
    return;
  }
  const bingUserId = String(process.env.BING_VERIFICATION_USER_ID || '').trim();
  if (/^[a-zA-Z0-9_-]{8,128}$/.test(bingUserId)) {
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(
      `<?xml version="1.0"?>\n<users>\n  <user>${bingUserId}</user>\n</users>\n`
    );
    return;
  }
  res.status(404).type('text/plain').send('BingSiteAuth.xml is not configured.');
});

// Google Search Console HTML verification file support (only active when configured)
app.get(/^\/(google[a-zA-Z0-9_-]{8,64}\.html)$/, (req: Request, res: Response) => {
  const requestedFile = req.path.replace(/^\/+/, '');
  const staticPath = path.resolve(__dirname, 'public', requestedFile);
  if (fs.existsSync(staticPath)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.sendFile(staticPath);
    return;
  }
  const envFile = String(process.env.GOOGLE_VERIFICATION_FILE || '')
    .trim()
    .replace(/^\/+/, '');
  if (envFile && envFile === requestedFile) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`google-site-verification: ${envFile}`);
    return;
  }
  res.status(404).type('text/plain').send('Not Found');
});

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
    } else if (
      req.path.startsWith('/assets/') ||
      /\.(js|css|webp|png|jpg|jpeg|svg|woff2?)$/i.test(req.path)
    ) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Vary', 'Accept-Encoding');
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

  app.use(express.static(distPath, { index: false, etag: true, lastModified: true }));
  app.get('*', (req: Request, res: Response) => {
    const indexPath = path.resolve(distPath, 'index.html');
    if (!fs.existsSync(indexPath)) {
      res.status(404).send('Not Found');
      return;
    }
    const rawHtml = fs.readFileSync(indexPath, 'utf8');
    const { html, status } = injectSeoIntoHtml(rawHtml, req.path, req.originalUrl);
    if (status === 404 || html.includes('content="noindex')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
    res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8').send(html);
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
        appType: 'custom',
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
      app.get('*', async (req: Request, res: Response, next) => {
        if (!isPageHtmlRequest(req.path, req.headers.accept)) {
          return next();
        }
        try {
          const indexPath = path.resolve(__dirname, 'index.html');
          const rawTemplate = fs.readFileSync(indexPath, 'utf8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
          const { html, status } = injectSeoIntoHtml(transformed, req.path, req.originalUrl);
          if (status === 404 || html.includes('content="noindex')) {
            res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
          }
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.status(status).setHeader('Content-Type', 'text/html; charset=utf-8').send(html);
        } catch (err) {
          vite.ssrFixStacktrace(err as Error);
          next(err);
        }
      });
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
