import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SlidingWindowRateLimiter,
  resetOrderRateLimitersForTests,
  setOrderRateLimitClockForTests,
} from '../src/shared/rateLimit';
import type { LocalRole } from '../src/shared/tenant';
import { evaluateTransition, getTransition, isTerminalStatus, ORDER_STATUSES } from '../src/modules/orders/orders.state';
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

// T6 — commandes : création publique, suivi, annulation, liste personnel, machine à états.

const { request, close } = startTestServer();

type RoleUsers = Record<LocalRole, TestUser>;
interface FixtureRestaurant extends TestRestaurant {
  users: RoleUsers;
}
interface AnyRestaurant {
  id: string;
  slug: string;
}

let a: FixtureRestaurant;
let b: FixtureRestaurant;
let draft: TestRestaurant;
let outsider: TestUser;

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';
const UNKNOWN_TOKEN = 'e'.repeat(32);
const ALL_ROLES: LocalRole[] = ['owner', 'manager', 'waiter', 'cook', 'customer'];
const STATUSES = ['received', 'preparing', 'ready', 'served', 'closed', 'cancelled'] as const;

let tableNumberCounter = 7000;
const nextTableNumber = () => ++tableNumberCounter;
let stateOrderCounter = 0;

const firstNameFor = (label: string, role: LocalRole) => `Orders${label}${role[0].toUpperCase()}${role.slice(1)}`;

async function makeRoleUsers(label: string): Promise<RoleUsers> {
  const users = {} as RoleUsers;
  for (const role of ALL_ROLES) {
    users[role] = await insertTestUser(uniqueEmail(`t6-${label}-${role}`), {
      firstName: firstNameFor(label, role),
      lastName: 'Fixture',
    });
  }
  return users;
}

test.before(async () => {
  // Nettoyage préventif : une panne injectée d'un run précédent ne doit jamais survivre à un échec.
  await ownerPool.query('DROP TRIGGER IF EXISTS kp_test_fail_order_history_trg ON order_status_history');
  await ownerPool.query('DROP FUNCTION IF EXISTS kp_test_fail_order_history_fn()');
  await prepareTestDatabase();
  const aUsers = await makeRoleUsers('A');
  const bUsers = await makeRoleUsers('B');
  outsider = await insertTestUser(uniqueEmail('t6-outsider'), { firstName: 'OrdersOutsider' });

  a = { ...(await createRestaurantWithOwner(request, aUsers.owner, 'orders-active-a', 'active')), users: aUsers };
  b = { ...(await createRestaurantWithOwner(request, bUsers.owner, 'orders-active-b', 'active')), users: bUsers };
  for (const restaurant of [a, b]) {
    for (const role of ['manager', 'waiter', 'cook', 'customer'] as const) {
      await addMembership(restaurant.id, restaurant.users[role].id, role);
    }
  }
  // La création impose dine_in seul par défaut : A et B proposeront aussi emporter et livraison.
  await ownerPool.query('UPDATE restaurants SET offers_takeaway = true, offers_delivery = true WHERE id = ANY($1)', [
    [a.id, b.id],
  ]);
  draft = await createRestaurantWithOwner(request, a.users.owner, 'orders-draft-a', 'draft');
});

test.beforeEach(() => {
  resetOrderRateLimitersForTests();
  setOrderRateLimitClockForTests(null);
});

test.afterEach(() => {
  resetOrderRateLimitersForTests();
  setOrderRateLimitClockForTests(null);
});

test.after(close);

// ---------------------------------------------------------------------------
// Fabriques de fixture
// ---------------------------------------------------------------------------

async function mustCategory(restaurant: AnyRestaurant, token: string, body?: unknown): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/categories`, {
    method: 'POST',
    token,
    body: body ?? { name: 'Catégorie commandes' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.category;
}

async function mustDish(restaurant: AnyRestaurant, token: string, body: unknown): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/dishes`, { method: 'POST', token, body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.dish;
}

async function mustPublishedDish(restaurant: AnyRestaurant, token: string, overrides: Record<string, unknown> = {}): Promise<any> {
  const category = await mustCategory(restaurant, token);
  return mustDish(restaurant, token, {
    categoryId: category.id,
    name: 'Plat publié',
    priceXaf: 3500,
    isPublished: true,
    isAvailable: true,
    ...overrides,
  });
}

async function mustTable(restaurant: AnyRestaurant, token: string): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/tables`, {
    method: 'POST',
    token,
    body: { number: nextTableNumber(), capacity: 4 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.table;
}

// Assertion SQL systématique : total_xaf = SUM(line_total_xaf) pour la commande créée.
async function assertOrderTotalSql(orderId: string): Promise<void> {
  const { rows } = await ownerPool.query<{ total_xaf: number; lines_sum: string }>(
    `SELECT o.total_xaf, COALESCE(SUM(oi.line_total_xaf), 0)::text AS lines_sum
       FROM orders o
       LEFT JOIN order_items oi ON oi.restaurant_id = o.restaurant_id AND oi.order_id = o.id
      WHERE o.id = $1
      GROUP BY o.id, o.total_xaf`,
    [orderId],
  );
  assert.ok(rows[0], `commande ${orderId} introuvable en base`);
  assert.equal(Number(rows[0].lines_sum), rows[0].total_xaf, `total_xaf ≠ somme des lignes pour ${orderId}`);
}

async function mustCreateOrder(restaurant: AnyRestaurant, options: { token?: string; body: unknown }): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders`, {
    method: 'POST',
    token: options.token,
    body: options.body,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await assertOrderTotalSql(r.body.order.id);
  return r.body.order;
}

function takeawayBody(dishId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    serviceType: 'takeaway',
    guestName: 'Client Test',
    contactPhone: '+237690000001',
    items: [{ dishId, quantity: 1 }],
    ...overrides,
  };
}

function dineInBody(table: any, dishId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    serviceType: 'dine_in',
    tableToken: table.qrToken,
    guestName: 'Client Salle',
    items: [{ dishId, quantity: 1 }],
    ...overrides,
  };
}

async function patchStatus(slug: string, token: string, orderId: string, status: string): Promise<any> {
  return request(`/api/v1/r/${slug}/orders/${orderId}/status`, { method: 'PATCH', token, body: { status } });
}

