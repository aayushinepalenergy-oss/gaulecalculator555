/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Verification Suite for the 4-Method Firebase Authentication System:
 * 1. Phone Auth helpers (COUNTRY_CODES, normalizePhoneNumber, isValidPhoneNumber, formatPhoneDisplay)
 * 2. Phone OTP & validation guards (missing phone, invalid phone, invalid OTP, expired confirmation)
 * 3. Phone, OTP, reCAPTCHA, Quota & Account Linking Firebase error mappings
 * 4. Anonymous / Guest offline login & Guest Upgrade validation guards
 * 5. End-to-end Guest -> Registered account data migration across Khata, Notes, History, Branding & Milk v2
 */

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
}

const localMem = new MemoryStorage();
const sessionMem = new MemoryStorage();

(globalThis as any).localStorage = localMem;
(globalThis as any).sessionStorage = sessionMem;
(globalThis as any).window = {
  location: { hostname: 'gen-lang-client-0255150793.firebaseapp.com', origin: 'https://gen-lang-client-0255150793.firebaseapp.com' },
  localStorage: localMem,
  sessionStorage: sessionMem,
  atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
  btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
  addEventListener: () => {},
  removeEventListener: () => {},
};
if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true },
    configurable: true,
    writable: true,
  });
}

let passed = 0;
let failed = 0;

