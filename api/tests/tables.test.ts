import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { pool } from '../src/db';
import type { LocalRole } from '../src/shared/tenant';
import {
  addMembership,
  createRestaurantWithOwner,
  insertTestUser,
  prepareTestDatabase,
  startTestServer,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

// T5 — tables et QR codes des restaurants A et B.

const { request, close } = startTestServer();

type RoleUsers = Record<LocalRole, TestUser>;
interface FixtureRestaurant extends TestRestaurant {
  users: RoleUsers;
}

let a: FixtureRestaurant;
let b: FixtureRestaurant;
let draft: TestRestaurant;
let outsider: TestUser;

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';
const UNKNOWN_TOKEN = 'f'.repeat(32);

// Numéros jamais réutilisés dans un même restaurant (l'unicité inclut les tables supprimées doucement).
let tableNumberCounter = 7000;
const nextTableNumber = () => ++tableNumberCounter;
let orderCounter = 0;

async function makeRoleUsers(label: string): Promise<RoleUsers> {
  const users = {} as RoleUsers;
  for (const role of ['owner', 'manager', 'waiter', 'cook', 'customer'] as const) {
    users[role] = await insertTestUser(uniqueEmail(`t5-${label}-${role}`), {
      firstName: `Tables${label}${role}`,
      lastName: 'Fixture',
    });
  }
  return users;
}

test.before(async () => {
  await prepareTestDatabase();
  const aUsers = await makeRoleUsers('A');
  const bUsers = await makeRoleUsers('B');
  outsider = await insertTestUser(uniqueEmail('t5-outsider'), { firstName: 'TablesOutsider' });

  a = { ...(await createRestaurantWithOwner(request, aUsers.owner, 'tables-active-a', 'active')), users: aUsers };
  b = { ...(await createRestaurantWithOwner(request, bUsers.owner, 'tables-active-b', 'active')), users: bUsers };
  for (const restaurant of [a, b]) {
    for (const role of ['manager', 'waiter', 'cook', 'customer'] as const) {
      await addMembership(restaurant.id, restaurant.users[role].id, role);
    }
  }
  draft = await createRestaurantWithOwner(request, aUsers.owner, 'tables-draft-a', 'draft');
});

test.after(close);

async function mustCreateTable(restaurant: FixtureRestaurant, token: string, body?: unknown): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/tables`, {
    method: 'POST',
    token,
    body: body ?? { number: nextTableNumber(), capacity: 4 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.table;
}

async function listTables(restaurant: FixtureRestaurant, token: string): Promise<any[]> {
  const r = await request(`/api/v1/r/${restaurant.slug}/tables`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.tables;
}

async function insertOrderSql(restaurantId: string, tableId: string, status: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO orders (restaurant_id, number, service_type, table_id, status, total_xaf)
     VALUES ($1, $2, 'dine_in', $3, $4::order_status, 0)
     RETURNING id`,
    [restaurantId, `SQL-${++orderCounter}`, tableId, status],
  );
  return rows[0].id;
}

test('tables : CRUD par le propriétaire, jeton et qrPath exposés', async () => {
  const number = nextTableNumber();
  const table = await mustCreateTable(a, a.users.owner.token, { number, capacity: 4 });
  assert.equal(table.number, number);
  assert.equal(table.capacity, 4);
  assert.equal(table.isActive, true);
  assert.match(table.qrToken, /^[0-9a-f]{32}$/);
  assert.equal(table.qrPath, `/r/${a.slug}?t=${table.qrToken}`);
  assert.ok(!('restaurant_id' in table) && !('deleted_at' in table));

  const patched = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { capacity: 6, isActive: false },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.table.capacity, 6);
  assert.equal(patched.body.table.isActive, false);
  assert.equal(patched.body.table.qrToken, table.qrToken);

  const removed = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.ok(!(await listTables(a, a.users.owner.token)).some(t => t.id === table.id));
});

test('tables : CRUD par le gérant', async () => {
  const table = await mustCreateTable(a, a.users.manager.token);
  assert.ok((await listTables(a, a.users.manager.token)).some(t => t.id === table.id));

  const patched = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'PATCH',
    token: a.users.manager.token,
    body: { number: nextTableNumber() },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));

  const removed = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
});

