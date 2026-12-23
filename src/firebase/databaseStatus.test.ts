import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFirestoreProbeResponse,
  isDatabaseNotFoundError,
} from './databaseStatus';

test('classifies HTTP 200 as ready', () => {
  const result = classifyFirestoreProbeResponse(200, '{"name":"projects/p/databases/(default)/documents/test/connection"}');
  assert.equal(result.firestoreAvailable, true);
  assert.equal(result.status, 'ready');
});

test('classifies HTTP 403 permission denied as ready (database exists)', () => {
  const result = classifyFirestoreProbeResponse(
    403,
    JSON.stringify({ error: { code: 403, message: 'Missing or insufficient permissions.', status: 'PERMISSION_DENIED' } })
  );
  assert.equal(result.firestoreAvailable, true);
  assert.equal(result.status, 'ready');
});

test('classifies HTTP 404 document-not-found as ready (database exists)', () => {
  const result = classifyFirestoreProbeResponse(
    404,
    JSON.stringify({
      error: {
        code: 404,
        message: 'Document "projects/gen-lang-client-0255150793/databases/(default)/documents/test/connection" not found.',
        status: 'NOT_FOUND',
      },
    })
  );
  assert.equal(result.firestoreAvailable, true);
  assert.equal(result.status, 'ready');
});

test('classifies HTTP 404 missing (default) database as database_not_found', () => {
  const payload = JSON.stringify({
    error: {
      code: 404,
      message:
        'The database (default) does not exist for project gen-lang-client-0255150793 Please visit https://console.cloud.google.com/datastore/setup?project=gen-lang-client-0255150793 to add a Cloud Datastore or Cloud Firestore database. ',
      status: 'NOT_FOUND',
    },
  });
  const result = classifyFirestoreProbeResponse(404, payload);
  assert.equal(result.firestoreAvailable, false);
  assert.equal(result.status, 'database_not_found');
  assert.ok(result.message?.includes('does not exist'));
});

test('classifies HTTP 503 as unreachable', () => {
  const result = classifyFirestoreProbeResponse(503, 'Service Unavailable');
  assert.equal(result.firestoreAvailable, false);
  assert.equal(result.status, 'unreachable');
});

test('detects missing database SDK errors', () => {
  assert.equal(
    isDatabaseNotFoundError(new Error("Database '(default)' not found. Please check your project configuration.")),
    true
  );
  assert.equal(
    isDatabaseNotFoundError(new Error('Failed to get document from server because the client is offline.')),
    false
  );
});
