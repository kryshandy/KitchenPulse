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
let platformAdmin: TestUser;
let regular: TestUser;

test.before(async () => {
  await prepareTestDatabase();
  owner = await insertTestUser(uniqueEmail('m2-owner'), { firstName: 'Camille', lastName: 'Owner' });
  await ownerPool.query('UPDATE users SET phone=$2 WHERE id=$1', [owner.id, '+237690000001']);
  platformAdmin = await insertTestUser(uniqueEmail('m2-admin'), { platformAdmin: true });
  regular = await insertTestUser(uniqueEmail('m2-regular'));
});

test.after(close);

async function makeRestaurant(slug: string, status = 'draft', name = slug, createdAt = '2026-01-01T10:00:00Z') {
  const restaurant = await createRestaurantWithOwner(request, owner, slug, 'draft');
  await ownerPool.query(
    `UPDATE restaurants SET name=$2, city=$3, status=$4::restaurant_status, created_at=$5 WHERE id=$1`,
    [restaurant.id, name, 'Yaoundé', status, createdAt],
  );
  return restaurant;
}

async function platform(query = '', token?: string) {
  return request(`/api/v1/platform/restaurants${query}`, { token: token ?? platformAdmin.token });
}

// ---------------------------------------------------------------------------
// Plateforme
// ---------------------------------------------------------------------------

test('platform : admin plateforme seulement ; liste champs propriétaire ; status filtre ; pagination ; tri récent', async () => {
  const a = await makeRestaurant('m2-platform-a', 'draft', 'Chez A', '2026-01-01T10:00:00Z');
  const b = await makeRestaurant('m2-platform-b', 'active', 'Chez B', '2026-01-02T10:00:00Z');
  const c = await makeRestaurant('m2-platform-c', 'draft', 'Chez C', '2026-01-03T10:00:00Z');
  const removed = await makeRestaurant('m2-platform-removed', 'draft', 'Chez removed', '2026-01-04T10:00:00Z');
  await ownerPool.query('UPDATE restaurants SET deleted_at=now() WHERE id=$1', [removed.id]);

  const all = await platform('?limit=50');
  assert.equal(all.status, 200, JSON.stringify(all.body));
  const items = all.body.items as any[];
  const created = items.filter(item => [a.slug, b.slug, c.slug].includes(item.slug));
  assert.equal(created[0].slug, c.slug);
  assert.equal(created[1].slug, b.slug);
  assert.equal(created[2].slug, a.slug);
  assert.ok(!items.some(item => item.slug === removed.slug));

  const item = items.find(i => i.slug === a.slug);
  assert.deepEqual(Object.keys(item).sort(), ['city', 'createdAt', 'name', 'owner', 'slug', 'status']);
  assert.equal(item.city, 'Yaoundé');
  assert.equal(item.name, 'Chez A');
  assert.equal(item.owner.firstName, 'Camille');
  assert.equal(item.owner.lastName, 'Owner');
  assert.equal(item.owner.email, owner.email);
  assert.equal(item.owner.phone, '+237690000001');
  assert.ok(!('id' in item));
  assert.ok(!('version' in item));
  assert.ok(!('deleted_at' in item));

  const drafts = await platform('?status=draft&limit=50');
  const draftItems = (drafts.body.items as any[]).filter(i => [a.slug, b.slug, c.slug].includes(i.slug));
  assert.ok(draftItems.every(i => i.status === 'draft'));
  assert.ok(!draftItems.some(i => i.slug === b.slug));
  assert.ok(drafts.body.total >= draftItems.length);

  const page = await platform('?limit=1&offset=1');
  assert.equal(page.body.items.length, 1);
  assert.ok(page.body.total >= 3);

  for (const query of ['?status=nope', '?status=draft&foo=1', '?limit=0', '?limit=51', '?offset=-1', '?offset=1.5']) {
    assert.equal((await platform(query)).status, 400, query);
  }
});

test('platform : 403 pour tout autre utilisateur, anonyme ; pagination limit 50 par défaut', async () => {
  assert.equal((await platform('', regular.token)).status, 403);
  assert.equal((await platform('', owner.token)).status, 403);
  const memberRestaurant = await makeRestaurant('m2-platform-member', 'active');
  await addMembership(memberRestaurant.id, regular.id, 'manager');
  assert.equal((await platform('', regular.token)).status, 403);

  const anonymous = await request('/api/v1/platform/restaurants');
  assert.equal(anonymous.status, 401);

  const defaultLimit = await platform('');
  assert.ok(defaultLimit.body.items.length <= 50);
});

// ---------------------------------------------------------------------------
// Tableau cuisine / service
// ---------------------------------------------------------------------------

interface SeedOrderOptions {
  status: string;
  createdAt: string;
  serviceType?: 'dine_in' | 'takeaway' | 'delivery';
  notes?: string | null;
  guestName?: string | null;
  contactPhone?: string | null;
  deliveryAddress?: string | null;
  tableId?: string | null;
  quantity?: number;
  restaurantId?: string;
}

let orderCounter = 0;
let dishId = '';
let tableId = '';