test('tables : le waiter voit la liste mais jamais qrToken ni qrPath', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);

  const waiterList = await listTables(a, a.users.waiter.token);
  const seen = waiterList.find(t => t.id === table.id);
  assert.ok(seen);
  assert.ok(!('qrToken' in seen), 'le waiter ne doit jamais voir qrToken');
  assert.ok(!('qrPath' in seen), 'le waiter ne doit jamais voir qrPath');
  assert.ok(!JSON.stringify(waiterList).includes(table.qrToken));

  for (const role of ['owner', 'manager'] as const) {
    const list = await listTables(a, a.users[role].token);
    const owned = list.find(t => t.id === table.id);
    assert.equal(owned.qrToken, table.qrToken, `${role} doit voir le jeton`);
    assert.equal(owned.qrPath, `/r/${a.slug}?t=${table.qrToken}`);
  }
});

test('tables : cook et customer refusés en lecture', async () => {
  for (const role of ['cook', 'customer'] as const) {
    const r = await request(`/api/v1/r/${a.slug}/tables`, { token: a.users[role].token });
    assert.equal(r.status, 403, `${role}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'forbidden');
  }
});

test('tables : écritures refusées au waiter, au cook et au customer', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);
  for (const role of ['waiter', 'cook', 'customer'] as const) {
    const token = a.users[role].token;
    const post = await request(`/api/v1/r/${a.slug}/tables`, {
      method: 'POST',
      token,
      body: { number: nextTableNumber(), capacity: 2 },
    });
    assert.equal(post.status, 403, `${role} POST: ${JSON.stringify(post.body)}`);

    const patch = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
      method: 'PATCH',
      token,
      body: { capacity: 2 },
    });
    assert.equal(patch.status, 403, `${role} PATCH: ${JSON.stringify(patch.body)}`);

    const del = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, { method: 'DELETE', token });
    assert.equal(del.status, 403, `${role} DELETE: ${JSON.stringify(del.body)}`);

    const regen = await request(`/api/v1/r/${a.slug}/tables/${table.id}/regenerate-token`, {
      method: 'POST',
      token,
    });
    assert.equal(regen.status, 403, `${role} regenerate: ${JSON.stringify(regen.body)}`);
  }
});

test('tables : numéro déjà utilisé dans le restaurant = 409 table_number_taken, autre restaurant accepté', async () => {
  const number = nextTableNumber();
  await mustCreateTable(a, a.users.owner.token, { number, capacity: 4 });

  const duplicate = await request(`/api/v1/r/${a.slug}/tables`, {
    method: 'POST',
    token: a.users.manager.token,
    body: { number, capacity: 2 },
  });
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body));
  assert.equal(duplicate.body.error, 'table_number_taken');

  const inB = await mustCreateTable(b, b.users.owner.token, { number, capacity: 2 });
  assert.equal(inB.number, number);
});

test('tables : PATCH vers un numéro déjà pris = 409 table_number_taken', async () => {
  const first = await mustCreateTable(a, a.users.owner.token);
  const second = await mustCreateTable(a, a.users.owner.token);

  const r = await request(`/api/v1/r/${a.slug}/tables/${second.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { number: first.number },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'table_number_taken');
});

test('tables : validation stricte (bornes, décimales, champs inconnus, PATCH vide)', async () => {
  const invalidBodies: unknown[] = [
    {},
    { number: 0, capacity: 4 },
    { number: 10_000, capacity: 4 },
    { number: 1.5, capacity: 4 },
    { number: '12', capacity: 4 },
    { number: nextTableNumber(), capacity: 0 },
    { number: nextTableNumber(), capacity: 51 },
    { number: nextTableNumber(), capacity: 2.5 },
    { number: nextTableNumber(), capacity: 4, champInconnu: true },
    { capacity: 4 },
    { number: nextTableNumber() },
  ];
  for (const body of invalidBodies) {
    const r = await request(`/api/v1/r/${a.slug}/tables`, { method: 'POST', token: a.users.owner.token, body });
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }

  const boundaries = await mustCreateTable(a, a.users.owner.token, { number: 1, capacity: 50 });
  assert.equal(boundaries.capacity, 50);

  const table = await mustCreateTable(a, a.users.owner.token);
  for (const body of [{}, { inconnu: 1 }, { capacity: 0 }, { isActive: 'oui' }]) {
    const r = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
      method: 'PATCH',
      token: a.users.owner.token,
      body,
    });
    assert.equal(r.status, 400, `PATCH ${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
  }
});

test('tables : maximum 200 tables par restaurant (422 too_many_tables)', async () => {
  const limited = await createRestaurantWithOwner(request, outsider, 'tables-limit', 'draft');
  await pool.query(
    `INSERT INTO dining_tables (restaurant_id, number, capacity)
     SELECT $1, gs, 2 FROM generate_series(1, 199) AS gs`,
    [limited.id],
  );

  const twoHundredth = await request(`/api/v1/r/${limited.slug}/tables`, {
    method: 'POST',
    token: outsider.token,
    body: { number: 200, capacity: 2 },
  });
  assert.equal(twoHundredth.status, 201, JSON.stringify(twoHundredth.body));

  const overLimit = await request(`/api/v1/r/${limited.slug}/tables`, {
    method: 'POST',
    token: outsider.token,
    body: { number: 201, capacity: 2 },
  });
  assert.equal(overLimit.status, 422, JSON.stringify(overLimit.body));
  assert.equal(overLimit.body.error, 'too_many_tables');
});

test('tables : identifiant inconnu = 404 table_not_found (PATCH, DELETE, régénération)', async () => {
  const patch = await request(`/api/v1/r/${a.slug}/tables/${UNKNOWN_UUID}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { capacity: 3 },
  });
  assert.equal(patch.status, 404);
  assert.equal(patch.body.error, 'table_not_found');

  const del = await request(`/api/v1/r/${a.slug}/tables/${UNKNOWN_UUID}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(del.status, 404);
  assert.deepEqual(del.body, patch.body);

  const regen = await request(`/api/v1/r/${a.slug}/tables/${UNKNOWN_UUID}/regenerate-token`, {
    method: 'POST',
    token: a.users.owner.token,
  });
  assert.equal(regen.status, 404);
  assert.deepEqual(regen.body, patch.body);
});

test('tables : l’identifiant d’une table de B sous le slug de A donne 404', async () => {
  const tableB = await mustCreateTable(b, b.users.owner.token);

  for (const [method, suffix, body] of [
    ['PATCH', '', { capacity: 9 }],
    ['DELETE', '', undefined],
    ['POST', '/regenerate-token', undefined],
  ] as const) {
    const r = await request(`/api/v1/r/${a.slug}/tables/${tableB.id}${suffix}`, {
      method,
      token: a.users.owner.token,
      body,
    });
    assert.equal(r.status, 404, `${method} ${suffix}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'table_not_found');
  }

  const stillThere = await listTables(b, b.users.owner.token);
  assert.ok(stillThere.some(t => t.id === tableB.id));
});