async function insertOrderAtStatusSql(restaurant: AnyRestaurant, status: string): Promise<string> {
  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO orders (restaurant_id, number, service_type, guest_name, contact_phone, status, total_xaf)
     VALUES ($1, $2, 'takeaway', 'État SQL', '+237690000001', $3::order_status, 0)
     RETURNING id`,
    [restaurant.id, `STATE-${++stateOrderCounter}`, status],
  );
  return rows[0].id;
}

async function staffDetail(slug: string, token: string, orderId: string): Promise<any> {
  const r = await request(`/api/v1/r/${slug}/orders/${orderId}`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.order;
}

// ---------------------------------------------------------------------------
// Création : totaux, prix figés, formes de réponse
// ---------------------------------------------------------------------------

test('commandes : total serveur exact — 2 × 3500 + 1000 = 8000, lignes figées', async () => {
  const main = await mustPublishedDish(a, a.users.owner.token, { name: 'Plat principal', priceXaf: 3500 });
  const drink = await mustPublishedDish(a, a.users.owner.token, { name: 'Boisson', priceXaf: 1000 });

  const order = await mustCreateOrder(a, {
    body: takeawayBody(main.id, {
      items: [
        { dishId: main.id, quantity: 2 },
        { dishId: drink.id, quantity: 1 },
      ],
    }),
  });

  assert.deepEqual(Object.keys(order).sort(), ['id', 'items', 'number', 'serviceType', 'status', 'totalXaf', 'trackToken']);
  assert.equal(order.totalXaf, 8000);
  assert.equal(order.status, 'received');
  assert.equal(order.serviceType, 'takeaway');
  assert.match(order.trackToken, /^[0-9a-f]{32}$/);
  assert.deepEqual(
    order.items.map((i: any) => [i.dishId, i.name, i.quantity, i.unitPriceXaf, i.lineTotalXaf]),
    [
      [main.id, 'Plat principal', 2, 3500, 7000],
      [drink.id, 'Boisson', 1, 1000, 1000],
    ],
  );
});

test('commandes : prix figés — changer le prix du plat après coup ne change pas la commande', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token, { name: 'Plat prix figé', priceXaf: 3500 });
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  const changed = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { priceXaf: 9999 },
  });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));

  const detail = await staffDetail(a.slug, a.users.owner.token, order.id);
  assert.equal(detail.totalXaf, 3500);
  assert.equal(detail.items[0].unitPriceXaf, 3500);

  const track = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}`);
  assert.equal(track.status, 200, JSON.stringify(track.body));
  assert.equal(track.body.order.totalXaf, 3500);
  assert.equal(track.body.order.items[0].unitPriceXaf, 3500);
});

test('commandes : dine_in via jeton de table, sans téléphone exigé', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const table = await mustTable(a, a.users.owner.token);

  const order = await mustCreateOrder(a, { body: dineInBody(table, dish.id) });
  assert.equal(order.serviceType, 'dine_in');

  const { rows } = await ownerPool.query<{ table_id: string; customer_id: string | null }>(
    'SELECT table_id, customer_id FROM orders WHERE id = $1',
    [order.id],
  );
  assert.equal(rows[0].table_id, table.id);
  assert.equal(rows[0].customer_id, null);
});

test('commandes : delivery avec adresse, téléphone normalisé comme à l’inscription', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, {
    body: takeawayBody(dish.id, {
      serviceType: 'delivery',
      contactPhone: '+237 690 000 001',
      deliveryAddress: 'Rue des Palmiers, Douala',
    }),
  });
  assert.equal(order.serviceType, 'delivery');

  const { rows } = await ownerPool.query<{ contact_phone: string; delivery_address: string }>(
    'SELECT contact_phone, delivery_address FROM orders WHERE id = $1',
    [order.id],
  );
  assert.equal(rows[0].contact_phone, '+237690000001');
  assert.equal(rows[0].delivery_address, 'Rue des Palmiers, Douala');
});

test('commandes : utilisateur connecté rattaché (customer_id et prénom, sans guestName)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const { guestName: _ignored, ...withoutGuestName } = takeawayBody(dish.id);

  const order = await mustCreateOrder(a, { token: a.users.customer.token, body: withoutGuestName });

  const { rows } = await ownerPool.query<{ customer_id: string; guest_name: string }>(
    'SELECT customer_id, guest_name FROM orders WHERE id = $1',
    [order.id],
  );
  assert.equal(rows[0].customer_id, a.users.customer.id);
  assert.equal(rows[0].guest_name, firstNameFor('A', 'customer'));
});

test('commandes : en-tête Authorization présent mais invalide = 401 (jamais ignoré)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const r = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    token: 'jeton-invalide',
    body: takeawayBody(dish.id),
  });
  assert.equal(r.status, 401, JSON.stringify(r.body));
  assert.equal(r.body.error, 'invalid_token');
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

test('validation : quantités 0, -1, 21, décimale ou texte refusées (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  for (const quantity of [0, -1, 21, 1.5, 'abc']) {
    const r = await request(`/api/v1/r/${a.slug}/orders`, {
      method: 'POST',
      body: takeawayBody(dish.id, { items: [{ dishId: dish.id, quantity }] }),
    });
    assert.equal(r.status, 400, `quantity=${JSON.stringify(quantity)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }
});

test('validation : 0 ligne et 51 lignes refusées (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);

  const empty = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { items: [] }),
  });
  assert.equal(empty.status, 400, JSON.stringify(empty.body));

  const tooMany = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { items: Array.from({ length: 51 }, () => ({ dishId: dish.id, quantity: 1 })) }),
  });
  assert.equal(tooMany.status, 400, JSON.stringify(tooMany.body));
});

test('validation : champs inconnus rejetés au premier et au second niveau (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);

  const topLevel = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { champInconnu: true }),
  });
  assert.equal(topLevel.status, 400, JSON.stringify(topLevel.body));
  assert.equal(topLevel.body.error, 'validation_error');

  const nested = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { items: [{ dishId: dish.id, quantity: 1, nouveaute: true }] }),
  });
  assert.equal(nested.status, 400, JSON.stringify(nested.body));
});

test('validation : notes trop longue, guestName trop long ou vide refusés (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);

  const longNotes = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { notes: 'n'.repeat(301) }),
  });
  assert.equal(longNotes.status, 400, JSON.stringify(longNotes.body));

  const longName = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { guestName: 'g'.repeat(61) }),
  });
  assert.equal(longName.status, 400, JSON.stringify(longName.body));

  const emptyName = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id, { guestName: '   ' }),
  });
  assert.equal(emptyName.status, 400, JSON.stringify(emptyName.body));
});

test('validation : téléphone invalide refusé (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  for (const contactPhone of ['abc', '123', '+237abc00000']) {
    const r = await request(`/api/v1/r/${a.slug}/orders`, {
      method: 'POST',
      body: takeawayBody(dish.id, { contactPhone }),
    });
    assert.equal(r.status, 400, `${contactPhone}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }
});

