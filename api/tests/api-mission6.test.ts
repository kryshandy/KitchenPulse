import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Pool } from 'pg';
import { seedDemo, printDemoSummary } from '../src/seed';
import { ownerPool, prepareTestDatabase } from './helpers';

// Connexion propriétaire test uniquement ; jamais le script sur kitchenpulse / production.
let pool: Pool;

test.before(async () => {
  await prepareTestDatabase();
  pool = ownerPool;
});

test.after(async () => {
  await pool.end();
});

async function counts() {
  const query = async (sql: string, params: unknown[] = []) => {
    const { rows } = await pool.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  };
  const restaurant = await pool.query<{ id: string }>("SELECT id FROM restaurants WHERE slug='demo-resto'");
  const restaurantId = restaurant.rows[0]?.id;
  if (!restaurantId) {
    return { restaurants: 0, users: 0, memberships: 0, categories: 0, dishes: 0, tables: 0, orders: 0, paid: 0 };
  }
  return {
    restaurants: await query("SELECT count(*)::text AS count FROM restaurants WHERE slug='demo-resto' AND deleted_at IS NULL"),
    users: await query("SELECT count(*)::text AS count FROM users WHERE email::text LIKE 'demo-%@kitchenpulse.test' AND deleted_at IS NULL"),
    memberships: await query('SELECT count(*)::text AS count FROM memberships WHERE restaurant_id=$1 AND deleted_at IS NULL', [restaurantId]),
    categories: await query('SELECT count(*)::text AS count FROM categories WHERE restaurant_id=$1 AND deleted_at IS NULL', [restaurantId]),
    dishes: await query('SELECT count(*)::text AS count FROM dishes WHERE restaurant_id=$1 AND deleted_at IS NULL', [restaurantId]),
    tables: await query('SELECT count(*)::text AS count FROM dining_tables WHERE restaurant_id=$1 AND deleted_at IS NULL', [restaurantId]),
    orders: await query('SELECT count(*)::text AS count FROM orders WHERE restaurant_id=$1 AND deleted_at IS NULL', [restaurantId]),
    paid: await query(
      `SELECT count(*)::text AS count FROM payments p JOIN orders o ON o.id=p.order_id
        WHERE p.restaurant_id=$1 AND p.status='succeeded' AND p.deleted_at IS NULL`,
      [restaurantId],
    ),
  };
}

test('seed:demo : création complète, données Cameroun, statuts, payée, QR, refus production', async () => {
  await seedDemo(pool);
  const first = await counts();

  assert.equal(first.restaurants, 1);
  assert.equal(first.users, 6); // admin + owner + manager + waiter + cook + customer
  assert.equal(first.memberships, 5); // tous sauf platform_admin
  assert.equal(first.categories, 4);
  assert.equal(first.dishes, 15);
  assert.equal(first.tables, 8);
  assert.ok(first.orders! >= 5);
  assert.equal(first.paid, 1);

  const restaurant = await pool.query<{ name: string; city: string; offers_dine_in: boolean; offers_takeaway: boolean; offers_delivery: boolean; status: string }>(
    "SELECT name,city,offers_dine_in,offers_takeaway,offers_delivery,status FROM restaurants WHERE slug='demo-resto'",
  );
  assert.equal(restaurant.rows[0].name, 'Chez Demo');
  assert.equal(restaurant.rows[0].city, 'Yaoundé');
  assert.equal(restaurant.rows[0].status, 'active');
  assert.deepEqual(
    { dineIn: restaurant.rows[0].offers_dine_in, takeaway: restaurant.rows[0].offers_takeaway, delivery: restaurant.rows[0].offers_delivery },
    { dineIn: true, takeaway: true, delivery: true },
  );

  const restaurantId = (await pool.query<{ id: string }>("SELECT id FROM restaurants WHERE slug='demo-resto'")).rows[0].id;
  const dishes = await pool.query<{ name: string; price_xaf: number; is_published: boolean; is_available: boolean }>(
    'SELECT name,price_xaf,is_published,is_available FROM dishes WHERE restaurant_id=$1',
    [restaurantId],
  );
  const names = dishes.rows.map(dish => dish.name);
  for (const name of ['Ndolé', 'Poulet DG', 'Okok', 'Eru', 'Poisson braisé', 'Koki', 'Taro sauce jaune', 'Jus de gingembre']) {
    assert.ok(names.includes(name), name);
  }
  assert.equal(dishes.rows.length, 15);
  assert.ok(dishes.rows.every(dish => dish.is_published && dish.is_available && dish.price_xaf > 0));
  assert.ok(dishes.rows.some(dish => dish.price_xaf === 3500));
  assert.ok(dishes.rows.some(dish => dish.price_xaf === 4500));

  const roles = await pool.query<{ email: string; role: string; platform_role: string }>(
    `SELECT u.email::text AS email, COALESCE(m.role::text,'platform') AS role, u.platform_role
       FROM users u LEFT JOIN memberships m ON m.user_id=u.id AND m.restaurant_id=$1
      WHERE u.email::text LIKE 'demo-%@kitchenpulse.test'`,
    [restaurantId],
  );
  const expectedRoles = ['owner', 'manager', 'waiter', 'cook', 'customer'];
  for (const role of expectedRoles) assert.ok(roles.rows.some(row => row.role === role), role);
  assert.ok(roles.rows.some(row => row.platform_role === 'platform_admin' && row.role === 'platform'));
  assert.ok(roles.rows.every(row => row.email.endsWith('@kitchenpulse.test')));

  const statuses = await pool.query<{ status: string }>('SELECT DISTINCT status::text AS status FROM orders WHERE restaurant_id=$1', [
    restaurantId,
  ]);
  assert.ok(statuses.rows.length >= 4);
  assert.ok(statuses.rows.some(row => row.status === 'closed'));
  assert.ok(statuses.rows.some(row => row.status === 'received'));

  const output: string[] = [];
  const originalLog = console.log;
  console.log = (...args: unknown[]) => output.push(args.map(String).join(' '));
  try {
    await printDemoSummary(pool);
  } finally {
    console.log = originalLog;
  }
  const rendered = output.join('\n');
  assert.ok(rendered.includes('demo-owner@kitchenpulse.test'));
  assert.ok(rendered.includes('DemoPass2026!'));
  assert.equal((rendered.match(/Table \d+ : \/r\/demo-resto\?t=[0-9a-f]{32}/g) ?? []).length, 8);
  assert.ok(!rendered.includes('/r/demo-resto?t=undefined'));

  const { config } = await import('../src/config.js');
  const originalNodeEnv = config.NODE_ENV;
  config.NODE_ENV = 'production';
  try {
    await assert.rejects(seedDemo(pool), /production/);
  } finally {
    config.NODE_ENV = originalNodeEnv;
  }
});

