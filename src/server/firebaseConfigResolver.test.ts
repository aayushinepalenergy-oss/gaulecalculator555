import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidFirebaseProjectId,
  isValidFirestoreDatabaseId,
  normalizeFirestoreDatabaseId,
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
} from './firebaseConfigResolver';

const REAL_DB_ID = 'ai-studio-gaulecalculator0-e943f2a9-3a59-4442-b278-b97ebe7eb957';

test('rejects URLs and malformed values as Firestore database IDs', () => {
  assert.equal(isValidFirestoreDatabaseId('https://gen-lang-client-0255150793.firebaseio.com'), false);
  assert.equal(isValidFirestoreDatabaseId('https:'), false);
  assert.equal(isValidFirestoreDatabaseId('http://localhost:8080'), false);
  assert.equal(isValidFirestoreDatabaseId('remixed-firestore-database-id'), false);
  assert.equal(isValidFirestoreDatabaseId(''), false);

  assert.equal(normalizeFirestoreDatabaseId('https://gen-lang-client-0255150793.firebaseio.com'), null);
  assert.equal(normalizeFirestoreDatabaseId('https://console.firebase.google.com/project/demo/overview'), null);
});

test('accepts (default) and valid named Firestore database IDs', () => {
  assert.equal(isValidFirestoreDatabaseId('(default)'), true);
  assert.equal(isValidFirestoreDatabaseId(REAL_DB_ID), true);
  assert.equal(normalizeFirestoreDatabaseId(`  ${REAL_DB_ID}  `), REAL_DB_ID);
});

test('extracts valid database ID when env contains full Firestore console or REST URL', () => {
  const consoleUrl = `https://console.firebase.google.com/project/gen-lang-client-0255150793/firestore/databases/${REAL_DB_ID}/data`;
  const restUrl = `https://firestore.googleapis.com/v1/projects/gen-lang-client-0255150793/databases/${REAL_DB_ID}/documents`;
  assert.equal(normalizeFirestoreDatabaseId(consoleUrl), REAL_DB_ID);
  assert.equal(normalizeFirestoreDatabaseId(restUrl), REAL_DB_ID);
});

test('resolveFirestoreDatabaseId falls back to applet config when env var is an invalid https URL', () => {
  assert.equal(
    resolveFirestoreDatabaseId('https://gen-lang-client-0255150793.firebaseio.com', REAL_DB_ID),
    REAL_DB_ID
  );
  assert.equal(resolveFirestoreDatabaseId('https:', REAL_DB_ID), REAL_DB_ID);
  assert.equal(resolveFirestoreDatabaseId(undefined, REAL_DB_ID), REAL_DB_ID);
  assert.equal(resolveFirestoreDatabaseId(undefined, undefined), '(default)');
});

test('resolveFirebaseProjectId validates and rejects URLs or placeholders', () => {
  assert.equal(isValidFirebaseProjectId('gen-lang-client-0255150793'), true);
  assert.equal(isValidFirebaseProjectId('https://gen-lang-client-0255150793.firebaseapp.com'), false);
  assert.equal(
    resolveFirebaseProjectId('https://bad-url.example.com', 'gen-lang-client-0255150793'),
    'gen-lang-client-0255150793'
  );
});
