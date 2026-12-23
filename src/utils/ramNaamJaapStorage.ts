/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — RAM NAAM & RADHE JAAP OFFLINE-FIRST ACCOUNT-ISOLATED STORAGE MANAGER
 *
 * Storage & Security Guarantees:
 * - All Jaap counts, settings, and session history save 100% OFFLINE locally first (Room DB + localStorage).
 * - When signed in with a Google/Firebase account, structured numeric counters & session records sync
 *   strictly under the authenticated user's UID (`users/{uid}/ramNaamJaap/{recordId}`) via `syncEngine`.
 * - All local records remain scoped strictly to the active UID prefix (`ghaule_u_${uid}_...`).
 *   User A can NEVER read User B's Jaap records.
 * - Raw microphone audio is NEVER recorded, saved, or uploaded anywhere.
 */

import { authManager } from './authManager';
import { syncEngine } from '../firebase/syncEngine';
import { moveToRecycleBin } from './recycleBinEngine';
import {
  DEFAULT_DAILY_TARGET,
  TARGET_MANTRA,
  RADHE_TARGET_MANTRA,
  JaapMantraMode,
  JaapSessionRecord,
  getLocalDateKey,
} from './ramNaamJaapEngine';
import {
  isAndroidJaapBridgeAvailable,
  NativeAndroidJaapStateSnapshot,
} from './androidBridge';

function getStorageKeysForMode(mode: JaapMantraMode = 'sitaram') {
  if (mode === 'radhe_radhe') {
    return {
      sessionsKey: 'radhe_radhe_jaap_sessions_v1',
      settingsKey: 'radhe_radhe_jaap_settings_v1',
      recoveryKey: 'radhe_radhe_jaap_active_recovery_v1',
      mantra: RADHE_TARGET_MANTRA,
    } as const;
  }
  return {
    sessionsKey: 'ram_naam_jaap_sessions_v1',
    settingsKey: 'ram_naam_jaap_settings_v1',
    recoveryKey: 'ram_naam_jaap_active_recovery_v1',
    mantra: TARGET_MANTRA,
  } as const;
}

export function getNativeJaapScopeUid(ownerUid: string, mode: JaapMantraMode = 'sitaram'): string {
  return mode === 'radhe_radhe' ? `${ownerUid}__radhe_radhe` : ownerUid;
}

export interface JaapPersistedSettings {
  dailyTarget: number;
  updatedAt: number;
}

export interface JaapActiveRecoverySnapshot {
  sessionId: string;
  ownerUid: string;
  startTime: number;
  recognizedCount: number;
  elapsedSeconds: number;
  date: string;
  updatedAt: number;
}

function getScopedStorageKey(baseKey: string, explicitUid?: string): string {
  if (explicitUid) {
    if (explicitUid.startsWith('guest_') || explicitUid.startsWith('gst_')) {
      return `ghaule_gst_${explicitUid.replace(/^gst_/, '')}_${baseKey}`;
    }
    return `ghaule_u_${explicitUid}_${baseKey}`;
  }
  const prefix = authManager.getActiveStoragePrefix();
  return `${prefix}${baseKey}`;
}

function getLegacyScopedStorageKey(baseKey: string, explicitUid?: string): string | null {
  if (!explicitUid) return null;
  return `ghaule_uid_${explicitUid}_${baseKey}`;
}

function readScopedJsonRaw(baseKey: string, explicitUid?: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  const primaryKey = getScopedStorageKey(baseKey, explicitUid);
  const raw = localStorage.getItem(primaryKey);
  if (raw) return raw;
  const legacyKey = getLegacyScopedStorageKey(baseKey, explicitUid);
  if (legacyKey && legacyKey !== primaryKey) {
    const legacyRaw = localStorage.getItem(legacyKey);
    if (legacyRaw) {
      try {
        localStorage.setItem(primaryKey, legacyRaw);
      } catch {}
      return legacyRaw;
    }
  }
  return null;
}

function getAuthenticatedCloudUid(ownerUid: string): string | null {
  const user = authManager.getCurrentUser();
  if (!user || user.isGuest || !user.uid || user.uid.startsWith('guest_')) return null;
  if (ownerUid && user.uid !== ownerUid) return null;
  return user.uid;
}

