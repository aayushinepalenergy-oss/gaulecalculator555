import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveServerListenConfig } from '../server/serverConfig';

test('ignores inherited PORT=8080 in development so dev server defaults to 3000', () => {
  const cfg = resolveServerListenConfig([], {
    NODE_ENV: 'development',
    PORT: '8080',
  });
  assert.deepEqual(cfg, { port: 3000, host: '0.0.0.0' });
});

test('honors explicit --port and --host CLI arguments over env PORT', () => {
  const cfg = resolveServerListenConfig(['--port', '3000', '--host', '127.0.0.1'], {
    NODE_ENV: 'development',
    PORT: '8080',
  });
  assert.deepEqual(cfg, { port: 3000, host: '127.0.0.1' });

  const eqCfg = resolveServerListenConfig(['--port=4567', '--host=localhost'], {
    NODE_ENV: 'production',
    PORT: '8080',
  });
  assert.deepEqual(eqCfg, { port: 4567, host: 'localhost' });
});

test('honors env PORT=8080 in production mode', () => {
  const cfg = resolveServerListenConfig([], {
    NODE_ENV: 'production',
    PORT: '8080',
  });
  assert.deepEqual(cfg, { port: 8080, host: '0.0.0.0' });
});

test('falls back to port 3000 when PORT is invalid or missing', () => {
  assert.deepEqual(resolveServerListenConfig([], { NODE_ENV: 'development' }), {
    port: 3000,
    host: '0.0.0.0',
  });
  assert.deepEqual(resolveServerListenConfig(['--port', 'not-a-number'], { PORT: 'invalid' }), {
    port: 3000,
    host: '0.0.0.0',
  });
});