function assert(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++;
    console.log(`[PASS] ${name}`);
  } else {
    failed++;
    console.error(`[FAIL] ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function run() {
  const {
    authManager,
    COUNTRY_CODES,
    normalizePhoneNumber,
    isValidPhoneNumber,
    formatPhoneDisplay,
  } = await import('../utils/authManager');

  // 1. Country codes & Phone Normalization
  assert('1.1 COUNTRY_CODES includes Nepal (+977) & India (+91)',
    COUNTRY_CODES.some((c) => c.dial === '+977') && COUNTRY_CODES.some((c) => c.dial === '+91')
  );
  assert('1.2 Normalizes Nepal mobile with leading 0',
    normalizePhoneNumber('+977', '09841234567') === '+9779841234567'
  );
  assert('1.3 Normalizes Nepal mobile when user repeats 977 prefix',
    normalizePhoneNumber('+977', '9779841234567') === '+9779841234567'
  );
  assert('1.4 Preserves pasted E.164 format',
    normalizePhoneNumber('+977', '+91 98765-43210') === '+919876543210'
  );
  assert('1.5 Validates Nepal 10-digit & India 10-digit E.164 numbers',
    isValidPhoneNumber('+9779841234567') === true &&
    isValidPhoneNumber('+919876543210') === true &&
    isValidPhoneNumber('+97798412') === false &&
    isValidPhoneNumber('9841234567') === false
  );
  assert('1.6 Formats Nepal & India phone display cleanly',
    formatPhoneDisplay('+9779841234567') === '+977 984-123-4567' &&
    formatPhoneDisplay('+919876543210') === '+91 98765 43210'
  );

  // 2. Phone OTP Validation Guards
  const missingPhoneRes = await authManager.sendPhoneOtp('+977', '   ', 'signin');
  assert('2.1 Empty phone rejected with auth/missing-phone-number',
    missingPhoneRes.success === false && missingPhoneRes.errorInfo?.code === 'auth/missing-phone-number'
  );

  const badPhoneRes = await authManager.sendPhoneOtp('+977', '1234', 'signin');
  assert('2.2 Invalid short phone rejected with auth/invalid-phone-number',
    badPhoneRes.success === false && badPhoneRes.errorInfo?.code === 'auth/invalid-phone-number'
  );

  const shortOtpRes = await authManager.verifyPhoneOtp('123');
  assert('2.3 Non-6-digit OTP rejected cleanly',
    shortOtpRes.success === false && shortOtpRes.errorInfo?.code === 'auth/invalid-verification-code'
  );

  const expiredOtpRes = await authManager.verifyPhoneOtp('123456');
  assert('2.4 Missing confirmation session returns auth/code-expired',
    expiredOtpRes.success === false && expiredOtpRes.errorInfo?.code === 'auth/code-expired'
  );

  // 3. Phone, OTP, reCAPTCHA & Linking Error Mapping
  assert('3.1 auth/invalid-phone-number mapped cleanly',
    authManager.parseAuthError({ code: 'auth/invalid-phone-number' }).message.includes('Invalid mobile number')
  );
  assert('3.2 auth/invalid-verification-code mapped cleanly',
    authManager.parseAuthError({ code: 'auth/invalid-verification-code' }).message.includes('Incorrect 6-digit OTP')
  );
  assert('3.3 auth/code-expired mapped to Session Expired',
    authManager.parseAuthError({ code: 'auth/code-expired' }).category === 'Session Expired'
  );
  assert('3.4 auth/quota-exceeded mapped cleanly',
    authManager.parseAuthError({ code: 'auth/quota-exceeded' }).message.includes('SMS verification quota')
  );
  assert('3.5 auth/captcha-check-failed mapped cleanly',
    authManager.parseAuthError({ code: 'auth/captcha-check-failed' }).message.includes('reCAPTCHA')
  );
  assert('3.6 auth/credential-already-in-use mapped cleanly',
    authManager.parseAuthError({ code: 'auth/credential-already-in-use' }).message.includes('already linked')
  );

  // 4. Anonymous / Guest Offline Fallback & Upgrade Validation
  const origOnline = navigator.onLine;
  try {
    Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
    const offlineAnon = await authManager.loginAsAnonymous();
    assert('4.1 Offline loginAsAnonymous falls back cleanly to isolated Guest session',
      offlineAnon.success === true && offlineAnon.user?.provider === 'guest' && offlineAnon.user?.isGuest === true
    );
  } finally {
    Object.defineProperty(globalThis.navigator, 'onLine', { value: origOnline, configurable: true });
  }

  const upgBadEmail = await authManager.upgradeGuestWithEmailPassword('Ram Thapa', 'not-email', 'Strong#123', 'Strong#123');
  assert('4.2 Guest->Email upgrade validates email format',
    upgBadEmail.success === false && upgBadEmail.errorInfo?.code === 'auth/invalid-email'
  );
  const upgMismatch = await authManager.upgradeGuestWithEmailPassword('Ram Thapa', 'ram@gmail.com', 'Strong#123', 'Other#123');
  assert('4.3 Guest->Email upgrade validates password match',
    upgMismatch.success === false && upgMismatch.errorInfo?.code === 'auth/password-mismatch'
  );

  // 5. End-to-End Guest -> Registered User Data Migration (Zero Data Loss + No Duplicates)
  localMem.clear();
  const guestSessionId = 'anon_uid_101';
  const oldUid = 'anon_uid_101';
  const targetUid = 'perm_uid_999';
  const srcPrefix = `ghaule_gst_${guestSessionId}_`;
  const dstPrefix = `ghaule_u_${targetUid}_`;

  // Seed guest partition data
  localMem.setItem(`${srcPrefix}notes`, JSON.stringify([
    { id: 'note-1', title: 'Dairy Rate', content: 'Rs 75/L', updatedAt: 1000 },
    { id: 'note-2', title: 'Village Shop', content: 'Paid 500', updatedAt: 2000 },
  ]));
  localMem.setItem(`${srcPrefix}calc_history`, JSON.stringify([
    { id: 'hist-1', type: 'milk', input: '12L * 75', result: '900', timestamp: 3000 },
  ]));
  localMem.setItem(`${srcPrefix}customers`, JSON.stringify([
    { id: 'cust-1', name: 'Sita Devi', phone: '9800000001', balance: 1500 },
  ]));
  localMem.setItem(`${srcPrefix}milk_diary`, JSON.stringify([
    { id: 'md-1', liters: 10, fat: 4.5, total: 750 },
  ]));
  localMem.setItem(`${srcPrefix}byaj_ledger`, JSON.stringify([
    { id: 'byaj-1', borrower: 'Hari', principal: 50000, rate: 2 },
  ]));
  localMem.setItem(`${srcPrefix}currency`, 'NPR');
  localMem.setItem(`${srcPrefix}lang`, 'ne');
  localMem.setItem(`${srcPrefix}pinned_tools`, JSON.stringify(['milk', 'byaj']));
  localMem.setItem(`${srcPrefix}recent_tools`, JSON.stringify(['milk']));
  localMem.setItem(`${srcPrefix}dairy_branding_profile_v1`, JSON.stringify({ dairyName: 'Himalayan Dairy', phone: '9841000000' }));

  // Seed Advanced Milk Management Module v2 keys under oldUid
  localMem.setItem(`ghaule_milk_customers_v2_${oldUid}`, JSON.stringify([
    { id: 'mc-1', name: 'Gopal', phone: '9811111111' },
    { id: 'mc-dup', name: 'Existing Guest Copy', phone: '9822222222' },
  ]));
  localMem.setItem(`ghaule_milk_daily_records_v2_${oldUid}`, JSON.stringify([
    { id: 'dr-1', customerId: 'mc-1', morningLiters: 5, amount: 350 },
  ]));
  localMem.setItem(`ghaule_milk_payments_v2_${oldUid}`, JSON.stringify([
    { id: 'pay-1', customerId: 'mc-1', amount: 350 },
  ]));

  // Seed pre-existing record on targetUid to verify merge & deduplication
  localMem.setItem(`${dstPrefix}notes`, JSON.stringify([
    { id: 'note-1', title: 'Existing Target Note', content: 'Keep target', updatedAt: 500 },
  ]));
  localMem.setItem(`ghaule_milk_customers_v2_${targetUid}`, JSON.stringify([
    { id: 'mc-dup', name: 'Existing Target Copy', phone: '9822222222' },
  ]));

  const migrationResult = authManager.migrateGuestDataToUser(guestSessionId, oldUid, targetUid);

  const migratedNotes = JSON.parse(localMem.getItem(`${dstPrefix}notes`) || '[]');
  const migratedHist = JSON.parse(localMem.getItem(`${dstPrefix}calc_history`) || '[]');
  const migratedCust = JSON.parse(localMem.getItem(`${dstPrefix}customers`) || '[]');
  const migratedDiary = JSON.parse(localMem.getItem(`${dstPrefix}milk_diary`) || '[]');
  const migratedByaj = JSON.parse(localMem.getItem(`${dstPrefix}byaj_ledger`) || '[]');
  const migratedBranding = JSON.parse(localMem.getItem(`${dstPrefix}dairy_branding_profile_v1`) || '{}');
  const migratedMilkCust = JSON.parse(localMem.getItem(`ghaule_milk_customers_v2_${targetUid}`) || '[]');
  const migratedMilkRecords = JSON.parse(localMem.getItem(`ghaule_milk_daily_records_v2_${targetUid}`) || '[]');
  const migratedMilkPayments = JSON.parse(localMem.getItem(`ghaule_milk_payments_v2_${targetUid}`) || '[]');

  assert('5.1 Migration reports migrated keys & records > 0',
    migrationResult.migratedKeys >= 10 && migrationResult.migratedRecords >= 7
  );
  assert('5.2 Notes merged without duplicating existing note-1',
    migratedNotes.length === 2 &&
    migratedNotes.some((n: any) => n.id === 'note-1' && n.title === 'Existing Target Note') &&
    migratedNotes.some((n: any) => n.id === 'note-2')
  );
  assert('5.3 Calculation history, Customers, Milk Diary, Byaj Ledger migrated 100%',
    migratedHist.length === 1 &&
    migratedCust.length === 1 &&
    migratedDiary.length === 1 &&
    migratedByaj.length === 1
  );
  assert('5.4 Settings, Language, Currency & Dairy Branding preserved',
    localMem.getItem(`${dstPrefix}currency`) === 'NPR' &&
    localMem.getItem(`${dstPrefix}lang`) === 'ne' &&
    migratedBranding.dairyName === 'Himalayan Dairy'
  );
  assert('5.5 Milk Management v2 customers, daily records & payments merged cleanly without duplicates',
    migratedMilkCust.length === 2 &&
    migratedMilkCust.some((c: any) => c.id === 'mc-dup' && c.name === 'Existing Target Copy') &&
    migratedMilkRecords.length === 1 &&
    migratedMilkPayments.length === 1
  );

  // 6. Single Super Admin custom claim + verified Google identity checks
  const { adminRoleManager, evaluateSuperAdminClaimsSnapshot, SUPER_ADMIN_EMAIL } = await import(
    '../utils/adminRoleManager'
  );
  assert('6.1 Only verified Google gaulecalculator@gmail.com WITH role=admin passes Admin check',
    evaluateSuperAdminClaimsSnapshot({
      uid: 'sa-uid-1',
      email: SUPER_ADMIN_EMAIL,
      emailVerified: true,
      signInProvider: 'google.com',
      claimRole: 'admin',
    }).authorized === true &&
    evaluateSuperAdminClaimsSnapshot({
      uid: 'sa-uid-1',
      email: SUPER_ADMIN_EMAIL,
      emailVerified: true,
      signInProvider: 'google.com',
    }).authorized === false &&
    evaluateSuperAdminClaimsSnapshot({
      uid: 'other-uid-1',
      email: 'random@gmail.com',
      emailVerified: true,
      signInProvider: 'google.com',
      claimRole: 'admin',
    }).authorized === false
  );
  const guestRoleCheck = await adminRoleManager.verifyAndSyncRole({
    uid: 'anon-guest-1',
    name: 'Guest',
    email: 'guest@example.com',
    provider: 'anonymous',
    isGuest: true,
    isAnonymous: true,
    accountStatus: 'guest',
    createdAt: Date.now(),
    lastLogin: Date.now(),
  });
  assert('6.2 Guest / Anonymous users never elevate to Super Admin',
    guestRoleCheck === 'user' && adminRoleManager.isSuperAdmin() === false
  );
  assert('6.3 Role diagnostic accurately reports guest status and auth/operation-not-allowed includes Console providers URL',
    adminRoleManager.getLastRoleDiagnostic().status === 'guest' &&
    Boolean(authManager.parseAuthError({ code: 'auth/operation-not-allowed' }).consoleUrl?.includes('/authentication/providers')) &&
    adminRoleManager.isAuthorizedAdminIdentity('random.user@example.com') === false &&
    adminRoleManager.isAuthorizedAdminIdentity('gaulecalculator@gmail.com') === true
  );

  const smsRegionErr = authManager.parseAuthError({
    code: 'auth/operation-not-allowed',
    message: 'OPERATION_NOT_ALLOWED : SMS unable to be sent until this region enabled by the app developer.',
  });
  const phoneCtxErr = authManager.parseAuthError({
    code: 'auth/operation-not-allowed',
    context: 'phone',
  });
  assert('6.4 SMS Region Policy & Phone auth/operation-not-allowed map to Authentication Settings URL and clear SMS guidance',
    Boolean(smsRegionErr.settingsUrl?.includes('/authentication/settings')) &&
    smsRegionErr.message.includes('SMS Region Policy') &&
    Boolean(phoneCtxErr.settingsUrl?.includes('/authentication/settings')) &&
    Boolean(phoneCtxErr.consoleUrl?.includes('/authentication/providers')) &&
    phoneCtxErr.message.includes('SMS Region Policy')
  );

  // 7. One-Time Phone Lock, 100% Verify Profile Lock & Universal Identity Stamping
  const {
    getProfileVerificationState,
    getActiveUserSlipIdentity,
    appendUserIdentityToShareText,
  } = await import('../utils/userIdentityHelper');
  const { formatWhatsAppBillText } = await import('../utils/universalReceiptEngine');

  localMem.clear();
  const baseUser = {
    uid: 'user_identity_test_1',
    name: 'User',
    email: 'farmer@example.com',
    provider: 'email' as const,
    isGuest: false,
    isAnonymous: false,
    accountStatus: 'active' as const,
    createdAt: Date.now(),
    lastLogin: Date.now(),
  };
  localMem.setItem('ghaule_active_account', JSON.stringify(baseUser));
  (authManager as any).activeUser = baseUser;

  const phoneSetRes = await authManager.updateUserProfileIdentity({
    name: 'Ramesh Thapa',
    phoneNumber: '+9779841001122',
  });
  const afterPhoneState = getProfileVerificationState(phoneSetRes.user);
  assert('7.1 Setting phone number locks phone permanently (phoneLocked = true) while partial profile remains 50%',
    phoneSetRes.success === true &&
    phoneSetRes.user?.phoneLocked === true &&
    phoneSetRes.user?.profileLocked === false &&
    afterPhoneState.isPhoneLocked === true &&
    afterPhoneState.percentage === 50
  );

  const changePhoneRes = await authManager.updateUserProfileIdentity({
    phoneNumber: '+9779800009999',
  });
  assert('7.2 Subsequent phone change is rejected and original phone stays intact',
    changePhoneRes.success === false &&
    Boolean(changePhoneRes.error?.includes('Phone number cannot be changed once set')) &&
    authManager.getCurrentUser()?.phoneNumber === '+9779841001122'
  );

  const samplePhoto = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBD';
  const completeRes = await authManager.updateUserProfileIdentity({
    address: 'Pokhara-8, Kaski',
    photoURL: samplePhoto,
  });
  const fullState = getProfileVerificationState(completeRes.user);
  assert('7.3 Completing Photo + Name + Phone + Address marks 100% Verify and locks full profile',
    completeRes.success === true &&
    completeRes.lockedNow === true &&
    completeRes.user?.profileLocked === true &&
    fullState.percentage === 100 &&
    fullState.is100Verified === true &&
    fullState.isProfileLocked === true
  );

  const lockedNameRes = await authManager.updateUserDisplayName('Someone Else');
  const lockedEditRes = await authManager.updateUserProfileIdentity({
    name: 'Another Person',
    address: 'Kathmandu',
    photoURL: 'data:image/jpeg;base64,OTHER',
  });
  const currentAfterLock = authManager.getCurrentUser();
  assert('7.4 Locked 100% Verified profile rejects edits to Name, Phone, Address, and Photo',
    lockedNameRes.success === false &&
    lockedEditRes.success === false &&
    Boolean(lockedEditRes.error?.includes('locked')) &&
    currentAfterLock?.name === 'Ramesh Thapa' &&
    currentAfterLock?.phoneNumber === '+9779841001122' &&
    currentAfterLock?.address === 'Pokhara-8, Kaski' &&
    currentAfterLock?.photoURL === samplePhoto
  );

  const slipIdentity = getActiveUserSlipIdentity();
  const sharedText = appendUserIdentityToShareText('Test Hisab Total: Rs. 500', 'en');
  const billText = formatWhatsAppBillText(
    {
      id: 'bill_test_1',
      billNumber: 'G-9001',
      moduleType: 'shop',
      moduleTitle: 'Shop Cash Memo',
      customerName: 'Sita',
      customerMobile: '9811112222',
      customerAddress: 'Pokhara',
      dateBS: '2083/01/01',
      dateAD: '2026-04-14',
      createdAt: Date.now(),
      items: [{ description: 'Sugar 2kg', quantity: 2, unit: 'kg', rate: 100, subtotal: 200 }],
      subtotal: 200,
      discount: 0,
      totalAmount: 200,
      paidAmount: 200,
      remainingDue: 0,
      paymentStatus: 'PAID',
      paymentMethod: 'cash',
      branding: {
        dairyName: 'Ramesh Dairy',
        proprietorName: 'Ramesh Thapa',
        mobile: '+9779841001122',
        address: 'Pokhara-8, Kaski',
      },
    },
    'en'
  );
  assert('7.5 Universal slip identity & share/bill text include photo, name, phone, address & 100% Verified',
    slipIdentity.photoURL === samplePhoto &&
    slipIdentity.is100Verified === true &&
    sharedText.includes('Ramesh Thapa') &&
    sharedText.includes('+9779841001122') &&
    sharedText.includes('Pokhara-8, Kaski') &&
    sharedText.includes('100% Verified') &&
    billText.includes('Ramesh Thapa') &&
    billText.includes('+9779841001122') &&
    billText.includes('Pokhara-8, Kaski') &&
    billText.includes('100% Verified')
  );

  console.log(`\n✅ FOUR-METHOD AUTH TESTS: ${passed} PASSED, ${failed} FAILED`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Four-method auth test suite crashed:', err);
  process.exit(1);
});