export function getActiveJaapOwnerUid(): string {
  const user = authManager.getCurrentUser();
  if (user?.uid) return user.uid;
  const prefix = authManager.getActiveStoragePrefix();
  return prefix.replace(/^ghaule_/, '').replace(/_$/, '') || 'guest_local';
}

export function getStoredJaapSettings(
  explicitUid?: string,
  mode: JaapMantraMode = 'sitaram'
): JaapPersistedSettings {
  if (typeof localStorage === 'undefined') {
    return { dailyTarget: DEFAULT_DAILY_TARGET, updatedAt: 0 };
  }
  const { settingsKey } = getStorageKeysForMode(mode);
  try {
    const raw = readScopedJsonRaw(settingsKey, explicitUid);
    if (!raw) return { dailyTarget: DEFAULT_DAILY_TARGET, updatedAt: 0 };
    const parsed = JSON.parse(raw);
    const target = Number(parsed?.dailyTarget);
    return {
      dailyTarget: Number.isFinite(target) && target >= 1 ? Math.min(1000008, Math.floor(target)) : DEFAULT_DAILY_TARGET,
      updatedAt: Number(parsed?.updatedAt || 0),
    };
  } catch {
    return { dailyTarget: DEFAULT_DAILY_TARGET, updatedAt: 0 };
  }
}

export function saveJaapDailyTarget(
  dailyTarget: number,
  mode: JaapMantraMode = 'sitaram'
): JaapPersistedSettings {
  const safeTarget = Math.max(1, Math.min(1000008, Math.floor(dailyTarget || DEFAULT_DAILY_TARGET)));
  const now = Date.now();
  const payload: JaapPersistedSettings = { dailyTarget: safeTarget, updatedAt: now };
  const { settingsKey } = getStorageKeysForMode(mode);
  const uid = getActiveJaapOwnerUid();

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getScopedStorageKey(settingsKey), JSON.stringify(payload));
  }

  const cloudUid = getAuthenticatedCloudUid(uid);
  if (cloudUid) {
    const settingsDocId = mode === 'radhe_radhe' ? 'settings_radhe_radhe' : 'settings_sitaram';
    void syncEngine.pushItemChange(
      cloudUid,
      'ramNaamJaap',
      settingsDocId,
      {
        id: settingsDocId,
        ownerUid: cloudUid,
        mode,
        recordType: 'jaap_settings',
        dailyTarget: safeTarget,
        updatedAt: now,
      },
      'set'
    );
  }

  if (isAndroidJaapBridgeAvailable()) {
    try {
      window.AndroidJaapCounter?.setDailyTarget?.(getNativeJaapScopeUid(uid, mode), safeTarget);
    } catch {
      // Ignore native bridge error; web storage remains consistent
    }
  }

  return payload;
}

export function getStoredJaapSessions(
  explicitUid?: string,
  mode: JaapMantraMode = 'sitaram'
): JaapSessionRecord[] {
  if (typeof localStorage === 'undefined') return [];
  const ownerUid = explicitUid || getActiveJaapOwnerUid();
  const { sessionsKey } = getStorageKeysForMode(mode);

  // Merge localStorage sessions with native Android Room DB sessions when inside APK
  let localList: JaapSessionRecord[] = [];
  try {
    const raw = readScopedJsonRaw(sessionsKey, explicitUid);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        localList = parsed.filter((s): s is JaapSessionRecord =>
          Boolean(s && typeof s.id === 'string' && s.ownerUid === ownerUid)
        );
      }
    }
  } catch {
    localList = [];
  }

  if (isAndroidJaapBridgeAvailable()) {
    try {
      const nativeScopeUid = getNativeJaapScopeUid(ownerUid, mode);
      const nativeRaw = window.AndroidJaapCounter?.getHistoryJson?.(nativeScopeUid);
      if (nativeRaw) {
        const nativeParsed = JSON.parse(nativeRaw);
        if (Array.isArray(nativeParsed)) {
          const normalizedNative = nativeParsed.map((item: any) => ({
            ...item,
            ownerUid,
          }));
          const merged = mergeJaapSessionsById(localList, normalizedNative, ownerUid, mode);
          localStorage.setItem(getScopedStorageKey(sessionsKey, explicitUid), JSON.stringify(merged));
          return merged;
        }
      }
    } catch {
      // Fallback to localList
    }
  }

  return localList.sort((a, b) => b.startTime - a.startTime);
}