test('validation : mode et contact — téléphone manquant, adresse manquante, invité sans nom (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);

  const { contactPhone: _p, ...takeawayNoPhone } = takeawayBody(dish.id);
  const noPhone = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayNoPhone });
  assert.equal(noPhone.status, 400, JSON.stringify(noPhone.body));
  assert.equal(noPhone.body.error, 'validation_error');

  const { deliveryAddress: _a, ...deliveryNoAddress } = takeawayBody(dish.id, { serviceType: 'delivery' });
  const noAddress = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: deliveryNoAddress });
  assert.equal(noAddress.status, 400, JSON.stringify(noAddress.body));
  assert.equal(noAddress.body.error, 'validation_error');

  const { guestName: _g, ...guestNoName } = takeawayBody(dish.id);
  const noName = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: guestNoName });
  assert.equal(noName.status, 400, JSON.stringify(noName.body));
  assert.equal(noName.body.error, 'validation_error');
});

test('validation : statut cible inconnu sur PATCH refusé (400)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  for (const body of [{ status: 'bizarre' }, { status: 'preparing', extra: true }, {}]) {
    const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/status`, {
      method: 'PATCH',
      token: a.users.owner.token,
      body,
    });
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
  }
});

// ---------------------------------------------------------------------------
// Disponibilité, modes, statuts du restaurant
// ---------------------------------------------------------------------------

test('disponibilité : plat non publié refusé (422 dish_unavailable)', async () => {
  const category = await mustCategory(a, a.users.owner.token);
  const dish = await mustDish(a, a.users.owner.token, {
    categoryId: category.id, name: 'Plat brouillon carte', priceXaf: 2000, isPublished: false,
  });

  const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, 'dish_unavailable');
});

test('disponibilité : plat indisponible refusé (422 dish_unavailable)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token, { isAvailable: false });

  const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, 'dish_unavailable');
});

test('disponibilité : plat supprimé refusé (422 dish_unavailable)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const del = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(del.status, 200, JSON.stringify(del.body));

  const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, 'dish_unavailable');
});

test('modes : mode non proposé = 422 service_not_offered, mode proposé accepté', async () => {
  const limited = await createRestaurantWithOwner(request, a.users.owner, 'orders-modes-a', 'active');
  await ownerPool.query(
    'UPDATE restaurants SET offers_dine_in = false, offers_takeaway = false, offers_delivery = true WHERE id = $1',
    [limited.id],
  );
  const dish = await mustPublishedDish(limited, a.users.owner.token);
  const table = await mustTable(limited, a.users.owner.token);

  const dineIn = await request(`/api/v1/r/${limited.slug}/orders`, {
    method: 'POST',
    body: dineInBody(table, dish.id),
  });
  assert.equal(dineIn.status, 422, JSON.stringify(dineIn.body));
  assert.equal(dineIn.body.error, 'service_not_offered');

  const takeaway = await request(`/api/v1/r/${limited.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id),
  });
  assert.equal(takeaway.status, 422, JSON.stringify(takeaway.body));
  assert.equal(takeaway.body.error, 'service_not_offered');

  await mustCreateOrder(limited, {
    body: takeawayBody(dish.id, { serviceType: 'delivery', deliveryAddress: '12 rue des Cocotiers' }),
  });
});

test('restaurant brouillon : création de commande = 404 (anonyme et membre)', async () => {
  const dish = await mustPublishedDish(draft, a.users.owner.token);

  const anonymous = await request(`/api/v1/r/${draft.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(anonymous.status, 404, JSON.stringify(anonymous.body));

  const member = await request(`/api/v1/r/${draft.slug}/orders`, {
    method: 'POST',
    token: a.users.owner.token,
    body: takeawayBody(dish.id),
  });
  assert.equal(member.status, 404, JSON.stringify(member.body));
});

test('restaurant suspendu : création de commande = 404', async () => {
  const restaurant = await createRestaurantWithOwner(request, a.users.owner, 'orders-susp-a', 'active');
  const dish = await mustPublishedDish(restaurant, a.users.owner.token);
  await ownerPool.query("UPDATE restaurants SET status = 'suspended' WHERE id = $1", [restaurant.id]);

  const anonymous = await request(`/api/v1/r/${restaurant.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(dish.id),
  });
  assert.equal(anonymous.status, 404, JSON.stringify(anonymous.body));

  const member = await request(`/api/v1/r/${restaurant.slug}/orders`, {
    method: 'POST',
    token: a.users.owner.token,
    body: takeawayBody(dish.id),
  });
  assert.equal(member.status, 404, JSON.stringify(member.body));
});

// ---------------------------------------------------------------------------
// Isolation : plats, tables, commandes de l'autre restaurant
// ---------------------------------------------------------------------------

test('isolation : plat de B dans une commande de A = 422 dish_unavailable', async () => {
  const dishB = await mustPublishedDish(b, b.users.owner.token);

  const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dishB.id) });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, 'dish_unavailable');
});

test('isolation : jeton de table de B en dine_in sur A = 404 table_not_found, identique à un jeton inconnu', async () => {
  const dishA = await mustPublishedDish(a, a.users.owner.token);
  const tableB = await mustTable(b, b.users.owner.token);

  const cross = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: dineInBody(tableB, dishA.id),
  });
  assert.equal(cross.status, 404, JSON.stringify(cross.body));
  assert.equal(cross.body.error, 'table_not_found');

  const unknown = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: dineInBody({ qrToken: UNKNOWN_TOKEN }, dishA.id),
  });
  assert.equal(unknown.status, 404);
  assert.deepEqual(cross.body, unknown.body);

  const missing = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: { serviceType: 'dine_in', guestName: 'Sans jeton', items: [{ dishId: dishA.id, quantity: 1 }] },
  });
  assert.equal(missing.status, 404, JSON.stringify(missing.body));
  assert.equal(missing.body.error, 'table_not_found');
});

