/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Per-User Security Audit Logger
 * Records login, logout, account switching, encrypted backup/restore,
 * biometric/PIN events, legacy unverified data warnings, and integrity alerts
 * under the user's isolated namespace (`users/{uid}/securityAuditLogs/{id}`).
 *
 * Security rule: NEVER log plaintext passwords, PINs, OAuth tokens, or encryption keys.
 */

import { doc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';

export type UserSecurityEventType =
  | 'LOGIN'
  | 'LOGOUT'
  | 'ACCOUNT_SWITCH'
  | 'BACKUP_CREATED'
  | 'BACKUP_RESTORED'
  | 'ENCRYPTED_BACKUP_EXPORTED'
  | 'ENCRYPTED_BACKUP_RESTORED'
  | 'BIOMETRIC_UNLOCK'
  | 'BIOMETRIC_FAILED'
  | 'PIN_UNLOCK_FAILED'
  | 'PIN_LOCKOUT'
  | 'CROSS_UID_BLOCKED'
  | 'INTEGRITY_WARNING'
  | 'TAMPER_DETECTED'
  | 'UNVERIFIED_MIGRATION'
  | 'RECORD_MOVED_TO_RECYCLE_BIN'
  | 'RECYCLE_BIN_RESTORED'
  | 'RECYCLE_BIN_PERMANENT_DELETE'
  | 'RECYCLE_BIN_EXPIRED_PURGE'
  | 'DEVICE_REVOKED'
  | 'NEW_PHONE_RESTORE_COMPLETED'
  | 'STALE_BACKUP_REJECTED'
  | 'DISASTER_RECOVERY_RUN';

export type SecuritySeverity = 'info' | 'warning' | 'critical';

export interface UserSecurityAuditEvent {
  id: string;
  ownerUid: string;
  eventType: UserSecurityEventType;
  severity: SecuritySeverity;
  details: string;
  timestamp: number;
  source: 'web' | 'android';
}

const LOCAL_AUDIT_PREFIX = 'ghaule_sec_audit_v1_';
const MAX_LOCAL_EVENTS = 60;

function redactSecrets(text: string): string {
  return String(text || '')
    .replace(/GHAULE-KEY-V2:[^\s]+/g, '[KEY-REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+[^\s]*/g, '[JWT-REDACTED]')
    .slice(0, 500);
}

function getSourcePlatform(): 'web' | 'android' {
  if (typeof window !== 'undefined' && (window as any).AndroidApp) {
    return 'android';
  }
  return 'web';
}

class SecurityAuditLogger {
  public getLocalEvents(uid: string): UserSecurityAuditEvent[] {
    if (!uid || uid.startsWith('guest_') || typeof localStorage === 'undefined') {
      return [];
    }
    try {
      const raw = localStorage.getItem(`${LOCAL_AUDIT_PREFIX}${uid}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((ev) => ev && ev.ownerUid === uid)
        : [];
    } catch {
      return [];
    }
  }

  public async record(
    uid: string | null | undefined,
    eventType: UserSecurityEventType,
    details: string,
    severity: SecuritySeverity = 'info'
  ): Promise<UserSecurityAuditEvent | null> {
    if (!uid || uid.startsWith('guest_')) return null;

    const timestamp = Date.now();
    const id = `aud_${timestamp}_${Math.random().toString(36).slice(2, 8)}`;
    const event: UserSecurityAuditEvent = {
      id,
      ownerUid: uid,
      eventType,
      severity,
      details: redactSecrets(details),
      timestamp,
      source: getSourcePlatform(),
    };

    try {
      if (typeof localStorage !== 'undefined') {
        const existing = this.getLocalEvents(uid);
        const next = [event, ...existing].slice(0, MAX_LOCAL_EVENTS);
        localStorage.setItem(`${LOCAL_AUDIT_PREFIX}${uid}`, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota errors
    }

    // Persist remotely fire-and-forget ONLY when matching Firebase user is authenticated, online, and Firestore is active
    try {
      if (
        !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
        typeof navigator !== 'undefined' &&
        navigator.onLine !== false &&
        auth?.currentUser?.uid === uid
      ) {
        void setDoc(doc(db, 'users', uid, 'securityAuditLogs', id), event).catch(() => {
          // Non-fatal: local per-UID log still retains audit event
        });
      }
    } catch {
      // Non-fatal: local per-UID log still retains audit event
    }

    return event;
  }
}

export const securityAuditLogger = new SecurityAuditLogger();
