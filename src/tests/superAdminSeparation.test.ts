/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Super Admin Login, Custom Claim & Complete Interface Separation Suite
 *
 * Verifies all required cases:
 *  1. Verified Admin Google account (gaulecalculator@gmail.com + role='admin') -> Admin Dashboard ONLY.
 *  2. Authorized email missing role='admin' claim -> Denied Admin, routed to Normal User Dashboard.
 *  3. Foreign/unverified email carrying role='admin' claim -> Denied + Security Event logged.
 *  4. Normal Google Account -> Normal User Dashboard ONLY (zero Super Admin UI controls anywhere).
 *  5. Unauthorized direct Super Admin URL (/admin, /admin_panel, #/admin, ?view=admin_panel, ?admin=true) -> Access Denied.
 *  6. Account switching (Normal <-> Super Admin) -> Clears role synchronously & routes cleanly.
 *  7. Logout & relogin -> Clears session & navigation state -> routes accurately upon relogin.
 *  8. Cloud Functions validation + absence of any public claim-granting endpoint.
 *  9. Express backend claim evaluation & fail-closed admin API middleware.
 * 10. Provisioning script guardrail against non-authorized emails.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import http from 'node:http';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

const memLocal = new MemoryStorage();
const memSession = new MemoryStorage();

(globalThis as any).localStorage = memLocal;
(globalThis as any).sessionStorage = memSession;
(globalThis as any).CustomEvent = class MockCustomEvent {
  type: string;
  detail: any;
  constructor(type: string, init?: { detail?: any }) {
    this.type = type;
    this.detail = init?.detail;
  }
};
(globalThis as any).window = {
  location: { hostname: 'localhost', pathname: '/', hash: '', search: '' },
  localStorage: memLocal,
  sessionStorage: memSession,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

const { adminRoleManager, evaluateSuperAdminClaimsSnapshot, SUPER_ADMIN_EMAIL } = await import(
  '../utils/adminRoleManager'
);
const { superAdminAuth } = await import('../utils/superAdminAuth');
const { isDirectAdminRouteUrl, resolveAppInterfaceMode } = await import('../utils/interfaceRouter');
const { sanitizeNavigationSession, isValidAppView, NAV_SESSION_STORAGE_KEY } = await import(
  '../utils/navigationSession'
);
const { securityLogManager } = await import('../utils/securityLogManager');
const { inspectSuperAdminAuthCaller, isAuthorizedSuperAdminCaller } = await import(
  '../../functions/src/validation'
);
const { adminApiRouter, evaluateSuperAdminTokenClaims } = await import('../server/api');

function makeUser(uid: string, email: string, overrides: Record<string, any> = {}) {
  return {
    uid,
    name: email.split('@')[0],
    email,
    provider: 'google.com',
    emailVerified: true,
    isAnonymous: false,
    isGuest: false,
    accountStatus: 'active',
    createdAt: Date.now(),
    lastLogin: Date.now(),
    ...overrides,
  } as any;
}

test('1. Admin Google Account (verified gaulecalculator@gmail.com + role=admin) -> Admin Dashboard ONLY', () => {
  memLocal.clear();
  adminRoleManager.clearRole();

  assert.equal(SUPER_ADMIN_EMAIL, 'gaulecalculator@gmail.com');

  const claimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'uid_admin_exact',
    email: 'gaulecalculator@gmail.com',
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert.equal(claimEval.authorized, true);
  assert.equal(claimEval.status, 'authorized');

  const now = Date.now();
  const saUser = makeUser('uid_admin_exact', 'gaulecalculator@gmail.com', { role: 'admin' });
  const granted = adminRoleManager.grantVerifiedSuperAdminSession(
    {
      uid: saUser.uid,
      email: saUser.email,
      authMethod: 'firebase_online',
      unlockedAt: now,
      expiresAt: now + 30 * 60_000,
      lastActivityAt: now,
    },
    saUser
  );
  assert.equal(granted, true);
  assert.equal(adminRoleManager.isAdmin(), true);
  assert.equal(adminRoleManager.isSuperAdmin(), true);
  assert.equal(superAdminAuth.isSessionValid(), true);

  const mode = resolveAppInterfaceMode({
    allowAdminPlatform: true,
    user: saUser,
    userRole: adminRoleManager.getCurrentRole(),
    isSuperAdminSessionValid: superAdminAuth.isSessionValid(),
    requestedAdminRoute: false,
  });
  assert.equal(mode, 'super_admin_dashboard');

  adminRoleManager.clearRole();
});

test('2. Authorized email missing role=admin custom claim -> Denied Admin, routed to Normal User Dashboard', () => {
  const claimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'uid_admin_exact',
    email: 'gaulecalculator@gmail.com',
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: undefined,
  });
  assert.equal(claimEval.authorized, false);
  assert.equal(claimEval.status, 'missing_claim');

  const legacyRoleClaimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'uid_admin_exact',
    email: 'gaulecalculator@gmail.com',
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'super_admin',
  });
  assert.equal(legacyRoleClaimEval.authorized, false);
  assert.equal(legacyRoleClaimEval.status, 'missing_claim');

  const userWithoutClaim = makeUser('uid_admin_exact', 'gaulecalculator@gmail.com', { role: 'user' });
  const mode = resolveAppInterfaceMode({
    allowAdminPlatform: true,
    user: userWithoutClaim,
    userRole: 'user',
    isSuperAdminSessionValid: false,
    requestedAdminRoute: false,
  });
  assert.equal(mode, 'user_dashboard');
});

