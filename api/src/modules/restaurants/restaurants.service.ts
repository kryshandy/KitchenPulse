import { pool } from '../../db';
import { AppError } from '../../shared/errors';
import { withTenant } from '../../shared/tenant';
import type { LocalRole } from '../../shared/tenant';
import type {
  CreateRestaurantInput,
  RestaurantStatus,
  RestaurantTheme,
} from './restaurants.schemas';

// Champs renvoyés au client : jamais de secret ni de donnée interne de synchronisation
const PUBLIC_FIELDS = `id, slug, name, city, address, currency,
  offers_dine_in, offers_takeaway, offers_delivery, status, version, created_at, updated_at`;

// Création du restaurant et de l'adhésion owner dans la même transaction
export async function createRestaurant(input: CreateRestaurantInput, userId: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO restaurants
         (slug, name, city, address, offers_dine_in, offers_takeaway, offers_delivery)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${PUBLIC_FIELDS}`,
      [
        input.slug,
        input.name,
        input.city ?? null,
        input.address ?? null,
        input.offersDineIn ?? true,
        input.offersTakeaway ?? false,
        input.offersDelivery ?? false,
      ],
    );
    await client.query(
      `INSERT INTO memberships (restaurant_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [rows[0].id, userId],
    );
    await client.query('COMMIT');
    return { restaurant: rows[0], role: 'owner' as const };
  } catch (err) {
    await client.query('ROLLBACK');
    // 23505 : violation de la contrainte d'unicité sur le slug
    if ((err as { code?: string }).code === '23505') {
      throw new AppError(409, 'slug_taken', 'Ce slug est déjà utilisé');
    }
    throw err;
  } finally {
    client.release();
  }
}

// Rôle lu en base à chaque appel : jamais stocké dans le jeton
export async function listMyRestaurants(userId: string) {
  const { rows } = await pool.query(
    `SELECT r.id, r.slug, r.name, r.city, r.status,
            r.offers_dine_in, r.offers_takeaway, r.offers_delivery, m.role
       FROM memberships m
       JOIN restaurants r ON r.id = m.restaurant_id
      WHERE m.user_id = $1
        AND m.is_active AND m.deleted_at IS NULL
        AND r.deleted_at IS NULL
      ORDER BY r.created_at DESC`,
    [userId],
  );
  return rows;
}

// Fiche publique : un restaurant non actif est traité comme inexistant
export async function getPublicRestaurant(slug: string) {
  const { rows } = await pool.query(
    `SELECT ${PUBLIC_FIELDS} FROM restaurants
      WHERE slug = $1 AND status = 'active' AND deleted_at IS NULL`,
    [slug],
  );
  if (!rows[0]) throw new AppError(404, 'not_found', 'Restaurant introuvable');
  return rows[0];
}

export async function updateRestaurantStatus(id: string, status: RestaurantStatus) {
  const { rows } = await pool.query(
    `UPDATE restaurants SET status = $2
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING ${PUBLIC_FIELDS}`,
    [id, status],
  );
  if (!rows[0]) throw new AppError(404, 'not_found', 'Restaurant introuvable');
  return rows[0];
}

// ---------------------------------------------------------------------------
// Administration plateforme
// ---------------------------------------------------------------------------

export interface PlatformRestaurantOwner {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
}

export interface PlatformRestaurantItem {
  slug: string;
  name: string;
  city: string | null;
  status: RestaurantStatus;
  createdAt: Date;
  owner: PlatformRestaurantOwner | null;
}