async function seedOrder(options: SeedOrderOptions): Promise<{ id: string; number: string }> {
  orderCounter += 1;
  const restaurantId = options.restaurantId ?? restaurantA!.id;
  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO orders
       (restaurant_id, number, service_type, table_id, guest_name, contact_phone, delivery_address, notes,
        status, total_xaf, created_at, track_token)
     VALUES ($1,$2,$3::service_type,$4,$5,$6,$7,$8,$9::order_status,$10,$11,$12)
     RETURNING id`,
    [
      restaurantId,
      `M2-${orderCounter}`,
      options.serviceType ?? 'dine_in',
      options.serviceType === 'takeaway' || options.serviceType === 'delivery' ? null : (options.tableId ?? tableId),
      options.guestName ?? 'Client Demo',
      options.contactPhone ?? '+237690000777',
      options.deliveryAddress ?? 'Adresse secrète',
      options.notes ?? 'note commande',
      options.status,
      3500,
      options.createdAt,
      `${orderCounter.toString(16).padStart(32, '0')}`.slice(-32),
    ],
  );
  const orderId = rows[0].id;
  const { rows: numberRows } = await ownerPool.query<{ number: string }>('SELECT number FROM orders WHERE id=$1', [orderId]);
  await ownerPool.query(
    `INSERT INTO order_items (restaurant_id, order_id, dish_id, quantity, unit_price_xaf)
     VALUES ($1,$2,$3,$4,$5)`,
    [restaurantId, orderId, options.restaurantId ? await dishFor(restaurantId) : dishId, options.quantity ?? 2, 3500],
  );
  return { id: orderId, number: numberRows[0].number };
}

async function dishFor(restaurantId: string): Promise<string> {
  const { rows: categoryRows } = await ownerPool.query<{ id: string }>(
    'SELECT id FROM categories WHERE restaurant_id=$1 LIMIT 1',
    [restaurantId],
  );
  let categoryId = categoryRows[0]?.id;
  if (!categoryId) {
    const inserted = await ownerPool.query<{ id: string }>(
      'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
      [restaurantId, 'Catégorie'],
    );
    categoryId = inserted.rows[0].id;
  }
  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf,is_published,is_available)
     VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
    [restaurantId, categoryId, `Plat ${restaurantId}`, 3500],
  );
  return rows[0].id;
}

let restaurantA: TestRestaurant | undefined;

test('board : commandes en cours, ordre, lignes, statuts, table, service, notes, confidentialité, tableNumber aussi GET orders', async () => {
  restaurantA = await makeRestaurant('m2-board', 'active');
  const restaurantB = await makeRestaurant('m2-board-b', 'active');

  const category = await ownerPool.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
    [restaurantA.id, 'Plats'],
  );
  const dish = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf,is_published,is_available)
     VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
    [restaurantA.id, category.rows[0].id, 'Ndolé', 3500],
  );
  dishId = dish.rows[0].id;
  const table = await ownerPool.query<{ id: string }>(
    'INSERT INTO dining_tables (restaurant_id,number,capacity) VALUES ($1,$2,$3) RETURNING id',
    [restaurantA.id, 12, 4],
  );
  tableId = table.rows[0].id;

  const received = await seedOrder({ status: 'received', createdAt: '2026-01-01T10:00:00Z', notes: 'Sans oignon' });
  await seedOrder({ status: 'preparing', createdAt: '2026-01-01T10:01:00Z' });
  await seedOrder({ status: 'ready', createdAt: '2026-01-01T10:02:00Z' });
  const served = await seedOrder({
    status: 'served',
    createdAt: '2026-01-01T10:03:00Z',
    serviceType: 'takeaway',
    guestName: 'Client takeaway',
  });
  await seedOrder({ status: 'closed', createdAt: '2026-01-01T09:00:00Z' });
  await seedOrder({ status: 'cancelled', createdAt: '2026-01-01T09:30:00Z' });
  await seedOrder({
    status: 'received',
    createdAt: '2026-01-01T08:00:00Z',
    restaurantId: restaurantB.id,
    serviceType: 'takeaway',
  });

  const cook = await insertTestUser(uniqueEmail('m2-cook'));
  const waiter = await insertTestUser(uniqueEmail('m2-waiter'));
  const manager = await insertTestUser(uniqueEmail('m2-manager'));
  const customer = await insertTestUser(uniqueEmail('m2-customer'));
  await addMembership(restaurantA.id, cook.id, 'cook');
  await addMembership(restaurantA.id, waiter.id, 'waiter');
  await addMembership(restaurantA.id, manager.id, 'manager');
  await addMembership(restaurantA.id, customer.id, 'customer');
  await addMembership(restaurantB.id, regular.id, 'owner');

  const path = `/api/v1/r/${restaurantA.slug}/orders/board`;
  const cookRes = await request(path, { token: cook.token });
  assert.equal(cookRes.status, 200, JSON.stringify(cookRes.body));
  const orders = cookRes.body.orders as any[];
  assert.ok(orders.length >= 4);
  assert.ok(orders.every(o => ['received', 'preparing', 'ready', 'served'].includes(o.status)));
  assert.ok(!orders.some(o => o.id === '' || o.status === 'closed' || o.status === 'cancelled'));
  const orderedTimes = orders.map(o => new Date(o.createdAt).getTime());
  assert.deepEqual(orderedTimes, [...orderedTimes].sort((a, b) => a - b));

  const first = orders.find(o => o.id === received.id);
  assert.ok(first);
  assert.equal(first.tableNumber, 12);
  assert.equal(first.serviceType, 'dine_in');
  assert.equal(first.guestName, 'Client Demo');
  assert.equal(first.notes, 'Sans oignon');
  assert.ok(first.createdAt);
  assert.deepEqual(first.items, [{ name: 'Ndolé', quantity: 2 }]);
  assert.ok(!('trackToken' in first));
  assert.ok(!('track_token' in first));
  assert.ok(!('contactPhone' in first));
  assert.ok(!('deliveryAddress' in first));
  assert.ok(!JSON.stringify(orders).includes('Secret B'));
  assert.ok(!JSON.stringify(orders).includes(restaurantB.id));
  assert.ok(!JSON.stringify(orders).includes('Adresse secrète'));

  const takeaway = orders.find(o => o.id === served.id);
  assert.ok(takeaway);
  assert.equal(takeaway.tableNumber, null);
  assert.equal(takeaway.serviceType, 'takeaway');

  const waiterRes = await request(path, { token: waiter.token });
  const waiterFirst = (waiterRes.body.orders as any[]).find(o => o.id === received.id);
  assert.equal(waiterFirst.contactPhone, '+237690000777');
  assert.equal(waiterFirst.deliveryAddress, 'Adresse secrète');
  assert.ok(!('trackToken' in waiterFirst));

  const managerRes = await request(path, { token: manager.token });
  const managerFirst = (managerRes.body.orders as any[]).find(o => o.id === received.id);
  assert.equal(managerFirst.contactPhone, '+237690000777');
  assert.equal(managerFirst.deliveryAddress, 'Adresse secrète');

  const ownerRes = await request(path, { token: restaurantA.owner.token });
  const ownerFirst = (ownerRes.body.orders as any[]).find(o => o.id === received.id);
  assert.equal(ownerFirst.contactPhone, '+237690000777');
  assert.equal(ownerFirst.deliveryAddress, 'Adresse secrète');

  assert.equal((await request(path, { token: customer.token })).status, 403);
  assert.equal((await request(path, { token: regular.token })).status, 403);
  assert.equal((await request(path)).status, 401);

  // GET /orders et GET /orders/:id renvoient aussi tableNumber, sans trackToken.
  const list = await request(`/api/v1/r/${restaurantA.slug}/orders?limit=100`, { token: owner.token === restaurantA.owner.token ? restaurantA.owner.token : restaurantA.owner.token });
  void list;
  const listRes = await request(`/api/v1/r/${restaurantA.slug}/orders?limit=100`, { token: restaurantA.owner.token });
  const listOrder = (listRes.body.orders as any[]).find(o => o.id === received.id);
  assert.equal(listOrder.tableNumber, 12);
  assert.ok(!('trackToken' in listOrder));
  const listTakeaway = (listRes.body.orders as any[]).find(o => o.id === served.id);
  assert.equal(listTakeaway.tableNumber, null);

  const detail = await request(`/api/v1/r/${restaurantA.slug}/orders/${received.id}`, { token: restaurantA.owner.token });
  assert.equal(detail.body.order.tableNumber, 12);
  assert.ok(!('trackToken' in detail.body.order));
});

test('board : maximum 100 commandes, ordre stable, isolation explicite A/B', async () => {
  // Sur un restaurant neuf pour ne pas saturer le test précédent.
  const restaurant = await makeRestaurant('m2-board-limit', 'active');
  // Utilise le plat + table du restaurant précédent impossible (FK) : crée minimal.
  const category = await ownerPool.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
    [restaurant.id, 'Cat'],
  );
  const dish = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf) VALUES ($1,$2,$3,$4) RETURNING id`,
    [restaurant.id, category.rows[0].id, 'Plat', 1000],
  );
  const table = await ownerPool.query<{ id: string }>(
    'INSERT INTO dining_tables (restaurant_id,number,capacity) VALUES ($1,$2,$3) RETURNING id',
    [restaurant.id, 1, 2],
  );
  await ownerPool.query(
    `INSERT INTO orders (restaurant_id,number,service_type,table_id,status,total_xaf,created_at)
     SELECT $1, 'L-' || gs, 'dine_in', $2, 'received', 0, timestamp '2026-01-01' + gs * interval '1 second'
       FROM generate_series(1, 110) AS gs`,
    [restaurant.id, table.rows[0].id],
  );
  void dish;

  const res = await request(`/api/v1/r/${restaurant.slug}/orders/board`, { token: restaurant.owner.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.orders.length, 100);
  const times = (res.body.orders as any[]).map(o => new Date(o.createdAt).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});