test('tables : suppression refusée (409) s’il existe une commande ouverte, acceptée après clôture', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);
  const orderId = await insertOrderSql(a.id, table.id, 'received');

  const refused = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error, 'table_has_open_orders');
  assert.ok((await listTables(a, a.users.owner.token)).some(t => t.id === table.id));

  await pool.query("UPDATE orders SET status = 'closed' WHERE id = $1", [orderId]);
  const accepted = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
});

test('tables : une commande annulée n’empêche pas la suppression', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);
  await insertOrderSql(a.id, table.id, 'cancelled');

  const removed = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
});

test('QR : régénération — l’ancien jeton donne immédiatement 404, le nouveau fonctionne', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);

  const before = await request(`/api/v1/r/${a.slug}/tables/by-token/${table.qrToken}`);
  assert.equal(before.status, 200, JSON.stringify(before.body));

  const regenerated = await request(`/api/v1/r/${a.slug}/tables/${table.id}/regenerate-token`, {
    method: 'POST',
    token: a.users.manager.token,
  });
  assert.equal(regenerated.status, 200, JSON.stringify(regenerated.body));
  const newToken = regenerated.body.table.qrToken;
  assert.match(newToken, /^[0-9a-f]{32}$/);
  assert.notEqual(newToken, table.qrToken);
  assert.equal(regenerated.body.table.qrPath, `/r/${a.slug}?t=${newToken}`);

  const oldToken = await request(`/api/v1/r/${a.slug}/tables/by-token/${table.qrToken}`);
  assert.equal(oldToken.status, 404, JSON.stringify(oldToken.body));
  assert.equal(oldToken.body.error, 'table_not_found');

  const newTokenResponse = await request(`/api/v1/r/${a.slug}/tables/by-token/${newToken}`);
  assert.equal(newTokenResponse.status, 200, JSON.stringify(newTokenResponse.body));
});

test('QR : réponse publique limitée à { table: { number, capacity } }', async () => {
  const table = await mustCreateTable(a, a.users.owner.token, { number: nextTableNumber(), capacity: 5 });

  const r = await request(`/api/v1/r/${a.slug}/tables/by-token/${table.qrToken}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body), ['table']);
  assert.deepEqual(r.body.table, { number: table.number, capacity: 5 });
});

test('QR : format de jeton invalide = 400, jeton inconnu bien formé = 404 table_not_found', async () => {
  for (const token of ['abc', 'g'.repeat(32), 'a'.repeat(31), 'a'.repeat(33)]) {
    const r = await request(`/api/v1/r/${a.slug}/tables/by-token/${token}`);
    assert.equal(r.status, 400, `token "${token}": ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }

  const unknown = await request(`/api/v1/r/${a.slug}/tables/by-token/${UNKNOWN_TOKEN}`);
  assert.equal(unknown.status, 404, JSON.stringify(unknown.body));
  assert.equal(unknown.body.error, 'table_not_found');
});

