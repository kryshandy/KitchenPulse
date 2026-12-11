import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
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
let dishId = '';
let orderCounter = 0;

test.before(async () => {
  await prepareTestDatabase();
  owner = await insertTestUser(uniqueEmail('m3-owner'));
  restaurant = await createRestaurantWithOwner(request, owner, 'm3-stats', 'active');
});

test.after(close);

async function makeRestaurant(slug: string, dishName = 'Plat') {
  const restaurant = await createRestaurantWithOwner(request, owner, slug, 'active');
  const category = await ownerPool.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
    [restaurant.id, 'Cat'],
  );
  const dish = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf,is_published,is_available)
     VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
    [restaurant.id, category.rows[0].id, dishName, 1000],
  );
  return { restaurant, dishId: dish.rows[0].id };
}

async function ensureDish(restaurantId: string, name = 'Ndolé'): Promise<string> {
  const { rows: categoryRows } = await ownerPool.query<{ id: string }>(
    'SELECT id FROM categories WHERE restaurant_id=$1 LIMIT 1',
    [restaurantId],
  );
  let categoryId = categoryRows[0]?.id;
  if (!categoryId) {
    const inserted = await ownerPool.query<{ id: string }>(
      'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
      [restaurantId, 'Cat'],
    );
    categoryId = inserted.rows[0].id;
  }
  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf,is_published,is_available)
     VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
    [restaurantId, categoryId, name, 1000],
  );
  return rows[0].id;
}

interface SeedOrderOptions {
  restaurantId?: string;
  dishId?: string;
  status: 'received' | 'preparing' | 'ready' | 'served' | 'closed' | 'cancelled';
  totalXaf: number;
  createdAt: string;
  serviceType?: 'dine_in' | 'takeaway' | 'delivery';
  quantity?: number;
  unitPriceXaf?: number;
  deleted?: boolean;
}

let tableCounter = 0;

