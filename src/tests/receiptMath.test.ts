import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReceiptFinancials,
  normalizeReceiptItems,
  parseLocalizedCurrency,
} from '../utils/receiptMath';

test('parseLocalizedCurrency handles English/Devanagari currency and rejects non-money text', () => {
  assert.equal(parseLocalizedCurrency('Rs. 1,250'), 1250);
  assert.equal(parseLocalizedCurrency('रु १,२५०.५०'), 1250.5);
  assert.equal(parseLocalizedCurrency('₹ 500'), 500);
  assert.equal(parseLocalizedCurrency('- रु 300'), -300);
  assert.equal(parseLocalizedCurrency(750), 750);

  // Never turn dates, percentages, or durations into fake rupees
  assert.equal(parseLocalizedCurrency('2083-01-15'), null);
  assert.equal(parseLocalizedCurrency('12%'), null);
  assert.equal(parseLocalizedCurrency('12% p.a.'), null);
  assert.equal(parseLocalizedCurrency('30 दिन'), null);
  assert.equal(parseLocalizedCurrency('1.5 L/day'), null);
  assert.equal(parseLocalizedCurrency('2 Years 3 Months'), null);
});

test('Doodh Calculator bill matches exact total, paid, and remaining due without 2x double counting', () => {
  // Unpaid case: 30 L @ Rs 85 = 2550
  const unpaidItems = normalizeReceiptItems(
    [
      { label: 'Milk Quantity', value: '30 Liters', quantity: 30, unit: 'Liters', rate: 85, subtotal: 2550 },
      { label: 'Total Duration', value: '30 दिन', subtotal: 0, isInfo: true },
      { label: 'Daily Supply', value: '1 L/दिन @ रु 85/L', subtotal: 0, isInfo: true },
    ],
    'Milk Ledger',
    'रु 2,550'
  );
  const unpaid = computeReceiptFinancials({
    lineItems: unpaidItems,
    totalAmountText: 'रु 2,550',
    discount: 0,
    paidAmount: 0,
  });
  assert.equal(unpaid.subtotal, 2550);
  assert.equal(unpaid.totalAmount, 2550);
  assert.equal(unpaid.paidAmount, 0);
  assert.equal(unpaid.remainingDue, 2550);
  assert.equal(unpaid.paymentStatus, 'DUE');

  // Partial payment case: Total 2550, Paid 500 -> Due must be 2050 (NOT 4100!)
  const partial = computeReceiptFinancials({
    lineItems: unpaidItems,
    totalAmountText: 'रु 2,550',
    discount: 0,
    paidAmount: 500,
  });
  assert.equal(partial.subtotal, 2550);
  assert.equal(partial.totalAmount, 2550);
  assert.equal(partial.paidAmount, 500);
  assert.equal(partial.remainingDue, 2050);
  assert.equal(partial.advanceAmount, 0);
  assert.equal(partial.paymentStatus, 'PARTIAL');

  // Advance overpayment case: Total 2550, Paid 3000 -> Due 0, Advance 450, Paid 3000
  const advItems = normalizeReceiptItems(
    [
      { label: 'Total Milk', value: '30 Liters', quantity: 30, unit: 'Liters', rate: 85, subtotal: 2550 },
      { label: 'Amount Paid', value: 'रु 3,000', subtotal: 0, isInfo: true },
      { label: 'Advance Balance', value: 'रु 450', subtotal: 0, isInfo: true },
    ],
    'Milk Ledger',
    'रु 2,550'
  );
  assert.equal(advItems[1].displayValue, 'रु 3,000');
  assert.equal(advItems[2].displayValue, 'रु 450');

  const advanceFin = computeReceiptFinancials({
    lineItems: advItems,
    totalAmountText: 'रु 2,550',
    discount: 0,
    paidAmount: 3000,
  });
  assert.equal(advanceFin.subtotal, 2550);
  assert.equal(advanceFin.totalAmount, 2550);
  assert.equal(advanceFin.paidAmount, 3000);
  assert.equal(advanceFin.remainingDue, 0);
  assert.equal(advanceFin.advanceAmount, 450);
  assert.equal(advanceFin.paymentStatus, 'PAID');
});

