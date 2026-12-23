import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
  localStorage: localMem,
  sessionStorage: sessionMem,
  atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
  btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

const { DEFAULT_DAIRY_PROFILE, dairyBranding, sanitizeDemoMobile } = await import(
  '../utils/dairyBranding'
);
const { DEFAULT_DAIRY_MOBILE } = await import('../utils/billBrandingResolver');
const { COUNTRY_CODES } = await import('../utils/authManager');
const {
  getStoredMilkCustomers,
  getStoredDailyMilkRecords,
  getStoredMilkPayments,
} = await import('../utils/milkManagementStorage');
const { pasalStorage } = await import('../hamroPasal/storage/pasalStorage');
const {
  getStoredHistory,
  getStoredNotes,
  getStoredByajLedger,
} = await import('../utils/storage');
const { createEmptyBankDatabase } = await import('../bankInvestment/db');
const { generateGauleDoodhWhatsAppText, resolveGauleDoodhBrand } = await import(
  '../utils/gauleDoodhBillEngine'
);
const { buildGauleDoodhBillPrintHTML, createDuePaymentReminderMessage } = await import(
  '../utils/milkExportUtils'
);
const { buildMilkBillEscPos, buildUniversalReceiptEscPos } = await import(
  '../utils/thermalEscPosBuilder'
);
const { formatWhatsAppBillText } = await import('../utils/universalReceiptEngine');

test('DEFAULT_DAIRY_PROFILE and DEFAULT_DAIRY_MOBILE do not contain demo phone numbers', () => {
  assert.equal(DEFAULT_DAIRY_PROFILE.mobile, '');
  assert.equal(DEFAULT_DAIRY_MOBILE, '');
  assert.equal(sanitizeDemoMobile('९८००००००००'), '');
  assert.equal(sanitizeDemoMobile('9800000000'), '');
  assert.equal(sanitizeDemoMobile('98XXXXXXXX'), '');
  assert.equal(sanitizeDemoMobile('98xxxxxxxx'), '');
});

test('dairyBranding strips legacy cached demo mobile numbers on read, save, and cloud apply', () => {
  localMem.clear();
  localMem.setItem(
    'ghaule_dairy_branding_profile_v1',
    JSON.stringify({
      dairyName: 'Custom Dairy',
      proprietorName: 'Owner',
      mobile: '९८००००००००',
      address: 'Pokhara',
    })
  );
  assert.equal(dairyBranding.getProfile().mobile, '');

  dairyBranding.saveProfile({
    ...DEFAULT_DAIRY_PROFILE,
    dairyName: 'Custom Dairy',
    mobile: '9800000000',
  });
  assert.equal(dairyBranding.getProfile().mobile, '');

  dairyBranding.applyCloudBranding(
    {
      ...DEFAULT_DAIRY_PROFILE,
      dairyName: 'Cloud Dairy',
      mobile: '९८००००००००',
      updatedAt: Date.now() + 10000,
    },
    undefined
  );
  assert.equal(dairyBranding.getProfile().mobile, '');
});

test('COUNTRY_CODES contain no demo phone samples', () => {
  for (const country of COUNTRY_CODES) {
    assert.equal(
      country.sample,
      '',
      `COUNTRY_CODES[${country.code}] still has sample value "${country.sample}"`
    );
  }
});

test('Fresh storage modules initialize completely empty without demo records', () => {
  localMem.clear();
  sessionMem.clear();

  assert.deepEqual(getStoredMilkCustomers(), []);
  assert.deepEqual(getStoredDailyMilkRecords(), []);
  assert.deepEqual(getStoredMilkPayments(), []);
  assert.deepEqual(pasalStorage.getShops(), []);
  assert.deepEqual(getStoredHistory(), []);
  assert.deepEqual(getStoredNotes(), []);
  assert.deepEqual(getStoredByajLedger(), []);

  const bankDb = createEmptyBankDatabase();
  assert.deepEqual(bankDb.bankAccounts, []);
  assert.deepEqual(bankDb.loans, []);
  assert.deepEqual(bankDb.incomeExpenses, []);
  assert.deepEqual(bankDb.sips, []);
});