export function mergeJaapSessionsById(
  localSessions: JaapSessionRecord[],
  incomingSessions: Array<Partial<JaapSessionRecord>>,
  ownerUid: string,
  mode: JaapMantraMode = 'sitaram'
): JaapSessionRecord[] {
  const byId = new Map<string, JaapSessionRecord>();
  const { mantra } = getStorageKeysForMode(mode);

  for (const s of localSessions) {
    if (s && s.id && s.ownerUid === ownerUid) {
      byId.set(s.id, { ...s, mantra });
    }
  }

  for (const raw of incomingSessions) {
    if (!raw || !raw.id) continue;
    const itemOwner = raw.ownerUid || ownerUid;
    if (itemOwner !== ownerUid) continue;

    const normalized: JaapSessionRecord = {
      id: String(raw.id),
      ownerUid,
      mantra,
      date: raw.date || getLocalDateKey(Number(raw.startTime || Date.now())),
      startTime: Number(raw.startTime || Date.now()),
      endTime: Number(raw.endTime || raw.startTime || Date.now()),
      recognizedCount: Math.max(0, Math.floor(Number(raw.recognizedCount || 0))),
      durationSeconds: Math.max(0, Math.floor(Number(raw.durationSeconds || 0))),
      updatedAt: Number(raw.updatedAt || raw.endTime || Date.now()),
    };

    const existing = byId.get(normalized.id);
    if (
      !existing ||
      normalized.updatedAt > existing.updatedAt ||
      normalized.recognizedCount > existing.recognizedCount
    ) {
      byId.set(normalized.id, normalized);
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.startTime - a.startTime);
}

/**
 * Persists a completed or checkpointed Jaap session offline-first locally, and queues
 * numeric count metadata to the authenticated user's UID-isolated Firebase path (`users/{uid}/ramNaamJaap`).
 * Raw audio is never stored or uploaded.
 */
export function saveJaapSessionRecord(
  session: JaapSessionRecord,
  mode: JaapMantraMode = 'sitaram'
): JaapSessionRecord[] {
  const ownerUid = getActiveJaapOwnerUid();
  const { sessionsKey, recoveryKey, mantra } = getStorageKeysForMode(mode);
  const safeRecord: JaapSessionRecord = {
    id: session.id,
    ownerUid,
    mantra,
    date: session.date || getLocalDateKey(session.startTime),
    startTime: session.startTime,
    endTime: Math.max(session.startTime, session.endTime),
    recognizedCount: Math.max(0, Math.floor(session.recognizedCount)),
    durationSeconds: Math.max(0, Math.floor(session.durationSeconds)),
    updatedAt: session.updatedAt || Date.now(),
  };

  const existing = getStoredJaapSessions(ownerUid, mode);
  const merged = mergeJaapSessionsById(existing, [safeRecord], ownerUid, mode);

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getScopedStorageKey(sessionsKey, ownerUid), JSON.stringify(merged));
    localStorage.removeItem(getScopedStorageKey(recoveryKey, ownerUid));
  }

  const cloudUid = getAuthenticatedCloudUid(ownerUid);
  if (cloudUid) {
    void syncEngine.pushItemChange(
      cloudUid,
      'ramNaamJaap',
      safeRecord.id,
      {
        ...safeRecord,
        ownerUid: cloudUid,
        mode,
        recordType: 'jaap_session',
      },
      'set'
    );
  }

  return merged;
}

/**
 * Persists an in-progress web session snapshot so counts survive sudden tab close or phone restart.
 */
export function saveActiveRecoverySnapshot(
  snapshot: JaapActiveRecoverySnapshot | null,
  mode: JaapMantraMode = 'sitaram'
): void {
  if (typeof window === 'undefined') return;
  const ownerUid = snapshot?.ownerUid || getActiveJaapOwnerUid();
  const { recoveryKey } = getStorageKeysForMode(mode);
  const key = getScopedStorageKey(recoveryKey, ownerUid);
  if (!snapshot) {
    localStorage.removeItem(key);
    return;
  }
  localStorage.setItem(key, JSON.stringify(snapshot));
}

