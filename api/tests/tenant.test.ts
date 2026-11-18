import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../src/db';
import { tenantRoutes, withTenant } from '../src/shared/tenant';
import {
  createRestaurantWithOwner,
  createUser,
  prepareTestDatabase,
  startTestServer,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

const { request, close } = startTestServer();
let ownerA: TestUser;
let ownerB: TestUser;
let outsider: TestUser;
let platformAdmin: TestUser;
let activeA: TestRestaurant;
let activeB: TestRestaurant;
let draftA: TestRestaurant;
let draftB: TestRestaurant;
let suspendedA: TestRestaurant;

test.before(async () => {
  await prepareTestDatabase();
  ownerA = await createUser(request, uniqueEmail('t2-tenant-owner-a'));
  ownerB = await createUser(request, uniqueEmail('t2-tenant-owner-b'));
  outsider = await createUser(request, uniqueEmail('t2-tenant-outsider'));
  platformAdmin = await createUser(request, uniqueEmail('t2-tenant-admin'), { platformAdmin: true });
  activeA = await createRestaurantWithOwner(request, ownerA, 'tenant-active-a', 'active');
  activeB = await createRestaurantWithOwner(request, ownerB, 'tenant-active-b', 'active');
  draftA = await createRestaurantWithOwner(request, ownerA, 'tenant-draft-a', 'draft');
  draftB = await createRestaurantWithOwner(request, ownerB, 'tenant-draft-b', 'draft');
  suspendedA = await createRestaurantWithOwner(request, ownerA, 'tenant-suspended-a', 'suspended');
});

test.after(close);

test('accès : jeton absent = 401 sur une route du personnel', async () => {
  const r = await request(`/api/v1/r/${activeA.slug}/members`);
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'unauthenticated');
});

test('visibilité : non-membre d’un restaurant actif = 403', async () => {
  const members = await request(`/api/v1/r/${activeA.slug}/members`, { token: outsider.token });
  assert.equal(members.status, 403);
  assert.equal(members.body.error, 'forbidden');

  const invitation = await request(`/api/v1/r/${activeA.slug}/invitations`, {
    method: 'POST',
    token: outsider.token,
    body: { role: 'waiter' },
  });
  assert.equal(invitation.status, 403);
});

test('visibilité : non-membre d’un brouillon = 404, propriétaire = 200', async () => {
  const outsiderView = await request(`/api/v1/r/${draftA.slug}/members`, { token: outsider.token });
  assert.equal(outsiderView.status, 404);
  assert.equal(outsiderView.body.error, 'not_found');

  // Un admin plateforme non membre ne révèle pas non plus l'existence du brouillon.
  const adminView = await request(`/api/v1/r/${draftA.slug}/members`, { token: platformAdmin.token });
  assert.equal(adminView.status, 404);

  const ownerView = await request(`/api/v1/r/${draftA.slug}/members`, { token: ownerA.token });
  assert.equal(ownerView.status, 200, JSON.stringify(ownerView.body));
  assert.equal(ownerView.body.members[0].role, 'owner');
});

test('visibilité : suspendu = 404 pour tous sauf l’admin plateforme', async () => {
  const ownerView = await request(`/api/v1/r/${suspendedA.slug}/members`, { token: ownerA.token });
  const outsiderView = await request(`/api/v1/r/${suspendedA.slug}/members`, { token: outsider.token });
  assert.equal(ownerView.status, 404);
  assert.equal(outsiderView.status, 404);

  const adminView = await request(`/api/v1/r/${suspendedA.slug}/members`, { token: platformAdmin.token });
  assert.equal(adminView.status, 200, JSON.stringify(adminView.body));
  assert.equal(adminView.body.members[0].role, 'owner');

  // Le contournement ne s'applique pas à un restaurant actif : l'admin n'est pas membre.
  const activeAdmin = await request(`/api/v1/r/${activeA.slug}/members`, { token: platformAdmin.token });
  assert.equal(activeAdmin.status, 403);
});

test('visibilité : slug inconnu = 404 et fiche publique T1 inchangée', async () => {
  const unknown = await request('/api/v1/r/slug-inexistant/members', { token: ownerA.token });
  assert.equal(unknown.status, 404);

  const publicActive = await request(`/api/v1/r/${activeA.slug}`);
  assert.equal(publicActive.status, 200);
  const publicDraft = await request(`/api/v1/r/${draftA.slug}`);
  assert.equal(publicDraft.status, 404);
});

test('withTenant : réglage local présent dans la transaction, absent après', async () => {
  let inside: string | undefined;
  await withTenant(activeA.id, async client => {
    const { rows } = await client.query<{ value: string | null }>(
      "SELECT current_setting('app.restaurant_id', true) AS value",
    );
    inside = rows[0].value ?? undefined;
  });
  const { rows } = await pool.query<{ value: string | null }>(
    "SELECT current_setting('app.restaurant_id', true) AS value",
  );
  assert.equal(inside, activeA.id);
  assert.ok(!rows[0].value, 'le réglage ne doit pas survivre à la transaction');
});

test('registre : toutes les routes tenant sont déclarées avec leur niveau d’accès', () => {
  const expected = [
    { method: 'POST', path: '/invitations', roles: ['owner', 'manager'] },
    { method: 'POST', path: '/join', roles: ['authenticated'] },
    { method: 'GET', path: '/members', roles: ['owner', 'manager'] },
    { method: 'PATCH', path: '/members/:userId', roles: ['owner', 'manager'] },
  ];
  for (const route of expected) {
    const found = tenantRoutes.find(r => r.method === route.method && r.path === route.path);
    assert.ok(found, `${route.method} ${route.path} doit être dans le registre`);
    assert.deepEqual([...found!.roles], route.roles);
  }
});

test('isolation : un owner A ne peut ni lire ni modifier le restaurant B', async () => {
  const read = await request(`/api/v1/r/${activeB.slug}/members`, { token: ownerA.token });
  assert.equal(read.status, 403);

  const invite = await request(`/api/v1/r/${activeB.slug}/invitations`, {
    method: 'POST',
    token: ownerA.token,
    body: { role: 'waiter' },
  });
  assert.equal(invite.status, 403);

  const patch = await request(`/api/v1/r/${activeB.slug}/members/${ownerB.id}`, {
    method: 'PATCH',
    token: ownerA.token,
    body: { isActive: false },
  });
  assert.equal(patch.status, 403);

  // Join est volontairement self-service sur un restaurant actif, mais ne donne aucun accès personnel.
  const firstJoin = await request(`/api/v1/r/${activeB.slug}/join`, {
    method: 'POST',
    token: ownerA.token,
  });
  assert.equal(firstJoin.status, 200, JSON.stringify(firstJoin.body));
  assert.equal(firstJoin.body.membership.role, 'customer');

  const secondJoin = await request(`/api/v1/r/${activeB.slug}/join`, {
    method: 'POST',
    token: ownerA.token,
  });
  assert.equal(secondJoin.status, 200);
  assert.equal(secondJoin.body.membership.id, firstJoin.body.membership.id);

  const stillForbidden = await request(`/api/v1/r/${activeB.slug}/members`, { token: ownerA.token });
  assert.equal(stillForbidden.status, 403);

  // En revanche, un brouillon d'un autre restaurant reste invisible.
  const draftJoin = await request(`/api/v1/r/${draftB.slug}/join`, {
    method: 'POST',
    token: ownerA.token,
  });
  assert.equal(draftJoin.status, 404);
});