test('Bills, print HTML, ESC/POS, and WhatsApp reminders never leak demo phone numbers', () => {
  localMem.clear();
  const legacyBrand = {
    ...DEFAULT_DAIRY_PROFILE,
    mobile: '९८००००००००',
  };
  const resolvedBrand = resolveGauleDoodhBrand(legacyBrand);
  assert.equal(resolvedBrand.mobile, '');

  const summary: any = {
    billNumber: 'GD-101',
    billTitle: 'Milk Bill',
    customer: { id: 'c1', name: 'Customer A', mobile: '', address: '' },
    generatedDate: { bsDisplayShort: '2083-01-01', adDisplay: '2026-04-14' },
    startDate: { bsDisplayShort: '2083-01-01', adDisplay: '2026-04-14' },
    endDate: { bsDisplayShort: '2083-01-30', adDisplay: '2026-05-13' },
    totalCalendarDays: 30,
    totalMilkSupplyDays: 10,
    morningSupplyDays: 10,
    eveningSupplyDays: 0,
    totalLossDays: 0,
    morningMilk: { liters: 10, labelEn: '10 L', labelNe: '१० लि.' },
    eveningMilk: { liters: 0, labelEn: '0 L', labelNe: '० लि.' },
    totalMilk: { liters: 10, labelEn: '10 L', labelNe: '१० लि.' },
    primaryRatePerLtr: 80,
    eveningRatePerLtr: 0,
    hasMultipleRates: false,
    rateBreakdown: [{ ratePerLtr: 80, litersAndMl: { liters: 10, labelEn: '10 L' }, amount: 800 }],
    rateDisplayText: 'Rs 80/L',
    totalMilkAmount: 800,
    previousOutstandingBalance: 0,
    priorAdvanceCreditApplied: 0,
    paymentHistory: [],
    totalAmountPaid: 0,
    advancePaymentsInPeriod: 0,
    totalAdvanceAdjusted: 0,
    advanceCreditRemaining: 0,
    netPayableBeforeCurrentPayments: 800,
    finalRemainingDue: 800,
    status: 'due',
  };

  const waText = generateGauleDoodhWhatsAppText(summary, legacyBrand);
  const printHtml = buildGauleDoodhBillPrintHTML(summary, legacyBrand);
  const escMilk = Buffer.from(buildMilkBillEscPos(summary, resolvedBrand, '58mm')).toString('latin1');
  const reminderMsg = createDuePaymentReminderMessage(
    { id: 'c1', name: 'Customer A', mobile: '', startBsDate: '2083-01-01', startDateISO: '2026-04-14', morningMilk: 1, eveningMilk: 0, milkRate: 80, status: 'active' } as any,
    800,
    10
  );
  const universalBill: any = {
    id: 'B1',
    billNumber: 'SH-1',
    moduleType: 'shop',
    moduleTitle: 'Shop Bill',
    customerName: 'Customer A',
    dateAD: '2026-04-14',
    dateBS: '२०८३-०१-०१',
    createdAt: Date.now(),
    items: [{ description: 'Item', quantity: 1, unit: 'pc', rate: 100, subtotal: 100 }],
    subtotal: 100,
    discount: 0,
    totalAmount: 100,
    paidAmount: 100,
    remainingDue: 0,
    paymentStatus: 'PAID',
    branding: legacyBrand,
  };
  const waUniversal = formatWhatsAppBillText(universalBill, 'ne');
  const escUniversal = Buffer.from(
    buildUniversalReceiptEscPos(universalBill, legacyBrand, '58mm')
  ).toString('latin1');

  for (const output of [waText, printHtml, escMilk, reminderMsg, waUniversal, escUniversal]) {
    assert.equal(output.includes('९८००००००००'), false, 'Found Devanagari demo mobile in bill output');
    assert.equal(output.includes('9800000000'), false, 'Found ASCII demo mobile in bill output');
  }
});

test('Production UI and utils contain zero leftover demo phone numbers or demo person placeholders', () => {
  const root = process.cwd();
  const walkTs = (dir: string, acc: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tests' || entry.name === 'node_modules' || entry.name === 'dist') continue;
        walkTs(full, acc);
      } else if (
        (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.includes('TestSuite')
      ) {
        acc.push(full);
      }
    }
    return acc;
  };

  const bannedLiterals = [
    '9841234567',
    'TXN-9812',
    'Shrestha Kirana Store',
    'Ram Bahadur Thapa',
    'राम बहादुर थापा',
    'राम बहादुर श्रेष्ठ',
    'उदा: Raju',
    'testing Raju',
  ];

  const files = walkTs(path.join(root, 'src'));
  for (const file of files) {
    const rel = path.relative(root, file);
    const content = fs.readFileSync(file, 'utf8');

    for (const literal of bannedLiterals) {
      assert.equal(
        content.includes(literal),
        false,
        `Found forbidden demo literal "${literal}" in ${rel}`
      );
    }

    if (rel !== 'src/utils/dairyBranding.ts') {
      for (const demoMobile of ['९८००००००००', '9800000000', '98XXXXXXXX', '98xxxxxxxx']) {
        assert.equal(
          content.includes(demoMobile),
          false,
          `Found demo mobile "${demoMobile}" in ${rel}`
        );
      }
    }
  }

  // Real developer support details in PrivacyPolicyModal.tsx must remain intact
  const policyModal = fs.readFileSync(
    path.join(root, 'src/components/privacy/PrivacyPolicyModal.tsx'),
    'utf8'
  );
  assert.ok(policyModal.includes('RAJAN KUMAR THAKUR'));
  assert.ok(policyModal.includes('+9779845723493'));
});

test.after(() => {
  setTimeout(() => process.exit(0), 20);
});