/**
 * Finalizes any crashed/interrupted active session left behind before app closure or restart.
 */
export function recoverInterruptedSessionIfAny(
  mode: JaapMantraMode = 'sitaram'
): JaapSessionRecord | null {
  if (typeof window === 'undefined') return null;
  const ownerUid = getActiveJaapOwnerUid();
  const { recoveryKey, mantra } = getStorageKeysForMode(mode);
  const key = getScopedStorageKey(recoveryKey, ownerUid);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const snap: JaapActiveRecoverySnapshot = JSON.parse(raw);
    localStorage.removeItem(key);
    if (!snap || snap.ownerUid !== ownerUid || snap.recognizedCount <= 0) {
      return null;
    }
    const recovered: JaapSessionRecord = {
      id: snap.sessionId || `jaap_${snap.startTime}`,
      ownerUid,
      mantra,
      date: snap.date || getLocalDateKey(snap.startTime),
      startTime: snap.startTime,
      endTime: Math.max(snap.startTime, snap.updatedAt || Date.now()),
      recognizedCount: Math.max(0, Math.floor(snap.recognizedCount)),
      durationSeconds: Math.max(1, Math.floor(snap.elapsedSeconds || 1)),
      updatedAt: Date.now(),
    };
    saveJaapSessionRecord(recovered, mode);
    return recovered;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

/**
 * Resets today's Jaap progress (sessions for today + active recovery snapshot)
 * locally and synchronizes deletions to Firebase under the user's UID so deleted
 * sessions are never silently restored during cloud sync.
 */
export function resetTodayJaapProgress(
  explicitUid?: string,
  mode: JaapMantraMode = 'sitaram'
): JaapSessionRecord[] {
  const ownerUid = explicitUid || getActiveJaapOwnerUid();
  const todayKey = getLocalDateKey(Date.now());
  const { sessionsKey, recoveryKey } = getStorageKeysForMode(mode);

  const existing = getStoredJaapSessions(ownerUid, mode);
  const removedSessions = existing.filter(
    (s) => (s.date || getLocalDateKey(s.startTime)) === todayKey
  );
  const remaining = existing.filter(
    (s) => (s.date || getLocalDateKey(s.startTime)) !== todayKey
  );

  removedSessions.forEach((rec) => {
    moveToRecycleBin({
      originalCollection: 'ramNaamJaap',
      originalDocumentId: rec.id,
      originalSubType: 'jaap_session',
      recordName: `${rec.mantra} (${rec.recognizedCount})`,
      recordType: 'Jaap Session',
      originalModule: 'Jaap Counter',
      originalData: { ...rec, mode },
      explicitUid: ownerUid,
    });
  });

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getScopedStorageKey(sessionsKey, ownerUid), JSON.stringify(remaining));
    localStorage.removeItem(getScopedStorageKey(recoveryKey, ownerUid));
  }

  const cloudUid = getAuthenticatedCloudUid(ownerUid);
  if (cloudUid && removedSessions.length > 0) {
    const now = Date.now();
    removedSessions.forEach((rec) => {
      void syncEngine.pushItemChange(
        cloudUid,
        'ramNaamJaap',
        rec.id,
        {
          id: rec.id,
          ownerUid: cloudUid,
          mode,
          recordType: 'jaap_session',
          deleted: true,
          updatedAt: now,
        },
        'delete'
      );
    });
  }

  if (isAndroidJaapBridgeAvailable()) {
    try {
      window.AndroidJaapCounter?.resetTodayProgress?.(getNativeJaapScopeUid(ownerUid, mode));
    } catch {
      // Ignore native bridge error
    }
  }

  return remaining;
}

export function readNativeAndroidJaapState(
  ownerUid: string,
  mode: JaapMantraMode = 'sitaram'
): NativeAndroidJaapStateSnapshot | null {
  if (!isAndroidJaapBridgeAvailable()) return null;
  try {
    const raw = window.AndroidJaapCounter?.getStateJson?.(getNativeJaapScopeUid(ownerUid, mode));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as NativeAndroidJaapStateSnapshot;
    }
    return null;
  } catch {
    return null;
  }
}