async function insertOrder(options: SeedOrderOptions): Promise<string> {
  orderCounter += 1;
  const restaurantId = options.restaurantId ?? restaurant.id;
  const actualDishId = options.dishId ?? (await ensureDish(restaurantId));
  const serviceType = options.serviceType ?? 'takeaway';
  let tableId: string | null = null;
  if (serviceType === 'dine_in') {
    tableCounter += 1;
    const table = await ownerPool.query<{ id: string }>(
      'INSERT INTO dining_tables (restaurant_id,number,capacity) VALUES ($1,$2,$3) RETURNING id',
      [restaurantId, 1000 + tableCounter, 4],
    );
    tableId = table.rows[0].id;
  }

  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO orders
       (restaurant_id,number,service_type,table_id,status,total_xaf,created_at,deleted_at)
     VALUES ($1,$2,$3::service_type,$4,$5::order_status,$6,$7,$8)
     RETURNING id`,
    [
      restaurantId,
      `M3-${orderCounter}`,
      serviceType,
      tableId,
      options.status,
      options.totalXaf,
      options.createdAt,
      options.deleted ? new Date().toISOString() : null,
    ],
  );
  const orderId = rows[0].id;
  await ownerPool.query(
    `INSERT INTO order_items (restaurant_id,order_id,dish_id,quantity,unit_price_xaf)
     VALUES ($1,$2,$3,$4,$5)`,
    [restaurantId, orderId, actualDishId, options.quantity ?? 1, options.unitPriceXaf ?? options.totalXaf],
  );
  return orderId;
}

async function insertPayment(options: {
  orderId: string;
  restaurantId?: string;
  amountXaf: number;
  status?: 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'refunded';
  paidAt?: string | null;
  key?: string;
}) {
  orderCounter += 1;
  await ownerPool.query(
    `INSERT INTO payments (restaurant_id,order_id,method,amount_xaf,status,idempotency_key,paid_at)
     VALUES ($1,$2,'cash',$3,$4::payment_status,$5,$6)`,
    [
      options.restaurantId ?? restaurant.id,
      options.orderId,
      options.amountXaf,
      options.status ?? 'succeeded',
      options.key ?? `m3-pay-${orderCounter}`,
      options.paidAt ?? null,
    ],
  );
}

async function stats(slug = restaurant.slug, query = '', token = owner.token) {
  return request(`/api/v1/r/${slug}/stats${query}`, { token });
}

async function prepareStatsScenario() {
  const { restaurant: scenario, dishId } = await makeRestaurant(`m3-scenario-${orderCounter}`, 'Ndolé');
  // Nom stable pour topDishes.
  await ownerPool.query('UPDATE dishes SET name=$2 WHERE id=$1', [dishId, 'Ndolé']);

  const order1 = await insertOrder({
    restaurantId: scenario.id,
    dishId,
    status: 'received',
    totalXaf: 1000,
    createdAt: '2026-01-01T23:00:00Z', // 2026-01-02 00:00 Africa/Douala
    serviceType: 'takeaway',
    quantity: 1,
    unitPriceXaf: 1000,
  });
  await insertPayment({
    restaurantId: scenario.id,
    orderId: order1,
    amountXaf: 1000,
    paidAt: '2026-01-02T11:00:00Z',
  });
  await insertPayment({
    restaurantId: scenario.id,
    orderId: order1,
    amountXaf: 999,
    status: 'pending',
    key: `m3-pending-${orderCounter}`,
  });

  const order2 = await insertOrder({
    restaurantId: scenario.id,
    dishId,
    status: 'served',
    totalXaf: 3000,
    createdAt: '2026-01-03T22:59:00Z', // 2026-01-03 23:59 Africa/Douala
    serviceType: 'dine_in',
    quantity: 3,
    unitPriceXaf: 1000,
  });
  await insertPayment({
    restaurantId: scenario.id,
    orderId: order2,
    amountXaf: 2000,
    paidAt: '2026-01-03T22:59:00Z',
  });

  await insertOrder({
    restaurantId: scenario.id,
    dishId,
    status: 'cancelled',
    totalXaf: 9999,
    createdAt: '2026-01-02T12:00:00Z',
    quantity: 1,
    unitPriceXaf: 1,
  });
  await insertOrder({
    restaurantId: scenario.id,
    dishId,
    status: 'received',
    totalXaf: 500,
    createdAt: '2026-01-01T22:59:00Z', // 2026-01-01 23:59 Africa/Douala
    quantity: 1,
    unitPriceXaf: 500,
  });

  // Plat supprimé inclus dans topDishes si nommé ; ici le plat reste lié mais soft-deleted.
  await ownerPool.query('UPDATE dishes SET deleted_at=now() WHERE id=$1', [dishId]);
  return scenario;
}

test('stats : valeurs exactes, commandes annulées exclues, paiements pending exclus, plat supprimé inclus', async () => {
  const scenario = await prepareStatsScenario();
  const res = await stats(scenario.slug, '?from=2026-01-02&to=2026-01-03');
  assert.equal(res.status, 200, JSON.stringify(res.body));

  assert.equal(res.body.ordersCount, 2);
  assert.equal(res.body.revenuePaidXaf, 3000);
  assert.equal(res.body.ordersTotalXaf, 4000);
  assert.equal(res.body.averageOrderXaf, 2000);

  assert.deepEqual(res.body.byStatus, {
    received: 1,
    preparing: 0,
    ready: 0,
    served: 1,
    closed: 0,
    cancelled: 1,
  });
  assert.deepEqual(res.body.byServiceType, { dine_in: 1, takeaway: 1, delivery: 0 });
  assert.deepEqual(res.body.byDay, [
    { date: '2026-01-02', orders: 1, revenuePaidXaf: 1000 },
    { date: '2026-01-03', orders: 1, revenuePaidXaf: 2000 },
  ]);
  assert.deepEqual(res.body.topDishes, [{ name: 'Ndolé', quantity: 4, totalXaf: 4000 }]);
});

test('stats : frontière de minuit Africa/Douala, jours vides, période par défaut 30 jours', async () => {
  const { restaurant: boundary } = await makeRestaurant('m3-boundary');
  // 2026-01-02 23:00Z = 2026-01-03 00:00 Africa/Douala (UTC+1).
  await insertOrder({ restaurantId: boundary.id, status: 'received', totalXaf: 0, createdAt: '2026-01-02T23:00:00Z' });
  // 2026-01-02 22:59Z = 2026-01-02 23:59 Africa/Douala.
  await insertOrder({ restaurantId: boundary.id, status: 'received', totalXaf: 0, createdAt: '2026-01-02T22:59:00Z' });

  const jan3 = await stats(boundary.slug, '?from=2026-01-03&to=2026-01-03');
  assert.equal(jan3.body.ordersCount, 1);
  assert.equal(jan3.body.byDay[0].orders, 1);
  const jan2 = await stats(boundary.slug, '?from=2026-01-02&to=2026-01-02');
  assert.equal(jan2.body.ordersCount, 1);
  const both = await stats(boundary.slug, '?from=2026-01-02&to=2026-01-03');
  assert.equal(both.body.ordersCount, 2);
  assert.deepEqual(both.body.byDay, [
    { date: '2026-01-02', orders: 1, revenuePaidXaf: 0 },
    { date: '2026-01-03', orders: 1, revenuePaidXaf: 0 },
  ]);

  const empty = await makeRestaurant('m3-empty');
  const emptyPeriod = await stats(empty.restaurant.slug, '?from=2026-01-01&to=2026-01-03');
  assert.deepEqual(emptyPeriod.body.byDay, [
    { date: '2026-01-01', orders: 0, revenuePaidXaf: 0 },
    { date: '2026-01-02', orders: 0, revenuePaidXaf: 0 },
    { date: '2026-01-03', orders: 0, revenuePaidXaf: 0 },
  ]);
  assert.equal(emptyPeriod.body.averageOrderXaf, 0);
  assert.equal(emptyPeriod.body.ordersCount, 0);
  assert.equal(emptyPeriod.body.revenuePaidXaf, 0);
  assert.equal(emptyPeriod.body.ordersTotalXaf, 0);
});

test('stats : période par défaut les 30 derniers jours', async () => {
  const { restaurant: recent } = await makeRestaurant('m3-default');
  await insertOrder({ restaurantId: recent.id, status: 'received', totalXaf: 100, createdAt: new Date().toISOString() });

  const res = await stats(recent.slug);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.byDay.length, 30);
  const today = await ownerPool.query<{ today: string }>(
    "SELECT (now() AT TIME ZONE 'Africa/Douala')::date::text AS today",
  );
  const lastDate = today.rows[0].today;
  const firstDate = new Date(Date.parse(lastDate + 'T00:00:00Z') - 29 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(res.body.byDay[0].date, firstDate);
  assert.equal(res.body.byDay[29].date, lastDate);
  assert.equal(res.body.ordersCount, 1);
});

test('stats : période maximale 366 jours, dates invalides, période invalide, champs inconnus, rôles, isolation', async () => {
  const scenario = await makeRestaurant('m3-validation');

  assert.equal((await stats(scenario.restaurant.slug, '?from=2026-01-01&to=2027-01-01')).status, 200); // 366 jours
  assert.equal((await stats(scenario.restaurant.slug, '?from=2026-01-01&to=2027-01-02')).status, 400); // 367 jours
  assert.equal((await stats(scenario.restaurant.slug, '?from=2026-01-01&to=2027-12-31')).status, 400);

  for (const query of [
    '?from=2026-02-30&to=2026-03-01',
    '?from=2026-01-01&to=2026-02-30',
    '?from=nope&to=2026-01-01',
    '?from=2026-1-01&to=2026-01-02',
    '?from=2026-01-01&to=2025-01-01',
    '?from=2026-01-01&to=2026-01-01&foo=1',
    '?from=2026-01-01&from=2026-01-02',
  ]) {
    assert.equal((await stats(scenario.restaurant.slug, query)).status, 400, query);
  }

  const manager = await insertTestUser(uniqueEmail('m3-manager'));
  const waiter = await insertTestUser(uniqueEmail('m3-waiter'));
  const cook = await insertTestUser(uniqueEmail('m3-cook'));
  const customer = await insertTestUser(uniqueEmail('m3-customer'));
  const outsider = await insertTestUser(uniqueEmail('m3-outsider'));
  await addMembership(scenario.restaurant.id, manager.id, 'manager');
  await addMembership(scenario.restaurant.id, waiter.id, 'waiter');
  await addMembership(scenario.restaurant.id, cook.id, 'cook');
  await addMembership(scenario.restaurant.id, customer.id, 'customer');

  assert.equal((await stats(scenario.restaurant.slug, '', manager.token)).status, 200);
  assert.equal((await stats(scenario.restaurant.slug, '', scenario.restaurant.owner.token)).status, 200);
  for (const token of [waiter.token, cook.token, customer.token, outsider.token]) {
    assert.equal((await stats(scenario.restaurant.slug, '', token)).status, 403);
  }
  assert.equal((await request(`/api/v1/r/${scenario.restaurant.slug}/stats`)).status, 401);

  // Isolation : commandes + paiements B ne modifient jamais les chiffres de A.
  const scenarioA = await makeRestaurant('m3-isolation-a');
  const scenarioB = await makeRestaurant('m3-isolation-b');
  const beforeA = await stats(scenarioA.restaurant.slug, '?from=2026-01-01&to=2026-01-01');
  const orderB = await insertOrder({
    restaurantId: scenarioB.restaurant.id,
    status: 'received',
    totalXaf: 99999,
    createdAt: '2026-01-01T12:00:00Z',
  });
  await insertPayment({
    restaurantId: scenarioB.restaurant.id,
    orderId: orderB,
    amountXaf: 99999,
    paidAt: '2026-01-01T12:00:00Z',
  });
  const afterA = await stats(scenarioA.restaurant.slug, '?from=2026-01-01&to=2026-01-01');
  assert.deepEqual(afterA.body, beforeA.body);
  const bRes = await request(`/api/v1/r/${scenarioB.restaurant.slug}/stats?from=2026-01-01&to=2026-01-01`, {
    token: scenarioB.restaurant.owner.token,
  });
  assert.ok(JSON.stringify(afterA.body).indexOf('99999') === -1);
  assert.ok(JSON.stringify(bRes.body).includes('99999'));
});