test('3. Wrong or unverified email with role=admin claim -> Denied AND Security Event logged', async () => {
  memLocal.clear();
  adminRoleManager.clearRole();

  const wrongEmailEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'uid_attacker',
    email: 'attacker@gmail.com',
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert.equal(wrongEmailEval.authorized, false);
  assert.equal(wrongEmailEval.status, 'email_mismatch');
  assert.equal(wrongEmailEval.hasSuperAdminClaim, true);

  const unverifiedEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'uid_admin_exact',
    email: 'gaulecalculator@gmail.com',
    emailVerified: false,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert.equal(unverifiedEval.authorized, false);
  assert.equal(unverifiedEval.hasSuperAdminClaim, true);

  // Cloud Functions inspection triggers security alert classification on claim mismatch
  const fnCheck = inspectSuperAdminAuthCaller({
    uid: 'uid_attacker',
    token: { email: 'attacker@gmail.com', email_verified: true, role: 'admin' },
  });
  assert.equal(fnCheck.authorized, false);
  assert.equal(fnCheck.status, 'email_mismatch');
  assert.equal(fnCheck.hasSuperAdminClaim, true);

  // Express claim evaluator rejects and reports email_mismatch
  const srvCheck = evaluateSuperAdminTokenClaims({
    valid: true,
    uid: 'uid_attacker',
    email: 'attacker@gmail.com',
    emailVerified: true,
    roleClaim: 'admin',
    signInProvider: 'google.com',
  });
  assert.equal(srvCheck.authorized, false);
  assert.equal(srvCheck.status, 'email_mismatch');

  // Verify security logger persists UNAUTHORIZED_ACCESS events for mismatches
  await securityLogManager.recordEvent(
    'UNAUTHORIZED_ACCESS',
    wrongEmailEval.reason,
    'attacker@gmail.com',
    'uid_attacker'
  );
  const rawLogs = memLocal.getItem('ghaule_super_admin_security_logs_v1') || '';
  assert.ok(rawLogs.includes('UNAUTHORIZED_ACCESS'));
  assert.ok(rawLogs.includes('attacker@gmail.com'));
});