test('QR : le jeton d’un autre restaurant donne 404 avec un corps identique à un jeton inconnu', async () => {
  const tableB = await mustCreateTable(b, b.users.owner.token);

  const cross = await request(`/api/v1/r/${a.slug}/tables/by-token/${tableB.qrToken}`);
  assert.equal(cross.status, 404, JSON.stringify(cross.body));

  const unknown = await request(`/api/v1/r/${a.slug}/tables/by-token/${UNKNOWN_TOKEN}`);
  assert.equal(unknown.status, 404);
  assert.deepEqual(cross.body, unknown.body);

  // Le même jeton fonctionne sous son propre slug.
  const own = await request(`/api/v1/r/${b.slug}/tables/by-token/${tableB.qrToken}`);
  assert.equal(own.status, 200, JSON.stringify(own.body));
});

test('QR : table désactivée = 404, table réactivée redevient résoluble', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);

  const off = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { isActive: false },
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));

  const disabled = await request(`/api/v1/r/${a.slug}/tables/by-token/${table.qrToken}`);
  assert.equal(disabled.status, 404, JSON.stringify(disabled.body));
  assert.equal(disabled.body.error, 'table_not_found');

  await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { isActive: true },
  });
  const enabled = await request(`/api/v1/r/${a.slug}/tables/by-token/${table.qrToken}`);
  assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
});

test('QR : table supprimée = 404', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);
  const del = await request(`/api/v1/r/${a.slug}/tables/${table.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(del.status, 200, JSON.stringify(del.body));

  const r = await request(`/api/v1/r/${a.slug}/tables/by-token/${table.qrToken}`);
  assert.equal(r.status, 404, JSON.stringify(r.body));
  assert.equal(r.body.error, 'table_not_found');
});

test('QR : restaurant brouillon = 404 même avec un jeton valide', async () => {
  const table = await request(`/api/v1/r/${draft.slug}/tables`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { number: nextTableNumber(), capacity: 4 },
  });
  assert.equal(table.status, 201, JSON.stringify(table.body));

  const anonymous = await request(`/api/v1/r/${draft.slug}/tables/by-token/${table.body.table.qrToken}`);
  assert.equal(anonymous.status, 404, JSON.stringify(anonymous.body));

  const member = await request(`/api/v1/r/${draft.slug}/tables/by-token/${table.body.table.qrToken}`, {
    token: a.users.owner.token,
  });
  assert.equal(member.status, 404, JSON.stringify(member.body));
});

test('tables : sans jeton = 401 sur les routes du personnel, non-membre = 403', async () => {
  const table = await mustCreateTable(a, a.users.owner.token);
  for (const [method, path] of [
    ['GET', `/api/v1/r/${a.slug}/tables`],
    ['POST', `/api/v1/r/${a.slug}/tables`],
    ['PATCH', `/api/v1/r/${a.slug}/tables/${table.id}`],
    ['DELETE', `/api/v1/r/${a.slug}/tables/${table.id}`],
    ['POST', `/api/v1/r/${a.slug}/tables/${table.id}/regenerate-token`],
  ] as const) {
    const r = await request(path, { method, body: method === 'GET' ? undefined : {} });
    assert.equal(r.status, 401, `${method} ${path}: ${JSON.stringify(r.body)}`);
  }

  const outsiderList = await request(`/api/v1/r/${a.slug}/tables`, { token: outsider.token });
  assert.equal(outsiderList.status, 403, JSON.stringify(outsiderList.body));
});

test('isolation des listes : A ne contient ni identifiant ni jeton de B, et réciproquement', async () => {
  const tableA = await mustCreateTable(a, a.users.owner.token);
  const tableB = await mustCreateTable(b, b.users.owner.token);

  const listA = JSON.stringify(await listTables(a, a.users.owner.token));
  assert.ok(listA.includes(tableA.id));
  assert.ok(!listA.includes(tableB.id));
  assert.ok(!listA.includes(tableB.qrToken));

  const listB = JSON.stringify(await listTables(b, b.users.manager.token));
  assert.ok(listB.includes(tableB.id));
  assert.ok(!listB.includes(tableA.id));
  assert.ok(!listB.includes(tableA.qrToken));
});
