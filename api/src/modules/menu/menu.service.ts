import type { PoolClient } from 'pg';
import { AppError } from '../../shared/errors';
import { imageUrlForKey } from '../../shared/uploads';
import { withTenant, type LocalRole, type Tenant } from '../../shared/tenant';
import type {
  CreateCategoryInput,
  CreateDishInput,
  UpdateCategoryInput,
  UpdateDishInput,
} from './menu.schemas';

// Champs internes renvoyés au personnel : jamais restaurant_id ni deleted_at.
export interface CategoryView {
  id: string;
  name: string;
  sortOrder: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DishView {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceXaf: number;
  imageKey: string | null;
  imageUrl: string | null;
  prepMinutes: number | null;
  isAvailable: boolean;
  isPublished: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

// Champs publics du menu : liste explicite, ni restaurant_id, ni version, ni deleted_at,
// ni les drapeaux internes de publication/disponibilité (toujours vrais dans le menu).
export interface PublicDishView {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceXaf: number;
  imageKey: string | null;
  imageUrl: string | null;
  prepMinutes: number | null;
}

export interface PublicMenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  dishes: PublicDishView[];
}

interface CategoryRow {
  id: string;
  name: string;
  sort_order: number;
  version: number;
  created_at: Date;
  updated_at: Date;
}

interface DishRow {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  price_xaf: number;
  image_key: string | null;
  prep_minutes: number | null;
  is_available: boolean;
  is_published: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const CATEGORY_FIELDS = `id, name, sort_order, version, created_at, updated_at`;
const DISH_FIELDS = `id, category_id, name, description, price_xaf, image_key, prep_minutes,
  is_available, is_published, version, created_at, updated_at`;

const categoryNotFound = () => new AppError(404, 'category_not_found', 'Catégorie introuvable');
const dishNotFound = () => new AppError(404, 'dish_not_found', 'Plat introuvable');
const isForeignKeyViolation = (err: unknown) => (err as { code?: string }).code === '23503';

function toCategoryView(row: CategoryRow): CategoryView {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toDishView(row: DishRow): DishView {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    description: row.description,
    priceXaf: row.price_xaf,
    imageKey: row.image_key,
    imageUrl: imageUrlForKey(row.image_key),
    prepMinutes: row.prep_minutes,
    isAvailable: row.is_available,
    isPublished: row.is_published,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// La catégorie doit appartenir au même restaurant (et ne pas être supprimée).
// Le verrou FOR UPDATE sérialise avec une suppression douce concurrente de la catégorie.
async function requireCategory(client: PoolClient, restaurantId: string, categoryId: string): Promise<void> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM categories
      WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
    [restaurantId, categoryId],
  );
  if (!rows[0]) throw categoryNotFound();
}

// ---------------------------------------------------------------------------
// Catégories
// ---------------------------------------------------------------------------

export async function listCategories(restaurantId: string): Promise<CategoryView[]> {
  return withTenant(restaurantId, async client => {
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_FIELDS} FROM categories
        WHERE restaurant_id = $1 AND deleted_at IS NULL
        ORDER BY sort_order, name, id`,
      [restaurantId],
    );
    return rows.map(toCategoryView);
  });
}

export async function createCategory(restaurantId: string, input: CreateCategoryInput): Promise<CategoryView> {
  return withTenant(restaurantId, async client => {
    const { rows } = await client.query<CategoryRow>(
      `INSERT INTO categories (restaurant_id, name, sort_order)
       VALUES ($1, $2, $3)
       RETURNING ${CATEGORY_FIELDS}`,
      [restaurantId, input.name, input.sortOrder ?? 0],
    );
    return toCategoryView(rows[0]);
  });
}

export async function updateCategory(
  restaurantId: string,
  categoryId: string,
  input: UpdateCategoryInput,
): Promise<CategoryView> {
  return withTenant(restaurantId, async client => {
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_FIELDS} FROM categories
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [restaurantId, categoryId],
    );
    const current = rows[0];
    if (!current) throw categoryNotFound();
    const updated = await client.query<CategoryRow>(
      `UPDATE categories SET name = $3, sort_order = $4
        WHERE restaurant_id = $1 AND id = $2
        RETURNING ${CATEGORY_FIELDS}`,
      [restaurantId, categoryId, input.name ?? current.name, input.sortOrder ?? current.sort_order],
    );
    return toCategoryView(updated.rows[0]);
  });
}

export async function deleteCategory(restaurantId: string, categoryId: string): Promise<CategoryView> {
  return withTenant(restaurantId, async client => {
    const { rows } = await client.query<CategoryRow>(
      `SELECT ${CATEGORY_FIELDS} FROM categories
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [restaurantId, categoryId],
    );
    if (!rows[0]) throw categoryNotFound();

    const dishes = await client.query<{ id: string }>(
      `SELECT id FROM dishes
        WHERE restaurant_id = $1 AND category_id = $2 AND deleted_at IS NULL`,
      [restaurantId, categoryId],
    );
    if (dishes.rows[0]) {
      throw new AppError(409, 'category_in_use', 'La catégorie contient encore des plats');
    }

    const updated = await client.query<CategoryRow>(
      `UPDATE categories SET deleted_at = now()
        WHERE restaurant_id = $1 AND id = $2
        RETURNING ${CATEGORY_FIELDS}`,
      [restaurantId, categoryId],
    );
    return toCategoryView(updated.rows[0]);
  });
}

