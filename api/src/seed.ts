import { hash } from 'bcryptjs';
import { Pool, type PoolClient } from 'pg';
import { config } from './config';

export const DEMO_RESTAURANT_SLUG = 'demo-resto';
export const DEMO_PASSWORD = 'DemoPass2026!';
export const DEMO_EMAIL_DOMAIN = 'kitchenpulse.test';
export const DEMO_EMAIL_PATTERN = `demo-%@${DEMO_EMAIL_DOMAIN}`;
export const DEMO_RESET_FLAG = '--reset-demo';

const BCRYPT_COST = 12;

export const DEMO_ACCOUNTS = [
  { key: 'admin', role: null, platformRole: 'platform_admin', firstName: 'Demo', lastName: 'Admin' },
  { key: 'owner', role: 'owner', platformRole: 'user', firstName: 'Demo', lastName: 'Owner' },
  { key: 'manager', role: 'manager', platformRole: 'user', firstName: 'Demo', lastName: 'Manager' },
  { key: 'waiter', role: 'waiter', platformRole: 'user', firstName: 'Demo', lastName: 'Waiter' },
  { key: 'cook', role: 'cook', platformRole: 'user', firstName: 'Demo', lastName: 'Cook' },
  { key: 'customer', role: 'customer', platformRole: 'user', firstName: 'Demo', lastName: 'Customer' },
] as const;

export const DEMO_CATEGORIES = ['Entrées', 'Plats', 'Accompagnements', 'Boissons'] as const;

interface DemoDish {
  category: (typeof DEMO_CATEGORIES)[number];
  name: string;
  priceXaf: number;
  description: string;
}

export const DEMO_DISHES: readonly DemoDish[] = [
  { category: 'Plats', name: 'Ndolé', priceXaf: 3500, description: 'Ndolé sauce arachide, viande et poisson.' },
  { category: 'Plats', name: 'Poulet DG', priceXaf: 4500, description: 'Poulet rôti, plantains, légumes et sauce tomate.' },
  { category: 'Plats', name: 'Okok', priceXaf: 3000, description: 'Feuilles okok, sauce arachide et viande.' },
  { category: 'Plats', name: 'Eru', priceXaf: 4000, description: 'Feuilles eru, waterleaf, viande et poisson.' },
  { category: 'Plats', name: 'Poisson braisé', priceXaf: 3500, description: 'Poisson braisé aux légumes.' },
  { category: 'Plats', name: 'Koki', priceXaf: 2500, description: 'Koki aux haricots et huile de palme.' },
  { category: 'Accompagnements', name: 'Taro sauce jaune', priceXaf: 3000, description: 'Taro en sauce jaune.' },
  { category: 'Boissons', name: 'Jus de gingembre', priceXaf: 1500, description: 'Jus de gingembre frais.' },
  { category: 'Plats', name: 'Sanga', priceXaf: 3500, description: 'Sanga aux légumes et viande.' },
  { category: 'Plats', name: 'Kondre', priceXaf: 3500, description: 'Kondre aux tomates, poivrons et viande.' },
  { category: 'Plats', name: 'Maafe', priceXaf: 4500, description: 'Maafe sauce arachide et viande.' },
  { category: 'Plats', name: 'Brochettes', priceXaf: 3000, description: 'Brochettes de viande grillées.' },
  { category: 'Accompagnements', name: 'Béignets', priceXaf: 1500, description: 'Béignets camerounais.' },
  { category: 'Boissons', name: 'Jus de bissap', priceXaf: 1000, description: 'Jus de bissap.' },
  { category: 'Entrées', name: 'Salade arachide', priceXaf: 2000, description: 'Salade fraîche à l’arachide.' },
];

function demoEmail(key: string): string {
  return `demo-${key}@${DEMO_EMAIL_DOMAIN}`;
}