test('isolation : commande de B sous le slug de A = 404 sur GET, PATCH, suivi et annulation', async () => {
  const dishB = await mustPublishedDish(b, b.users.owner.token);
  const orderB = await mustCreateOrder(b, { body: takeawayBody(dishB.id) });

  const detail = await request(`/api/v1/r/${a.slug}/orders/${orderB.id}`, { token: a.users.owner.token });
  assert.equal(detail.status, 404, JSON.stringify(detail.body));
  assert.equal(detail.body.error, 'order_not_found');

  const patch = await patchStatus(a.slug, a.users.owner.token, orderB.id, 'preparing');
  assert.equal(patch.status, 404, JSON.stringify(patch.body));
  assert.deepEqual(patch.body, detail.body);

  const unknownDetail = await request(`/api/v1/r/${a.slug}/orders/${UNKNOWN_UUID}`, { token: a.users.owner.token });
  assert.deepEqual(detail.body, unknownDetail.body);

  const track = await request(`/api/v1/r/${a.slug}/orders/track/${orderB.trackToken}`);
  assert.equal(track.status, 404, JSON.stringify(track.body));
  assert.equal(track.body.error, 'order_not_found');

  const unknownTrack = await request(`/api/v1/r/${a.slug}/orders/track/${UNKNOWN_TOKEN}`);
  assert.equal(unknownTrack.status, 404);
  assert.deepEqual(track.body, unknownTrack.body);

  const cancel = await request(`/api/v1/r/${a.slug}/orders/track/${orderB.trackToken}/cancel`, { method: 'POST' });
  assert.equal(cancel.status, 404, JSON.stringify(cancel.body));
  assert.deepEqual(cancel.body, unknownTrack.body);

  // La commande de B est inchangée.
  const stillThere = await request(`/api/v1/r/${b.slug}/orders/track/${orderB.trackToken}`);
  assert.equal(stillThere.status, 200, JSON.stringify(stillThere.body));
  assert.equal(stillThere.body.order.status, 'received');
});

// ---------------------------------------------------------------------------
// Suivi public et annulation client
// ---------------------------------------------------------------------------

test('suivi : forme exacte, aucune donnée privée (téléphone, adresse, invité)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token, { name: 'Plat suivi', priceXaf: 2200 });
  const contactPhone = '+237691234567';
  const order = await mustCreateOrder(a, {
    body: takeawayBody(dish.id, {
      serviceType: 'delivery',
      contactPhone,
      deliveryAddress: 'Adresse Livraison Secrete',
      guestName: 'NomSecret',
      notes: 'Note secrete',
    }),
  });

  const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body.order).sort(), ['createdAt', 'items', 'number', 'paymentStatus', 'serviceType', 'status', 'totalXaf']);
  assert.equal(r.body.order.paymentStatus, 'unpaid');
  assert.equal(r.body.order.number, order.number);
  assert.equal(r.body.order.items[0].name, 'Plat suivi');

  const serialized = JSON.stringify(r.body);
  for (const forbidden of [contactPhone, 'Adresse Livraison Secrete', 'NomSecret', 'Note secrete', order.trackToken]) {
    assert.ok(!serialized.includes(forbidden), `${forbidden} ne doit pas fuiter dans le suivi public`);
  }
});

