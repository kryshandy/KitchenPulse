import './setup';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { hashToken } from '../src/modules/auth/tokens';
import {
  createRestaurantWithOwner,
  createUser,
  ownerPool,
  prepareTestDatabase,
  startTestServer,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

const { request, close } = startTestServer();
let owner: TestUser;
let manager: TestUser;
let guest: TestUser;
let guestB: TestUser;
let guestD: TestUser;
let guestE: TestUser;
let replayGuest: TestUser;
let newcomer: TestUser;
let restaurant: TestRestaurant;

async function invite(actor: TestUser, role: 'manager' | 'waiter' | 'cook'): Promise<string> {
  const r = await request(`/api/v1/r/${restaurant.slug}/invitations`, {
    method: 'POST',
    token: actor.token,
    body: { role },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.invitation.code);
  return r.body.invitation.code as string;
}

async function accept(code: string, user: TestUser) {
  return request(`/api/v1/invitations/${code}/accept`, { method: 'POST', token: user.token });
}

test.before(async () => {
  await prepareTestDatabase();
  owner = await createUser(request, uniqueEmail('t2-invite-owner'));
  manager = await createUser(request, uniqueEmail('t2-invite-manager'));
  guest = await createUser(request, uniqueEmail('t2-invite-guest'));
  guestB = await createUser(request, uniqueEmail('t2-invite-guest-b'));
  guestD = await createUser(request, uniqueEmail('t2-invite-guest-d'));
  guestE = await createUser(request, uniqueEmail('t2-invite-guest-e'));
  replayGuest = await createUser(request, uniqueEmail('t2-invite-replay'));
  newcomer = await createUser(request, uniqueEmail('t2-invite-newcomer'));
  restaurant = await createRestaurantWithOwner(request, owner, 'invitations-rest', 'active');
  await ownerPool.query('INSERT INTO memberships (restaurant_id, user_id, role) VALUES ($1, $2, $3)', [
    restaurant.id,
    manager.id,
    'manager',
  ]);
});

test.after(close);

test('création : code clair renvoyé une seule fois, base ne stocke que le hash SHA-256', async () => {
  const code = await invite(owner, 'waiter');
  assert.equal(code.length, 43);
  assert.match(code, /^[A-Za-z0-9_-]+$/);

  const { rows } = await ownerPool.query<{ token_hash: string; role: string; used_at: Date | null }>(
    'SELECT token_hash, role, used_at FROM invitations WHERE token_hash = $1',
    [hashToken(code)],
  );
  assert.equal(rows[0].token_hash, hashToken(code));
  assert.notEqual(rows[0].token_hash, code);
  assert.equal(rows[0].role, 'waiter');
  assert.equal(rows[0].used_at, null);
});

test('rôles : owner invite manager/waiter/cook, manager seulement waiter/cook', async () => {
  assert.ok(await invite(owner, 'manager'));
  assert.ok(await invite(owner, 'cook'));

  const managerInvitesWaiter = await request(`/api/v1/r/${restaurant.slug}/invitations`, {
    method: 'POST',
    token: manager.token,
    body: { role: 'waiter' },
  });
  assert.equal(managerInvitesWaiter.status, 201);

  const managerInvitesManager = await request(`/api/v1/r/${restaurant.slug}/invitations`, {
    method: 'POST',
    token: manager.token,
    body: { role: 'manager' },
  });
  assert.equal(managerInvitesManager.status, 403);
  assert.equal(managerInvitesManager.body.error, 'forbidden');

  const ownerInvitation = await request(`/api/v1/r/${restaurant.slug}/invitations`, {
    method: 'POST',
    token: owner.token,
    body: { role: 'owner' },
  });
  assert.equal(ownerInvitation.status, 400);
  assert.equal(ownerInvitation.body.error, 'validation_error');
});

test('acceptation : crée l’adhésion, puis le même code est refusé', async () => {
  const code = await invite(owner, 'waiter');
  const first = await accept(code, guest);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.membership.role, 'waiter');

  const second = await accept(code, replayGuest);
  assert.equal(second.status, 409);
  assert.equal(second.body.error, 'invitation_used');
});

test('acceptation : déjà membre = 409 sans consommer la seconde invitation', async () => {
  const firstCode = await invite(owner, 'cook');
  assert.equal((await accept(firstCode, guestB)).status, 201);

  const secondCode = await invite(owner, 'manager');
  const duplicate = await accept(secondCode, guestB);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, 'already_member');

  const { rows } = await ownerPool.query<{ used_at: Date | null }>(
    'SELECT used_at FROM invitations WHERE token_hash = $1',
    [hashToken(secondCode)],
  );
  assert.equal(rows[0].used_at, null);
});

test('invitation expirée, révoquée ou inconnue refusée', async () => {
  const expired = await invite(owner, 'cook');
  await ownerPool.query('UPDATE invitations SET expires_at = now() - interval \'1 second\' WHERE token_hash = $1', [
    hashToken(expired),
  ]);
  const expiredResult = await accept(expired, newcomer);
  assert.equal(expiredResult.status, 409);
  assert.equal(expiredResult.body.error, 'invitation_expired');

  const revoked = await invite(owner, 'cook');
  await ownerPool.query('UPDATE invitations SET revoked_at = now() WHERE token_hash = $1', [hashToken(revoked)]);
  const revokedResult = await accept(revoked, newcomer);
  assert.equal(revokedResult.status, 409);
  assert.equal(revokedResult.body.error, 'invitation_revoked');

  const unknown = randomBytes(32).toString('base64url');
  const unknownResult = await accept(unknown, newcomer);
  assert.equal(unknownResult.status, 404);
  assert.equal(unknownResult.body.error, 'invitation_not_found');
});

test('double usage simultané : un seul succès', async () => {
  const code = await invite(owner, 'cook');
  const [first, second] = await Promise.all([accept(code, guestD), accept(code, guestE)]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [201, 409]);

  const { rows } = await ownerPool.query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM memberships
      WHERE restaurant_id = $1 AND role = 'cook' AND user_id IN ($2, $3)`,
    [restaurant.id, guestD.id, guestE.id],
  );
  assert.equal(Number(rows[0].count), 1);
});