export async function listPlatformRestaurants(query: {
  status?: RestaurantStatus;
  limit?: number;
  offset?: number;
}): Promise<{ items: PlatformRestaurantItem[]; total: number }> {
  const conditions = ['r.deleted_at IS NULL'];
  const values: unknown[] = [];
  if (query.status) {
    values.push(query.status);
    conditions.push(`r.status = $${values.length}`);
  }
  const where = conditions.join(' AND ');
  const limit = query.limit ?? 50;
  const offset = query.offset ?? 0;

  const count = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM restaurants r WHERE ${where}`,
    values,
  );
  const total = Number(count.rows[0]?.count ?? 0);

  const listValues = [...values, limit, offset];
  const limitParam = listValues.length - 1;
  const offsetParam = listValues.length;
  const { rows } = await pool.query<{
    slug: string;
    name: string;
    city: string | null;
    status: RestaurantStatus;
    created_at: Date;
    owner_first_name: string | null;
    owner_last_name: string | null;
    owner_email: string | null;
    owner_phone: string | null;
  }>(
    `SELECT r.slug, r.name, r.city, r.status, r.created_at,
            owner_user.first_name AS owner_first_name,
            owner_user.last_name AS owner_last_name,
            owner_user.email AS owner_email,
            owner_user.phone AS owner_phone
       FROM restaurants r
       LEFT JOIN LATERAL (
         SELECT u.first_name, u.last_name, u.email, u.phone
           FROM memberships m
           JOIN users u ON u.id = m.user_id
          WHERE m.restaurant_id = r.id
            AND m.role = 'owner'
            AND m.is_active
            AND m.deleted_at IS NULL
            AND u.deleted_at IS NULL
          ORDER BY m.created_at, u.id
          LIMIT 1
       ) owner_user ON true
      WHERE ${where}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT $${limitParam} OFFSET $${offsetParam}`,
    listValues,
  );

  return {
    items: rows.map(row => ({
      slug: row.slug,
      name: row.name,
      city: row.city,
      status: row.status,
      createdAt: row.created_at,
      owner:
        row.owner_first_name === null
          ? null
          : {
              firstName: row.owner_first_name,
              lastName: row.owner_last_name ?? '',
              email: row.owner_email,
              phone: row.owner_phone,
            },
    })),
    total,
  };
}

// ---------------------------------------------------------------------------
// Annuaire public, identité restaurant, mise à jour par owner/manager
// ---------------------------------------------------------------------------

export interface PublicDirectoryItem {
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  logoKey: string | null;
  theme: RestaurantTheme;
  offersDineIn: boolean;
  offersTakeaway: boolean;
  offersDelivery: boolean;
}

export interface RestaurantSelfView {
  slug: string;
  name: string;
  city: string | null;
  theme: RestaurantTheme;
  offersDineIn: boolean;
  offersTakeaway: boolean;
  offersDelivery: boolean;
  status: RestaurantStatus;
}

export interface RestaurantSelfResult {
  restaurant: RestaurantSelfView;
  role: LocalRole | null;
}

export interface RestaurantPatchInput {
  name?: string;
  city?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  theme?: RestaurantTheme;
  offersDineIn?: boolean;
  offersTakeaway?: boolean;
  offersDelivery?: boolean;
}

interface RestaurantSelfRow {
  slug: string;
  name: string;
  city: string | null;
  theme: RestaurantTheme;
  offers_dine_in: boolean;
  offers_takeaway: boolean;
  offers_delivery: boolean;
  status: RestaurantStatus;
}

function toNumberOrNull(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, match => `\\${match}`);
}

function directoryConditions(
  query: { q?: string; city?: string },
  alias = 'r',
): { conditions: string[]; values: unknown[] } {
  const conditions = [`${alias}.status = 'active'`, `${alias}.deleted_at IS NULL`];
  const values: unknown[] = [];

  if (query.q && query.q.trim() !== '') {
    values.push(`%${escapeLikePattern(query.q.trim())}%`);
    const n = values.length;
    conditions.push(`(${alias}.name ILIKE $${n} ESCAPE '\\' OR ${alias}.city ILIKE $${n} ESCAPE '\\')`);
  }
  if (query.city && query.city.trim() !== '') {
    values.push(escapeLikePattern(query.city.trim()));
    const n = values.length;
    conditions.push(`${alias}.city ILIKE $${n} ESCAPE '\\'`);
  }
  return { conditions, values };
}

export async function listPublicDirectory(query: {
  q?: string;
  city?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: PublicDirectoryItem[]; total: number }> {
  const limit = query.limit ?? 20;
  const offset = query.offset ?? 0;
  const { conditions, values } = directoryConditions(query);
  const where = conditions.join(' AND ');

  const countResult = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM restaurants r WHERE ${where}`,
    values,
  );
  const total = Number(countResult.rows[0]?.count ?? 0);

  const listValues = [...values, limit, offset];
  const { rows } = await pool.query<{
    slug: string;
    name: string;
    city: string | null;
    address: string | null;
    latitude: number | string | null;
    longitude: number | string | null;
    logo_key: string | null;
    theme: RestaurantTheme;
    offers_dine_in: boolean;
    offers_takeaway: boolean;
    offers_delivery: boolean;
  }>(
    `SELECT r.slug, r.name, r.city, r.address,
            r.latitude, r.longitude, r.logo_key, r.theme,
            r.offers_dine_in, r.offers_takeaway, r.offers_delivery
       FROM restaurants r
      WHERE ${where}
      ORDER BY r.name, r.slug
      LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
    listValues,
  );

  return {
    items: rows.map(row => ({
      slug: row.slug,
      name: row.name,
      city: row.city,
      address: row.address,
      latitude: toNumberOrNull(row.latitude),
      longitude: toNumberOrNull(row.longitude),
      logoKey: row.logo_key,
      theme: row.theme ?? {},
      offersDineIn: row.offers_dine_in,
      offersTakeaway: row.offers_takeaway,
      offersDelivery: row.offers_delivery,
    })),
    total,
  };
}

export async function getRestaurantSelf(restaurantId: string, userId: string): Promise<RestaurantSelfResult> {
  return withTenant(restaurantId, async client => {
    const restaurant = await client.query<RestaurantSelfRow>(
      `SELECT slug, name, city, theme, offers_dine_in, offers_takeaway, offers_delivery, status
         FROM restaurants WHERE id = $1 AND deleted_at IS NULL`,
      [restaurantId],
    );
    if (!restaurant.rows[0]) throw new AppError(404, 'not_found', 'Restaurant introuvable');

    const membership = await client.query<{ role: LocalRole }>(
      `SELECT role FROM memberships
        WHERE restaurant_id = $1 AND user_id = $2 AND is_active AND deleted_at IS NULL`,
      [restaurantId, userId],
    );

    const row = restaurant.rows[0];
    return {
      restaurant: {
        slug: row.slug,
        name: row.name,
        city: row.city,
        theme: row.theme ?? {},
        offersDineIn: row.offers_dine_in,
        offersTakeaway: row.offers_takeaway,
        offersDelivery: row.offers_delivery,
        status: row.status,
      },
      role: membership.rows[0]?.role ?? null,
    };
  });
}

export async function patchRestaurant(restaurantId: string, input: RestaurantPatchInput): Promise<RestaurantSelfView> {
  return withTenant(restaurantId, async client => {
    const current = await client.query<{
      name: string;
      offers_dine_in: boolean;
      offers_takeaway: boolean;
      offers_delivery: boolean;
    }>(
      `SELECT name, offers_dine_in, offers_takeaway, offers_delivery
         FROM restaurants WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [restaurantId],
    );
    if (!current.rows[0]) throw new AppError(404, 'not_found', 'Restaurant introuvable');

    const assignments: string[] = [];
    const values: unknown[] = [restaurantId];
    function addAssignment(column: string, value: unknown, cast?: string): void {
      values.push(value);
      assignments.push(`${column} = $${values.length}${cast ? `::${cast}` : ''}`);
    }

    if (input.name !== undefined) addAssignment('name', input.name);
    if (input.city !== undefined) addAssignment('city', input.city);
    if (input.address !== undefined) addAssignment('address', input.address);
    if (input.latitude !== undefined && input.longitude !== undefined) {
      addAssignment('latitude', input.latitude);
      addAssignment('longitude', input.longitude);
    }
    if (input.theme !== undefined) addAssignment('theme', JSON.stringify(input.theme), 'jsonb');
    if (input.offersDineIn !== undefined) addAssignment('offers_dine_in', input.offersDineIn);
    if (input.offersTakeaway !== undefined) addAssignment('offers_takeaway', input.offersTakeaway);
    if (input.offersDelivery !== undefined) addAssignment('offers_delivery', input.offersDelivery);

    const offeredDineIn = input.offersDineIn ?? current.rows[0].offers_dine_in;
    const offeredTakeaway = input.offersTakeaway ?? current.rows[0].offers_takeaway;
    const offeredDelivery = input.offersDelivery ?? current.rows[0].offers_delivery;
    if (!offeredDineIn && !offeredTakeaway && !offeredDelivery) {
      throw new AppError(422, 'no_service_type', 'Au moins un mode de service doit rester activé');
    }

    if (assignments.length === 0) throw new AppError(400, 'validation_error', 'Au moins un champ doit être fourni');

    await client.query(`UPDATE restaurants SET ${assignments.join(', ')} WHERE id = $1`, values);

    const { rows } = await client.query<RestaurantSelfRow>(
      `SELECT slug, name, city, theme, offers_dine_in, offers_takeaway, offers_delivery, status
         FROM restaurants WHERE id = $1`,
      [restaurantId],
    );
    const row = rows[0];
    return {
      slug: row.slug,
      name: row.name,
      city: row.city,
      theme: row.theme ?? {},
      offersDineIn: row.offers_dine_in,
      offersTakeaway: row.offers_takeaway,
      offersDelivery: row.offers_delivery,
      status: row.status,
    };
  });
}