test('suivi : format de jeton invalide = 400, jeton inconnu = 404 order_not_found', async () => {
  for (const token of ['abc', 'z'.repeat(32), 'a'.repeat(31)]) {
    const r = await request(`/api/v1/r/${a.slug}/orders/track/${token}`);
    assert.equal(r.status, 400, `token ${token}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }

  const unknown = await request(`/api/v1/r/${a.slug}/orders/track/${UNKNOWN_TOKEN}`);
  assert.equal(unknown.status, 404, JSON.stringify(unknown.body));
  assert.equal(unknown.body.error, 'order_not_found');
});

test('annulation client : réussit seulement en received, retente ensuite refusée (409)', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  const cancelled = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/cancel`, { method: 'POST' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.order.status, 'cancelled');

  const again = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/cancel`, { method: 'POST' });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(again.body.error, 'cannot_cancel');
});

test('annulation client : refusée (409 cannot_cancel) dès que la cuisine a pris la commande', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  const preparing = await patchStatus(a.slug, a.users.cook.token, order.id, 'preparing');
  assert.equal(preparing.status, 200, JSON.stringify(preparing.body));

  const cancel = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/cancel`, { method: 'POST' });
  assert.equal(cancel.status, 409, JSON.stringify(cancel.body));
  assert.equal(cancel.body.error, 'cannot_cancel');

  assert.equal((await staffDetail(a.slug, a.users.owner.token, order.id)).status, 'preparing');
});

test('coordonnées : waiter/manager/owner voient téléphone et adresse, cook jamais, suivi public jamais, mine oui', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const contactPhone = '+237691112223';
  const deliveryAddress = 'Adresse Coordonnées Test';
  const order = await mustCreateOrder(a, {
    token: a.users.customer.token,
    body: takeawayBody(dish.id, {
      serviceType: 'delivery',
      contactPhone,
      deliveryAddress,
      guestName: 'Client Coordonnées',
    }),
  });

  for (const role of ['waiter', 'manager', 'owner'] as const) {
    const detail = await staffDetail(a.slug, a.users[role].token, order.id);
    assert.equal(detail.guestName, firstNameFor('A', 'customer'));
    assert.equal(detail.contactPhone, contactPhone, `${role} doit voir le téléphone`);
    assert.equal(detail.deliveryAddress, deliveryAddress, `${role} doit voir l'adresse`);
    assert.ok(!('trackToken' in detail), 'personne ne voit trackToken en vue personnel');
  }

  const cookDetail = await staffDetail(a.slug, a.users.cook.token, order.id);
  assert.ok(!('contactPhone' in cookDetail), 'le cook ne doit jamais voir le téléphone');
  assert.ok(!('deliveryAddress' in cookDetail), 'le cook ne doit jamais voir l’adresse');
  assert.ok(!JSON.stringify(cookDetail).includes(contactPhone));
  assert.ok(!JSON.stringify(cookDetail).includes(deliveryAddress));

  const cookList = await request(`/api/v1/r/${a.slug}/orders?limit=100`, { token: a.users.cook.token });
  assert.equal(cookList.status, 200, JSON.stringify(cookList.body));
  assert.ok(cookList.body.orders.every((o: any) => !('contactPhone' in o) && !('deliveryAddress' in o)));
  assert.ok(!JSON.stringify(cookList.body).includes(contactPhone));

  const waiterList = await request(`/api/v1/r/${a.slug}/orders?limit=100`, { token: a.users.waiter.token });
  const listed = waiterList.body.orders.find((o: any) => o.id === order.id);
  assert.ok(listed);
  assert.equal(listed.contactPhone, contactPhone);
  assert.equal(listed.deliveryAddress, deliveryAddress);

  const track = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}`);
  assert.equal(track.status, 200, JSON.stringify(track.body));
  assert.ok(!JSON.stringify(track.body).includes(contactPhone));
  assert.ok(!JSON.stringify(track.body).includes(deliveryAddress));

  const mine = await request(`/api/v1/r/${a.slug}/orders/mine`, { token: a.users.customer.token });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  const own = mine.body.orders.find((o: any) => o.id === order.id);
  assert.ok(own, 'la commande doit figurer dans /mine de son acheteur');
  assert.equal(own.contactPhone, contactPhone);
  assert.equal(own.deliveryAddress, deliveryAddress);

  const managerMine = await request(`/api/v1/r/${a.slug}/orders/mine`, { token: a.users.manager.token });
  assert.ok(!managerMine.body.orders.some((o: any) => o.id === order.id), 'mine ne renvoie que ses propres commandes');
});

// ---------------------------------------------------------------------------
// Listes : mine, personnel, pagination, fuites
// ---------------------------------------------------------------------------

test('mine : seules les commandes de l’utilisateur connecté dans ce restaurant', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  // Utilisateur frais : les utilisateurs de fixture ont pu passer des commandes dans les tests précédents.
  const loneCustomer = await insertTestUser(uniqueEmail('t6-mine-lone'));
  const mine = await mustCreateOrder(a, { token: loneCustomer.token, body: takeawayBody(dish.id) });
  const managerOrder = await mustCreateOrder(a, { token: a.users.manager.token, body: takeawayBody(dish.id) });
  await mustCreateOrder(a, { body: takeawayBody(dish.id) }); // invité : customer_id null

  const r = await request(`/api/v1/r/${a.slug}/orders/mine`, { token: loneCustomer.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.orders.map((o: any) => o.id), [mine.id]);

  const managerMine = await request(`/api/v1/r/${a.slug}/orders/mine`, { token: a.users.manager.token });
  assert.ok(managerMine.body.orders.some((o: any) => o.id === managerOrder.id), JSON.stringify(managerMine.body));
  assert.ok(managerMine.body.orders.every((o: any) => o.customerId === a.users.manager.id));

  const outsiderMine = await request(`/api/v1/r/${a.slug}/orders/mine`, { token: outsider.token });
  assert.equal(outsiderMine.status, 200, JSON.stringify(outsiderMine.body));
  assert.deepEqual(outsiderMine.body.orders, []);
});

test('mine : sans jeton = 401 ; liste du personnel : customer = 403, anonyme = 401', async () => {
  const mine = await request(`/api/v1/r/${a.slug}/orders/mine`);
  assert.equal(mine.status, 401, JSON.stringify(mine.body));

  const listAsCustomer = await request(`/api/v1/r/${a.slug}/orders`, { token: a.users.customer.token });
  assert.equal(listAsCustomer.status, 403, JSON.stringify(listAsCustomer.body));

  const listAnon = await request(`/api/v1/r/${a.slug}/orders`);
  assert.equal(listAnon.status, 401, JSON.stringify(listAnon.body));

  const detailAsCustomer = await request(`/api/v1/r/${a.slug}/orders/${UNKNOWN_UUID}`, { token: a.users.customer.token });
  assert.equal(detailAsCustomer.status, 403, JSON.stringify(detailAsCustomer.body));
});

test('liste du personnel : filtre status, pagination par curseur, ordre récent d’abord', async () => {
  // Restaurant dédié vide : A accumule les commandes des tests précédents du fichier.
  const pageRestaurant = await createRestaurantWithOwner(request, a.users.owner, 'orders-page-a', 'active');
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push(await insertOrderAtStatusSql(pageRestaurant, 'received'));
  await ownerPool.query('UPDATE orders SET created_at = $2 WHERE id = $1', [ids[0], '2026-01-01T10:00:00Z']);
  await ownerPool.query('UPDATE orders SET created_at = $2 WHERE id = $1', [ids[1], '2026-01-01T11:00:00Z']);
  await ownerPool.query('UPDATE orders SET created_at = $2 WHERE id = $1', [ids[2], '2026-01-01T12:00:00Z']);
  await ownerPool.query("UPDATE orders SET status = 'preparing' WHERE id = $1", [ids[1]]);
  const token = a.users.owner.token;

  const firstPage = await request(`/api/v1/r/${pageRestaurant.slug}/orders?status=received&limit=1`, { token });
  assert.equal(firstPage.status, 200, JSON.stringify(firstPage.body));
  assert.deepEqual(firstPage.body.orders.map((o: any) => o.id), [ids[2]]);
  assert.equal(typeof firstPage.body.nextCursor, 'string');

  const secondPage = await request(
    `/api/v1/r/${pageRestaurant.slug}/orders?status=received&limit=1&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
    { token },
  );
  assert.equal(secondPage.status, 200, JSON.stringify(secondPage.body));
  assert.deepEqual(secondPage.body.orders.map((o: any) => o.id), [ids[0]]);
  assert.equal(secondPage.body.nextCursor, null);

  const preparing = await request(`/api/v1/r/${pageRestaurant.slug}/orders?status=preparing`, { token });
  assert.deepEqual(preparing.body.orders.map((o: any) => o.id), [ids[1]]);

  const defaultLimit = await request(`/api/v1/r/${pageRestaurant.slug}/orders`, { token });
  assert.equal(defaultLimit.status, 200, JSON.stringify(defaultLimit.body));
  assert.ok(defaultLimit.body.orders.length >= 3);
});