test('seed:demo : idempotence, re-run sans doublon ; reset-demo n’efface que demo-resto + demo-* ; aucun reset implicite', async () => {
  await seedDemo(pool);
  const afterFirstResetIndependentRun = await counts();
  await seedDemo(pool);
  const afterSecond = await counts();
  assert.deepEqual(afterSecond, afterFirstResetIndependentRun);

  // Tiers à ne jamais toucher.
  const outsider = await pool.query<{ id: string }>(
    `INSERT INTO users (email,password_hash,first_name,last_name)
     VALUES ('not-demo@kitchenpulse.test',$1,'Other','Person') RETURNING id`,
    [hashSyncForFixture()],
  );
  const otherRestaurant = await pool.query<{ id: string }>(
    `INSERT INTO restaurants (slug,name,status) VALUES ('other-resto','Other','active') RETURNING id`,
  );
  await pool.query('INSERT INTO memberships (restaurant_id,user_id,role) VALUES ($1,$2,$3)', [
    otherRestaurant.rows[0].id,
    outsider.rows[0].id,
    'owner',
  ]);
  const otherCategory = await pool.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
    [otherRestaurant.rows[0].id, 'Other cat'],
  );
  await pool.query(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf,is_published,is_available)
     VALUES ($1,$2,'Other dish',1000,true,true)`,
    [otherRestaurant.rows[0].id, otherCategory.rows[0].id],
  );
  const matchingDemoExtra = await pool.query<{ id: string }>(
    `INSERT INTO users (email,password_hash,first_name,last_name)
     VALUES ('demo-extra@kitchenpulse.test',$1,'Extra','Demo') RETURNING id`,
    [hashSyncForFixture()],
  );

  // Un re-run sans reset ne supprime rien d'autre.
  await seedDemo(pool);
  assert.ok(await pool.query("SELECT id FROM restaurants WHERE slug='other-resto'").then(r => r.rows[0]));
  assert.ok(await pool.query("SELECT id FROM users WHERE email='not-demo@kitchenpulse.test'").then(r => r.rows[0]));
  assert.ok(await pool.query("SELECT id FROM users WHERE email='demo-extra@kitchenpulse.test'").then(r => r.rows[0]));
  void matchingDemoExtra;

  await seedDemo(pool, { resetDemo: true });
  const afterReset = await counts();
  assert.deepEqual(afterReset, afterSecond); // les matching `demo-*` extra ont été retirés ; les stats du restaurant recréées identiques

  assert.ok(await pool.query("SELECT id FROM restaurants WHERE slug='other-resto'").then(r => r.rows[0]));
  assert.ok(await pool.query("SELECT id FROM restaurants WHERE slug='other-resto'").then(async r => r.rows[0]));
  assert.ok(await pool.query("SELECT id FROM users WHERE email='not-demo@kitchenpulse.test'").then(r => r.rows[0]));
  assert.ok(await pool.query("SELECT id FROM users WHERE email='not-demo@kitchenpulse.test'").then(r => r.rows[0]));
  assert.ok(!(await pool.query("SELECT id FROM users WHERE email='demo-extra@kitchenpulse.test'").then(r => r.rows[0])));

  const otherData = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id
      WHERE r.slug='other-resto' AND d.name='Other dish'`,
  );
  assert.equal(Number(otherData.rows[0].count), 1);
  const otherMembership = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM memberships m JOIN restaurants r ON r.id=m.restaurant_id
      WHERE r.slug='other-resto'`,
  );
  assert.equal(Number(otherMembership.rows[0].count), 1);
});

function hashSyncForFixture(): string {
  // Password inutilisé ; fixture hors seed.
  return '$2a$04$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
}
