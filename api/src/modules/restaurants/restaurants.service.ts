import { pool } from '../../db';
import { AppError } from '../../shared/errors';
import type { CreateRestaurantInput, RestaurantStatus } from './restaurants.schemas';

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
