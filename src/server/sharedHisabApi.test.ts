import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  createSharedHisabRouter,
  verifyFirebaseIdTokenWithCerts,
} from './sharedHisabApi';
import { generateCryptographicShareId } from '../utils/sharedHisabEngine';

const TEST_PROJECT_ID = 'gen-lang-client-0255150793';

function b64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function createRsaSigner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const kid = 'test-key-1';

  const signJwt = (payload: Record<string, any>, headerOverrides: Record<string, any> = {}) => {
    const header = { alg: 'RS256', typ: 'JWT', kid, ...headerOverrides };
    const headerPart = b64url(JSON.stringify(header));
    const payloadPart = b64url(JSON.stringify(payload));
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${headerPart}.${payloadPart}`);
    signer.end();
    const sigPart = b64url(signer.sign(privateKey));
    return `${headerPart}.${payloadPart}.${sigPart}`;
  };

  return { publicKey, kid, signJwt };
}

test('Backend Shared Hisab API: RS256 Firebase JWT verification + Owner/Viewer/Revoked/Expired/Isolation', async () => {
  const { publicKey, kid, signJwt } = createRsaSigner();
  let currentNowMs = Date.now();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gaule-shared-hisab-test-'));
  const storePath = path.join(tmpDir, 'store.json');

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/shared-hisab',
    createSharedHisabRouter({
      projectId: TEST_PROJECT_ID,
      storeFilePath: storePath,
      nowFn: () => currentNowMs,
      verifyTokenFn: (token) =>
        verifyFirebaseIdTokenWithCerts(
          token,
          TEST_PROJECT_ID,
          async () => ({ [kid]: publicKey }),
          currentNowMs
        ),
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1/shared-hisab`;

  const makeUserToken = (
    uid: string,
    name: string,
    overrides: Record<string, any> = {}
  ) => {
    const nowSec = Math.floor(currentNowMs / 1000);
    return signJwt({
      aud: TEST_PROJECT_ID,
      iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
      sub: uid,
      name,
      email: `${uid}@example.com`,
      iat: nowSec - 10,
      exp: nowSec + 3600,
      firebase: { sign_in_provider: 'google.com' },
      ...overrides,
    });
  };

  const ramToken = makeUserToken('uid_ram_owner', 'Ram Sharma');
  const shyamToken = makeUserToken('uid_shyam_viewer', 'Shyam Thapa');
  const guestAnonToken = makeUserToken('uid_guest_anon', 'Guest', {
    firebase: { sign_in_provider: 'anonymous' },
  });
  const expiredJwt = makeUserToken('uid_ram_owner', 'Ram Sharma', {
    exp: Math.floor(currentNowMs / 1000) - 60,
  });
  const wrongAudJwt = makeUserToken('uid_ram_owner', 'Ram Sharma', {
    aud: 'other-project',
  });

  try {
    // 1. Health check works without auth and leaks no user data
    const healthResp = await fetch(`${baseUrl}/health`);
    assert.equal(healthResp.status, 200);
    const healthJson: any = await healthResp.json();
    assert.equal(healthJson.ok, true);

    // 2. Unauthenticated, anonymous guest, expired, wrong-project, and forged JWTs are strictly 401
    const noAuthResp = await fetch(`${baseUrl}/mine`);
    assert.equal(noAuthResp.status, 401);

    const anonResp = await fetch(`${baseUrl}/mine`, {
      headers: { Authorization: `Bearer ${guestAnonToken}` },
    });
    assert.equal(anonResp.status, 401);

    const expiredJwtResp = await fetch(`${baseUrl}/mine`, {
      headers: { Authorization: `Bearer ${expiredJwt}` },
    });
    assert.equal(expiredJwtResp.status, 401);

    const wrongAudResp = await fetch(`${baseUrl}/mine`, {
      headers: { Authorization: `Bearer ${wrongAudJwt}` },
    });
    assert.equal(wrongAudResp.status, 401);

    const forgedResp = await fetch(`${baseUrl}/mine`, {
      headers: { Authorization: `Bearer ${ramToken}tampered` },
    });
    assert.equal(forgedResp.status, 401);

    // 3. Reject weak/sequential Share ID
    const weakResp = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ramToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        shareId: '1234',
        originalRecordId: 'milk_rec_1',
        moduleType: 'milk_hisab',
        recordTitle: 'Weak ID Test',
      }),
    });
    assert.equal(weakResp.status, 400);

    // 4. Owner creates Share ID — server overrides spoofed ownerUid & enforces readOnly: true
    const shareId = generateCryptographicShareId('milk_hisab');
    const createResp = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ramToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        shareId,
        ownerUid: 'spoofed_attacker_uid',
        ownerName: 'Ram Sharma',
        readOnly: false,
        originalRecordId: 'milk_rec_001',
        moduleType: 'milk_hisab',
        currency: 'NPR',
        recordTitle: 'Ram Milk Hisab - Baisakh',
        summary: {
          totalAmount: 4800,
          paidAmount: 2000,
          balanceAmount: 2800,
          entryCount: 1,
          totalQuantity: 40,
          quantityUnit: 'L',
        },
        entries: [
          {
            id: 'e1',
            date: '2026-04-15',
            description: 'Morning + Evening Milk',
            quantity: 40,
            unit: 'L',
            rate: 120,
            amount: 4800,
            type: 'delivery',
          },
        ],
      }),
    });
    assert.equal(createResp.status, 201);
    const createdJson: any = await createResp.json();
    assert.equal(createdJson.ok, true);
    assert.equal(createdJson.record.ownerUid, 'uid_ram_owner');
    assert.equal(createdJson.record.readOnly, true);

    // 5. Viewer (Shyam) looks up by exact Share ID -> read-only access succeeds & logs activity
    const viewResp = await fetch(`${baseUrl}/lookup/${encodeURIComponent(shareId)}`, {
      headers: {
        Authorization: `Bearer ${shyamToken}`,
        'X-Gaule-Viewer-Label': 'Shyam Thapa',
      },
    });
    assert.equal(viewResp.status, 200);
    const viewJson: any = await viewResp.json();
    assert.equal(viewJson.ok, true);
    assert.equal(viewJson.isOwnerViewing, false);
    assert.equal(viewJson.record.readOnly, true);
    assert.equal(viewJson.record.ownerName, 'Ram Sharma');
    assert.equal(viewJson.record.summary.balanceAmount, 2800);

    // 6. Viewer tamper attempts (PATCH, DELETE, GET logs) -> strictly 403 Forbidden
    const viewerPatch = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${shyamToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ recordTitle: 'Hacked Title', summary: { totalAmount: 0, paidAmount: 0, balanceAmount: 0, entryCount: 0 } }),
    });
    assert.equal(viewerPatch.status, 403);

    const viewerDelete = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${shyamToken}` },
    });
    assert.equal(viewerDelete.status, 403);

    const viewerLogs = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}/logs`, {
      headers: { Authorization: `Bearer ${shyamToken}` },
    });
    assert.equal(viewerLogs.status, 403);

    // 7. Cross-account isolation: Shyam's /mine returns [] while Ram's /mine returns [shareId]
    const shyamMine: any = await (
      await fetch(`${baseUrl}/mine`, { headers: { Authorization: `Bearer ${shyamToken}` } })
    ).json();
    assert.equal(shyamMine.records.length, 0);

    const ramMine: any = await (
      await fetch(`${baseUrl}/mine`, { headers: { Authorization: `Bearer ${ramToken}` } })
    ).json();
    assert.equal(ramMine.records.length, 1);
    assert.equal(ramMine.records[0].shareId, shareId);

    // Owner sees Shyam's activity log
    const ramLogs: any = await (
      await fetch(`${baseUrl}/${encodeURIComponent(shareId)}/logs`, {
        headers: { Authorization: `Bearer ${ramToken}` },
      })
    ).json();
    assert.equal(ramLogs.logs.length, 1);
    assert.equal(ramLogs.logs[0].viewerUid, 'uid_shyam_viewer');

    // 8. Owner pauses sharing -> Viewer immediately denied (403, zero record data)
    const disableResp = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ramToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'disabled' }),
    });
    assert.equal(disableResp.status, 200);

    const viewDisabled = await fetch(`${baseUrl}/lookup/${encodeURIComponent(shareId)}`, {
      headers: { Authorization: `Bearer ${shyamToken}` },
    });
    assert.equal(viewDisabled.status, 403);
    const viewDisabledJson: any = await viewDisabled.json();
    assert.equal(viewDisabledJson.record, undefined);

    // 9. Owner re-enables with expiry -> Viewer denied once clock passes expiresAtMs
    const expiryMs = currentNowMs + 60_000;
    const enableExpiryResp = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ramToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'active', expiresAtMs: expiryMs }),
    });
    assert.equal(enableExpiryResp.status, 200);

    currentNowMs = expiryMs + 5_000;
    const expiredLookup = await fetch(`${baseUrl}/lookup/${encodeURIComponent(shareId)}`, {
      headers: { Authorization: `Bearer ${shyamToken}` },
    });
    assert.equal(expiredLookup.status, 403);
    const expiredLookupJson: any = await expiredLookup.json();
    assert.equal(expiredLookupJson.code, 'expired');
    assert.equal(expiredLookupJson.record, undefined);

    // 10. Owner revokes -> terminal lock (cannot re-enable) & Viewer denied with code='revoked'
    const revokeResp = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ramToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'revoked' }),
    });
    assert.equal(revokeResp.status, 200);

    const reEnableAfterRevoke = await fetch(`${baseUrl}/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ramToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'active' }),
    });
    assert.equal(reEnableAfterRevoke.status, 403);

    const revokedLookup = await fetch(`${baseUrl}/lookup/${encodeURIComponent(shareId)}`, {
      headers: { Authorization: `Bearer ${shyamToken}` },
    });
    assert.equal(revokedLookup.status, 403);
    const revokedLookupJson: any = await revokedLookup.json();
    assert.equal(revokedLookupJson.code, 'revoked');
    assert.equal(revokedLookupJson.record, undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
