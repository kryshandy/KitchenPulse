import './setup';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { loginUser, resetPassword } from '../src/modules/auth/auth.service';
import { hashToken } from '../src/modules/auth/tokens';
import { config } from '../src/config';
import {
  resetAuthRateLimitersForTests,
  setAuthRateLimitClockForTests,
} from '../src/shared/rateLimit';
import { startLogCaptureForTests, stopLogCaptureForTests } from '../src/shared/logger';
import {
  addMembership,
  createRestaurantWithOwner,
  insertTestUser,
  ownerPool,
  prepareTestDatabase,
  startTestServer,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

const { request, close } = startTestServer();

let owner: TestUser;
let restaurant: TestRestaurant;

test.before(async () => {
  await prepareTestDatabase();
  owner = await insertTestUser(uniqueEmail('m5-owner'));
  restaurant = await createRestaurantWithOwner(request, owner, 'm5-passwords', 'active');
});

test.after(close);

test.beforeEach(() => {
  resetAuthRateLimitersForTests();
  setAuthRateLimitClockForTests(null);
});

async function insertSession(userId: string, label: string): Promise<string> {
  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1,$2,now() + interval '1 day') RETURNING id`,
    [userId, hashToken(`m5-session-${label}-${randomBytes(8).toString('hex')}`)],
  );
  return rows[0].id;
}

async function sessionRevoked(sessionId: string): Promise<boolean> {
  const { rows } = await ownerPool.query<{ revoked_at: Date | null }>('SELECT revoked_at FROM sessions WHERE id=$1', [
    sessionId,
  ]);
  return rows[0].revoked_at !== null;
}

async function memberWithRole(role: 'owner' | 'manager' | 'waiter' | 'cook' | 'customer', label: string) {
  const user = await insertTestUser(uniqueEmail(`m5-${label}`));
  await addMembership(restaurant.id, user.id, role);
  return user;
}

async function createReset(targetUserId: string, token = owner.token, slug = restaurant.slug) {
  return request(`/api/v1/r/${slug}/members/${targetUserId}/password-reset`, { method: 'POST', token, body: {} });
}

// ---------------------------------------------------------------------------
// Changement de mot de passe connecté
// ---------------------------------------------------------------------------

test('change-password : succès, ancien refusé, nouveau accepté, toutes sessions révoquées ; validation ; rate limit IP', async () => {
  const user = await insertTestUser(uniqueEmail('m5-change'));
  const session1 = await insertSession(user.id, 'a');
  const session2 = await insertSession(user.id, 'b');
  const sessionOther = await insertSession(owner.id, 'other');
  const oldPassword = 'MotDePasse2026';
  const newPassword = 'NouveauMotDePasse2026!';

  const res = await request('/api/v1/auth/change-password', {
    method: 'POST',
    token: user.token,
    body: { currentPassword: oldPassword, newPassword },
  });
  assert.equal(res.status, 204, JSON.stringify(res.body));

  assert.equal(await sessionRevoked(session1), true);
  assert.equal(await sessionRevoked(session2), true);
  assert.equal(await sessionRevoked(sessionOther), false);

  await assert.rejects(loginUser(user.email, oldPassword));
  const session = await loginUser(user.email, newPassword);
  assert.ok(session.accessToken);

  // Ancien mot de passe refusé / nouveau accepté API aussi.
  resetAuthRateLimitersForTests();
  const oldApi = await request('/api/v1/auth/login', { method: 'POST', body: { identifier: user.email, password: oldPassword } });
  assert.equal(oldApi.status, 401);
  const newApi = await request('/api/v1/auth/login', { method: 'POST', body: { identifier: user.email, password: newPassword } });
  assert.equal(newApi.status, 200, JSON.stringify(newApi.body));
});

test('change-password : mauvais mot de passe actuel, nouveau identique/court/long, champs inconnus, anonyme', async () => {
  const user = await insertTestUser(uniqueEmail('m5-change-invalid'));
  const post = (body: unknown, token = user.token) =>
    request('/api/v1/auth/change-password', { method: 'POST', token, body });

  const wrongCurrent = await post({ currentPassword: 'MauvaisMotDePasse', newPassword: 'NouveauMotDePasse2026!' });
  assert.equal(wrongCurrent.status, 400);
  assert.equal(wrongCurrent.body.error, 'invalid_current_password');

  for (const body of [
    { currentPassword: 'MotDePasse2026', newPassword: 'MotDePasse2026' },
    { currentPassword: 'MotDePasse2026', newPassword: 'court' },
    { currentPassword: 'MotDePasse2026', newPassword: 'x'.repeat(129) },
    { currentPassword: 'MotDePasse2026' },
    { newPassword: 'NouveauMotDePasse2026!' },
    { currentPassword: 'MotDePasse2026', newPassword: 'NouveauMotDePasse2026!', extra: true },
  ]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await request('/api/v1/auth/change-password', { method: 'POST', body: { currentPassword: 'x', newPassword: 'NouveauMotDePasse2026!' } })).status, 401);
});

test('change-password : limitation de débit par IP, 10/15min, Retry-After, horloge injectée', async () => {
  const user = await insertTestUser(uniqueEmail('m5-change-rate'));
  let now = 1_000_000;
  setAuthRateLimitClockForTests(() => now);
  resetAuthRateLimitersForTests();

  for (let i = 0; i < 10; i++) {
    const res = await request('/api/v1/auth/change-password', {
      method: 'POST',
      token: user.token,
      body: { currentPassword: 'MauvaisMotDePasse', newPassword: 'NouveauMotDePasse2026!' },
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
  }
  const blocked = await request('/api/v1/auth/change-password', {
    method: 'POST',
    token: user.token,
    body: { currentPassword: 'MauvaisMotDePasse', newPassword: 'NouveauMotDePasse2026!' },
  });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, 'too_many_requests');
  assert.ok(Number(blocked.headers['retry-after']) > 0);

  now += 15 * 60 * 1000 + 1;
  const after = await request('/api/v1/auth/change-password', {
    method: 'POST',
    token: user.token,
    body: { currentPassword: 'MauvaisMotDePasse', newPassword: 'NouveauMotDePasse2026!' },
  });
  assert.equal(after.status, 400);
});

// ---------------------------------------------------------------------------
// Reset par owner/manager
// ---------------------------------------------------------------------------

test('password-reset : code 32 octets base64url, hash SHA-256, 60 min, renvoyé une seule fois ; reset puis sessions révoquées', async () => {
  const target = await memberWithRole('waiter', 'target-reset');
  const targetSession = await insertSession(target.id, 'reset');
  const output = startLogCaptureForTests();

  const created = await createReset(target.id);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.match(created.body.resetCode, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!('token' in created.body));
  assert.ok(!('tokenHash' in created.body));
  const resetCode = created.body.resetCode as string;
  const expiresAt = new Date(created.body.expiresAt).getTime();
  assert.ok(expiresAt > Date.now() + 55 * 60_000);
  assert.ok(expiresAt <= Date.now() + 61 * 60_000);

  const { rows } = await ownerPool.query<{ token_hash: string; created_by: string; used_at: Date | null }>(
    'SELECT token_hash, created_by, used_at FROM password_resets WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1',
    [target.id],
  );
  assert.equal(rows[0].token_hash, hashToken(resetCode));
  assert.notEqual(rows[0].token_hash, resetCode);
  assert.equal(rows[0].created_by, owner.id);
  assert.equal(rows[0].used_at, null);

  const resetRes = await request('/api/v1/auth/reset-password', {
    method: 'POST',
    body: { code: resetCode, newPassword: 'NouveauMotDePasse2026!' },
  });
  assert.equal(resetRes.status, 204, JSON.stringify(resetRes.body));
  assert.equal(await sessionRevoked(targetSession), true);

  await assert.rejects(loginUser(target.email, 'MotDePasse2026'));
  assert.ok(await loginUser(target.email, 'NouveauMotDePasse2026!'));
  const { rows: used } = await ownerPool.query<{ used_at: Date | null }>(
    'SELECT used_at FROM password_resets WHERE token_hash=$1',
    [hashToken(resetCode)],
  );
  assert.ok(used[0].used_at);

  stopLogCaptureForTests();
  const rendered = output.join('\n');
  assert.ok(!rendered.includes(resetCode), 'resetCode dans les journaux');
  for (const line of output) assert.doesNotThrow(() => JSON.parse(line));
});

test('password-reset : owner peut sauf autre owner + lui-même, tout membre ; manager seulement waiter/cook/customer', async () => {
  const targetOwnerSelf = owner;
  const targetManager = await memberWithRole('manager', 'manager-target');
  const targetWaiter = await memberWithRole('waiter', 'waiter-target');
  const targetCook = await memberWithRole('cook', 'cook-target');
  const targetCustomer = await memberWithRole('customer', 'customer-target');
  const otherOwner = await memberWithRole('owner', 'other-owner');
  const outsider = await insertTestUser(uniqueEmail('m5-outsider'));

  // Owner : tout membre sauf un autre propriétaire ; inclut lui-même + manager/waiter/cook/customer.
  for (const target of [targetOwnerSelf, targetManager, targetWaiter, targetCook, targetCustomer]) {
    assert.equal((await createReset(target.id)).status, 200, target.email);
  }
  const forbiddenOtherOwner = await createReset(otherOwner.id);
  assert.equal(forbiddenOtherOwner.status, 403);
  assert.equal((await createReset(outsider.id)).status, 404);

  // Manager : waiter/cook/customer seulement.
  for (const target of [targetWaiter, targetCook, targetCustomer]) {
    assert.equal((await createReset(target.id, targetManager.token)).status, 200, target.email);
  }
  for (const target of [targetOwnerSelf, targetManager, otherOwner]) {
    assert.equal((await createReset(target.id, targetManager.token)).status, 403, target.email);
  }
  assert.equal((await createReset(targetWaiter.id, targetWaiter.token)).status, 403);
  assert.equal((await createReset(targetWaiter.id, targetCustomer.token)).status, 403);
  assert.equal((await request(`/api/v1/r/${restaurant.slug}/members/${targetWaiter.id}/password-reset`, { method: 'POST', body: {} })).status, 401);
});

test('password-reset : nouveau code invalide précédents non utilisés ; expiré ; réutilisé ; inconnu ; autre utilisateur ; réponse identique', async () => {
  const target = await memberWithRole('cook', 'reset-lifecycle');
  const other = await memberWithRole('customer', 'reset-other');

  const first = await createReset(target.id);
  const firstCode = first.body.resetCode as string;
  const second = await createReset(target.id);
  const secondCode = second.body.resetCode as string;
  assert.notEqual(firstCode, secondCode);

  const { rows: invalidated } = await ownerPool.query<{ used_at: Date | null }>(
    'SELECT used_at FROM password_resets WHERE token_hash=$1',
    [hashToken(firstCode)],
  );
  assert.ok(invalidated[0].used_at);

  async function attemptInvalid(code: string): Promise<{ status: number; body: any }> {
    return request('/api/v1/auth/reset-password', { method: 'POST', body: { code, newPassword: 'NouveauMotDePasse2026!' } });
  }

  const invalidFirst = await attemptInvalid(firstCode);
  assert.equal(invalidFirst.status, 400);
  assert.equal(invalidFirst.body.error, 'invalid_reset_code');

  // Code d'un autre utilisateur : ce code vaut pour ce membre, pas pour un autre ; aucune ambiguïté ni fuite.
  const otherReset = await createReset(other.id);
  const otherCode = otherReset.body.resetCode as string;
  const otherPasswordBefore = await ownerPool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1', [
    target.id,
  ]);
  const resetOther = await request('/api/v1/auth/reset-password', {
    method: 'POST',
    body: { code: otherCode, newPassword: 'AutreMotDePasse2026!' },
  });
  assert.equal(resetOther.status, 204);
  await assert.rejects(loginUser(target.email, 'AutreMotDePasse2026!'));
  const targetPasswordAfterOther = await ownerPool.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id=$1',
    [target.id],
  );
  assert.equal(targetPasswordAfterOther.rows[0].password_hash, otherPasswordBefore.rows[0].password_hash);
  assert.ok(await loginUser(other.email, 'AutreMotDePasse2026!'));

  // Reconstruire un code valide pour tester réutilisation + expiration + inconnu, avec même réponse.
  const reusedCreated = await createReset(target.id);
  const reusedCode = reusedCreated.body.resetCode as string;
  await resetPassword(reusedCode, 'NouveauMotDePasse2026!');
  const reused = await attemptInvalid(reusedCode);
  assert.equal(reused.status, 400);
  assert.equal(reused.body.error, 'invalid_reset_code');

  const expiredCreated = await createReset(target.id);
  const expiredCode = expiredCreated.body.resetCode as string;
  await ownerPool.query('UPDATE password_resets SET expires_at=now() - interval \'1 second\' WHERE token_hash=$1', [
    hashToken(expiredCode),
  ]);
  const expired = await attemptInvalid(expiredCode);
  assert.equal(expired.status, 400);
  assert.equal(expired.body.error, 'invalid_reset_code');

  const unknownCode = randomBytes(32).toString('base64url');
  const unknown = await attemptInvalid(unknownCode);
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error, 'invalid_reset_code');
  assert.deepEqual(unknown.body, expired.body);
  assert.deepEqual(expired.body, reused.body);
  assert.deepEqual(reused.body, invalidFirst.body);
});

test('password-reset : PASSWORD_RESET_TTL_MINUTES facultative + validation stricte + limite + horloge injectée', async () => {
  const target = await memberWithRole('waiter', 'reset-rate');
  const originalTtl = config.PASSWORD_RESET_TTL_MINUTES;
  config.PASSWORD_RESET_TTL_MINUTES = 1;
  try {
    const shortReset = await createReset(target.id);
    assert.equal(shortReset.status, 200, JSON.stringify(shortReset.body));
    const expiresAt = new Date(shortReset.body.expiresAt).getTime();
    assert.ok(expiresAt > Date.now() + 30_000);
    assert.ok(expiresAt <= Date.now() + 61_000);
  } finally {
    config.PASSWORD_RESET_TTL_MINUTES = originalTtl;
  }
  assert.equal((await createReset(target.id)).status, 200); // horloge injectée reset entre tests

  let now = 5_000_000;
  setAuthRateLimitClockForTests(() => now);
  resetAuthRateLimitersForTests();

  for (let i = 0; i < 10; i++) {
    const res = await attemptResetInvalid();
    assert.equal(res.status, 400, JSON.stringify(res.body));
  }
  const blocked = await attemptResetInvalid();
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, 'too_many_requests');
  assert.ok(Number(blocked.headers['retry-after']) > 0);

  now += 15 * 60 * 1000 + 1;
  assert.equal((await attemptResetInvalid()).status, 400);

  resetAuthRateLimitersForTests();
  const resetRequest = (body: unknown) => request('/api/v1/auth/reset-password', { method: 'POST', body });
  assert.equal((await resetRequest({})).status, 400);
  assert.equal((await resetRequest({ code: 'x', newPassword: 'NouveauMotDePasse2026!', extra: true })).status, 400);
  assert.equal((await resetRequest({ code: 'x', newPassword: 'court' })).status, 400);
  assert.equal((await resetRequest({ code: 'x', newPassword: 'x'.repeat(129) })).status, 400);
});

async function attemptResetInvalid(): Promise<{ status: number; body: any; headers: Record<string, string> }> {
  return request('/api/v1/auth/reset-password', {
    method: 'POST',
    body: { code: randomBytes(32).toString('base64url'), newPassword: 'NouveauMotDePasse2026!' },
  });
}