test('liste du personnel : paramètres invalides = 400 (status, limit, cursor)', async () => {
  for (const query of ['status=bizarre', 'limit=0', 'limit=101', 'limit=abc', 'cursor=pas-un-curseur', 'inconnu=1']) {
    const r = await request(`/api/v1/r/${a.slug}/orders?${query}`, { token: a.users.owner.token });
    assert.equal(r.status, 400, `${query}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }
});

test('fuites : les listes de A ne contiennent aucun identifiant de commande de B', async () => {
  const dishA = await mustPublishedDish(a, a.users.owner.token);
  const dishB = await mustPublishedDish(b, b.users.owner.token);
  const orderA = await mustCreateOrder(a, { token: a.users.customer.token, body: takeawayBody(dishA.id) });
  const orderB = await mustCreateOrder(b, { token: b.users.customer.token, body: takeawayBody(dishB.id) });

  const staffListA = await request(`/api/v1/r/${a.slug}/orders`, { token: a.users.owner.token });
  assert.equal(staffListA.status, 200, JSON.stringify(staffListA.body));
  const serialized = JSON.stringify(staffListA.body);
  assert.ok(serialized.includes(orderA.id));
  assert.ok(!serialized.includes(orderB.id));
  // Les numéros sont propres à chaque restaurant (KP-0001 peut exister des deux côtés) : on ne les compare pas.
  assert.ok(!serialized.includes(orderB.trackToken));

  const mineA = await request(`/api/v1/r/${a.slug}/orders/mine`, { token: a.users.customer.token });
  assert.ok(!JSON.stringify(mineA.body).includes(orderB.id));
});

// ---------------------------------------------------------------------------
// Machine à états
// ---------------------------------------------------------------------------

test('machine à états (fonctions pures) : transitions et rôles', () => {
  assert.equal(getTransition('received', 'preparing')?.roles.join(','), 'cook,manager,owner');
  assert.equal(getTransition('ready', 'served')?.roles.join(','), 'waiter,manager,owner');
  assert.equal(getTransition('received', 'ready'), undefined);
  assert.equal(evaluateTransition('received', 'preparing', 'cook'), 'ok');
  assert.equal(evaluateTransition('received', 'preparing', 'waiter'), 'forbidden');
  assert.equal(evaluateTransition('preparing', 'cancelled', 'cook'), 'forbidden');
  assert.equal(evaluateTransition('served', 'closed', 'customer'), 'forbidden');
  assert.equal(evaluateTransition('ready', 'received', 'owner'), 'invalid_transition');
  assert.equal(evaluateTransition('closed', 'received', 'owner'), 'invalid_transition');
  assert.equal(evaluateTransition('cancelled', 'cancelled', 'owner'), 'invalid_transition');
  assert.equal(isTerminalStatus('closed'), true);
  assert.equal(isTerminalStatus('cancelled'), true);
  assert.equal(isTerminalStatus('served'), false);
  for (const status of ORDER_STATUSES) assert.ok(STATUSES.includes(status));
});

// Résultat attendu ÉCRIT À LA MAIN pour chaque transition valide (indépendant de orders.state).
const EXPECTED_SUCCESS_ROLES: Record<string, LocalRole[]> = {
  'received>preparing': ['cook', 'manager', 'owner'],
  'preparing>ready': ['cook', 'manager', 'owner'],
  'ready>served': ['waiter', 'manager', 'owner'],
  'served>closed': ['waiter', 'manager', 'owner'],
  'received>cancelled': ['manager', 'owner'],
  'preparing>cancelled': ['manager', 'owner'],
};

test('machine à états (API) : toutes les combinaisons départ × arrivée × rôle', async t => {
  for (const from of STATUSES) {
    for (const role of ALL_ROLES) {
      // Une commande réutilisée pour les échecs (statut inchangé), une fraîche pour chaque succès.
      const reusableId = await insertOrderAtStatusSql(a, from);
      for (const to of STATUSES) {
        await t.test(`${from} → ${to} — ${role}`, async () => {
          const successRoles = EXPECTED_SUCCESS_ROLES[`${from}>${to}`];
          const expectedStatus =
            role === 'customer' ? 403 : !successRoles ? 409 : successRoles.includes(role) ? 200 : 403;
          const orderId = expectedStatus === 200 ? await insertOrderAtStatusSql(a, from) : reusableId;

          const r = await patchStatus(a.slug, a.users[role].token, orderId, to);
          assert.equal(r.status, expectedStatus, JSON.stringify(r.body));
          if (expectedStatus === 200) {
            assert.equal(r.body.order.status, to);
          } else if (expectedStatus === 409) {
            assert.equal(r.body.error, 'invalid_transition');
          } else {
            assert.equal(r.body.error, 'forbidden');
          }
        });
      }
    }
  }
});

test('machine à états : cycle de vie complet par les bons rôles, puis commande terminée immuable', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  const steps: Array<[LocalRole, string]> = [
    ['cook', 'preparing'],
    ['cook', 'ready'],
    ['waiter', 'served'],
    ['waiter', 'closed'],
  ];
  for (const [role, status] of steps) {
    const r = await patchStatus(a.slug, a.users[role].token, order.id, status);
    assert.equal(r.status, 200, `${role} → ${status}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.order.status, status);
  }

  for (const target of STATUSES) {
    const r = await patchStatus(a.slug, a.users.owner.token, order.id, target);
    assert.equal(r.status, 409, `closed → ${target}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'invalid_transition');
  }
  assert.equal((await staffDetail(a.slug, a.users.owner.token, order.id)).status, 'closed');
});

test('machine à états : rôles non autorisés sur une transition valide = 403, commande inchangée', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  const waiterTries = await patchStatus(a.slug, a.users.waiter.token, order.id, 'preparing');
  assert.equal(waiterTries.status, 403, JSON.stringify(waiterTries.body));
  assert.equal(waiterTries.body.error, 'forbidden');
  assert.equal((await staffDetail(a.slug, a.users.owner.token, order.id)).status, 'received');

  const cookAdvances = await patchStatus(a.slug, a.users.cook.token, order.id, 'preparing');
  assert.equal(cookAdvances.status, 200, JSON.stringify(cookAdvances.body));
  const cookReady = await patchStatus(a.slug, a.users.cook.token, order.id, 'ready');
  assert.equal(cookReady.status, 200, JSON.stringify(cookReady.body));

  const cookServes = await patchStatus(a.slug, a.users.cook.token, order.id, 'served');
  assert.equal(cookServes.status, 403, JSON.stringify(cookServes.body));
  assert.equal((await staffDetail(a.slug, a.users.owner.token, order.id)).status, 'ready');
});

// ---------------------------------------------------------------------------
// Concurrence
// ---------------------------------------------------------------------------

test('concurrence : deux PATCH simultanés vers le même statut — un seul réussit, l’autre 409', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { body: takeawayBody(dish.id) });

  const [first, second] = await Promise.all([
    patchStatus(a.slug, a.users.cook.token, order.id, 'preparing'),
    patchStatus(a.slug, a.users.manager.token, order.id, 'preparing'),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);

  const loser = first.status === 409 ? first : second;
  assert.ok(
    loser.body?.error === 'status_conflict' || loser.body?.error === 'invalid_transition',
    JSON.stringify(loser.body),
  );

  assert.equal((await staffDetail(a.slug, a.users.owner.token, order.id)).status, 'preparing');
  const { rows } = await ownerPool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM order_status_history
      WHERE restaurant_id = $1 AND order_id = $2 AND from_status = 'received' AND to_status = 'preparing'`,
    [a.id, order.id],
  );
  assert.equal(rows[0].count, '1');
});

test('concurrence : deux commandes simultanées reçoivent des numéros différents', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);

  const [first, second] = await Promise.all([
    request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) }),
    request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) }),
  ]);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.notEqual(first.body.order.number, second.body.order.number);
  await assertOrderTotalSql(first.body.order.id);
  await assertOrderTotalSql(second.body.order.id);
});

