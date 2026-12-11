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

async function call(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await fetch(base() + path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

type Account = { id: string; email: string; token: string };
const accounts: Record<'ownerA' | 'ownerB' | 'admin', Account> = {} as typeof accounts;
let restaurantA: { id: string; slug: string };
let restaurantB: { id: string; slug: string };

async function registerAccount(email: string): Promise<Account> {
  const r = await call('/api/v1/auth/register', {
    method: 'POST',
    body: {
      firstName: 'Test',
      lastName: 'Resto',
      email,
      password: 'MotDePasse2026',
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { rows } = await ownerPool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  return { id: rows[0].id, email, token: r.body.accessToken };
}

test.before(async () => {
  // Garde-fou : on ne vide JAMAIS une autre base que la base de test
  assert.ok(config.DATABASE_URL.includes('_test'), 'les tests doivent tourner sur la base *_test');
  await runMigrations();
  await ownerPool.query('TRUNCATE users, sessions, restaurants, memberships CASCADE');
  accounts.ownerA = await registerAccount('owner-a@resto.test.cm');
  accounts.ownerB = await registerAccount('owner-b@resto.test.cm');
  accounts.admin = await registerAccount('admin@resto.test.cm');
  await ownerPool.query('UPDATE users SET platform_role = $1 WHERE id = $2', [
    'platform_admin',
    accounts.admin.id,
  ]);
});

test.after(async () => {
  server.close();
  await appPool.end();
  await ownerPool.end();
});

test('création : restaurant draft et créateur owner', async () => {
  const r = await call('/api/v1/restaurants', {
    method: 'POST',
    token: accounts.ownerA.token,
    body: { name: 'Le Petit Test', slug: 'le-petit-test', city: 'Douala', offersTakeaway: true },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.restaurant.status, 'draft');
  assert.equal(r.body.role, 'owner');
  assert.ok(r.body.restaurant.id);
  restaurantA = { id: r.body.restaurant.id, slug: r.body.restaurant.slug };

  const { rows } = await ownerPool.query(
    'SELECT role FROM memberships WHERE restaurant_id = $1 AND user_id = $2',
    [restaurantA.id, accounts.ownerA.id],
  );
  assert.equal(rows[0]?.role, 'owner');
});

test('création : slug invalide refusé (400), slug déjà pris refusé (409)', async () => {
  const invalid = await call('/api/v1/restaurants', {
    method: 'POST',
    token: accounts.ownerB.token,
    body: { name: 'Mauvais Slug', slug: 'Pas Un Slug !' },
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, 'validation_error');

  const duplicate = await call('/api/v1/restaurants', {
    method: 'POST',
    token: accounts.ownerB.token,
    body: { name: 'Autre Le Petit Test', slug: 'le-petit-test' },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, 'slug_taken');

  const other = await call('/api/v1/restaurants', {
    method: 'POST',
    token: accounts.ownerB.token,
    body: { name: 'Le Second Test', slug: 'le-second-test' },
  });
  assert.equal(other.status, 201, JSON.stringify(other.body));
  restaurantB = { id: other.body.restaurant.id, slug: other.body.restaurant.slug };
});

test('/mine : mes restaurants et mon rôle, jamais ceux d’un autre compte', async () => {
  const mine = await call('/api/v1/restaurants/mine', { token: accounts.ownerA.token });
  assert.equal(mine.status, 200);
  assert.deepEqual(
    mine.body.restaurants.map((r: { slug: string }) => r.slug),
    [restaurantA.slug],
  );
  assert.equal(mine.body.restaurants[0].role, 'owner');

  const other = await call('/api/v1/restaurants/mine', { token: accounts.ownerB.token });
  assert.deepEqual(
    other.body.restaurants.map((r: { slug: string }) => r.slug),
    [restaurantB.slug],
  );
  assert.equal((await call('/api/v1/restaurants/mine')).status, 401);
});

test('fiche publique : un restaurant draft est introuvable, comme un slug inconnu', async () => {
  const draft = await call(`/api/v1/r/${restaurantA.slug}`);
  const unknown = await call('/api/v1/r/slug-inexistant');
  assert.equal(draft.status, 404);
  assert.equal(unknown.status, 404);
  assert.deepEqual(draft.body, unknown.body);
});

test('statut : l’admin active le restaurant et la fiche devient publique', async () => {
  const patched = await call(`/api/v1/platform/restaurants/${restaurantA.id}/status`, {
    method: 'PATCH',
    token: accounts.admin.token,
    body: { status: 'active' },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.restaurant.status, 'active');

  const pub = await call(`/api/v1/r/${restaurantA.slug}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.restaurant.name, 'Le Petit Test');
  assert.equal(pub.body.restaurant.id, restaurantA.id);
});

test('statut : un propriétaire ne peut pas modifier un statut, même celui d’un autre restaurant', async () => {
  const own = await call(`/api/v1/platform/restaurants/${restaurantA.id}/status`, {
    method: 'PATCH',
    token: accounts.ownerA.token,
    body: { status: 'closed' },
  });
  assert.equal(own.status, 403);

  const other = await call(`/api/v1/platform/restaurants/${restaurantB.id}/status`, {
    method: 'PATCH',
    token: accounts.ownerA.token,
    body: { status: 'active' },
  });
  assert.equal(other.status, 403);

  // Le refus n'a rien modifié : A reste actif et B reste invisible en public
  assert.equal((await call(`/api/v1/r/${restaurantA.slug}`)).status, 200);
  assert.equal((await call(`/api/v1/r/${restaurantB.slug}`)).status, 404);
});

test('statut : statut invalide, identifiant invalide ou inconnu, et accès anonyme refusés', async () => {
  const url = `/api/v1/platform/restaurants/${restaurantB.id}/status`;
  const invalid = await call(url, {
    method: 'PATCH',
    token: accounts.admin.token,
    body: { status: 'ouvert' },
  });
  assert.equal(invalid.status, 400);

  const badId = await call('/api/v1/platform/restaurants/pas-un-uuid/status', {
    method: 'PATCH',
    token: accounts.admin.token,
    body: { status: 'active' },
  });
  assert.equal(badId.status, 404);

  const unknown = await call('/api/v1/platform/restaurants/00000000-0000-4000-8000-000000000000/status', {
    method: 'PATCH',
    token: accounts.admin.token,
    body: { status: 'active' },
  });
  assert.equal(unknown.status, 404);

  const anonymous = await call(url, { method: 'PATCH', body: { status: 'active' } });
  assert.equal(anonymous.status, 401);
});
