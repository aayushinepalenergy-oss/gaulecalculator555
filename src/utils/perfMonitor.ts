/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — ANONYMIZED CLIENT PERFORMANCE TELEMETRY MONITOR
 *
 * Collects real Web Vitals (TTFB, FCP, LCP, DOM ready, Load time),
 * Firestore session read/write counters & query latency, sync queue depth,
 * and storage quota usage. Never collects PII, emails, tokens, or calculation values.
 */

import { appConfigManager, CURRENT_APP_VERSION } from './appConfigManager';
import { isAndroidNativeWebView } from './androidBridge';
import { authManager } from './authManager';
import { getFirestoreSessionTelemetry, syncEngine } from '../firebase/syncEngine';

let observedLcpMs: number | null = null;
let sessionCrashCount = 0;

export function incrementSessionCrashCount(): void {
  sessionCrashCount += 1;
}

function canSendTelemetry(): boolean {
  if (typeof window === 'undefined') return false;
  if ((globalThis as any).__GHAULE_OFFLINE_TEST__) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  const proto = window.location?.protocol || '';
  if (proto !== 'http:' && proto !== 'https:') return false;
  if (window.location?.hostname === 'appassets.androidplatform.net') return false;
  const remoteFlags = appConfigManager.getConfig().features?.remoteConfigFlags;
  if (remoteFlags && remoteFlags.enablePerfTelemetry === false) return false;
  return true;
}

function readTimingMetrics(): {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  domReadyMs: number | null;
  loadTimeMs: number | null;
} {
  let ttfbMs: number | null = null;
  let fcpMs: number | null = null;
  let domReadyMs: number | null = null;
  let loadTimeMs: number | null = null;

  try {
    if (typeof performance !== 'undefined') {
      const navEntries = performance.getEntriesByType?.('navigation') as
        | PerformanceNavigationTiming[]
        | undefined;
      if (navEntries && navEntries.length > 0) {
        const nav = navEntries[0];
        if (nav.responseStart > 0 && nav.requestStart >= 0) {
          ttfbMs = Math.max(0, Math.round(nav.responseStart - nav.requestStart));
        }
        if (nav.domContentLoadedEventEnd > 0) {
          domReadyMs = Math.max(0, Math.round(nav.domContentLoadedEventEnd - nav.startTime));
        }
        if (nav.loadEventEnd > 0) {
          loadTimeMs = Math.max(0, Math.round(nav.loadEventEnd - nav.startTime));
        }
      }
      const paintEntries = performance.getEntriesByType?.('paint') || [];
      const fcpEntry = paintEntries.find((p) => p.name === 'first-contentful-paint');
      if (fcpEntry && fcpEntry.startTime > 0) {
        fcpMs = Math.round(fcpEntry.startTime);
      }
    }
  } catch {
    // Performance API unavailable
  }

  return {
    ttfbMs,
    fcpMs,
    lcpMs: observedLcpMs,
    domReadyMs,
    loadTimeMs,
  };
}

export async function reportClientPerformanceSnapshot(): Promise<void> {
  if (!canSendTelemetry()) return;

  try {
    const activeUser = authManager.getCurrentUser();
    const uid = activeUser && !activeUser.isGuest ? activeUser.uid : null;
    const syncSummary = syncEngine.getStatusSummary(uid);
    const firestoreTelemetry = getFirestoreSessionTelemetry();
    const timings = readTimingMetrics();

    let storageUsagePercent: number | null = null;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        if (est.quota && est.quota > 0 && typeof est.usage === 'number') {
          storageUsagePercent = Math.min(100, Math.round((est.usage / est.quota) * 10000) / 100);
        }
      }
    } catch {
      // ignore storage estimate unavailability
    }

    const payload = {
      platform: isAndroidNativeWebView() ? 'android' : 'web',
      appVersion: CURRENT_APP_VERSION,
      ttfbMs: timings.ttfbMs,
      fcpMs: timings.fcpMs,
      lcpMs: timings.lcpMs,
      domReadyMs: timings.domReadyMs,
      loadTimeMs: timings.loadTimeMs,
      firestoreReadsSession: firestoreTelemetry.reads,
      firestoreWritesSession: firestoreTelemetry.writes,
      firestoreQueryAvgMs: firestoreTelemetry.samples > 0 ? firestoreTelemetry.avgQueryMs : null,
      syncQueuePending: syncSummary.pending,
      syncQueueFailed: syncSummary.failed,
      storageUsagePercent,
      crashCountSession: sessionCrashCount,
    };

    await fetch('/api/v1/telemetry/performance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Non-blocking background telemetry
  }
}

export function startClientPerfMonitoring(): () => void {
  if (typeof window === 'undefined') return () => {};

  let lcpObserver: PerformanceObserver | null = null;
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      lcpObserver = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last && last.startTime > 0) {
          observedLcpMs = Math.round(last.startTime);
        }
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    }
  } catch {
    lcpObserver = null;
  }

  const initialTimer = setTimeout(() => {
    void reportClientPerformanceSnapshot();
  }, 4_500);

  const periodicTimer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void reportClientPerformanceSnapshot();
    }
  }, 60_000);

  return () => {
    clearTimeout(initialTimer);
    clearInterval(periodicTimer);
    try {
      lcpObserver?.disconnect();
    } catch {}
  };
}
