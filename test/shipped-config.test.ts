import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

// Vite serves JSON as a script, so a browser refuses an import that still says `with { type: 'json' }`.
test('the dev server serves the shipped copy of the config as something a browser will import', async () => {
  const server = await createServer({ server: { middlewareMode: true, ws: false }, logLevel: 'error', optimizeDeps: { noDiscovery: true } });
  try {
    const { code } = (await server.transformRequest('/src/shipped-config.ts'))!;
    assert.match(code, /config\/game\.json/);
    assert.doesNotMatch(code, /type:\s*['"]json/);
  } finally {
    await server.close();
  }
});