// ---------------------------------------------------------------------------
// Limitation de débit
// ---------------------------------------------------------------------------

test('débit : la 21e commande d’une même IP reçoit 429, puis la fenêtre expirée laisse passer', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);

  for (let i = 0; i < 20; i++) {
    const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
    assert.equal(r.status, 201, `commande ${i + 1}: ${JSON.stringify(r.body)}`);
  }

  const twentyFirst = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(twentyFirst.status, 429, JSON.stringify(twentyFirst.body));
  assert.equal(twentyFirst.body.error, 'too_many_requests');
  assert.ok(Number(twentyFirst.headers['retry-after']) >= 1, 'en-tête Retry-After attendu');

  setOrderRateLimitClockForTests(() => Date.now() + 601_000);
  const afterWindow = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(afterWindow.status, 201, JSON.stringify(afterWindow.body));
  await assertOrderTotalSql(afterWindow.body.order.id);
});

test('débit : la 11e commande sur le même jeton de table reçoit 429', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const table = await mustTable(a, a.users.owner.token);

  for (let i = 0; i < 10; i++) {
    const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: dineInBody(table, dish.id) });
    assert.equal(r.status, 201, `commande ${i + 1}: ${JSON.stringify(r.body)}`);
  }

  const eleventh = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: dineInBody(table, dish.id) });
  assert.equal(eleventh.status, 429, JSON.stringify(eleventh.body));
  assert.equal(eleventh.body.error, 'too_many_requests');
  assert.ok(Number(eleventh.headers['retry-after']) >= 1);
});

test('débit (unité) : fenêtre glissante, expiration et nettoyage des entrées', () => {
  let now = 1_000_000;
  const limiter = new SlidingWindowRateLimiter(2, 1000, () => now);

  limiter.record('ip-a');
  limiter.record('ip-a');
  assert.equal(limiter.peek('ip-a').allowed, false);
  assert.ok(limiter.peek('ip-a').retryAfterSeconds >= 1);
  assert.equal(limiter.peek('ip-b').allowed, true);

  now += 1001;
  assert.equal(limiter.peek('ip-a').allowed, true);

  limiter.record('ip-b');
  assert.equal(limiter.trackedKeys, 1);
  now += 1001;
  assert.equal(limiter.trackedKeys, 0, 'les entrées expirées doivent être nettoyées');
});

// ---------------------------------------------------------------------------
// Transaction, journal, synchronisation
// ---------------------------------------------------------------------------

test('transaction : un plat indisponible au milieu ne laisse ni commande, ni ligne, ni historique, ni événement', async () => {
  const available = await mustPublishedDish(a, a.users.owner.token, { name: 'Plat transaction valide' });
  const unavailableCategory = await mustCategory(a, a.users.owner.token);
  const unavailable = await mustDish(a, a.users.owner.token, {
    categoryId: unavailableCategory.id, name: 'Plat transaction indisponible', priceXaf: 1000, isPublished: false,
  });

  const countForA = async (tableSql: string) => {
    const { rows } = await ownerPool.query<{ count: string }>(tableSql, [a.id]);
    return Number(rows[0].count);
  };
  const before = {
    orders: await countForA('SELECT count(*)::text AS count FROM orders WHERE restaurant_id = $1'),
    items: await countForA('SELECT count(*)::text AS count FROM order_items WHERE restaurant_id = $1'),
    history: await countForA('SELECT count(*)::text AS count FROM order_status_history WHERE restaurant_id = $1'),
    outbox: await countForA("SELECT count(*)::text AS count FROM sync_outbox WHERE restaurant_id = $1 AND entity = 'order'"),
  };

  const r = await request(`/api/v1/r/${a.slug}/orders`, {
    method: 'POST',
    body: takeawayBody(available.id, {
      items: [
        { dishId: available.id, quantity: 1 },
        { dishId: unavailable.id, quantity: 1 },
      ],
    }),
  });
  assert.equal(r.status, 422, JSON.stringify(r.body));

  assert.equal(await countForA('SELECT count(*)::text AS count FROM orders WHERE restaurant_id = $1'), before.orders);
  assert.equal(await countForA('SELECT count(*)::text AS count FROM order_items WHERE restaurant_id = $1'), before.items);
  assert.equal(
    await countForA('SELECT count(*)::text AS count FROM order_status_history WHERE restaurant_id = $1'),
    before.history,
  );
  assert.equal(
    await countForA("SELECT count(*)::text AS count FROM sync_outbox WHERE restaurant_id = $1 AND entity = 'order'"),
    before.outbox,
  );
});