// ---------------------------------------------------------------------------
// Plats
// ---------------------------------------------------------------------------

export async function listDishes(restaurantId: string, categoryId?: string): Promise<DishView[]> {
  return withTenant(restaurantId, async client => {
    if (categoryId !== undefined) await requireCategory(client, restaurantId, categoryId);
    const { rows } =
      categoryId !== undefined
        ? await client.query<DishRow>(
            `SELECT ${DISH_FIELDS} FROM dishes
              WHERE restaurant_id = $1 AND category_id = $2 AND deleted_at IS NULL
              ORDER BY name, id`,
            [restaurantId, categoryId],
          )
        : await client.query<DishRow>(
            `SELECT ${DISH_FIELDS} FROM dishes
              WHERE restaurant_id = $1 AND deleted_at IS NULL
              ORDER BY name, id`,
            [restaurantId],
          );
    return rows.map(toDishView);
  });
}

export async function createDish(restaurantId: string, input: CreateDishInput): Promise<DishView> {
  return withTenant(restaurantId, async client => {
    // Vérification explicite dans la transaction, avant l'insertion.
    await requireCategory(client, restaurantId, input.categoryId);
    try {
      const { rows } = await client.query<DishRow>(
        `INSERT INTO dishes
           (restaurant_id, category_id, name, description, price_xaf, image_key, prep_minutes, is_available, is_published)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING ${DISH_FIELDS}`,
        [
          restaurantId,
          input.categoryId,
          input.name,
          input.description ?? null,
          input.priceXaf,
          input.imageKey ?? null,
          input.prepMinutes ?? null,
          input.isAvailable ?? true,
          input.isPublished ?? false,
        ],
      );
      return toDishView(rows[0]);
    } catch (err) {
      // 23503 : course entre la vérification et l'insertion (catégorie supprimée entre-temps).
      if (isForeignKeyViolation(err)) throw categoryNotFound();
      throw err;
    }
  });
}

