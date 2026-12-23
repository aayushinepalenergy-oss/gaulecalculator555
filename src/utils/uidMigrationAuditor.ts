/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Legacy Data Ownership Inspector & Safe Migration Auditor
 *
 * Rules:
 * 1. Inspect existing unowned/legacy localStorage records before any migration.
 * 2. NEVER delete existing customer, calculation, photo, transaction, or settings records.
 * 3. Migrate ONLY when ownership can be deterministically verified against the active UID or verified email.
 * 4. NEVER guess the owner of ambiguous/default records (e.g., `ghaule_default_*` or unowned keys).
 * 5. Report all unverified records cleanly so users/admins are aware without losing data.
 */

import { safeJsonParse } from './securityHardening';
import { securityAuditLogger } from './securityAuditLogger';

export interface UnverifiedLegacyItem {
  storageKey: string;
  module: string;
  recordCount: number;
  reason: string;
}

export interface MigrationAuditReport {
  uid: string;
  inspectedAt: number;
  verifiedMigratedKeys: number;
  verifiedMigratedRecords: number;
  unverifiedItems: UnverifiedLegacyItem[];
}

const AUDIT_REPORT_KEY = 'ghaule_legacy_migration_audit_report_v1';

const MODULE_KEY_SUFFIXES = [
  'notes',
  'calc_history',
  'customers',
  'milk_diary',
  'byaj_ledger',
  'pinned_tools',
  'recent_tools',
  'currency',
  'lang',
  'dairy_branding_profile_v1',
];

const UNSCOPED_LEGACY_KEYS: Array<{ key: string; module: string }> = [
  { key: 'ghaule_notes', module: 'notes' },
  { key: 'ghaule_calc_history', module: 'history' },
  { key: 'ghaule_customers', module: 'customers' },
  { key: 'ghaule_milk_diary', module: 'milkDiary' },
  { key: 'ghaule_byaj_ledger', module: 'byajLedger' },
  { key: 'hamro_pasal_shops', module: 'hamroPasal' },
  { key: 'ghaule_dairy_branding_profile_v1', module: 'branding' },
  { key: 'ghaule_milk_customers_v2', module: 'milkManagement' },
  { key: 'ghaule_milk_daily_records_v2', module: 'milkManagement' },
  { key: 'ghaule_milk_payments_v2', module: 'milkManagement' },
];

function countRecordsInRaw(raw: string): number {
  const parsed = safeJsonParse<any>(raw, null);
  if (Array.isArray(parsed)) return parsed.length;
  if (parsed && typeof parsed === 'object') return 1;
  return raw.trim() ? 1 : 0;
}

function recordListBelongsVerifiedToUser(
  parsed: any,
  uid: string,
  normalizedEmail: string
): boolean {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return false;
    return parsed.every((item) => {
      if (!item || typeof item !== 'object') return false;
      if (item.ownerUid && String(item.ownerUid) === uid) return true;
      if (normalizedEmail && item.ownerEmail && String(item.ownerEmail).toLowerCase() === normalizedEmail) {
        return true;
      }
      return false;
    });
  }
  if (parsed && typeof parsed === 'object') {
    if (parsed.ownerUid && String(parsed.ownerUid) === uid) return true;
    if (normalizedEmail && parsed.ownerEmail && String(parsed.ownerEmail).toLowerCase() === normalizedEmail) {
      return true;
    }
  }
  return false;
}

