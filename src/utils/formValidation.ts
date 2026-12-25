/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — CLEAR FIELD-LEVEL FORM VALIDATION & DUPLICATE SUBMIT GUARD
 *
 * Features:
 * - Understandable localized validation messages (en, hi, ne, bho, mai via pick5).
 * - Immediate clearing of field errors when corrected (`clearFieldError`).
 * - Duplicate form submission guard (`createSubmitGuard` / `useDuplicateSubmitGuard`).
 */

import { useCallback, useRef, useState } from 'react';
import type { Language } from '../types';
import { pick5 } from './i18nHelper';

export type FieldErrorMap<T extends string = string> = Partial<Record<T, string>>;

function p(
  language: Language,
  en: string,
  hi: string,
  bho: string,
  mai: string,
  ne: string
): string {
  return pick5(language, { en, hi, bho, mai, ne }, 'FormValidation');
}

export function clearFieldError<T extends string>(
  errors: FieldErrorMap<T>,
  field: T
): FieldErrorMap<T> {
  if (!errors[field]) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}

export function validateRequiredText(
  value: string | null | undefined,
  fieldLabel: { en: string; hi: string; bho?: string; mai?: string; ne: string },
  language: Language,
  minLen = 1
): string | null {
  const clean = String(value ?? '').trim();
  if (!clean) {
    return p(
      language,
      `${fieldLabel.en} is required.`,
      `${fieldLabel.hi} आवश्यक है।`,
      `${fieldLabel.bho || fieldLabel.hi} जरूरी बा।`,
      `${fieldLabel.mai || fieldLabel.hi} आवश्यक अछि।`,
      `${fieldLabel.ne} अनिवार्य छ।`
    );
  }
  if (clean.length < minLen) {
    return p(
      language,
      `${fieldLabel.en} must be at least ${minLen} characters.`,
      `${fieldLabel.hi} कम से कम ${minLen} अक्षर का होना चाहिए।`,
      `${fieldLabel.bho || fieldLabel.hi} कम से कम ${minLen} अक्षर के होखे के चाहीं।`,
      `${fieldLabel.mai || fieldLabel.hi} कम सँ कम ${minLen} अक्षरक हेबाक चाही।`,
      `${fieldLabel.ne} कम्तीमा ${minLen} अक्षरको हुनुपर्छ।`
    );
  }
  return null;
}

export function validatePositiveNumberField(
  rawValue: string | number | null | undefined,
  fieldLabel: { en: string; hi: string; bho?: string; mai?: string; ne: string },
  language: Language,
  allowZero = false
): string | null {
  const rawStr = String(rawValue ?? '').trim();
  if (!rawStr) {
    return p(
      language,
      `Please enter a valid ${fieldLabel.en.toLowerCase()}.`,
      `कृपया सही ${fieldLabel.hi} दर्ज करें।`,
      `कृपया सही ${fieldLabel.bho || fieldLabel.hi} डालीं।`,
      `कृपया सही ${fieldLabel.mai || fieldLabel.hi} दर्ज करू।`,
      `कृपया सही ${fieldLabel.ne} हाल्नुहोस्।`
    );
  }
  const num = Number(rawStr);
  if (!Number.isFinite(num) || (allowZero ? num < 0 : num <= 0)) {
    return allowZero
      ? p(
          language,
          `${fieldLabel.en} cannot be negative.`,
          `${fieldLabel.hi} शून्य से कम नहीं हो सकता।`,
          `${fieldLabel.bho || fieldLabel.hi} शून्य से कम नइखे हो सकत।`,
          `${fieldLabel.mai || fieldLabel.hi} शून्य सँ कम नहि भऽ सकैत अछि।`,
          `${fieldLabel.ne} शून्यभन्दा कम हुन सक्दैन।`
        )
      : p(
          language,
          `${fieldLabel.en} must be greater than 0.`,
          `${fieldLabel.hi} 0 से अधिक होना चाहिए।`,
          `${fieldLabel.bho || fieldLabel.hi} 0 से अधिक होखे के चाहीं।`,
          `${fieldLabel.mai || fieldLabel.hi} 0 सँ बेसी हेबाक चाही।`,
          `${fieldLabel.ne} ० भन्दा बढी हुनुपर्छ।`
        );
  }
  return null;
}

