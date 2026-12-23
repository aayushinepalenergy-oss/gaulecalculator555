/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure classification helpers for Firestore database provisioning & reachability probes.
 */

export type FirestoreDatabaseState = 'ready' | 'database_not_found' | 'unreachable';

export interface FirestoreAvailabilityInfo {
  firestoreAvailable: boolean;
  status: FirestoreDatabaseState;
  projectId: string;
  databaseId: string;
  message?: string;
  checkedAt: number;
}

export interface FirestoreProbeClassification {
  firestoreAvailable: boolean;
  status: FirestoreDatabaseState;
  message?: string;
}

/**
 * Classifies a Firestore REST v1 document probe response
 * (`GET /v1/projects/{project}/databases/{db}/documents/test/connection`).
 *
 * - HTTP 200 or 403 (permission denied): Database exists and responds -> `ready`.
 * - HTTP 404 with a document-not-found payload: Database exists -> `ready`.
 * - HTTP 404 stating the database does not exist / is not found: -> `database_not_found`.
 * - Other statuses (5xx, 0, unexpected): -> `unreachable`.
 */
const MISSING_DATABASE_PATTERNS: RegExp[] = [
  /\bthe database\b[^/\n]*\b(does not exist|not found)\b/i,
  /\bdatabase\s+['"(][^/\n'"]+['")]\s+(not found|does not exist)\b/i,
  /\bdatabase\s+does not exist\b/i,
  /datastore\/setup/i,
];

function matchesMissingDatabaseText(text: string): boolean {
  if (!text) return false;
  return MISSING_DATABASE_PATTERNS.some((pattern) => pattern.test(text));
}

export function classifyFirestoreProbeResponse(
  httpStatus: number,
  responseBody: string
): FirestoreProbeClassification {
  if (httpStatus === 200 || httpStatus === 401 || httpStatus === 403) {
    return {
      firestoreAvailable: true,
      status: 'ready',
    };
  }

  const extracted = extractErrorMessage(responseBody) || responseBody || '';

  if (httpStatus === 404) {
    if (matchesMissingDatabaseText(extracted)) {
      return {
        firestoreAvailable: false,
        status: 'database_not_found',
        message: extracted || 'Firestore database is not created yet.',
      };
    }

    // 404 on the test document itself means the Firestore database exists and responded
    return {
      firestoreAvailable: true,
      status: 'ready',
    };
  }

  return {
    firestoreAvailable: false,
    status: 'unreachable',
    message: extracted || `Unexpected HTTP status ${httpStatus}`,
  };
}

/**
 * Detects whether a thrown Firestore SDK error indicates a missing/unprovisioned database.
 */
export function isDatabaseNotFoundError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String((error as any)?.message || error || '');
  return matchesMissingDatabaseText(msg);
}

function extractErrorMessage(responseBody: string): string | undefined {
  if (!responseBody) return undefined;
  try {
    const parsed = JSON.parse(responseBody);
    if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
      return parsed.error.message.trim();
    }
  } catch {
    // Plain text fallback
  }
  const trimmed = responseBody.trim();
  return trimmed ? trimmed.slice(0, 240) : undefined;
}