export const uidMigrationAuditor = {
  /**
   * Inspects local storage for legacy records.
   * Migrates ONLY deterministically verified entries (`ghaule_u_g_${emailSlug}_*` matching verified email,
   * or items carrying explicit `ownerUid === uid` / `ownerEmail === email`).
   * Ambiguous legacy keys (`ghaule_default_*`, `ghaule_u_google_*`, unowned unscoped keys) are NEVER deleted
   * and NEVER guessed — they are recorded in `unverifiedItems`.
   */
  inspectAndMigrateVerified(
    uid: string,
    email?: string | null,
    emailVerified = true
  ): MigrationAuditReport {
    const report: MigrationAuditReport = {
      uid,
      inspectedAt: Date.now(),
      verifiedMigratedKeys: 0,
      verifiedMigratedRecords: 0,
      unverifiedItems: [],
    };

    if (typeof window === 'undefined' || typeof localStorage === 'undefined') return report;
    if (!uid || uid.startsWith('guest_')) return report;

    const cleanEmail = (email || '').trim().toLowerCase();
    const targetPrefix = `ghaule_u_${uid}_`;

    // 1. Deterministic email-slug legacy prefix (ONLY when email is verified!)
    if (cleanEmail && emailVerified) {
      const emailSlug = cleanEmail.replace(/[^a-zA-Z0-9]/g, '_');
      const verifiedEmailPrefix = `ghaule_u_g_${emailSlug}_`;

      MODULE_KEY_SUFFIXES.forEach((suffix) => {
        const legacyKey = `${verifiedEmailPrefix}${suffix}`;
        const legacyVal = localStorage.getItem(legacyKey);
        if (!legacyVal) return;

        const targetKey = `${targetPrefix}${suffix}`;
        if (!localStorage.getItem(targetKey)) {
          localStorage.setItem(targetKey, legacyVal);
          report.verifiedMigratedKeys += 1;
          report.verifiedMigratedRecords += countRecordsInRaw(legacyVal);
        }
      });
    }

    // 2. Inspect ambiguous/unowned prefixes without deleting or guessing owners
    const ambiguousPrefixes = ['ghaule_default_', 'ghaule_u_google_'];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;

      if (ambiguousPrefixes.some((p) => key.startsWith(p))) {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = safeJsonParse<any>(raw, null);
        const suffix = key.replace(/^ghaule_(default|u_google)_/, '');

        if (recordListBelongsVerifiedToUser(parsed, uid, emailVerified ? cleanEmail : '')) {
          const targetKey = `${targetPrefix}${suffix}`;
          if (!localStorage.getItem(targetKey)) {
            localStorage.setItem(targetKey, raw);
            report.verifiedMigratedKeys += 1;
            report.verifiedMigratedRecords += countRecordsInRaw(raw);
          }
        } else {
          const cnt = countRecordsInRaw(raw);
          if (cnt > 0 && suffix !== 'lang' && suffix !== 'currency') {
            report.unverifiedItems.push({
              storageKey: key,
              module: suffix,
              recordCount: cnt,
              reason: 'Ambiguous legacy key without verified ownerUid/ownerEmail; preserved safely without guessing owner.',
            });
          }
        }
      }
    }

    // 3. Inspect legacy global unscoped keys without deleting or guessing owners
    UNSCOPED_LEGACY_KEYS.forEach(({ key, module }) => {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const parsed = safeJsonParse<any>(raw, null);
      if (recordListBelongsVerifiedToUser(parsed, uid, emailVerified ? cleanEmail : '')) {
        // Explicit ownership metadata matches -> migrate safely if missing in target UID
        const suffix =
          key === 'ghaule_dairy_branding_profile_v1'
            ? 'dairy_branding_profile_v1'
            : key.replace(/^ghaule_/, '');
        const targetKey = `${targetPrefix}${suffix}`;
        if (!localStorage.getItem(targetKey)) {
          localStorage.setItem(targetKey, raw);
          report.verifiedMigratedKeys += 1;
          report.verifiedMigratedRecords += countRecordsInRaw(raw);
        }
      } else {
        const cnt = countRecordsInRaw(raw);
        if (cnt > 0) {
          report.unverifiedItems.push({
            storageKey: key,
            module,
            recordCount: cnt,
            reason: 'Legacy global key lacks verified ownerUid metadata; retained untouched to prevent cross-account contamination.',
          });
        }
      }
    });

    try {
      localStorage.setItem(AUDIT_REPORT_KEY, JSON.stringify(report));
    } catch {}

    if (report.unverifiedItems.length > 0) {
      void securityAuditLogger.record(
        uid,
        'UNVERIFIED_MIGRATION',
        `Detected ${report.unverifiedItems.length} unverified legacy storage key(s); preserved without cross-account assignment.`,
        'warning'
      );
    }

    return report;
  },

  getLatestAuditReport(): MigrationAuditReport | null {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(AUDIT_REPORT_KEY);
      return raw ? safeJsonParse<MigrationAuditReport | null>(raw, null) : null;
    } catch {
      return null;
    }
  },
};