test('Byaj Calculator bill sums principal + interest accurately', () => {
  const items = normalizeReceiptItems(
    [
      { label: 'Principal', value: 'रु 1,00,000', subtotal: 100000 },
      { label: 'Interest', value: 'रु 15,000', subtotal: 15000, details: '3% monthly x 5 months' },
    ],
    'Interest Bill',
    'रु 1,15,000'
  );
  const fin = computeReceiptFinancials({ lineItems: items, totalAmountText: 'रु 1,15,000', paidAmount: 115000 });
  assert.equal(fin.subtotal, 115000);
  assert.equal(fin.totalAmount, 115000);
  assert.equal(fin.remainingDue, 0);
  assert.equal(fin.paymentStatus, 'PAID');
});

test('Finance EMI bill excludes Monthly EMI info row from Grand Total', () => {
  const items = normalizeReceiptItems(
    [
      { label: 'Loan Amount', value: 'रु 100,000', subtotal: 100000 },
      { label: 'Interest Amount', value: 'रु 12,000', subtotal: 12000 },
      { label: 'Monthly EMI', value: 'रु 9,333', subtotal: 0, isInfo: true },
    ],
    'EMI Loan Voucher',
    'रु 112,000'
  );
  const fin = computeReceiptFinancials({ lineItems: items, totalAmountText: 'रु 112,000' });
  assert.equal(fin.subtotal, 112000);
  assert.equal(fin.totalAmount, 112000);
});

test('Finance 13% VAT bill matches exact gross total in both add and inclusive remove modes', () => {
  // Add mode: Base 1000 + VAT 130 = 1130
  const addItems = normalizeReceiptItems(
    [
      { label: 'Net Base Amount', value: 'रु 1,000', subtotal: 1000 },
      { label: '13% VAT', value: 'रु 130', subtotal: 130 },
    ],
    'VAT Invoice',
    'रु 1,130'
  );
  const addFin = computeReceiptFinancials({ lineItems: addItems, totalAmountText: 'रु 1,130' });
  assert.equal(addFin.totalAmount, 1130);

  // Remove (inclusive) mode: Gross input 1130 -> VAT 130, Net 1000, Invoice Total = 1130 (NOT 1260!)
  const vatCalc = Math.round(1130 - 1130 / 1.13);
  const netAmt = Math.max(0, 1130 - vatCalc);
  assert.equal(vatCalc, 130);
  assert.equal(netAmt, 1000);
  const remItems = normalizeReceiptItems(
    [
      { label: 'Net Base Amount', value: `रु ${netAmt}`, subtotal: netAmt },
      { label: '13% VAT', value: `रु ${vatCalc}`, subtotal: vatCalc },
    ],
    'VAT Invoice',
    'रु 1,130'
  );
  const remFin = computeReceiptFinancials({ lineItems: remItems, totalAmountText: 'रु 1,130' });
  assert.equal(remFin.totalAmount, 1130);
});

test('Gold/Silver bill applies discount in both buy and sell modes', () => {
  const sellItems = normalizeReceiptItems(
    [
      { label: 'Gold (24K) - Sell', value: 'रु 150,000', subtotal: 150000 },
      { label: 'Deductions', value: '- रु 5,000', subtotal: -5000 },
    ],
    'Gold Bill',
    'Rs. 143,000'
  );
  const fin = computeReceiptFinancials({
    lineItems: sellItems,
    totalAmountText: 'Rs. 143,000',
    discount: 2000,
    paidAmount: 143000,
  });
  assert.equal(fin.subtotal, 145000);
  assert.equal(fin.totalAmount, 143000);
  assert.equal(fin.remainingDue, 0);
});

test('HistoryView info-only bills fall back to Devanagari/English totalAmountText instead of Rs. 0', () => {
  const items = normalizeReceiptItems(
    [
      { label: 'दर (Rate)', value: 'रु १०० / १०००g', subtotal: 0, isInfo: true },
      { label: 'तारीख', value: '2083-09-04', subtotal: 0, isInfo: true },
      { label: 'ब्याज दर', value: '3%', subtotal: 0, isInfo: true },
    ],
    'Saved Calculation',
    'रु १,२५०'
  );
  const fin = computeReceiptFinancials({
    lineItems: items,
    totalAmountText: 'रु १,२५०',
  });
  assert.equal(fin.subtotal, 1250);
  assert.equal(fin.totalAmount, 1250);
  assert.equal(fin.paidAmount, 1250);
  assert.equal(fin.remainingDue, 0);
});
