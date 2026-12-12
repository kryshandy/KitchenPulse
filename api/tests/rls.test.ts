import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDatabaseRoleSafety, pool as appPool } from '../src/db';
import { ownerPool, prepareTestDatabase } from './helpers';

// T9 — RLS PostgreSQL. Requêtes brutes sous kp_app ; fixtures et vérifications sous propriétaire.

export const RLS_TABLES = [
  'dining_tables',
  'categories',
  'dishes',
  'orders',
  'order_items',
  'payments',
  'order_status_history',
  'order_counters',
  'sync_outbox',
] as const;

export type RlsTable = (typeof RLS_TABLES)[number];

const RLS_EXCEPTIONS = [
  'users',
  'sessions',
  'restaurants',
  'memberships',
  'invitations',
  'password_resets',
] as const;

interface RestaurantReferences {
  categoryId: string;
  dishId: string;
  orderId: string;
}

let restaurantA = '';
let restaurantB = '';
let referencesB: RestaurantReferences;

function pgCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isRlsViolation(err: unknown): boolean {
  return pgCode(err) === '42501' && errorMessage(err).includes('row-level security policy');
}

function isPermissionDenied(err: unknown): boolean {
  return pgCode(err) === '42501';
}

async function queryAsTenant(
  restaurantId: string | null,
  sql: string,
  params: readonly unknown[] = [],
): Promise<{ rows: any[]; rowCount: number | null }> {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    if (restaurantId !== null) {
      await client.query("SELECT set_config('app.restaurant_id', $1, true)", [restaurantId]);
    }
    const result = await client.query(sql, [...params]);
    await client.query('COMMIT');
    return { rows: result.rows, rowCount: result.rowCount };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function ownerCountWhereRestaurant(table: RlsTable, restaurantId: string): Promise<number> {
  const { rows } = await ownerPool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table} WHERE restaurant_id = $1`,
    [restaurantId],
  );
  return Number(rows[0].count);
}

async function insertRestaurant(slug: string, name: string): Promise<string> {
  const { rows } = await ownerPool.query<{ id: string }>(
    'INSERT INTO restaurants (slug, name) VALUES ($1, $2) RETURNING id',
    [slug, name],
  );
  return rows[0].id;
}

async function seedRestaurant(restaurantId: string, label: string): Promise<RestaurantReferences> {
  await ownerPool.query(
    'INSERT INTO dining_tables (restaurant_id, number, capacity) VALUES ($1, $2, $3)',
    [restaurantId, 1, 2],
  );

  const category = await ownerPool.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id, name) VALUES ($1, $2) RETURNING id',
    [restaurantId, `Catégorie ${label}`],
  );
  const categoryId = category.rows[0].id;

  const dish = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id, category_id, name, price_xaf)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [restaurantId, categoryId, `Plat ${label}`, 3500],
  );
  const dishId = dish.rows[0].id;

  const order = await ownerPool.query<{ id: string }>(
    `INSERT INTO orders (restaurant_id, number, service_type, total_xaf)
     VALUES ($1, $2, 'takeaway', 0) RETURNING id`,
    [restaurantId, `KP-RLS-${label}`],
  );
  const orderId = order.rows[0].id;

  await ownerPool.query(
    `INSERT INTO order_items (restaurant_id, order_id, dish_id, quantity, unit_price_xaf)
     VALUES ($1, $2, $3, $4, $5)`,
    [restaurantId, orderId, dishId, 1, 0],
  );
  await ownerPool.query(
    `INSERT INTO payments (restaurant_id, order_id, method, amount_xaf, status, idempotency_key)
     VALUES ($1, $2, 'cash', 1, 'pending', $3)`,
    [restaurantId, orderId, `kp-rls-${label}`],
  );
  await ownerPool.query(
    `INSERT INTO order_status_history (restaurant_id, order_id, from_status, to_status)
     VALUES ($1, $2, NULL, 'received')`,
    [restaurantId, orderId],
  );
  await ownerPool.query('INSERT INTO order_counters (restaurant_id, last_number) VALUES ($1, $2)', [
    restaurantId,
    1,
  ]);
  await ownerPool.query(
    `INSERT INTO sync_outbox (restaurant_id, entity, entity_id, operation, payload)
     VALUES ($1, 'order', $2, 'insert', '{}'::jsonb)`,
    [restaurantId, orderId],
  );

  return { categoryId, dishId, orderId };
}

async function insertBProbe(table: RlsTable): Promise<void> {
  switch (table) {
    case 'dining_tables':
      await queryAsTenant(
        restaurantA,
        'INSERT INTO dining_tables (restaurant_id, number, capacity) VALUES ($1, $2, $3)',
        [restaurantB, 9001, 1],
      );
      return;
    case 'categories':
      await queryAsTenant(restaurantA, 'INSERT INTO categories (restaurant_id, name) VALUES ($1, $2)', [
        restaurantB,
        'KP RLS probe',
      ]);
      return;
    case 'dishes':
      await queryAsTenant(
        restaurantA,
        `INSERT INTO dishes (restaurant_id, category_id, name, price_xaf)
         VALUES ($1, $2, $3, $4)`,
        [restaurantB, referencesB.categoryId, 'KP RLS probe', 0],
      );
      return;
    case 'orders':
      await queryAsTenant(
        restaurantA,
        `INSERT INTO orders (restaurant_id, number, service_type, total_xaf)
         VALUES ($1, $2, 'takeaway', 0)`,
        [restaurantB, 'KP-RLS-PROBE'],
      );
      return;
    case 'order_items':
      await queryAsTenant(
        restaurantA,
        `INSERT INTO order_items (restaurant_id, order_id, dish_id, quantity, unit_price_xaf)
         VALUES ($1, $2, $3, $4, $5)`,
        [restaurantB, referencesB.orderId, referencesB.dishId, 1, 0],
      );
      return;
    case 'payments':
      await queryAsTenant(
        restaurantA,
        `INSERT INTO payments (restaurant_id, order_id, method, amount_xaf, status, idempotency_key)
         VALUES ($1, $2, 'cash', 1, 'pending', $3)`,
        [restaurantB, referencesB.orderId, 'kp-rls-probe'],
      );
      return;
    case 'order_status_history':
      await queryAsTenant(
        restaurantA,
        `INSERT INTO order_status_history (restaurant_id, order_id, from_status, to_status)
         VALUES ($1, $2, NULL, 'received')`,
        [restaurantB, referencesB.orderId],
      );
      return;
    case 'order_counters':
      await queryAsTenant(restaurantA, 'INSERT INTO order_counters (restaurant_id, last_number) VALUES ($1, $2)', [
        restaurantB,
        0,
      ]);
      return;
    case 'sync_outbox':
      await queryAsTenant(
        restaurantA,
        `INSERT INTO sync_outbox (restaurant_id, entity, entity_id, operation, payload)
         VALUES ($1, 'order', $2, 'insert', '{}'::jsonb)`,
        [restaurantB, referencesB.orderId],
      );
      return;
  }
}

test.before(async () => {
  await prepareTestDatabase();
  restaurantA = await insertRestaurant('kp-rls-a', 'KP RLS A');
  restaurantB = await insertRestaurant('kp-rls-b', 'KP RLS B');
  await seedRestaurant(restaurantA, 'A');
  referencesB = await seedRestaurant(restaurantB, 'B');
});

test.after(async () => {
  await appPool.end();
  await ownerPool.end();
});

// ---------------------------------------------------------------------------
// Rôle kp_app
// ---------------------------------------------------------------------------

test('kp_app : rôle limité, ni superutilisateur ni BYPASSRLS, ni CREATE/ALTER, ni schema_migrations', async () => {
  const { rows } = await appPool.query<{
    current_user: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
  }>(
    `SELECT current_user AS current_user, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
       FROM pg_roles WHERE rolname = current_user`,
  );
  const role = rows[0];
  assert.equal(role.current_user, 'kp_app');
  assert.equal(role.rolsuper, false);
  assert.equal(role.rolbypassrls, false);
  assert.equal(role.rolcreatedb, false);
  assert.equal(role.rolcreaterole, false);

  await assert.rejects(appPool.query('CREATE TABLE kp_app_rls_probe (id integer)'), isPermissionDenied);
  await assert.rejects(appPool.query('ALTER TABLE orders ADD COLUMN kp_app_rls_probe boolean'), isPermissionDenied);
  await assert.rejects(appPool.query('SELECT count(*) FROM schema_migrations'), isPermissionDenied);
});

test('kp_app : sans contexte, SELECT count(*) FROM orders renvoie 0 alors que des lignes existent', async () => {
  const owner = await ownerPool.query<{ count: string }>('SELECT count(*)::text AS count FROM orders');
  assert.ok(Number(owner.rows[0].count) > 0, 'des lignes doivent exister sous le propriétaire');

  const { rows } = await queryAsTenant(null, 'SELECT count(*)::text AS count FROM orders');
  assert.equal(Number(rows[0].count), 0);
});

test('app.restaurant_id : le réglage local ne survit pas à la transaction', async () => {
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.restaurant_id', $1, true)", [restaurantA]);
    const inside = await client.query<{ value: string }>("SELECT current_setting('app.restaurant_id', true) AS value");
    assert.equal(inside.rows[0].value, restaurantA);
    await client.query('COMMIT');

    const afterCommit = await client.query<{ value: string }>(
      "SELECT current_setting('app.restaurant_id', true) AS value",
    );
    assert.equal(afterCommit.rows[0].value, '');

    await client.query('BEGIN');
    await client.query("SELECT set_config('app.restaurant_id', $1, true)", [restaurantA]);
    await client.query('ROLLBACK');
    const afterRollback = await client.query<{ value: string }>(
      "SELECT current_setting('app.restaurant_id', true) AS value",
    );
    assert.equal(afterRollback.rows[0].value, '');
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
});

// ---------------------------------------------------------------------------
// Pour chaque table propre à un restaurant
// ---------------------------------------------------------------------------

for (const table of RLS_TABLES) {
  test(`RLS table ${table}`, async () => {
    // Sans contexte, aucune ligne n'est visible.
    const noContext = await queryAsTenant(null, `SELECT count(*)::text AS count FROM ${table}`);
    assert.equal(Number(noContext.rows[0].count), 0, `${table}: sans contexte, aucune ligne`);

    // Sous le contexte de A, les lignes de B renvoient 0 ; les lignes de A restent lisibles.
    const bRows = await queryAsTenant(
      restaurantA,
      `SELECT count(*)::text AS count FROM ${table} WHERE restaurant_id = $1`,
      [restaurantB],
    );
    assert.equal(Number(bRows.rows[0].count), 0, `${table}: lignes de B invisibles sous A`);
    assert.ok((await ownerCountWhereRestaurant(table, restaurantB)) > 0, `${table}: ligne B présente`);

    const aRows = await queryAsTenant(
      restaurantA,
      `SELECT count(*)::text AS count FROM ${table} WHERE restaurant_id = $1`,
      [restaurantA],
    );
    assert.equal(Number(aRows.rows[0].count), 1, `${table}: ligne A visible sous A`);

    // INSERT avec restaurant_id de B sous contexte A : violation de politique WITH CHECK.
    await assert.rejects(insertBProbe(table), isRlsViolation, `${table}: INSERT B sous A refusé`);

    // UPDATE : une ligne A ne peut pas changer de restaurant_id vers B (WITH CHECK).
    await assert.rejects(
      queryAsTenant(
        restaurantA,
        `UPDATE ${table} SET restaurant_id = $1 WHERE restaurant_id = $2`,
        [restaurantB, restaurantA],
      ),
      isRlsViolation,
      `${table}: UPDATE A→B refusé`,
    );

    // UPDATE et DELETE ciblant B sous contexte A : aucune ligne B n'est atteinte ; B reste intact.
    const updateB = await queryAsTenant(
      restaurantA,
      `UPDATE ${table} SET restaurant_id = restaurant_id WHERE restaurant_id = $1`,
      [restaurantB],
    );
    assert.equal(updateB.rowCount, 0, `${table}: UPDATE B sous A sans effet`);
    const deleteB = await queryAsTenant(restaurantA, `DELETE FROM ${table} WHERE restaurant_id = $1`, [
      restaurantB,
    ]);
    assert.equal(deleteB.rowCount, 0, `${table}: DELETE B sous A sans effet`);
    assert.ok((await ownerCountWhereRestaurant(table, restaurantB)) > 0, `${table}: B intact`);
  });
}

// ---------------------------------------------------------------------------
// Tables d'exception et inventaire
// ---------------------------------------------------------------------------

test('politiques RLS : FOR ALL TO kp_app, USING/WITH CHECK restaurant_id = app.restaurant_id', async () => {
  const { rows } = await ownerPool.query<{
    tablename: string;
    policyname: string;
    roles: string[];
    cmd: string;
    qual: string | null;
    with_check: string | null;
  }>(
    `SELECT tablename, policyname, roles::text[] AS roles, cmd, qual, with_check
       FROM pg_policies
      WHERE schemaname = 'public'
      ORDER BY tablename, policyname`,
  );

  for (const table of RLS_TABLES) {
    const policies = rows.filter(row => row.tablename === table);
    assert.equal(policies.length, 1, `${table}: une politique`);
    const policy = policies[0];
    assert.equal(policy.policyname, 'kp_app_tenant_isolation');
    assert.equal(policy.cmd, 'ALL');
    assert.ok(policy.roles.includes('kp_app'), `${table}: politique pour kp_app`);
    assert.ok(!policy.roles.includes('public'), `${table}: pas PUBLIC`);
    for (const expression of [policy.qual, policy.with_check]) {
      assert.ok(expression, `${table}: expression présente`);
      assert.match(expression, /restaurant_id/);
      assert.match(expression, /app\.restaurant_id/);
      assert.match(expression, /nullif/i);
      assert.match(expression, /::uuid/);
    }
  }
});

test('RLS activée sans FORCE ; le propriétaire conserve son contournement pour migrations et synchronisation', async () => {
  const { rows } = await ownerPool.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
    `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND relname = ANY($1)
      ORDER BY relname`,
    [[...RLS_TABLES]],
  );
  assert.equal(rows.length, RLS_TABLES.length);
  for (const row of rows) {
    assert.equal(row.relrowsecurity, true, `${row.relname}: ENABLE ROW LEVEL SECURITY`);
    assert.equal(row.relforcerowsecurity, false, `${row.relname}: sans FORCE`);
  }
});

test('tables d’exception : exactement users, sessions, restaurants, memberships, invitations, password_resets', async () => {
  const { rows } = await ownerPool.query<{ table_name: string; rls_enabled: boolean; has_restaurant_id: boolean }>(
    `SELECT c.relname AS table_name,
            c.relrowsecurity AS rls_enabled,
            EXISTS (
              SELECT 1 FROM pg_attribute a
               WHERE a.attrelid = c.oid AND a.attname = 'restaurant_id' AND NOT a.attisdropped
            ) AS has_restaurant_id
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname`,
  );

  const protectedWithRestaurantId = rows
    .filter(row => row.has_restaurant_id && row.rls_enabled)
    .map(row => row.table_name)
    .sort();
  const unprotectedWithRestaurantId = rows
    .filter(row => row.has_restaurant_id && !row.rls_enabled)
    .map(row => row.table_name)
    .sort();

  assert.deepEqual(protectedWithRestaurantId, [...RLS_TABLES].sort());
  assert.deepEqual(unprotectedWithRestaurantId, ['invitations', 'memberships'].sort());

  const rlsTableSet = new Set<string>(RLS_TABLES);
  const exceptionSet = new Set<string>(RLS_EXCEPTIONS);
  assert.deepEqual([...exceptionSet].sort(), [...RLS_EXCEPTIONS].sort());
  assert.equal(RLS_EXCEPTIONS.length, 6);
  for (const name of RLS_EXCEPTIONS) {
    assert.ok(!rlsTableSet.has(name), `${name}: exception non protégée`);
    const table = rows.find(row => row.table_name === name);
    assert.ok(table, `${name}: table présente`);
    assert.equal(table.rls_enabled, false, `${name}: RLS non activée`);
  }
});

// ---------------------------------------------------------------------------
// Garde de démarrage
// ---------------------------------------------------------------------------

function fakeRoleDb(role: { current_user?: string; rolsuper?: boolean; rolbypassrls?: boolean }) {
  return {
    query: async () => ({
      rows: [
        {
          current_user: role.current_user ?? 'kp_app',
          rolsuper: role.rolsuper ?? false,
          rolbypassrls: role.rolbypassrls ?? false,
        },
      ],
      rowCount: 1,
      command: 'SELECT',
      oid: 0,
      fields: [],
    }),
  } as unknown as typeof appPool;
}

test('garde de démarrage : rôle limité accepté', async () => {
  const warnings: string[] = [];
  await checkDatabaseRoleSafety(fakeRoleDb({ current_user: 'kp_app' }), 'production', message =>
    warnings.push(message),
  );
  assert.deepEqual(warnings, []);
});

test('garde de démarrage : propriétaire superutilisateur refusé en production', async () => {
  await assert.rejects(
    checkDatabaseRoleSafety(fakeRoleDb({ current_user: 'kp', rolsuper: true }), 'production', () => undefined),
    /superuser=true|SUPERUSER|superutilisateur/i,
  );
});

test('garde de démarrage : BYPASSRLS refusé en production', async () => {
  await assert.rejects(
    checkDatabaseRoleSafety(fakeRoleDb({ current_user: 'kp', rolbypassrls: true }), 'production', () => undefined),
    /bypassrls=true|BYPASSRLS/i,
  );
});

test('garde de démarrage : avertissement en développement, pas de refus', async () => {
  const warnings: string[] = [];
  await checkDatabaseRoleSafety(
    fakeRoleDb({ current_user: 'kp', rolsuper: true, rolbypassrls: true }),
    'development',
    message => warnings.push(message),
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /AVERTISSEMENT SÉCURITÉ/);
  assert.match(warnings[0], /superuser=true/);
  assert.match(warnings[0], /bypassrls=true/);
});

// Vérification réelle sous kp_app : la garde accepte le rôle de test.
test('garde de démarrage : base de test sous kp_app acceptée', async () => {
  const warnings: string[] = [];
  await checkDatabaseRoleSafety(appPool, 'production', message => warnings.push(message));
  assert.deepEqual(warnings, []);
});