export async function updateDish(
  restaurantId: string,
  actorRole: LocalRole,
  dishId: string,
  input: UpdateDishInput,
): Promise<DishView> {
  // Le cuisinier ne change que la disponibilité ; tout autre champ est refusé avant tout accès aux données.
  if (actorRole === 'cook') {
    const forbiddenFields = (Object.keys(input) as Array<keyof UpdateDishInput>).filter(
      field => field !== 'isAvailable' && input[field] !== undefined,
    );
    if (forbiddenFields.length > 0) {
      throw new AppError(403, 'forbidden_fields', 'Le cuisinier ne peut modifier que la disponibilité');
    }
  }

  return withTenant(restaurantId, async client => {
    const current = await client.query<{ id: string }>(
      `SELECT id FROM dishes
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [restaurantId, dishId],
    );
    if (!current.rows[0]) throw dishNotFound();

    if (input.categoryId !== undefined) await requireCategory(client, restaurantId, input.categoryId);

    // Colonnes figées par le code (jamais issues de l'entrée) ; valeurs toujours paramétrées.
    const columnByField: Record<keyof UpdateDishInput, string> = {
      categoryId: 'category_id',
      name: 'name',
      description: 'description',
      priceXaf: 'price_xaf',
      imageKey: 'image_key',
      prepMinutes: 'prep_minutes',
      isAvailable: 'is_available',
      isPublished: 'is_published',
    };
    const assignments: string[] = [];
    const values: unknown[] = [restaurantId, dishId];
    for (const [field, column] of Object.entries(columnByField) as Array<[keyof UpdateDishInput, string]>) {
      const value = input[field];
      if (value !== undefined) {
        values.push(value);
        assignments.push(`${column} = $${values.length}`);
      }
    }

    try {
      const { rows } = await client.query<DishRow>(
        `UPDATE dishes SET ${assignments.join(', ')}
          WHERE restaurant_id = $1 AND id = $2
          RETURNING ${DISH_FIELDS}`,
        values,
      );
      return toDishView(rows[0]);
    } catch (err) {
      if (isForeignKeyViolation(err)) throw categoryNotFound();
      throw err;
    }
  });
}

export async function deleteDish(restaurantId: string, dishId: string): Promise<DishView> {
  return withTenant(restaurantId, async client => {
    const current = await client.query<DishRow>(
      `SELECT ${DISH_FIELDS} FROM dishes
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [restaurantId, dishId],
    );
    if (!current.rows[0]) throw dishNotFound();

    const updated = await client.query<DishRow>(
      `UPDATE dishes SET deleted_at = now()
        WHERE restaurant_id = $1 AND id = $2
        RETURNING ${DISH_FIELDS}`,
      [restaurantId, dishId],
    );
    return toDishView(updated.rows[0]);
  });
}

// ---------------------------------------------------------------------------
// Menu public
// ---------------------------------------------------------------------------

interface PublicMenuRow {
  category_id: string;
  category_name: string;
  category_sort_order: number;
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  price_xaf: number;
  image_key: string | null;
  prep_minutes: number | null;
}

export async function getPublicMenu(tenant: Tenant): Promise<PublicMenuCategory[]> {
  // resolveTenant laisse passer les membres d'un brouillon : le menu public, lui, exige 'active'.
  if (tenant.status !== 'active') throw new AppError(404, 'not_found', 'Restaurant introuvable');

  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<PublicMenuRow>(
      `SELECT c.id AS category_id, c.name AS category_name, c.sort_order AS category_sort_order,
              d.id, d.category_id AS "categoryId", d.name, d.description, d.price_xaf, d.image_key, d.prep_minutes
         FROM categories c
         JOIN dishes d ON d.restaurant_id = c.restaurant_id AND d.category_id = c.id
        WHERE c.restaurant_id = $1
          AND c.deleted_at IS NULL
          AND d.deleted_at IS NULL
          AND d.is_published AND d.is_available
        ORDER BY c.sort_order, c.name, c.id, d.name, d.id`,
      [tenant.id],
    );

    // Regroupement en conservant l'ordre SQL ; une catégorie sans plat publié/disponible n'apparaît pas.
    const menu: PublicMenuCategory[] = [];
    const byCategoryId = new Map<string, PublicMenuCategory>();
    for (const row of rows) {
      let category = byCategoryId.get(row.category_id);
      if (!category) {
        category = { id: row.category_id, name: row.category_name, sortOrder: row.category_sort_order, dishes: [] };
        byCategoryId.set(row.category_id, category);
        menu.push(category);
      }
      category.dishes.push({
        id: row.id,
        categoryId: row.categoryId,
        name: row.name,
        description: row.description,
        priceXaf: row.price_xaf,
        imageKey: row.image_key,
        imageUrl: imageUrlForKey(row.image_key),
        prepMinutes: row.prep_minutes,
      });
    }
    return menu;
  });
}
