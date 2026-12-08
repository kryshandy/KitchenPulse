import { AppError } from '../../shared/errors';
import { withTenant, type Tenant } from '../../shared/tenant';
import type { CreateTableInput, UpdateTableInput } from './tables.schemas';

// Vue personnel : qrToken/qrPath seulement pour owner/manager (jamais pour le waiter).
export interface TableView {
  id: string;
  number: number;
  capacity: number;
  isActive: boolean;
  qrToken?: string;
  qrPath?: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

interface TableRow {
  id: string;
  number: number;
  capacity: number;
  is_active: boolean;
  qr_token: string;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const TABLE_FIELDS = `id, number, capacity, is_active, qr_token, version, created_at, updated_at`;
const MAX_TABLES_PER_RESTAURANT = 200;

const tableNotFound = () => new AppError(404, 'table_not_found', 'Table introuvable');
const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';

function toTableView(row: TableRow, tenant: Tenant, includeQr: boolean): TableView {
  const view: TableView = {
    id: row.id,
    number: row.number,
    capacity: row.capacity,
    isActive: row.is_active,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includeQr) {
    view.qrToken = row.qr_token;
    view.qrPath = `/r/${tenant.slug}?t=${row.qr_token}`;
  }
  return view;
}

export async function listTables(tenant: Tenant, includeQr: boolean): Promise<TableView[]> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<TableRow>(
      `SELECT ${TABLE_FIELDS} FROM dining_tables
        WHERE restaurant_id = $1 AND deleted_at IS NULL
        ORDER BY number`,
      [tenant.id],
    );
    return rows.map(row => toTableView(row, tenant, includeQr));
  });
}

export async function createTable(tenant: Tenant, input: CreateTableInput): Promise<TableView> {
  return withTenant(tenant.id, async client => {
    // Verrou du restaurant : le comptage du plafond est sérialisé dans la transaction.
    await client.query('SELECT id FROM restaurants WHERE id = $1 FOR UPDATE', [tenant.id]);
    const count = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM dining_tables
        WHERE restaurant_id = $1 AND deleted_at IS NULL`,
      [tenant.id],
    );
    if (Number(count.rows[0].count) >= MAX_TABLES_PER_RESTAURANT) {
      throw new AppError(422, 'too_many_tables', 'Nombre maximum de tables atteint pour ce restaurant');
    }

    try {
      // Pas de SELECT préalable sur le numéro : l'unicité (restaurant_id, number) fait foi.
      // Le jeton est généré par le défaut de la colonne : encode(gen_random_bytes(16), 'hex').
      const { rows } = await client.query<TableRow>(
        `INSERT INTO dining_tables (restaurant_id, number, capacity)
         VALUES ($1, $2, $3)
         RETURNING ${TABLE_FIELDS}`,
        [tenant.id, input.number, input.capacity],
      );
      return toTableView(rows[0], tenant, true);
    } catch (err) {
      // 23505 : violation de l'unicité sur le numéro dans ce restaurant.
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'table_number_taken', 'Ce numéro de table est déjà utilisé dans ce restaurant');
      }
      throw err;
    }
  });
}

export async function updateTable(tenant: Tenant, tableId: string, input: UpdateTableInput): Promise<TableView> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<TableRow>(
      `SELECT ${TABLE_FIELDS} FROM dining_tables
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, tableId],
    );
    const current = rows[0];
    if (!current) throw tableNotFound();

    try {
      const updated = await client.query<TableRow>(
        `UPDATE dining_tables SET number = $3, capacity = $4, is_active = $5
          WHERE restaurant_id = $1 AND id = $2
          RETURNING ${TABLE_FIELDS}`,
        [
          tenant.id,
          tableId,
          input.number ?? current.number,
          input.capacity ?? current.capacity,
          input.isActive ?? current.is_active,
        ],
      );
      return toTableView(updated.rows[0], tenant, true);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'table_number_taken', 'Ce numéro de table est déjà utilisé dans ce restaurant');
      }
      throw err;
    }
  });
}

export async function deleteTable(tenant: Tenant, tableId: string): Promise<TableView> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<TableRow>(
      `SELECT ${TABLE_FIELDS} FROM dining_tables
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, tableId],
    );
    if (!rows[0]) throw tableNotFound();

    const openOrders = await client.query<{ id: string }>(
      `SELECT id FROM orders
        WHERE restaurant_id = $1 AND table_id = $2 AND deleted_at IS NULL
          AND status NOT IN ('closed', 'cancelled')`,
      [tenant.id, tableId],
    );
    if (openOrders.rows[0]) {
      throw new AppError(409, 'table_has_open_orders', 'La table a encore des commandes ouvertes');
    }

    const updated = await client.query<TableRow>(
      `UPDATE dining_tables SET deleted_at = now()
        WHERE restaurant_id = $1 AND id = $2
        RETURNING ${TABLE_FIELDS}`,
      [tenant.id, tableId],
    );
    return toTableView(updated.rows[0], tenant, true);
  });
}

export async function regenerateTableToken(tenant: Tenant, tableId: string): Promise<TableView> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<TableRow>(
      `SELECT ${TABLE_FIELDS} FROM dining_tables
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, tableId],
    );
    if (!rows[0]) throw tableNotFound();

    const updated = await client.query<TableRow>(
      `UPDATE dining_tables SET qr_token = encode(gen_random_bytes(16), 'hex')
        WHERE restaurant_id = $1 AND id = $2
        RETURNING ${TABLE_FIELDS}`,
      [tenant.id, tableId],
    );
    return toTableView(updated.rows[0], tenant, true);
  });
}

// Résolution publique par jeton : restaurant actif (revérifié ici), table active et non supprimée.
// Un jeton d'un autre restaurant est indiscernable d'un jeton inconnu (requête scopée au restaurant).
export async function getTableByToken(tenant: Tenant, token: string): Promise<{ number: number; capacity: number }> {
  if (tenant.status !== 'active') throw tableNotFound();
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<{ number: number; capacity: number }>(
      `SELECT number, capacity FROM dining_tables
        WHERE restaurant_id = $1 AND qr_token = $2 AND is_active AND deleted_at IS NULL`,
      [tenant.id, token],
    );
    if (!rows[0]) throw tableNotFound();
    return { number: rows[0].number, capacity: rows[0].capacity };
  });
}
