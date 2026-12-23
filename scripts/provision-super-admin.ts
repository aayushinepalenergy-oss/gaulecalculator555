/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — One-Time Trusted Server-Side Super Admin Provisioning Script
 *
 * Assigns the Firebase Custom Claim `{ role: 'super_admin' }` ONLY to the exact
 * verified Google Firebase Authentication account `gaulecalculator@gmail.com`.
 *
 * Security Rules & Guarantees:
 * - Run strictly by a trusted operator on a secure workstation / server shell.
 * - Uses Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS` or `gcloud auth application-default login`).
 * - NEVER embed service account JSON files in the repository, frontend, or Android APK.
 * - Provisions ONLY ONE Super Admin (`gaulecalculator@gmail.com`) and rejects all other emails.
 *
 * Usage:
 *   export GOOGLE_APPLICATION_CREDENTIALS="/path/to/service-account.json"
 *   npx tsx scripts/provision-super-admin.ts
 *
 * Optional flags:
 *   --verify-only     Inspect the UID and current claims without writing changes.
 *   --revoke-tokens   Revoke existing refresh tokens after assigning claims so clients
 *                     must re-authenticate and obtain a fresh ID token immediately.
 */

import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const AUTHORIZED_SUPER_ADMIN_EMAIL = 'gaulecalculator@gmail.com';
export const REQUIRED_CUSTOM_CLAIM_ROLE = 'super_admin';

function resolveProjectId(): string {
  const fromEnv = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    ''
  ).trim();
  if (fromEnv) return fromEnv;

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (typeof raw?.projectId === 'string' && raw.projectId.trim()) {
      return raw.projectId.trim();
    }
  }
  throw new Error(
    'Unable to resolve Firebase projectId. Set FIREBASE_PROJECT_ID or ensure firebase-applet-config.json exists.'
  );
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const verifyOnly = args.has('--verify-only');
  const revokeTokens = args.has('--revoke-tokens');

  const emailFlagArg = process.argv.find((a) => a.startsWith('--email='));
  if (emailFlagArg) {
    const requestedEmail = emailFlagArg.slice('--email='.length).trim().toLowerCase();
    if (requestedEmail !== AUTHORIZED_SUPER_ADMIN_EMAIL) {
      throw new Error(
        `Rejected unauthorized email "${requestedEmail}". Only "${AUTHORIZED_SUPER_ADMIN_EMAIL}" may be provisioned as Super Admin.`
      );
    }
  }

  const projectId = resolveProjectId();
  if (!process.env.GOOGLE_CLOUD_QUOTA_PROJECT && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = projectId;
  }
  if (getApps().length === 0) {
    initializeApp({
      credential: applicationDefault(),
      projectId,
    });
  }

  const adminAuth = getAuth();
  console.log(`[Provisioning] Project: ${projectId}`);
  console.log(`[Provisioning] Looking up Firebase Auth user: ${AUTHORIZED_SUPER_ADMIN_EMAIL}`);

  const userRecord = await adminAuth.getUserByEmail(AUTHORIZED_SUPER_ADMIN_EMAIL);
  const normalizedEmail = (userRecord.email || '').trim().toLowerCase();

  if (normalizedEmail !== AUTHORIZED_SUPER_ADMIN_EMAIL) {
    throw new Error(
      `Resolved account email mismatch: expected ${AUTHORIZED_SUPER_ADMIN_EMAIL}, got ${normalizedEmail}`
    );
  }
  if (!userRecord.emailVerified) {
    throw new Error(
      `Account ${AUTHORIZED_SUPER_ADMIN_EMAIL} (UID: ${userRecord.uid}) does not have emailVerified=true. Sign in via Google Sign-In first.`
    );
  }

  const hasGoogleProvider = userRecord.providerData.some((p) => p.providerId === 'google.com');
  console.log(
    `[Provisioning] Found UID=${userRecord.uid}, emailVerified=${userRecord.emailVerified}, googleProvider=${hasGoogleProvider}`
  );
  console.log(`[Provisioning] Existing claims:`, JSON.stringify(userRecord.customClaims || {}));

  if (verifyOnly) {
    const hasRoleClaim = userRecord.customClaims?.role === REQUIRED_CUSTOM_CLAIM_ROLE;
    console.log(
      `[VerifyOnly] role=${String(userRecord.customClaims?.role || 'none')} (authorized=${hasRoleClaim})`
    );
    if (!hasRoleClaim) {
      process.exitCode = 1;
    }
    return;
  }

  const existingClaims = { ...(userRecord.customClaims || {}) };
  delete existingClaims.super_admin;

  const updatedClaims = {
    ...existingClaims,
    role: REQUIRED_CUSTOM_CLAIM_ROLE,
  };

  await adminAuth.setCustomUserClaims(userRecord.uid, updatedClaims);

  if (revokeTokens) {
    await adminAuth.revokeRefreshTokens(userRecord.uid);
    console.log(`[Provisioning] Revoked existing refresh tokens for UID=${userRecord.uid}.`);
  }

  const verifiedRecord = await adminAuth.getUser(userRecord.uid);
  if (verifiedRecord.customClaims?.role !== REQUIRED_CUSTOM_CLAIM_ROLE) {
    throw new Error('Verification readback failed: role custom claim was not persisted.');
  }

  console.log('[Provisioning] SUCCESS: Super Admin custom claim verified.');
  console.log(`[Provisioning] UID: ${verifiedRecord.uid}`);
  console.log(`[Provisioning] Email: ${verifiedRecord.email}`);
  console.log(`[Provisioning] Custom Claims: ${JSON.stringify(verifiedRecord.customClaims)}`);
  console.log(
    '[Provisioning] Next step on client: sign in (or call user.getIdToken(true)) to refresh the Firebase ID token.'
  );
}

main().catch((err) => {
  console.error('[Provisioning] FAILED:', err?.message || err);
  process.exit(1);
});
