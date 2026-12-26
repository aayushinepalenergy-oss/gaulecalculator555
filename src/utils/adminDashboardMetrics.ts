import { SecurityLogEntry } from '../types';

export interface ServiceProbeLike {
  key?: string;
  name?: string;
  status?: string;
  detail?: string;
  latencyMs?: number | null;
}

export interface LatencySampleLike {
  path?: string;
  method?: string;
  statusCode?: number;
  durationMs: number;
  timestamp: number;
}

export interface ActivityFeedItem {
  id: string;
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  timestamp: number;
  source: string;
}

export function computeSystemHealthPercentage(services: ServiceProbeLike[]): number | null {
  if (!Array.isArray(services) || services.length === 0) return null;
  let score = 0;
  for (const svc of services) {
    const st = String(svc.status || '').toUpperCase();
    if (st === 'HEALTHY' || st === 'CONNECTED') {
      score += 1;
    } else if (st === 'WARNING' || st === 'PENDING') {
      score += 0.5;
    }
  }
  return Math.round((score / services.length) * 1000) / 10;
}

export function buildLatencyPolylinePoints(
  samples: LatencySampleLike[],
  width = 560,
  height = 170,
  paddingX = 18,
  paddingY = 18
): {
  points: Array<{ x: number; y: number; durationMs: number; label: string; statusCode: number }>;
  polyline: string;
  areaPath: string;
  maxMs: number;
  avgMs: number | null;
} {
  if (!Array.isArray(samples) || samples.length === 0) {
    return {
      points: [],
      polyline: '',
      areaPath: '',
      maxMs: 0,
      avgMs: null,
    };
  }

  const slice = samples.slice(-16);
  const rawMax = Math.max(...slice.map((s) => Math.max(0, Number(s.durationMs) || 0)), 10);
  const maxMs = Math.ceil(rawMax / 10) * 10;
  const usableW = Math.max(10, width - paddingX * 2);
  const usableH = Math.max(10, height - paddingY * 2);

  const points = slice.map((s, idx) => {
    const ratioX = slice.length === 1 ? 0.5 : idx / (slice.length - 1);
    const val = Math.max(0, Number(s.durationMs) || 0);
    const ratioY = Math.min(1, val / maxMs);
    const x = Math.round((paddingX + ratioX * usableW) * 10) / 10;
    const y = Math.round((paddingY + (1 - ratioY) * usableH) * 10) / 10;
    const dt = new Date(s.timestamp || Date.now());
    const label = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    return {
      x,
      y,
      durationMs: Math.round(val * 10) / 10,
      label,
      statusCode: Number(s.statusCode || 200),
    };
  });

  const polyline = points.map((p) => `${p.x},${p.y}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const baseY = height - paddingY;
  const areaPath =
    points.length > 0
      ? `M ${first.x} ${baseY} L ${points.map((p) => `${p.x} ${p.y}`).join(' L ')} L ${last.x} ${baseY} Z`
      : '';

  const avgMs =
    Math.round(
      (slice.reduce((sum, item) => sum + (Number(item.durationMs) || 0), 0) / slice.length) * 10
    ) / 10;

  return { points, polyline, areaPath, maxMs, avgMs };
}

export function formatRelativeActivityTime(timestamp: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function mergeRecentAdminActivities(
  serverActivities: ActivityFeedItem[] = [],
  clientSecurityLogs: SecurityLogEntry[] = [],
  featureHistory: Array<{ id: string; summary: string; changedAt: number }> = [],
  limit = 7
): ActivityFeedItem[] {
  const map = new Map<string, ActivityFeedItem>();

  for (const item of serverActivities) {
    if (item && item.title) map.set(item.id, item);
  }

  for (const log of clientSecurityLogs.slice(0, 12)) {
    const id = `cli_sec_${log.id}`;
    if (!map.has(id)) {
      map.set(id, {
        id,
        type:
          log.eventType === 'UNAUTHORIZED_ACCESS' || log.eventType === 'LOCKOUT_TRIGGERED'
            ? 'warning'
            : log.eventType === 'LOGIN_FAILED' || log.eventType === 'BIOMETRIC_FAILED'
            ? 'error'
            : 'success',
        title: log.details || log.eventType,
        timestamp: log.timestamp,
        source: 'security',
      });
    }
  }

  for (const entry of featureHistory.slice(0, 10)) {
    const id = `cli_ff_${entry.id}`;
    if (!map.has(id)) {
      map.set(id, {
        id,
        type: 'info',
        title: entry.summary,
        timestamp: entry.changedAt,
        source: 'feature_flags',
      });
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit);
}