async function resetDemo(client: PoolClient): Promise<void> {
  const { rows } = await client.query<{ id: string }>('SELECT id FROM restaurants WHERE slug=$1', [DEMO_RESTAURANT_SLUG]);
  const restaurantId = rows[0]?.id;

  if (restaurantId) {
    await client.query('DELETE FROM payments WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM order_status_history WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM order_items WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM orders WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM sync_outbox WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM order_counters WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM dishes WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM categories WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM dining_tables WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM invitations WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM memberships WHERE restaurant_id=$1', [restaurantId]);
    await client.query('DELETE FROM restaurants WHERE id=$1', [restaurantId]);
  }

  // Seules les lignes matching `demo-*@kitchenpulse.test` + restaurant `demo-resto` sont retirées.
  await client.query(`DELETE FROM users WHERE email::text LIKE $1`, [DEMO_EMAIL_PATTERN]);
}

async function upsertUser(
  client: PoolClient,
  input: { email: string; passwordHash: string; firstName: string; lastName: string; platformRole?: string },
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO users (email,password_hash,first_name,last_name,platform_role,is_active,deleted_at)
     VALUES ($1,$2,$3,$4,$5,true,NULL)
     ON CONFLICT (email) DO UPDATE SET
       password_hash=EXCLUDED.password_hash,
       first_name=EXCLUDED.first_name,
       last_name=EXCLUDED.last_name,
       platform_role=EXCLUDED.platform_role,
       is_active=true,
       deleted_at=NULL
     RETURNING id`,
    [input.email, input.passwordHash, input.firstName, input.lastName, input.platformRole ?? 'user'],
  );
  return rows[0].id;
}

async function upsertCategory(client: PoolClient, restaurantId: string, name: string, sortOrder: number): Promise<string> {
  const existing = await client.query<{ id: string }>(
    'SELECT id FROM categories WHERE restaurant_id=$1 AND name=$2 ORDER BY created_at LIMIT 1',
    [restaurantId, name],
  );
  if (existing.rows[0]) {
    await client.query('UPDATE categories SET sort_order=$3,deleted_at=NULL WHERE id=$1 AND restaurant_id=$2', [
      existing.rows[0].id,
      restaurantId,
      sortOrder,
    ]);
    return existing.rows[0].id;
  }
  const inserted = await client.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id,name,sort_order) VALUES ($1,$2,$3) RETURNING id',
    [restaurantId, name, sortOrder],
  );
  return inserted.rows[0].id;
}

async function upsertDish(client: PoolClient, restaurantId: string, categoryId: string, dish: DemoDish): Promise<string> {
  const existing = await client.query<{ id: string }>(
    'SELECT id FROM dishes WHERE restaurant_id=$1 AND name=$2 ORDER BY created_at LIMIT 1',
    [restaurantId, dish.name],
  );
  if (existing.rows[0]) {
    await client.query(
      `UPDATE dishes
          SET category_id=$3,description=$4,price_xaf=$5,is_published=true,is_available=true,deleted_at=NULL
        WHERE id=$1 AND restaurant_id=$2`,
      [existing.rows[0].id, restaurantId, categoryId, dish.description, dish.priceXaf],
    );
    return existing.rows[0].id;
  }
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,description,price_xaf,is_published,is_available)
     VALUES ($1,$2,$3,$4,$5,true,true) RETURNING id`,
    [restaurantId, categoryId, dish.name, dish.description, dish.priceXaf],
  );
  return inserted.rows[0].id;
}

async function upsertTable(client: PoolClient, restaurantId: string, number: number, capacity: number): Promise<void> {
  await client.query(
    `INSERT INTO dining_tables (restaurant_id,number,capacity,is_active,deleted_at)
     VALUES ($1,$2,$3,true,NULL)
     ON CONFLICT (restaurant_id,number) DO UPDATE SET capacity=EXCLUDED.capacity,is_active=true,deleted_at=NULL`,
    [restaurantId, number, capacity],
  );
}

interface OrderSeed {
  marker: string;
  status: 'received' | 'preparing' | 'ready' | 'served' | 'closed' | 'cancelled';
  serviceType: 'dine_in' | 'takeaway' | 'delivery';
  dishId: string;
  tableId: string | null;
  paid?: boolean;
}

