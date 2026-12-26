/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Tests for Admin Service Connect / Disconnect, Link Parsing, Credential Masking,
 * SSRF Metadata Blocking, and Auth Guards.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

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
import { optionalRedisCache } from '../server/redisCache';
import { systemManagementAdminRouter } from '../server/systemManagementApi';

test('1. maskConnectionUrl strips passwords, usernames, and secret query tokens', () => {
  const maskedRedis = maskConnectionUrl('rediss://default:superSecretPass99@us1-redis.upstash.io:6379/0');
  assert.ok(!maskedRedis.includes('superSecretPass99'));
  assert.ok(maskedRedis.includes('us1-redis.upstash.io:6379'));

  const maskedQuery = maskConnectionUrl('https://example.com/hook?token=abcSecret123&mode=live');
  assert.ok(!maskedQuery.includes('abcSecret123'));
  assert.ok(maskedQuery.includes('mode=live'));
});

test('2. parseRedisConnectionUrl validates protocol & rejects restricted metadata hosts', () => {
  const validTls = parseRedisConnectionUrl('rediss://default:secret@cache.example.com:6380');
  assert.equal(validTls.ok, true);
  assert.equal(validTls.hostLabel, 'cache.example.com:6380');
  assert.equal(validTls.tlsEnabled, true);

  const badProto = parseRedisConnectionUrl('https://cache.example.com:6379');
  assert.equal(badProto.ok, false);

  const ssrf = parseRedisConnectionUrl('redis://169.254.169.254:6379');
  assert.equal(ssrf.ok, false);
});

test('3. parseStorageBucketFromLink handles gs://, HTTPS Firebase Storage URLs, and bucket names', () => {
  const gs = parseStorageBucketFromLink('gs://my-proj.firebasestorage.app/folder/file.png');
  assert.equal(gs.ok, true);
  assert.equal(gs.bucket, 'my-proj.firebasestorage.app');

  const apiUrl = parseStorageBucketFromLink(
    'https://firebasestorage.googleapis.com/v0/b/my-proj.appspot.com/o?maxResults=1'
  );
  assert.equal(apiUrl.ok, true);
  assert.equal(apiUrl.bucket, 'my-proj.appspot.com');

  const bare = parseStorageBucketFromLink('gaule-bucket.firebasestorage.app');
  assert.equal(bare.ok, true);
  assert.equal(bare.bucket, 'gaule-bucket.firebasestorage.app');
});

test('4. parseCloudflareCdnInput and parseHttpsProbeUrl validate domains & block SSRF metadata', () => {
  const bareDomain = parseCloudflareCdnInput('gaulecalculator.com');
  assert.equal(bareDomain.ok, true);
  assert.equal(bareDomain.domain, 'gaulecalculator.com');
  assert.equal(bareDomain.normalizedUrl, 'https://gaulecalculator.com');

  const ssrfCdn = parseCloudflareCdnInput('http://169.254.169.254/latest');
  assert.equal(ssrfCdn.ok, false);

  const badFn = parseHttpsProbeUrl('ftp://files.example.com/fn', 'Cloud Functions');
  assert.equal(badFn.ok, false);

  const metaFn = parseHttpsProbeUrl('http://metadata.google.internal/computeMetadata/v1', 'Cloud Functions');
  assert.equal(metaFn.ok, false);

  const goodFn = parseHttpsProbeUrl('https://us-central1-proj.cloudfunctions.net/health?key=secret99', 'Cloud Functions');
  assert.equal(goodFn.ok, true);
  assert.ok(goodFn.maskedUrl && !goodFn.maskedUrl.includes('secret99'));
});

test('5. parseFirestoreConnectionInput extracts project/database from Console/REST links or ID', () => {
  const rest = parseFirestoreConnectionInput(
    'https://firestore.googleapis.com/v1/projects/proj-123/databases/ai-studio-db/documents'
  );
  assert.equal(rest.ok, true);
  assert.equal(rest.projectId, 'proj-123');
  assert.equal(rest.databaseId, 'ai-studio-db');

  const dbId = parseFirestoreConnectionInput('(default)');
  assert.equal(dbId.ok, true);
  assert.equal(dbId.databaseId, '(default)');
});

test('6. All 8 services provide clear setup steps and link hints', () => {
  const keys: ServiceConnectionKey[] = [
    'website_api',
    'firebase_auth',
    'firestore',
    'firebase_storage',
    'cloud_functions',
    'background_sync',
    'redis_cache',
    'cdn_cloudflare',
  ];

  for (const key of keys) {
    const meta = getServiceSetupMetadata(key);
    assert.equal(meta.key, key);
    assert.ok(meta.title.length > 2);
    assert.ok(meta.steps.length >= 3, `${key} should include step-by-step instructions`);
    assert.equal(meta.supportsLinkPaste, true);
    assert.ok(meta.linkPlaceholder.length > 3);
  }
});

test('7. Redis runtime connect/disconnect refuses fake CONNECTED when unreachable', async () => {
  const failed = await optionalRedisCache.connectWithUrl('redis://127.0.0.1:65499');
  assert.equal(failed.connected, false);
  assert.equal(failed.status, 'ERROR');
  assert.ok(failed.error);

  optionalRedisCache.disconnect();
  const report = await optionalRedisCache.getStatusReport(false);
  assert.equal(report.status, 'NOT CONNECTED');
  assert.equal(report.configured, false);
  optionalRedisCache.resetToEnv();
});

test('8. Service connection routes block unauthenticated/non-admin callers cleanly', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin/system', systemManagementAdminRouter);
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as { port: number };
    const endpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/v1/admin/system/services/connections' },
      { method: 'POST', path: '/api/v1/admin/system/services/redis_cache/connect' },
      { method: 'POST', path: '/api/v1/admin/system/services/cdn_cloudflare/disconnect' },
    ];

    for (const ep of endpoints) {
      const resp = await fetch(`http://127.0.0.1:${addr.port}${ep.path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: ep.method === 'POST' ? JSON.stringify({ linkUrl: 'rediss://x:y@host:6379' }) : undefined,
      });
      assert.equal(resp.status, 401, `${ep.method} ${ep.path} must require Admin auth`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