test('transaction (panne injectée) : une exception au milieu laisse tout inchangé et répond 500 générique', async () => {
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  const dish = await mustPublishedDish(a, a.users.owner.token, { name: 'Plat panne injectée' });

  await ownerPool.query(`
    CREATE OR REPLACE FUNCTION kp_test_fail_order_history_fn() RETURNS trigger AS $fn$
    BEGIN
      RAISE EXCEPTION 'panne injectee pour test d atomicite';
    END;
    $fn$ LANGUAGE plpgsql`);
  await ownerPool.query('DROP TRIGGER IF EXISTS kp_test_fail_order_history_trg ON order_status_history');
  await ownerPool.query(`
    CREATE TRIGGER kp_test_fail_order_history_trg
    BEFORE INSERT ON order_status_history
    FOR EACH ROW WHEN (NEW.restaurant_id = '${a.id}'::uuid)
    EXECUTE FUNCTION kp_test_fail_order_history_fn()`);

  const snapshot = async () => {
    const count = async (sql: string): Promise<number> => {
      const { rows } = await ownerPool.query<{ count: string }>(sql, [a.id]);
      return Number(rows[0].count);
    };
    const { rows: counterRows } = await ownerPool.query<{ last_number: number }>(
      'SELECT COALESCE((SELECT last_number FROM order_counters WHERE restaurant_id = $1), 0) AS last_number',
      [a.id],
    );
    return {
      orders: await count('SELECT count(*)::text AS count FROM orders WHERE restaurant_id = $1'),
      items: await count('SELECT count(*)::text AS count FROM order_items WHERE restaurant_id = $1'),
      history: await count('SELECT count(*)::text AS count FROM order_status_history WHERE restaurant_id = $1'),
      outbox: await count("SELECT count(*)::text AS count FROM sync_outbox WHERE restaurant_id = $1 AND entity = 'order'"),
      lastNumber: counterRows[0].last_number,
    };
  };

  try {
    const before = await snapshot();
    const r = await request(`/api/v1/r/${a.slug}/orders`, { method: 'POST', body: takeawayBody(dish.id) });
    assert.equal(r.status, 500, JSON.stringify(r.body));
    assert.equal(r.body.error, 'internal_error');
    assert.deepEqual(Object.keys(r.body).sort(), ['error', 'requestId']);
    assert.equal(typeof r.body.requestId, 'string');
    assert.match(r.body.requestId, /^[0-9a-f-]{36}$/);
    assert.equal(r.headers['x-request-id'], r.body.requestId);
    assert.ok(!JSON.stringify(r.body).includes('panne'), 'aucun détail interne ne doit fuiter');
    assert.deepEqual(await snapshot(), before);
  } finally {
    await ownerPool.query('DROP TRIGGER IF EXISTS kp_test_fail_order_history_trg ON order_status_history');
    await ownerPool.query('DROP FUNCTION IF EXISTS kp_test_fail_order_history_fn()');
  }

  // Le déclencheur retiré, la même création réussit.
  await mustCreateOrder(a, { body: takeawayBody(dish.id) });
});

test('journal et synchronisation : historique et outbox créés dans la transaction de création, PATCH et annulation', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const order = await mustCreateOrder(a, { token: a.users.customer.token, body: takeawayBody(dish.id) });

  const historyAfterCreate = await ownerPool.query<{ from_status: string | null; to_status: string; actor_user_id: string | null }>(
    `SELECT from_status, to_status, actor_user_id FROM order_status_history
      WHERE restaurant_id = $1 AND order_id = $2`,
    [a.id, order.id],
  );
  assert.deepEqual(historyAfterCreate.rows, [
    { from_status: null, to_status: 'received', actor_user_id: a.users.customer.id },
  ]);

  const outboxAfterCreate = await ownerPool.query<{ operation: string; entity: string; payload: any }>(
    `SELECT operation, entity, payload FROM sync_outbox
      WHERE restaurant_id = $1 AND entity_id = $2`,
    [a.id, order.id],
  );
  assert.equal(outboxAfterCreate.rows.length, 1);
  assert.equal(outboxAfterCreate.rows[0].entity, 'order');
  assert.equal(outboxAfterCreate.rows[0].operation, 'insert');
  assert.equal(outboxAfterCreate.rows[0].payload.number, order.number);

  const patched = await patchStatus(a.slug, a.users.cook.token, order.id, 'preparing');
  assert.equal(patched.status, 200, JSON.stringify(patched.body));

  const guestOrder = await mustCreateOrder(a, { body: takeawayBody(dish.id) });
  const cancelled = await request(`/api/v1/r/${a.slug}/orders/track/${guestOrder.trackToken}/cancel`, { method: 'POST' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));

  const transitions = await ownerPool.query<{ from_status: string; to_status: string; actor_user_id: string | null }>(
    `SELECT from_status, to_status, actor_user_id FROM order_status_history
      WHERE restaurant_id = $1 AND order_id = $2 AND from_status IS NOT NULL`,
    [a.id, order.id],
  );
  assert.deepEqual(transitions.rows, [
    { from_status: 'received', to_status: 'preparing', actor_user_id: a.users.cook.id },
  ]);

  const cancelHistory = await ownerPool.query<{ actor_user_id: string | null }>(
    `SELECT actor_user_id FROM order_status_history
      WHERE restaurant_id = $1 AND order_id = $2 AND to_status = 'cancelled'`,
    [a.id, guestOrder.id],
  );
  assert.deepEqual(cancelHistory.rows, [{ actor_user_id: null }]);

  const outboxOps = await ownerPool.query<{ operation: string }>(
    `SELECT operation FROM sync_outbox WHERE restaurant_id = $1 AND entity_id = $2 ORDER BY id`,
    [a.id, order.id],
  );
  assert.deepEqual(outboxOps.rows.map(r => r.operation), ['insert', 'update']);
});

test('commandes : slug inconnu = 404 sur la création', async () => {
  const dish = await mustPublishedDish(a, a.users.owner.token);
  const r = await request('/api/v1/r/orders-inconnu/orders', { method: 'POST', body: takeawayBody(dish.id) });
  assert.equal(r.status, 404, JSON.stringify(r.body));
});
