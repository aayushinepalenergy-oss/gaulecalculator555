/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Single Super Admin Security & Hardening Verification Suite
 *
 * Verifies:
 * 1. Single Super Admin Role Architecture (gaulecalculator@gmail.com ONLY, zero secondary roles)
 * 2. Static Source Code Audit (zero hardcoded passwords, default PINs, legacy role strings, or public claim grantors)
 * 3. Zero-Trust Client Startup & Anti-Tampering (ignores forged localStorage role keys; no auto-elevation)
 * 4. Firebase Custom Claims & Identity Enforcement (role=admin + verified Google gaulecalculator@gmail.com)
 * 5. Legacy Password/Offline Vault Bypass Permanently Blocked + Logged
 * 6. Inactivity Timeout & Automatic Session Lock (AUTO_LOCK)
 * 7. Protected App Config Isolation & Offline User Data Preservation
 * 8. Secure Logout & Privilege Revocation
 */

import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';

class MockLocalStorage {
  private store: Map<string, string> = new Map();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get length(): number {
    return this.store.size;
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys());
    return keys[index] ?? null;
  }
}

const mockStorage = new MockLocalStorage();
if (!(globalThis as any).crypto?.subtle) {
  (globalThis as any).crypto = webcrypto;
}
(global as any).window = {
  location: { hostname: 'localhost', pathname: '/', hash: '', search: '' },
  localStorage: mockStorage,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
(global as any).localStorage = mockStorage;
(globalThis as any).__GHAULE_OFFLINE_TEST__ = true;

import {
  adminRoleManager,
  evaluateSuperAdminClaimsSnapshot,
  SUPER_ADMIN_CLAIM_ROLE,
  SUPER_ADMIN_EMAIL,
} from '../utils/adminRoleManager';
import { superAdminAuth } from '../utils/superAdminAuth';
import { appConfigManager } from '../utils/appConfigManager';
import { securityLogManager } from '../utils/securityLogManager';
import {
  calendarVersionManager,
  SUPPORTED_CALENDAR_YEARS,
} from '../utils/calendarVersionManager';
import { goldSilverRateManager } from '../utils/goldSilverRateManager';
import { SuperAdminSession, UserProfile } from '../types';

interface TestResult {
  title: string;
  passed: boolean;
  details: string;
}

const testResults: TestResult[] = [];

function assert(condition: boolean, title: string, details: string) {
  testResults.push({
    title,
    passed: !!condition,
    details,
  });
  if (condition) {
    console.log(`  \x1b[32m✔ PASS\x1b[0m ${title}`);
  } else {
    console.error(`  \x1b[31m✘ FAIL\x1b[0m ${title}: ${details}`);
  }
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'tests') continue;
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx|kt)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

