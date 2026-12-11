import { raw } from 'express';
import { config } from '../../config';
import { AppError } from '../../shared/errors';
import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateParams } from '../../shared/validate';
import {
  categoryIdParamSchema,
  createCategorySchema,
  createDishSchema,
  dishIdParamSchema,
  listDishesQuerySchema,
  updateCategorySchema,
  updateDishSchema,
  type CreateCategoryInput,
  type CreateDishInput,
  type UpdateCategoryInput,
  type UpdateDishInput,
} from './menu.schemas';
import {
  createCategory,
  createDish,
  deleteCategory,
  deleteDish,
  getPublicMenu,
  listCategories,
  listDishes,
  updateCategory,
  updateDish,
} from './menu.service';
import { deleteDishImage, putDishImage } from './menu.image.service';

// Le filtre éventuel de la liste des plats passe par zod comme le reste des entrées.
function parseListDishesQuery(query: unknown): { categoryId?: string } {
  const parsed = listDishesQuerySchema.safeParse(query);
  if (!parsed.success) {
    const detail = parsed.error.issues.map(i => `${i.path.map(String).join('.')}: ${i.message}`).join('; ');
    throw new AppError(400, 'validation_error', detail);
  }
  return parsed.data;
}

// GET /api/v1/r/:slug/categories — accès : owner, manager, cook, waiter du restaurant
defineTenantRoute('get', '/categories', ['owner', 'manager', 'cook', 'waiter'], async (req, res) => {
  res.json({ categories: await listCategories(req.tenant!.id) });
});

// POST /api/v1/r/:slug/categories — accès : owner ou manager du restaurant
defineTenantRoute('post', '/categories', ['owner', 'manager'], validateBody(createCategorySchema), async (req, res) => {
  const category = await createCategory(req.tenant!.id, req.body as CreateCategoryInput);
  res.status(201).json({ category });
});

// PATCH /api/v1/r/:slug/categories/:id — accès : owner ou manager du restaurant
defineTenantRoute(
  'patch',
  '/categories/:id',
  ['owner', 'manager'],
  validateParams(categoryIdParamSchema),
  validateBody(updateCategorySchema),
  async (req, res) => {
    const category = await updateCategory(req.tenant!.id, String(req.params.id), req.body as UpdateCategoryInput);
    res.json({ category });
  },
);

// DELETE /api/v1/r/:slug/categories/:id — accès : owner ou manager du restaurant (suppression douce)
defineTenantRoute(
  'delete',
  '/categories/:id',
  ['owner', 'manager'],
  validateParams(categoryIdParamSchema),
  async (req, res) => {
    const category = await deleteCategory(req.tenant!.id, String(req.params.id));
    res.json({ category });
  },
);

// GET /api/v1/r/:slug/dishes — accès : owner, manager, cook, waiter du restaurant (filtre categoryId optionnel)
defineTenantRoute('get', '/dishes', ['owner', 'manager', 'cook', 'waiter'], async (req, res) => {
  const query = parseListDishesQuery(req.query);
  res.json({ dishes: await listDishes(req.tenant!.id, query.categoryId) });
});

// POST /api/v1/r/:slug/dishes — accès : owner ou manager du restaurant
defineTenantRoute('post', '/dishes', ['owner', 'manager'], validateBody(createDishSchema), async (req, res) => {
  const dish = await createDish(req.tenant!.id, req.body as CreateDishInput);
  res.status(201).json({ dish });
});

// PATCH /api/v1/r/:slug/dishes/:id — accès : owner/manager (tous champs), cook (disponibilité seulement)
defineTenantRoute(
  'patch',
  '/dishes/:id',
  ['owner', 'manager', 'cook'],
  validateParams(dishIdParamSchema),
  validateBody(updateDishSchema),
  async (req, res) => {
    const dish = await updateDish(
      req.tenant!.id,
      req.member!.role,
      String(req.params.id),
      req.body as UpdateDishInput,
    );
    res.json({ dish });
  },
);

// DELETE /api/v1/r/:slug/dishes/:id — accès : owner ou manager du restaurant (suppression douce)
defineTenantRoute('delete', '/dishes/:id', ['owner', 'manager'], validateParams(dishIdParamSchema), async (req, res) => {
  const dish = await deleteDish(req.tenant!.id, String(req.params.id));
  res.json({ dish });
});

const imageRaw = raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: config.MAX_IMAGE_BYTES,
});

// PUT /api/v1/r/:slug/dishes/:id/image — owner/manager, corps binaire, type + signature vérifiés
defineTenantRoute(
  'put',
  '/dishes/:id/image',
  ['owner', 'manager'],
  validateParams(dishIdParamSchema),
  imageRaw,
  async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const image = await putDishImage(
      req.tenant!.id,
      String(req.params.id),
      req.get('content-type'),
      body,
    );
    res.json(image);
  },
);

// DELETE /api/v1/r/:slug/dishes/:id/image — owner/manager
defineTenantRoute(
  'delete',
  '/dishes/:id/image',
  ['owner', 'manager'],
  validateParams(dishIdParamSchema),
  async (req, res) => {
    await deleteDishImage(req.tenant!.id, String(req.params.id));
    res.sendStatus(204);
  },
);

// GET /api/v1/r/:slug/menu — accès : public, restaurant actif uniquement
defineTenantRoute('get', '/menu', ['public'], async (req, res) => {
  res.json({ menu: await getPublicMenu(req.tenant!) });
});