export function validatePhoneField(
  phone: string | null | undefined,
  language: Language,
  required = true
): string | null {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) {
    if (!required) return null;
    return p(
      language,
      'Mobile number is required.',
      'मोबाइल नंबर आवश्यक है।',
      'मोबाइल नंबर जरूरी बा।',
      'मोबाइल नंबर आवश्यक अछि।',
      'मोबाइल नम्बर अनिवार्य छ।'
    );
  }
  if (digits.length < 7 || digits.length > 15) {
    return p(
      language,
      'Enter a valid 7 to 15 digit phone number.',
      'कृपया 7 से 15 अंकों का सही फोन नंबर दर्ज करें।',
      'कृपया 7 से 15 अंक के सही फोन नंबर डालीं।',
      'कृपया 7 सँ 15 अंकक सही फोन नंबर दर्ज करू।',
      'कृपया ७ देखि १५ अंकको मान्य फोन नम्बर हाल्नुहोस्।'
    );
  }
  return null;
}

export function validateEmailField(
  email: string | null | undefined,
  language: Language,
  required = true
): string | null {
  const clean = String(email ?? '').trim();
  if (!clean) {
    if (!required) return null;
    return p(
      language,
      'Email address is required.',
      'ईमेल पता आवश्यक है।',
      'ईमेल पता जरूरी बा।',
      'ईमेल पता आवश्यक अछि।',
      'इमेल ठेगाना अनिवार्य छ।'
    );
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    return p(
      language,
      'Enter a valid email address (e.g. name@example.com).',
      'कृपया सही ईमेल पता दर्ज करें।',
      'कृपया सही ईमेल पता डालीं।',
      'कृपया सही ईमेल पता दर्ज करू।',
      'कृपया मान्य इमेल ठेगाना हाल्नुहोस्।'
    );
  }
  return null;
}

export function validateDateOrderField(
  startDateIso: string,
  endDateIso: string,
  language: Language
): string | null {
  if (!startDateIso || !endDateIso) return null;
  if (endDateIso < startDateIso) {
    return p(
      language,
      'End date cannot be earlier than start date.',
      'अंतिम तारीख शुरुआती तारीख से पहले नहीं हो सकती।',
      'अंतिम तारीख शुरुआती तारीख से पहिले नइखे हो सकत।',
      'अंतिम तारीख शुरुआती तारीख सँ पहिने नहि भऽ सकैत अछि।',
      'अन्तिम मिति सुरु मितिभन्दा अगाडि हुन सक्दैन।'
    );
  }
  return null;
}

export function createSubmitGuard(cooldownMs = 500) {
  let busy = false;
  let lastRunAt = 0;

  return async function runGuarded<T>(fn: () => Promise<T> | T): Promise<{ executed: boolean; result?: T }> {
    const now = Date.now();
    if (busy || now - lastRunAt < cooldownMs) {
      return { executed: false };
    }
    busy = true;
    lastRunAt = now;
    try {
      const result = await fn();
      return { executed: true, result };
    } finally {
      busy = false;
    }
  };
}

export function useDuplicateSubmitGuard(cooldownMs = 450) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const lockRef = useRef(false);
  const lastAtRef = useRef(0);

  const runGuarded = useCallback(
    async <T,>(fn: () => Promise<T> | T): Promise<{ executed: boolean; result?: T }> => {
      const now = Date.now();
      if (lockRef.current || now - lastAtRef.current < cooldownMs) {
        return { executed: false };
      }
      lockRef.current = true;
      lastAtRef.current = now;
      setIsSubmitting(true);
      try {
        const result = await fn();
        return { executed: true, result };
      } finally {
        lockRef.current = false;
        setIsSubmitting(false);
      }
    },
    [cooldownMs]
  );

  return { isSubmitting, runGuarded };
}
