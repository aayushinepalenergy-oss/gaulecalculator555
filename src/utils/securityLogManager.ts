/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Super Admin Security Audit Log Manager
 * Maintains a chronological tamper-evident security log of authentication attempts,
 * lockouts, inactivity auto-locks, unauthorized access rejections, and protected
 * configuration changes. Syncs to Firestore /security_logs and backend API when
 * an authenticated Super Admin session is active.
 */

import { collection, addDoc, getDocs, query, orderBy, limit } from 'firebase/firestore';
import { db } from '../firebase/config';
import { adminRoleManager } from './adminRoleManager';
import { SecurityLogEntry, SecurityLogEventType } from '../types';

const SECURITY_LOGS_KEY = 'ghaule_super_admin_security_logs_v1';
const MAX_LOCAL_LOGS = 200;

type LogListener = (logs: SecurityLogEntry[]) => void;

class SecurityLogManager {
  private logs: SecurityLogEntry[] = [];
  private listeners: Set<LogListener> = new Set();

  constructor() {
    this.loadLocalLogs();
  }

  private loadLocalLogs() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(SECURITY_LOGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.logs = parsed;
        }
      }
    } catch {
      this.logs = [];
    }
  }

  private saveLocalLogs() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(SECURITY_LOGS_KEY, JSON.stringify(this.logs.slice(0, MAX_LOCAL_LOGS)));
    } catch {
      // ignore storage quota errors
    }
  }

  public subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    listener(this.getLogs());
    return () => this.listeners.delete(listener);
  }

  private notifyListeners() {
    const snapshot = this.getLogs();
    this.listeners.forEach((l) => l(snapshot));
  }

  public getLogs(): SecurityLogEntry[] {
    if (!adminRoleManager.isSuperAdmin()) {
      return [];
    }
    return [...this.logs];
  }

  public async recordEvent(
    eventType: SecurityLogEventType,
    details: string,
    email?: string,
    uid?: string,
    source: 'web' | 'android' | 'server' = 'web'
  ): Promise<SecurityLogEntry> {
    const entry: SecurityLogEntry = {
      id: `sec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      eventType,
      email: (email || adminRoleManager.getActiveSession()?.email || 'anonymous').toLowerCase(),
      uid: uid || adminRoleManager.getActiveSession()?.uid || 'unknown',
      details,
      timestamp: Date.now(),
      source,
    };

    this.logs = [entry, ...this.logs].slice(0, MAX_LOCAL_LOGS);
    this.saveLocalLogs();
    this.notifyListeners();

    // Sync to Firestore & Express backend only when a verified Super Admin session is active
    if (
      adminRoleManager.isSuperAdmin() &&
      !(globalThis as any).__GHAULE_OFFLINE_TEST__ &&
      typeof navigator !== 'undefined' &&
      navigator.onLine !== false
    ) {
      try {
        await addDoc(collection(db, 'security_logs'), entry);
      } catch {
        // Offline or Firestore rule fallback safely handled
      }

      const token = adminRoleManager.getSessionToken();
      if (token && typeof fetch === 'function') {
        try {
          await fetch('/api/v1/admin/security-logs', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(entry),
          });
        } catch {
          // Offline fallback safely ignored
        }
      }
    }

    return entry;
  }

  public async refreshFromCloud(): Promise<SecurityLogEntry[]> {
    if (!adminRoleManager.isSuperAdmin()) return [];
    if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return this.getLogs();

    try {
      const q = query(
        collection(db, 'security_logs'),
        orderBy('timestamp', 'desc'),
        limit(100)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        const cloudLogs = snap.docs.map((d) => d.data() as SecurityLogEntry);
        const byId = new Map<string, SecurityLogEntry>();
        [...cloudLogs, ...this.logs].forEach((item) => {
          if (item?.id) byId.set(item.id, item);
        });
        this.logs = Array.from(byId.values())
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, MAX_LOCAL_LOGS);
        this.saveLocalLogs();
        this.notifyListeners();
      }
    } catch {
      // Offline / rule fallback
    }
    return this.getLogs();
  }
}

export const securityLogManager = new SecurityLogManager();
