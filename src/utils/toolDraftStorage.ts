/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Active Tool Form Draft Storage
 *
 * Preserves in-progress calculator inputs, selected modes, and calculations across
 * temporary interruptions (Android WebView onRenderProcessGone, Activity recreation,
 * or browser reload). Scoped cleanly per user UID and cleared ONLY on explicit
 * Reset or account switch/logout.
 */

const DRAFT_STORAGE_PREFIX = 'ghaule_tool_draft_v1_';

function resolveScopeUid(explicitUid?: string | null): string {
  if (explicitUid && explicitUid.trim()) return explicitUid.trim();
  if (typeof window === 'undefined') return 'local';
  try {
    const raw = window.localStorage?.getItem('ghaule_active_account_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.uid && typeof parsed.uid === 'string') {
        return parsed.uid;
      }
    }
  } catch {
    // fallback to local scope
  }
  return 'local';
}

export function getToolDraftStorageKey(toolId: string, uid?: string | null): string {
  const scope = resolveScopeUid(uid);
  return `${DRAFT_STORAGE_PREFIX}${scope}_${toolId}`;
}

export function saveToolDraft<T>(toolId: string, draft: T, uid?: string | null): void {
  if (typeof window === 'undefined' || !toolId) return;
  try {
    const key = getToolDraftStorageKey(toolId, uid);
    const serialized = JSON.stringify({
      v: 1,
      updatedAt: Date.now(),
      data: draft,
    });
    window.sessionStorage?.setItem(key, serialized);
    window.localStorage?.setItem(key, serialized);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadToolDraft<T>(toolId: string, uid?: string | null): Partial<T> | null {
  if (typeof window === 'undefined' || !toolId) return null;
  try {
    const key = getToolDraftStorageKey(toolId, uid);
    const raw =
      window.sessionStorage?.getItem(key) ||
      window.localStorage?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object') {
      return parsed.data as Partial<T>;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearToolDraft(toolId: string, uid?: string | null): void {
  if (typeof window === 'undefined' || !toolId) return;
  try {
    const key = getToolDraftStorageKey(toolId, uid);
    window.sessionStorage?.removeItem(key);
    window.localStorage?.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllToolDraftsForUid(uid?: string | null): void {
  if (typeof window === 'undefined') return;
  const scope = resolveScopeUid(uid);
  const scopePrefix = `${DRAFT_STORAGE_PREFIX}${scope}_`;
  try {
    [window.sessionStorage, window.localStorage].forEach((store) => {
      if (!store) return;
      const toRemove: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && k.startsWith(scopePrefix)) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => store.removeItem(k));
    });
  } catch {
    // Ignore storage cleanup errors
  }
}
