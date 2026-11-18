import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../src/db';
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
let owner: TestUser;
let coOwner: TestUser;
let manager: TestUser;
let manager2: TestUser;
let staff: TestUser;
let ownerB: TestUser;
let restaurantA: TestRestaurant;
let restaurantB: TestRestaurant;

const patchMember = (actor: TestUser, targetId: string, body: unknown) =>
  request(`/api/v1/r/${restaurantA.slug}/members/${targetId}`, {
    method: 'PATCH',
    token: actor.token,
    body,
  });

test.before(async () => {
  await prepareTestDatabase();
  owner = await createUser(request, uniqueEmail('t2-members-owner'));
  coOwner = await createUser(request, uniqueEmail('t2-members-co-owner'));
  manager = await createUser(request, uniqueEmail('t2-members-manager'));
  manager2 = await createUser(request, uniqueEmail('t2-members-manager-2'));
  staff = await createUser(request, uniqueEmail('t2-members-staff'));
  ownerB = await createUser(request, uniqueEmail('t2-members-owner-b'));
  restaurantA = await createRestaurantWithOwner(request, owner, 'members-rest-a', 'active');
  restaurantB = await createRestaurantWithOwner(request, ownerB, 'members-rest-b', 'active');
  for (const [user, role] of [
    [coOwner, 'owner'],
    [manager, 'manager'],
    [manager2, 'manager'],
    [staff, 'waiter'],
  ] as const) {
    await pool.query('INSERT INTO memberships (restaurant_id, user_id, role) VALUES ($1, $2, $3)', [
      restaurantA.id,
      user.id,
      role,
    ]);
  }
});

test.after(close);

test('liste : nom, rôle et statut uniquement', async () => {
  const r = await request(`/api/v1/r/${restaurantA.slug}/members`, { token: owner.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.members.length, 5);
  const staffMember = r.body.members.find((m: { id: string }) => m.id === staff.id);
  assert.deepEqual(Object.keys(staffMember).sort(), ['firstName', 'id', 'isActive', 'lastName', 'role']);
  assert.equal(staffMember.role, 'waiter');
  assert.equal(staffMember.isActive, true);
  assert.equal(staffMember.email, undefined);
  assert.equal(staffMember.password_hash, undefined);
});

test('mise à jour : rôle et activation par le propriétaire', async () => {
  const roleChange = await patchMember(owner, staff.id, { role: 'cook' });
  assert.equal(roleChange.status, 200, JSON.stringify(roleChange.body));
  assert.equal(roleChange.body.member.role, 'cook');

  const disabled = await patchMember(owner, staff.id, { isActive: false });
  assert.equal(disabled.status, 200);
  assert.equal(disabled.body.member.isActive, false);

  const reactivated = await patchMember(owner, staff.id, { isActive: true });
  assert.equal(reactivated.status, 200);
  assert.equal(reactivated.body.member.isActive, true);
});

test('mise à jour : owner interdit, champs invalides refusés', async () => {
  const promotion = await patchMember(owner, staff.id, { role: 'owner' });
  assert.equal(promotion.status, 400);
  assert.equal(promotion.body.error, 'validation_error');

  const empty = await patchMember(owner, staff.id, {});
  assert.equal(empty.status, 400);

  const badId = await request(`/api/v1/r/${restaurantA.slug}/members/pas-un-uuid`, {
    method: 'PATCH',
    token: owner.token,
    body: { isActive: false },
  });
  assert.equal(badId.status, 400);
  assert.equal(badId.body.error, 'validation_error');
});

test('gérant : ne modifie ni un propriétaire ni un autre gérant', async () => {
  const ownerPatch = await patchMember(manager, owner.id, { isActive: false });
  assert.equal(ownerPatch.status, 403);

  const managerPatch = await patchMember(manager, manager2.id, { role: 'waiter' });
  assert.equal(managerPatch.status, 403);
});

test('dernier propriétaire actif protégé', async () => {
  const demoteCoOwner = await patchMember(owner, coOwner.id, { role: 'waiter' });
  assert.equal(demoteCoOwner.status, 200, JSON.stringify(demoteCoOwner.body));

  const disableLastOwner = await patchMember(owner, owner.id, { isActive: false });
  assert.equal(disableLastOwner.status, 409);
  assert.equal(disableLastOwner.body.error, 'last_owner');

  const demoteLastOwner = await patchMember(owner, owner.id, { role: 'manager' });
  assert.equal(demoteLastOwner.status, 409);
  assert.equal(demoteLastOwner.body.error, 'last_owner');
});

test('retrait : effectif immédiatement pour un jeton déjà ouvert', async () => {
  const before = await request(`/api/v1/r/${restaurantA.slug}/members`, { token: manager.token });
  assert.equal(before.status, 200);

  const removed = await patchMember(owner, manager.id, { isActive: false });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));

  const after = await request(`/api/v1/r/${restaurantA.slug}/members`, { token: manager.token });
  assert.equal(after.status, 403);
});

test('isolation : un owner A ne peut ni lire ni modifier les membres de B', async () => {
  const read = await request(`/api/v1/r/${restaurantB.slug}/members`, { token: owner.token });
  assert.equal(read.status, 403);

  const patch = await request(`/api/v1/r/${restaurantB.slug}/members/${ownerB.id}`, {
    method: 'PATCH',
    token: owner.token,
    body: { isActive: false },
  });
  assert.equal(patch.status, 403);

  // B reste intègre : son propriétaire est toujours actif et peut toujours consulter ses membres.
  const stillFine = await request(`/api/v1/r/${restaurantB.slug}/members`, { token: ownerB.token });
  assert.equal(stillFine.status, 200);
  assert.equal(stillFine.body.members[0].isActive, true);
});
