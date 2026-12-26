import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLatencyPolylinePoints,
  computeSystemHealthPercentage,
  formatRelativeActivityTime,
  mergeRecentAdminActivities,
} from '../utils/adminDashboardMetrics';

test('computeSystemHealthPercentage computes exact health percentage from real probes', () => {
  assert.equal(computeSystemHealthPercentage([]), null);
  assert.equal(
    computeSystemHealthPercentage([
      { status: 'HEALTHY' },
      { status: 'CONNECTED' },
      { status: 'HEALTHY' },
      { status: 'PENDING' },
    ]),
    87.5
  );
  assert.equal(
    computeSystemHealthPercentage([{ status: 'HEALTHY' }, { status: 'CONNECTED' }]),
    100
  );
});

test('buildLatencyPolylinePoints normalizes API latency samples safely', () => {
  const empty = buildLatencyPolylinePoints([]);
  assert.equal(empty.points.length, 0);
  assert.equal(empty.avgMs, null);

  const built = buildLatencyPolylinePoints([
    { durationMs: 12, timestamp: 1700000000000, statusCode: 200 },
    { durationMs: 28, timestamp: 1700000060000, statusCode: 200 },
  ]);
  assert.equal(built.points.length, 2);
  assert.equal(built.avgMs, 20);
  assert.ok(built.polyline.includes(','));
  assert.ok(built.areaPath.startsWith('M '));
});

test('mergeRecentAdminActivities sorts merged security and feature flag logs newest first', () => {
  const merged = mergeRecentAdminActivities(
    [{ id: 'srv1', type: 'info', title: 'Server audit', timestamp: 1000, source: 'system' }],
    [
      {
        id: 'log1',
        eventType: 'LOGIN_SUCCESS',
        details: 'Verified admin login',
        timestamp: 3000,
        email: 'gaulecalculator@gmail.com',
        uid: 'u1',
        source: 'web',
      },
    ],
    [{ id: 'ff1', summary: 'Enabled tool doodh', changedAt: 2000 }],
    5
  );
  assert.equal(merged.length, 3);
  assert.equal(merged[0].title, 'Verified admin login');
  assert.equal(merged[1].title, 'Enabled tool doodh');
  assert.equal(merged[2].title, 'Server audit');
});

test('formatRelativeActivityTime formats relative spans cleanly', () => {
  assert.equal(formatRelativeActivityTime(1000, 31_000), '30s ago');
  assert.equal(formatRelativeActivityTime(0, 5 * 60_000), '5m ago');
  assert.equal(formatRelativeActivityTime(0, 2 * 3600_000), '2h ago');
});
