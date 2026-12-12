import './setup';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../src/app';
import { parseConfig } from '../src/config';
import { pool as appPool } from '../src/db';
import { ownerPool } from './helpers';

let tempDir = '';
let outsideDir = '';
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

test.before(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'kp-web-dist-'));
  outsideDir = await mkdtemp(join(tmpdir(), 'kp-web-dist-outside-'));
  await writeFile(join(outsideDir, 'secret.txt'), 'not for traversal');
  await mkdir(join(tempDir, 'assets'), { recursive: true });
  await writeFile(join(tempDir, 'index.html'), '<!doctype html><html><body>KitchenPulse SPA</body></html>');
  await writeFile(join(tempDir, 'assets', 'app-4f8a9b2c.js'), 'console.log("hashed")');
  await writeFile(join(tempDir, 'assets', 'app.js'), 'console.log("plain")');
  await writeFile(join(tempDir, 'unhashed.txt'), 'plain');
  await writeFile(join(tempDir, 'secret.txt'), 'root secret');

  const app = createApp({ webDistDir: tempDir });
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.after(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  await rm(tempDir, { recursive: true, force: true });
  await rm(outsideDir, { recursive: true, force: true });
  await appPool.end();
  await ownerPool.end();
});

async function get(path: string, method = 'GET') {
  const res = await fetch(base + path, { method });
  const raw = await res.text();
  return { status: res.status, raw, headers: Object.fromEntries(res.headers.entries()), body: raw };
}

test('SPA : fichiers statiques + index.html, cache haché + no-cache, sécurité ; fallback monopage', async () => {
  const root = await get('/');
  assert.equal(root.status, 200);
  assert.ok(root.raw.includes('KitchenPulse SPA'));
  assert.equal(root.headers['cache-control'], 'no-cache');
  assert.equal(root.headers['x-powered-by'], undefined);
  assert.equal(root.headers['x-content-type-options'], 'nosniff');
  assert.equal(root.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.ok(root.headers['x-request-id']);

  const dashboard = await get('/dashboard');
  assert.equal(dashboard.status, 200);
  assert.ok(dashboard.raw.includes('KitchenPulse SPA'));
  assert.equal(dashboard.headers['cache-control'], 'no-cache');
  const query = await get('/dashboard?x=1&y=2');
  assert.ok(query.raw.includes('KitchenPulse SPA'));
  const nested = await get('/app/settings/profile');
  assert.ok(nested.raw.includes('KitchenPulse SPA'));

  const hashed = await get('/assets/app-4f8a9b2c.js');
  assert.equal(hashed.status, 200);
  assert.ok(hashed.raw.includes('hashed'));
  assert.equal(hashed.headers['cache-control'], 'public, max-age=31536000, immutable');
  const plain = await get('/assets/app.js');
  assert.equal(plain.status, 200);
  assert.ok(!plain.headers['cache-control']?.includes('immutable'));
  const index = await get('/index.html');
  assert.equal(index.headers['cache-control'], 'no-cache');
  const txt = await get('/unhashed.txt');
  assert.equal(txt.raw, 'plain');

  const missingAsset = await get('/assets/missing.js');
  assert.ok(missingAsset.raw.includes('KitchenPulse SPA')); // pas un fichier existant
});

test('SPA : routes API / socket.io / uploads / health jamais renvoyées en index ; 404 JSON ; POST non SPA', async () => {
  const excluded = [
    '/api',
    '/api/v1/nope',
    '/socket.io',
    '/socket.io/nope',
    '/uploads',
    '/uploads/nope',
    '/health/nope',
  ];
  for (const path of excluded) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.ok(!res.raw.includes('KitchenPulse SPA'), path);
    const body = JSON.parse(res.raw);
    assert.equal(body.error, 'not_found');
  }

  const auth = await get('/api/v1/auth/me');
  assert.equal(auth.status, 401);
  assert.ok(!auth.raw.includes('KitchenPulse SPA'));
  assert.equal(JSON.parse(auth.raw).error, 'unauthenticated');

  const health = await get('/health/live');
  assert.equal(health.status, 200);
  assert.ok(!health.raw.includes('KitchenPulse SPA'));
  assert.equal((await get('/health')).status, 200);

  const post = await get('/dashboard', 'POST');
  assert.equal(post.status, 404);
  assert.ok(!post.raw.includes('KitchenPulse SPA'));
  assert.equal(JSON.parse(post.raw).error, 'not_found');
});

test('SPA : traversée refusée/ne renvoie jamais fichier hors dossier ; dossier inexistant = pas de SPA', async () => {
  const attempts = [
    '/%2e%2e',
    '/%2e%2e%2fsecret.txt',
    '/..%5Csecret.txt',
    '/assets/%2e%2e%2fsecret.txt',
    '/assets/%5C..%5Csecret.txt',
    '/assets/%2Fsecret.txt',
  ];
  for (const path of attempts) {
    const res = await get(path);
    assert.ok(!res.raw.includes('not for traversal'), path);
  }

  const missingApp = createApp({ webDistDir: join(tempDir, 'does-not-exist') });
  const missingServer = missingApp.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => missingServer.once('listening', resolve));
  try {
    const missingBase = `http://127.0.0.1:${(missingServer.address() as AddressInfo).port}`;
    const res = await fetch(missingBase + '/');
    const raw = await res.text();
    assert.equal(res.status, 404);
    assert.equal(JSON.parse(raw).error, 'not_found');
  } finally {
    await new Promise<void>(resolve => missingServer.close(() => resolve()));
  }
});

test('WEB_DIST_DIR : variable facultative en config', () => {
  const base = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://kp_app@localhost:5433/kitchenpulse',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
  };
  assert.equal(parseConfig(base).WEB_DIST_DIR, undefined);
  assert.equal(parseConfig({ ...base, WEB_DIST_DIR: 'dist' }).WEB_DIST_DIR, 'dist');
});
