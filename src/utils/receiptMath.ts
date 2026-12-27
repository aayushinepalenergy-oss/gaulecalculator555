/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure, deterministic receipt math helper shared by ReceiptModal and unit tests.
 * Guarantees bill subtotals, discounts, grand totals, paid amounts, and dues always
 * match the exact calculator math across all tools (never parsing dates/rates/% as money).
 */

export type ReceiptPaymentStatus = 'PAID' | 'PARTIAL' | 'DUE';

export interface RawReceiptInputItem {
  label: string;
  value?: string | number;
  quantity?: number | string;
  unit?: string;
  rate?: number;
  subtotal?: number;
  details?: string;
  /** Informational row (duration, daily rate, monthly EMI note, history metadata) — excluded from bill total */
  isInfo?: boolean;
  /** Formatted display value shown in the right column for info-only rows */
  displayValue?: string;
}

export interface NormalizedReceiptLineItem {
  id: string;
  description: string;
  quantity?: number | string;
  unit?: string;
  rate?: number;
  subtotal: number;
  details?: string;
  isInfo?: boolean;
  displayValue?: string;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

export function toAsciiDigitsOnly(input: string): string {
  return String(input || '').replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] || d);
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * Safely parses a currency string (English or Devanagari digits, e.g. "Rs. 1,250", "रु १,२५०.५०", "- ₹ 500").
 * Rejects dates ("2083-01-15"), percentages ("12%"), and multi-number non-currency labels so
 * informational strings never inflate bill totals.
 */
export function parseLocalizedCurrency(input: string | number | undefined | null): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? roundMoney(input) : null;
  }
  if (typeof input !== 'string') return null;

  const ascii = toAsciiDigitsOnly(input).trim();
  if (!ascii) return null;

  // Reject dates (YYYY-MM-DD / YYYY/MM/DD), percentages, or ranges/durations
  if (/\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(ascii)) return null;
  if (/%/.test(ascii)) return null;
  if (/[a-zA-Z\u0900-\u097F]/.test(ascii.replace(/^(?:rs\.?|npr|inr|रू|रु\.?|₹|\$)\s*/i, '').replace(/^[+-]\s*(?:rs\.?|npr|inr|रू|रु\.?|₹|\$)\s*/i, ''))) {
    // Allow trailing decimal/comma only; reject arbitrary words like "30 days", "1.5 L/day", "2 years"
    return null;
  }

  const cleaned = ascii.replace(/^(?:[+-]\s*)?(?:rs\.?|npr|inr|रू|रु\.?|₹|\$)\s*/i, '').trim();
  const isNeg = /^\s*-/.test(ascii);
  const numericStr = cleaned.replace(/,/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(numericStr)) return null;

  const num = parseFloat(numericStr);
  if (!Number.isFinite(num)) return null;
  return roundMoney(isNeg ? -num : num);
}

/**
 * Normalizes raw tool items into bill line items without fabricating rupees from non-money text.
 */
export function normalizeReceiptItems(
  items: RawReceiptInputItem[],
  fallbackTitle: string,
  totalAmountText?: string
): NormalizedReceiptLineItem[] {
  if (items.length > 0) {
    return items.map((it, idx) => {
      const displayVal =
        it.displayValue !== undefined
          ? it.displayValue
          : it.value !== undefined && String(it.value).trim() !== ''
          ? String(it.value)
          : undefined;

      if (it.isInfo) {
        return {
          id: `item-${idx}`,
          description: it.label,
          quantity: it.quantity,
          unit: it.unit,
          rate: it.rate,
          subtotal: 0,
          details: it.details,
          isInfo: true,
          ...(displayVal ? { displayValue: displayVal } : {}),
        };
      }

      let sub: number;
      if (typeof it.subtotal === 'number' && Number.isFinite(it.subtotal)) {
        sub = roundMoney(it.subtotal);
      } else {
        const parsed = parseLocalizedCurrency(it.value);
        sub = parsed !== null ? parsed : 0;
      }

      const inferredInfo =
        it.subtotal === undefined &&
        parseLocalizedCurrency(it.value) === null &&
        it.value !== undefined &&
        String(it.value).trim() !== '';

      return {
        id: `item-${idx}`,
        description: it.label,
        quantity: it.quantity,
        unit: it.unit,
        rate: it.rate,
        subtotal: sub,
        details: it.details,
        isInfo: inferredInfo,
        ...(inferredInfo && displayVal ? { displayValue: displayVal } : {}),
      };
    });
  }

  const fallbackNum = parseLocalizedCurrency(totalAmountText) ?? 0;
  return [
    {
      id: 'item-0',
      description: fallbackTitle,
      subtotal: fallbackNum,
    },
  ];
}

export function computeReceiptFinancials(params: {
  lineItems: Array<{ subtotal: number; isInfo?: boolean }>;
  explicitSubtotal?: number;
  totalAmountText?: string;
  discount?: number;
  paidAmount?: number;
}): {
  subtotal: number;
  discount: number;
  totalAmount: number;
  paidAmount: number;
  remainingDue: number;
  advanceAmount: number;
  paymentStatus: ReceiptPaymentStatus;
} {
  const safeDiscount = Math.max(0, roundMoney(Number(params.discount) || 0));

  let subtotal: number;
  if (typeof params.explicitSubtotal === 'number' && Number.isFinite(params.explicitSubtotal)) {
    subtotal = roundMoney(params.explicitSubtotal);
  } else {
    const billableItems = params.lineItems.filter((it) => !it.isInfo);
    const itemsSum = roundMoney(billableItems.reduce((acc, curr) => acc + (Number(curr.subtotal) || 0), 0));
    const hasBillableAmount = billableItems.some((it) => (Number(it.subtotal) || 0) !== 0);

    if (hasBillableAmount) {
      subtotal = itemsSum;
    } else {
      // History / info-only receipts: fall back to the verified totalAmountText (supports Devanagari digits)
      const parsedTotal = parseLocalizedCurrency(params.totalAmountText);
      subtotal = parsedTotal !== null ? Math.max(0, parsedTotal) : 0;
    }
  }

  const totalAmount = Math.max(0, roundMoney(subtotal - safeDiscount));
  const safePaid =
    typeof params.paidAmount === 'number' && Number.isFinite(params.paidAmount)
      ? Math.max(0, roundMoney(params.paidAmount))
      : totalAmount;
  const remainingDue = Math.max(0, roundMoney(totalAmount - safePaid));
  const advanceAmount = Math.max(0, roundMoney(safePaid - totalAmount));

  let paymentStatus: ReceiptPaymentStatus = 'PAID';
  if (totalAmount > 0) {
    if (safePaid >= totalAmount) paymentStatus = 'PAID';
    else if (safePaid > 0) paymentStatus = 'PARTIAL';
    else paymentStatus = 'DUE';
  }

  return {
    subtotal,
    discount: safeDiscount,
    totalAmount,
    paidAmount: safePaid,
    remainingDue,
    advanceAmount,
    paymentStatus,
  };
}