async function runTestSuite() {
  console.log('\n==================================================================');
  console.log('   GAULE CALCULATOR — SINGLE SUPER ADMIN SECURITY VERIFICATION    ');
  console.log('==================================================================\n');

  mockStorage.clear();
  adminRoleManager.clearRole();

  // --------------------------------------------------------------------------
  // GROUP 1: Single Super Admin Role Architecture
  // --------------------------------------------------------------------------
  console.log('[TEST GROUP 1] Single Super Admin Architecture');

  assert(
    SUPER_ADMIN_EMAIL === 'gaulecalculator@gmail.com',
    'Authorized Super Admin email configured accurately',
    `Expected gaulecalculator@gmail.com, got ${SUPER_ADMIN_EMAIL}`
  );

  assert(
    SUPER_ADMIN_CLAIM_ROLE === 'admin',
    'Required Admin custom claim role configured accurately',
    `Expected admin, got ${SUPER_ADMIN_CLAIM_ROLE}`
  );

  assert(
    adminRoleManager.canManageUsers() === false,
    'Secondary admin/manager/moderator role assignment is disabled',
    'canManageUsers() returns false'
  );

  assert(
    adminRoleManager.getCurrentRole() === 'user' && adminRoleManager.isSuperAdmin() === false,
    'Default startup role is strictly "user"',
    `Current role: ${adminRoleManager.getCurrentRole()}`
  );

  // --------------------------------------------------------------------------
  // GROUP 2: Static Source Code Security Audit
  // --------------------------------------------------------------------------
  console.log('\n[TEST GROUP 2] Static Source Code Security Audit');

  const rootDir = process.cwd();
  const sourceFiles = [
    ...collectSourceFiles(path.join(rootDir, 'src')),
    ...collectSourceFiles(path.join(rootDir, 'functions/src')),
    ...collectSourceFiles(path.join(rootDir, 'android/app/src')),
    ...(fs.existsSync(path.join(rootDir, 'server.ts')) ? [path.join(rootDir, 'server.ts')] : []),
  ];

  const forbiddenMatches: string[] = [];
  for (const filePath of sourceFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    const rel = path.relative(rootDir, filePath);
    if (/calendar_manager|isCalendarManager|CALENDAR_MANAGERS|schoolsathi64|rajan\.calendar|aayushinepalenergy@gmail\.com/i.test(content)) {
      forbiddenMatches.push(`${rel} contains removed legacy admin/role reference`);
    }
    if (rel === 'src/views/SettingsView.tsx' && /savedPin\s*\|\|\s*['"]1234['"]/.test(content)) {
      forbiddenMatches.push(`${rel} contains hardcoded fallback '1234' PIN`);
    }
    if (/SUPER_ADMIN_PASSWORD\s*=\s*['"][^'"]+['"]/.test(content)) {
      forbiddenMatches.push(`${rel} contains hardcoded SUPER_ADMIN_PASSWORD`);
    }
    if (rel.startsWith('functions/') && /export const setSuperAdminClaim\b/.test(content)) {
      forbiddenMatches.push(`${rel} exposes public claim-assignment Cloud Function`);
    }
  }

  assert(
    forbiddenMatches.length === 0,
    'Zero hardcoded admin credentials, legacy emails, or public claim-grantors in source files',
    forbiddenMatches.length ? forbiddenMatches.join('; ') : `Scanned ${sourceFiles.length} source files cleanly`
  );

  // --------------------------------------------------------------------------
  // GROUP 3: Anti-Tampering & No Auto-Elevation on Standard Login
  // --------------------------------------------------------------------------
  console.log('\n[TEST GROUP 3] Zero-Trust Startup & Anti-Tampering');

  mockStorage.setItem('ghaule_rbac_active_role', 'super_admin');
  mockStorage.setItem('ghaule_known_admins', JSON.stringify([{ email: 'attacker@evil.com', role: 'super_admin' }]));

  const ownerStandardProfile: UserProfile = {
    uid: 'owner-uid-001',
    name: 'Owner Account',
    email: SUPER_ADMIN_EMAIL,
    provider: 'google.com',
    createdAt: Date.now(),
    lastLogin: Date.now(),
    accountStatus: 'active',
    isGuest: false,
  };

  const syncedWithoutVerifiedClaims = await adminRoleManager.verifyAndSyncRole(ownerStandardProfile);
  assert(
    syncedWithoutVerifiedClaims === 'user' && adminRoleManager.isSuperAdmin() === false,
    'Forged localStorage keys & unverified offline profiles NEVER auto-elevate to Super Admin',
    `Role remained '${syncedWithoutVerifiedClaims}', legacy key scrubbed: ${mockStorage.getItem('ghaule_rbac_active_role') === null}`
  );

  // --------------------------------------------------------------------------
  // GROUP 4: Firebase Custom Claim & Verified Email Enforcement
  // --------------------------------------------------------------------------
  console.log('\n[TEST GROUP 4] Custom Claim + Verified Email Enforcement');

  const validClaimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert(
    validClaimEval.authorized === true && validClaimEval.status === 'authorized',
    'Verified Google gaulecalculator@gmail.com with role=admin claim passes check',
    validClaimEval.reason
  );

  const withoutCustomClaimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: undefined,
  });
  assert(
    withoutCustomClaimEval.authorized === false && withoutCustomClaimEval.status === 'missing_claim',
    'Verified Google gaulecalculator@gmail.com WITHOUT role=admin custom claim is rejected (missing_claim)',
    withoutCustomClaimEval.reason
  );

  const legacySuperAdminClaimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'super_admin',
  });
  assert(
    legacySuperAdminClaimEval.authorized === false && legacySuperAdminClaimEval.status === 'missing_claim',
    'Verified Google gaulecalculator@gmail.com with legacy role=super_admin claim is rejected (requires admin)',
    legacySuperAdminClaimEval.reason
  );

  const imposterClaimEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'attacker-uid-002',
    email: 'attacker@gmail.com',
    emailVerified: true,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert(
    imposterClaimEval.authorized === false && imposterClaimEval.status === 'email_mismatch',
    'Wrong email WITH role=admin claim is rejected as email_mismatch',
    imposterClaimEval.reason
  );

  const unverifiedEmailEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    emailVerified: false,
    signInProvider: 'google.com',
    claimRole: 'admin',
  });
  assert(
    unverifiedEmailEval.authorized === false,
    'Unverified email is rejected even if role=admin claim is present',
    unverifiedEmailEval.reason
  );

  const nonGoogleProviderEval = evaluateSuperAdminClaimsSnapshot({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    emailVerified: true,
    signInProvider: 'password',
    claimRole: 'admin',
  });
  assert(
    nonGoogleProviderEval.authorized === false,
    'Non-Google sign-in provider is rejected for Super Admin access',
    nonGoogleProviderEval.reason
  );

  // Legacy password / offline bypass must fail closed and log security event
  const legacyPassAttempt = await superAdminAuth.authenticateWithCredentials(
    SUPER_ADMIN_EMAIL,
    'AnyPassphrase!2026'
  );
  assert(
    legacyPassAttempt.success === false && adminRoleManager.isSuperAdmin() === false,
    'Legacy password/offline Super Admin bypass permanently disabled and fail-closed',
    legacyPassAttempt.error || 'Blocked'
  );

  // --------------------------------------------------------------------------
  // GROUP 5: Strict Session Grant Guards & Inactivity Auto-Lock
  // --------------------------------------------------------------------------
  console.log('\n[TEST GROUP 5] Session Grant Guards & Inactivity Auto-Lock');

  const now = Date.now();
  const rejectedForeignGrant = adminRoleManager.grantVerifiedSuperAdminSession({
    uid: 'wrong-uid',
    email: 'attacker@gmail.com',
    authMethod: 'firebase_online',
    unlockedAt: now,
    expiresAt: now + 5 * 60_000,
    lastActivityAt: now,
  });
  assert(
    rejectedForeignGrant === false && adminRoleManager.isSuperAdmin() === false,
    'grantVerifiedSuperAdminSession rejects any email other than gaulecalculator@gmail.com',
    'Foreign email rejected'
  );

  const rejectedOfflineGrant = adminRoleManager.grantVerifiedSuperAdminSession({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    authMethod: 'offline_vault' as any,
    unlockedAt: now,
    expiresAt: now + 5 * 60_000,
    lastActivityAt: now,
  });
  assert(
    rejectedOfflineGrant === false && adminRoleManager.isSuperAdmin() === false,
    'grantVerifiedSuperAdminSession rejects non-online auth methods',
    'Offline bypass rejected'
  );

  const validOnlineGrant = adminRoleManager.grantVerifiedSuperAdminSession(
    {
      uid: 'owner-uid-001',
      email: SUPER_ADMIN_EMAIL,
      authMethod: 'firebase_online',
      unlockedAt: now,
      expiresAt: now + 10 * 60_000,
      lastActivityAt: now,
    },
    ownerStandardProfile
  );
  assert(
    validOnlineGrant === true && superAdminAuth.isSessionValid() === true,
    'Verified online Google Super Admin session activates cleanly',
    'Active Super Admin session validated'
  );

  // Simulate inactivity expiration
  adminRoleManager.grantVerifiedSuperAdminSession({
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    authMethod: 'firebase_online',
    unlockedAt: now - 15 * 60_000,
    expiresAt: now + 60_000,
    lastActivityAt: now - 10 * 60_000,
  });
  const validAfterIdle = superAdminAuth.isSessionValid();
  assert(
    validAfterIdle === false && adminRoleManager.isSuperAdmin() === false,
    'Expired inactivity window automatically locks Super Admin session (AUTO_LOCK)',
    'Session auto-locked & privileges cleared'
  );

  const rawSecLogs = mockStorage.getItem('ghaule_super_admin_security_logs_v1') || '';
  assert(
    rawSecLogs.includes('AUTO_LOCK') && rawSecLogs.includes('UNAUTHORIZED_ACCESS'),
    'Security audit log captures UNAUTHORIZED_ACCESS and AUTO_LOCK events',
    'Security audit log entries verified'
  );

  // --------------------------------------------------------------------------
  // GROUP 6: Protected Config Authorization & Normal Offline Data Preservation
  // --------------------------------------------------------------------------
  console.log('\n[TEST GROUP 6] Privilege Separation & Offline Data Preservation');

  const customerKey = 'ghaule_u_normal_cust_01_customers';
  const milkKey = 'ghaule_u_normal_cust_01_milk_diary';
  const sampleCustomers = JSON.stringify([{ id: 'c1', name: 'Sita Devi', balance: 4500 }]);
  const sampleMilk = JSON.stringify([{ id: 'm1', liters: 12.5, amount: 950 }]);
  mockStorage.setItem(customerKey, sampleCustomers);
  mockStorage.setItem(milkKey, sampleMilk);

  assert(
    securityLogManager.getLogs().length === 0,
    'Normal users cannot read Super Admin security logs (returns empty array)',
    'Logs hidden cleanly from non-admin'
  );

  const unauthBrand = await appConfigManager.updateBranding({ appTitle: 'Hacked App' });
  const unauthFeat = await appConfigManager.updateFeatureAvailability({ disableHamroPasal: true });
  const unauthMaint = await appConfigManager.updateMaintenanceAndUpdates({ maintenanceMode: true });
  const unauthRates = await goldSilverRateManager.updateRates({ gold_rate_per_tola: 1 }, null);

  assert(
    !unauthBrand.success && !unauthFeat.success && !unauthMaint.success && !unauthRates.success,
    'Normal users are blocked from modifying branding, features, maintenance, and market rates',
    'All unauthorized mutations rejected cleanly'
  );

  // Re-grant verified Super Admin session and verify admin controls work
  const tNow = Date.now();
  const runtimeSession: SuperAdminSession = {
    uid: 'owner-uid-001',
    email: SUPER_ADMIN_EMAIL,
    authMethod: 'firebase_online',
    unlockedAt: tNow,
    expiresAt: tNow + 10 * 60_000,
    lastActivityAt: tNow,
  };
  adminRoleManager.grantVerifiedSuperAdminSession(runtimeSession, ownerStandardProfile);

  const authBrand = await appConfigManager.updateBranding({
    appTitle: 'GAULE CALCULATOR PRO',
    appSubtitle: 'Official Smart Ledger',
  });
  const authFeat = await appConfigManager.updateFeatureAvailability({
    disabledToolIds: ['cement-sand'],
  });
  const authMaint = await appConfigManager.updateMaintenanceAndUpdates({
    maintenanceMode: false,
    latestAppVersion: '2.6.0',
  });
  const authSec = await appConfigManager.updateSecurityPolicy({
    inactivityTimeoutMinutes: 3,
  });
  const authBackup = await appConfigManager.updateBackupPolicy({
    allowCloudSync: true,
    allowUserExport: true,
  });

  assert(
    authBrand.success && authFeat.success && authMaint.success && authSec.success && authBackup.success,
    'Verified Super Admin can manage branding, features, security, backup policy & updates',
    `New title: ${appConfigManager.getBranding().appTitle}`
  );

  assert(
    SUPPORTED_CALENDAR_YEARS.includes(2083) &&
      SUPPORTED_CALENDAR_YEARS.includes(2084) &&
      SUPPORTED_CALENDAR_YEARS.includes(2085),
    'BS Calendar 2083, 2084, 2085 supported cleanly',
    SUPPORTED_CALENDAR_YEARS.join(', ')
  );

  await calendarVersionManager.updateDayEntry(2084, 1, 1, { festivals: '२०८४ नववर्ष' }, ownerStandardProfile);
  const snap = await calendarVersionManager.createBackup(2084, 'Pre-edit snapshot', ownerStandardProfile);
  await calendarVersionManager.updateDayEntry(2084, 1, 1, { festivals: 'CORRUPTED' }, ownerStandardProfile);
  const restored = await calendarVersionManager.restoreBackup(snap.id, ownerStandardProfile);
  assert(
    restored.success && calendarVersionManager.getDayEntry(2084, 1, 1)?.festivals === '२०८४ नववर्ष',
    'Calendar snapshot backup & point-in-time restore verified',
    '2084 snapshot restored without affecting 2083/2085'
  );

  // --------------------------------------------------------------------------
  // GROUP 7: Secure Logout & User Offline Data Preservation
  // --------------------------------------------------------------------------
  console.log('\n[TEST GROUP 7] Secure Logout & User Data Preservation');

  await superAdminAuth.logoutSuperAdmin();

  assert(
    adminRoleManager.isSuperAdmin() === false &&
      adminRoleManager.getCurrentRole() === 'user' &&
      superAdminAuth.isSessionValid() === false,
    'Secure logout immediately revokes all Super Admin privileges',
    'Returned cleanly to standard "user" mode'
  );

  assert(
    mockStorage.getItem(customerKey) === sampleCustomers &&
      mockStorage.getItem(milkKey) === sampleMilk,
    'Normal user offline calculator/Khata/Milk Diary data remains 100% intact across admin login & logout',
    'Customer & milk ledger records preserved untouched'
  );

  const total = testResults.length;
  const passed = testResults.filter((r) => r.passed).length;
  const failed = total - passed;

  console.log('\n==================================================================');
  console.log(`TOTAL TESTS: ${total} | PASSED: ${passed} | FAILED: ${failed}`);
  console.log(failed === 0 ? 'STATUS: ALL SECURITY TESTS PASSED ✔' : 'STATUS: SOME TESTS FAILED ✘');
  console.log('==================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal test suite error:', err);
  process.exit(1);
});