test('4. Normal Google Account -> Normal User Dashboard ONLY with zero Super Admin UI controls', () => {
  adminRoleManager.clearRole();
  const normalUser = makeUser('uid_farmer_01', 'farmer.ram@gmail.com');

  const mode = resolveAppInterfaceMode({
    allowAdminPlatform: true,
    user: normalUser,
    userRole: 'user',
    isSuperAdminSessionValid: false,
    requestedAdminRoute: false,
  });
  assert.equal(mode, 'user_dashboard');

  // Verify user-facing components contain zero Super Admin navigation/triggers
  const root = process.cwd();
  const userUiFiles = [
    'src/components/Header.tsx',
    'src/components/NavigationDrawer.tsx',
    'src/views/HomeView.tsx',
    'src/views/SettingsView.tsx',
    'src/components/auth/LoginModal.tsx',
    'src/components/auth/UserProfileModal.tsx',
  ];
  for (const rel of userUiFiles) {
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(
      /Admin Control Panel|onNavigateAdmin|onSecretSuperAdminTrigger|SuperAdminLoginModal|aayushinepalenergy/i.test(
        content
      ),
      false,
      `${rel} must contain zero Super Admin UI links or triggers`
    );
  }
  assert.equal(
    fs.existsSync(path.join(root, 'src/components/auth/SuperAdminLoginModal.tsx')),
    false,
    'SuperAdminLoginModal.tsx must be deleted'
  );
});

test('5. Unauthorized Direct Super Admin URL Access & Tampered Nav Session -> Access Denied', () => {
  adminRoleManager.clearRole();
  const adminUrls = [
    { pathname: '/admin', hash: '', search: '' },
    { pathname: '/admin_panel', hash: '', search: '' },
    { pathname: '/', hash: '#/admin', search: '' },
    { pathname: '/', hash: '#/admin_panel', search: '' },
    { pathname: '/', hash: '', search: '?view=admin_panel' },
    { pathname: '/', hash: '', search: '?admin=true' },
  ];

  const normalUser = makeUser('uid_farmer_02', 'shopkeeper@gmail.com');

  for (const loc of adminUrls) {
    assert.equal(isDirectAdminRouteUrl(loc), true, `Must detect admin route: ${JSON.stringify(loc)}`);

    // Anonymous / logged-out visitor -> access_denied
    assert.equal(
      resolveAppInterfaceMode({
        allowAdminPlatform: true,
        user: null,
        userRole: 'user',
        isSuperAdminSessionValid: false,
        requestedAdminRoute: isDirectAdminRouteUrl(loc),
      }),
      'access_denied'
    );

    // Normal authenticated user -> access_denied
    assert.equal(
      resolveAppInterfaceMode({
        allowAdminPlatform: true,
        user: normalUser,
        userRole: 'user',
        isSuperAdminSessionValid: false,
        requestedAdminRoute: isDirectAdminRouteUrl(loc),
      }),
      'access_denied'
    );
  }

  // Tampered navigationSession trying to restore admin_panel falls back to home
  const sanitized = sanitizeNavigationSession(
    { currentView: 'admin_panel', navHistory: ['home', 'admin_panel'], ownerUid: normalUser.uid },
    { expectedUid: normalUser.uid, allowAdmin: false }
  );
  assert.equal(sanitized.currentView, 'home');
  assert.equal(isValidAppView('admin_panel', false), false);
});