async function upsertOrder(
  client: PoolClient,
  restaurantId: string,
  actorUserId: string,
  dishPriceXaf: number,
  seed: OrderSeed,
): Promise<void> {
  const existing = await client.query<{ id: string; number: string }>(
    `SELECT id,number FROM orders WHERE restaurant_id=$1 AND notes=$2 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`,
    [restaurantId, seed.marker],
  );

  let orderId: string;
  if (existing.rows[0]) {
    orderId = existing.rows[0].id;
    await client.query(
      `UPDATE orders SET status=$3::order_status,service_type=$4::service_type,total_xaf=$5 WHERE restaurant_id=$1 AND id=$2`,
      [restaurantId, orderId, seed.status, seed.serviceType, dishPriceXaf],
    );
  } else {
    const numbered = await client.query<{ number: string }>('SELECT next_order_number($1) AS number', [restaurantId]);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO orders
         (restaurant_id,number,service_type,table_id,guest_name,contact_phone,notes,status,total_xaf)
       VALUES ($1,$2,$3::service_type,$4,$5,$6,$7,$8::order_status,$9)
       RETURNING id`,
      [
        restaurantId,
        numbered.rows[0].number,
        seed.serviceType,
        seed.serviceType === 'dine_in' ? seed.tableId : null,
        'Client Demo',
        '+237690000001',
        seed.marker,
        seed.status,
        dishPriceXaf,
      ],
    );
    orderId = inserted.rows[0].id;
    await client.query(
      `INSERT INTO order_items (restaurant_id,order_id,dish_id,quantity,unit_price_xaf)
       VALUES ($1,$2,$3,1,$4)`,
      [restaurantId, orderId, seed.dishId, dishPriceXaf],
    );
    await client.query(
      `INSERT INTO order_status_history (restaurant_id,order_id,from_status,to_status,actor_user_id)
       VALUES ($1,$2,NULL,$3::order_status,$4)`,
      [restaurantId, orderId, seed.status, actorUserId],
    );
    await client.query(
      `INSERT INTO sync_outbox (restaurant_id,entity,entity_id,operation,payload)
       VALUES ($1,'order',$2,'insert','{}'::jsonb)`,
      [restaurantId, orderId],
    );
  }

  // Corrige les relations optionnelles pour un re-run.
  await client.query('UPDATE orders SET table_id=$3 WHERE restaurant_id=$1 AND id=$2', [
    restaurantId,
    orderId,
    seed.serviceType === 'dine_in' ? seed.tableId : null,
  ]);

  if (seed.paid) {
    const paymentKey = `demo-seed-paid-${seed.marker}`;
    await client.query(
      `INSERT INTO payments (restaurant_id,order_id,method,amount_xaf,status,idempotency_key,paid_at)
       VALUES ($1,$2,'cash',$3,'succeeded',$4,now())
       ON CONFLICT (restaurant_id,idempotency_key) DO UPDATE SET status='succeeded',amount_xaf=EXCLUDED.amount_xaf,paid_at=COALESCE(payments.paid_at,now())`,
      [restaurantId, orderId, dishPriceXaf, paymentKey],
    );
  }
}

export async function seedDemo(pool: Pool, options: { resetDemo?: boolean } = {}): Promise<void> {
  if (config.NODE_ENV === 'production') throw new Error('Refus de seed demo en production.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (options.resetDemo) await resetDemo(client);

    const passwordHash = await hash(DEMO_PASSWORD, BCRYPT_COST);
    const accounts = new Map<string, string>();
    for (const account of DEMO_ACCOUNTS) {
      const id = await upsertUser(client, {
        email: demoEmail(account.key),
        passwordHash,
        firstName: account.firstName,
        lastName: account.lastName,
        platformRole: account.platformRole,
      });
      accounts.set(account.key, id);
    }

    const restaurant = await client.query<{ id: string }>(
      `INSERT INTO restaurants
         (slug,name,city,status,offers_dine_in,offers_takeaway,offers_delivery,deleted_at)
       VALUES ($1,'Chez Demo','Yaoundé','active',true,true,true,NULL)
       ON CONFLICT (slug) DO UPDATE SET
         name='Chez Demo',city='Yaoundé',status='active',
         offers_dine_in=true,offers_takeaway=true,offers_delivery=true,deleted_at=NULL
       RETURNING id`,
      [DEMO_RESTAURANT_SLUG],
    );
    const restaurantId = restaurant.rows[0].id;

    for (const [key, userId] of accounts) {
      const account = DEMO_ACCOUNTS.find(item => item.key === key)!;
      if (!account.role) continue;
      await client.query(
        `INSERT INTO memberships (restaurant_id,user_id,role,is_active,deleted_at)
         VALUES ($1,$2,$3,true,NULL)
         ON CONFLICT (restaurant_id,user_id) DO UPDATE SET role=EXCLUDED.role,is_active=true,deleted_at=NULL`,
        [restaurantId, userId, account.role],
      );
    }

    const categoryIds = new Map<string, string>();
    for (let i = 0; i < DEMO_CATEGORIES.length; i++) {
      const name = DEMO_CATEGORIES[i];
      categoryIds.set(name, await upsertCategory(client, restaurantId, name, i + 1));
    }

    const dishIds = new Map<string, string>();
    for (const dish of DEMO_DISHES) {
      const id = await upsertDish(client, restaurantId, categoryIds.get(dish.category)!, dish);
      dishIds.set(dish.name, id);
    }

    for (let number = 1; number <= 8; number++) {
      await upsertTable(client, restaurantId, number, number % 4 === 0 ? 6 : 4);
    }
    const table = await client.query<{ id: string }>(
      'SELECT id FROM dining_tables WHERE restaurant_id=$1 AND number=1 AND deleted_at IS NULL',
      [restaurantId],
    );
    const tableId = table.rows[0]?.id ?? null;

    const dishId = dishIds.get('Ndolé')!;
    const dishPriceXaf = DEMO_DISHES.find(dish => dish.name === 'Ndolé')!.priceXaf;
    const actorUserId = accounts.get('owner')!;
    const orderSeeds: OrderSeed[] = [
      { marker: 'demo-seed-received', status: 'received', serviceType: 'dine_in', dishId, tableId },
      { marker: 'demo-seed-preparing', status: 'preparing', serviceType: 'takeaway', dishId, tableId: null },
      { marker: 'demo-seed-ready', status: 'ready', serviceType: 'dine_in', dishId, tableId },
      { marker: 'demo-seed-served', status: 'served', serviceType: 'delivery', dishId, tableId: null },
      { marker: 'demo-seed-paid', status: 'closed', serviceType: 'dine_in', dishId, tableId, paid: true },
      { marker: 'demo-seed-cancelled', status: 'cancelled', serviceType: 'takeaway', dishId, tableId: null },
    ];
    for (const orderSeed of orderSeeds) await upsertOrder(client, restaurantId, actorUserId, dishPriceXaf, orderSeed);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function printDemoSummary(pool: Pool): Promise<void> {
  // Sortie volontairement limitée : identifiants de démonstration + QR + tables.
  console.log('Identifiants de démonstration');
  console.log(`Mot de passe commun : ${DEMO_PASSWORD}`);
  for (const account of DEMO_ACCOUNTS) console.log(`${account.key} : ${demoEmail(account.key)}`);
  console.log('Restaurant :', DEMO_RESTAURANT_SLUG);

  const restaurant = await pool.query<{ id: string }>('SELECT id FROM restaurants WHERE slug=$1', [DEMO_RESTAURANT_SLUG]);
  const restaurantId = restaurant.rows[0]?.id;
  if (!restaurantId) return;
  const { rows } = await pool.query<{ number: number; qr_token: string }>(
    `SELECT number,qr_token FROM dining_tables
      WHERE restaurant_id=$1 AND deleted_at IS NULL AND is_active
      ORDER BY number`,
    [restaurantId],
  );
  for (const table of rows) console.log(`Table ${table.number} : /r/${DEMO_RESTAURANT_SLUG}?t=${table.qr_token}`);
}

async function main(): Promise<void> {
  if (config.NODE_ENV === 'production') throw new Error('Refus de seed demo en production.');
  const reset = process.argv.includes(DEMO_RESET_FLAG);
  const pool = new Pool({ connectionString: config.MIGRATION_DATABASE_URL, max: 2 });
  try {
    await seedDemo(pool, { resetDemo: reset });
    await printDemoSummary(pool);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().then(()=>undefined).catch(err=>{ console.error(err instanceof Error ? err.message : String(err)); process.exitCode=1; });
}

// Aucune exécution implicite : le script n'est appelé que par `npm run seed:demo`, jamais sur kitchenpulse.
