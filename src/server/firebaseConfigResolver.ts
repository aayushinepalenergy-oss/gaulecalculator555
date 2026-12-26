/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared Firestore Database ID & Firebase Project ID sanitization helpers.
 * Prevents invalid URL strings (e.g. `https://...`) in env vars from being passed
 * to `getFirestore(app, databaseId)` which causes:
 * `3 INVALID_ARGUMENT: Invalid database id https:`
 */

const VALID_FIRESTORE_DB_ID_RE = /^[a-z][a-z0-9-]{2,61}[a-z0-9]$/;
const VALID_FIREBASE_PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const PLACEHOLDER_VALUES = new Set([
  'remixed-project-id',
  'remixed-firestore-database-id',
  'undefined',
  'null',
]);

export function isValidFirestoreDatabaseId(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return false;
  if (trimmed === '(default)') return true;
  if (trimmed.includes('://') || trimmed.includes('/') || trimmed.includes(':')) return false;
  return VALID_FIRESTORE_DB_ID_RE.test(trimmed);
}

/**
 * Normalizes a candidate Firestore database ID.
 * - Accepts `'(default)'` or valid named database IDs (`^[a-z][a-z0-9-]{2,61}[a-z0-9]$`).
 * - If given a Firebase Console / Firestore REST URL containing `/databases/<id>`, extracts `<id>`.
 * - Rejects raw URLs (`https://...`, `https:`) and malformed strings by returning `null`.
 */
export function normalizeFirestoreDatabaseId(candidate: unknown): string | null {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;

  if (isValidFirestoreDatabaseId(trimmed)) {
    return trimmed;
  }

  // Attempt safe extraction only when a URL explicitly embeds `/databases/<valid-id>`
  const dbSegmentMatch = trimmed.match(/\/databases\/([^/?#\s]+)/i);
  if (dbSegmentMatch && dbSegmentMatch[1]) {
    let extracted = dbSegmentMatch[1].trim();
    try {
      extracted = decodeURIComponent(extracted).trim();
    } catch {
      // keep raw extracted token
    }
    if (isValidFirestoreDatabaseId(extracted)) {
      return extracted;
    }
  }

  return null;
}

export function resolveFirestoreDatabaseId(
  envDatabaseId?: unknown,
  appletDatabaseId?: unknown,
  fallback: string = '(default)'
): string {
  const fromEnv = normalizeFirestoreDatabaseId(envDatabaseId);
  if (fromEnv) return fromEnv;

  const fromApplet = normalizeFirestoreDatabaseId(appletDatabaseId);
  if (fromApplet) return fromApplet;

  return normalizeFirestoreDatabaseId(fallback) || '(default)';
}

export function isValidFirebaseProjectId(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false;
  const trimmed = candidate.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed.toLowerCase())) return false;
  if (trimmed.includes('://') || trimmed.includes('/') || trimmed.includes(':')) return false;
  return VALID_FIREBASE_PROJECT_ID_RE.test(trimmed);
}

export function resolveFirebaseProjectId(
  envProjectId?: unknown,
  appletProjectId?: unknown,
  fallback: string = 'gen-lang-client-0255150793'
): string {
  if (typeof envProjectId === 'string' && isValidFirebaseProjectId(envProjectId)) {
    return envProjectId.trim();
  }
  if (typeof appletProjectId === 'string' && isValidFirebaseProjectId(appletProjectId)) {
    return appletProjectId.trim();
  }
  return isValidFirebaseProjectId(fallback) ? fallback.trim() : 'gen-lang-client-0255150793';
}
