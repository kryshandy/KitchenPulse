import './setup';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { app } from '../src/app';
import { config } from '../src/config';
import { pool as appPool } from '../src/db';
import { runMigrations } from '../src/migrate';
import { ownerPool } from './helpers';

const server = app.listen(0);
const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function call(path: string, opts: { method?: string; body?: unknown; token?: string; cookie?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await fetch(base() + path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? JSON.parse(text) : null,
    setCookie: res.headers.getSetCookie(),
  };
}

const refreshCookie = (setCookie: string[]) =>
  setCookie.find(c => c.startsWith('kp_refresh='))?.split(';')[0];

const alice = { firstName: 'Alice', lastName: 'Test', email: 'alice@test.cm', password: 'MotDePasse2026' };

test.before(async () => {
  // Garde-fou : on ne vide JAMAIS une autre base que la base de test
  assert.ok(config.DATABASE_URL.includes('_test'), 'les tests doivent tourner sur la base *_test');
  await runMigrations();
  await ownerPool.query('TRUNCATE users, sessions CASCADE');
});

test.after(async () => {
  server.close();
  await appPool.end();
  await ownerPool.end();
});

test('inscription : crée le compte, ouvre une session, cookie httpOnly', async () => {
  const r = await call('/api/v1/auth/register', { method: 'POST', body: alice });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.email, 'alice@test.cm');
  assert.ok(r.body.accessToken);
  assert.equal(r.body.user.password_hash, undefined);
  assert.ok(r.setCookie.some(c => c.startsWith('kp_refresh=') && c.includes('HttpOnly')));
});

test('inscription : e-mail déjà utilisé refusé (409)', async () => {
  const r = await call('/api/v1/auth/register', { method: 'POST', body: alice });
  assert.equal(r.status, 409);
});

test('inscription : mot de passe trop court refusé (400)', async () => {
  const r = await call('/api/v1/auth/register', {
    method: 'POST',
    body: { firstName: 'Bob', lastName: 'Test', email: 'bob@test.cm', password: 'abc' },
  });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'validation_error');
});

test('connexion : mauvais mot de passe et compte inconnu donnent la même réponse', async () => {
  const bad = await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'alice@test.cm', password: 'incorrect12345' } });
  const unknown = await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'inconnu@test.cm', password: 'incorrect12345' } });
  assert.equal(bad.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(bad.body.error, unknown.body.error);
});

test('/me : exige un jeton valide', async () => {
  const login = await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'alice@test.cm', password: alice.password } });
  assert.equal(login.status, 200);
  const ok = await call('/api/v1/auth/me', { token: login.body.accessToken });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.firstName, 'Alice');
  assert.equal((await call('/api/v1/auth/me')).status, 401);
  assert.equal((await call('/api/v1/auth/me', { token: 'jeton.bidon.invalide' })).status, 401);
});

test('rafraîchissement : le jeton est à usage unique, sa réutilisation coupe toutes les sessions', async () => {
  const login = await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'alice@test.cm', password: alice.password } });
  const cookie1 = refreshCookie(login.setCookie)!;

  const r1 = await call('/api/v1/auth/refresh', { method: 'POST', cookie: cookie1 });
  assert.equal(r1.status, 200);
  const cookie2 = refreshCookie(r1.setCookie)!;
  assert.notEqual(cookie1, cookie2);

  const reuse = await call('/api/v1/auth/refresh', { method: 'POST', cookie: cookie1 });
  assert.equal(reuse.status, 401);

  const afterTheft = await call('/api/v1/auth/refresh', { method: 'POST', cookie: cookie2 });
  assert.equal(afterTheft.status, 401);
});

test('déconnexion : la session est révoquée', async () => {
  const login = await call('/api/v1/auth/login', { method: 'POST', body: { identifier: 'alice@test.cm', password: alice.password } });
  const cookie = refreshCookie(login.setCookie)!;
  assert.equal((await call('/api/v1/auth/logout', { method: 'POST', cookie })).status, 204);
  assert.equal((await call('/api/v1/auth/refresh', { method: 'POST', cookie })).status, 401);
});