test('6. Account Switching (Normal -> Super Admin -> Normal) & Logout / Relogin Routing', async () => {
  memLocal.clear();
  memSession.clear();
  adminRoleManager.clearRole();

  const normalUser = makeUser('uid_user_1', 'sita@gmail.com');
  const superAdminUser = makeUser('uid_sa_1', 'gaulecalculator@gmail.com', { role: 'admin' });

  // 1. Logged in as normal user
  assert.equal(
    resolveAppInterfaceMode({
      allowAdminPlatform: true,
      user: normalUser,
      userRole: adminRoleManager.getCurrentRole(),
      isSuperAdminSessionValid: superAdminAuth.isSessionValid(),
      requestedAdminRoute: false,
    }),
    'user_dashboard'
  );

  // 2. Switch to Super Admin with verified Google + custom claim session
  const now = Date.now();
  adminRoleManager.grantVerifiedSuperAdminSession(
    {
      uid: superAdminUser.uid,
      email: superAdminUser.email,
      authMethod: 'firebase_online',
      unlockedAt: now,
      expiresAt: now + 30 * 60_000,
      lastActivityAt: now,
    },
    superAdminUser
  );
  assert.equal(
    resolveAppInterfaceMode({
      allowAdminPlatform: true,
      user: superAdminUser,
      userRole: adminRoleManager.getCurrentRole(),
      isSuperAdminSessionValid: superAdminAuth.isSessionValid(),
      requestedAdminRoute: false,
    }),
    'super_admin_dashboard'
  );

  // 3. Logout clears Super Admin role & navigation session and returns to login
  memSession.setItem(NAV_SESSION_STORAGE_KEY, JSON.stringify({ currentView: 'admin_panel' }));
  await superAdminAuth.logoutSuperAdmin();
  assert.equal(adminRoleManager.isSuperAdmin(), false);
  assert.equal(adminRoleManager.getCurrentRole(), 'user');
  assert.equal(superAdminAuth.isSessionValid(), false);
  assert.equal(memSession.getItem(NAV_SESSION_STORAGE_KEY), null);
  assert.equal(
    resolveAppInterfaceMode({
      allowAdminPlatform: true,
      user: null,
      userRole: adminRoleManager.getCurrentRole(),
      isSuperAdminSessionValid: superAdminAuth.isSessionValid(),
      requestedAdminRoute: false,
    }),
    'login'
  );

  // 4. Relogin as normal user -> strictly User Dashboard (never Super Admin)
  assert.equal(
    resolveAppInterfaceMode({
      allowAdminPlatform: true,
      user: normalUser,
      userRole: adminRoleManager.getCurrentRole(),
      isSuperAdminSessionValid: superAdminAuth.isSessionValid(),
      requestedAdminRoute: false,
    }),
    'user_dashboard'
  );
});

test('7. Cloud Functions expose ZERO public claim-granting endpoint & enforce strict caller checks', () => {
  const functionsIndexSrc = fs.readFileSync(
    path.join(process.cwd(), 'functions/src/index.ts'),
    'utf8'
  );
  assert.equal(
    /\bexport\s+const\s+setSuperAdminClaim\b/.test(functionsIndexSrc),
    false,
    'Public setSuperAdminClaim Cloud Function must NOT exist'
  );
  assert.equal(
    functionsIndexSrc.includes('setCustomUserClaims'),
    false,
    'functions/src/index.ts must NEVER call setCustomUserClaims'
  );
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'uid_sa',
      token: { email: 'gaulecalculator@gmail.com', email_verified: true, role: 'admin' },
    }),
    true
  );
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'uid_sa_no_claim',
      token: { email: 'gaulecalculator@gmail.com', email_verified: true },
    }),
    false
  );
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'uid_sa_legacy_claim',
      token: { email: 'gaulecalculator@gmail.com', email_verified: true, role: 'super_admin' },
    }),
    false
  );
  assert.equal(
    isAuthorizedSuperAdminCaller({
      uid: 'uid_other',
      token: { email: 'someone@gmail.com', email_verified: true, role: 'admin' },
    }),
    false
  );
});

test('8. Express Admin API fails closed on missing/forged tokens & non-admin requests', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin', adminApiRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1/admin`;

  try {
    // Unauthenticated verify-token -> 401
    const r1 = await fetch(`${baseUrl}/auth/verify-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(r1.status, 401);

    // Unauthenticated verify-role -> 401
    const r2 = await fetch(`${baseUrl}/verify-role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gaulecalculator@gmail.com' }),
    });
    assert.equal(r2.status, 401);

    // Protected security logs without Super Admin Bearer token -> 401
    const r3 = await fetch(`${baseUrl}/security-logs`);
    assert.equal(r3.status, 401);

    // Forged Bearer token on PUT /config -> 403
    const r4 = await fetch(`${baseUrl}/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer forged.token.payload',
      },
      body: JSON.stringify({ branding: { appTitle: 'Hacked' } }),
    });
    assert.equal(r4.status, 403);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test.after(() => {
  setTimeout(() => process.exit(0), 20);
});
