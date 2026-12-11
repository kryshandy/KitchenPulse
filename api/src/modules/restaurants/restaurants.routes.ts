import { Router } from 'express';
import { authenticate, requirePlatformAdmin } from '../../shared/auth';
import { AppError } from '../../shared/errors';
import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateQuery } from '../../shared/validate';
import {
  createRestaurantSchema,
  platformRestaurantListQuerySchema,
  publicRestaurantDirectoryQuerySchema,
  restaurantPatchSchema,
  slugParamSchema,
  updateRestaurantStatusSchema,
  uuidParamSchema,
  type CreateRestaurantInput,
  type PlatformRestaurantListQuery,
  type PublicRestaurantDirectoryQuery,
  type RestaurantPatchInput,
  type UpdateRestaurantStatusInput,
} from './restaurants.schemas';
import {
  createRestaurant,
  getPublicRestaurant,
  getRestaurantSelf,
  listMyRestaurants,
  listPlatformRestaurants,
  listPublicDirectory,
  patchRestaurant,
  updateRestaurantStatus,
} from './restaurants.service';

// Une valeur de paramètre invalide est traitée comme un restaurant introuvable (404)
const invalidParam = () => new AppError(404, 'not_found', 'Restaurant introuvable');

function readSlug(value: string | string[] | undefined): string {
  const parsed = slugParamSchema.safeParse(value);
  if (!parsed.success) throw invalidParam();
  return parsed.data;
}

function readId(value: string | string[] | undefined): string {
  const parsed = uuidParamSchema.safeParse(value);
  if (!parsed.success) throw invalidParam();
  return parsed.data;
}

// Montés sur /api/v1/restaurants, /api/v1/r et /api/v1/platform/restaurants
export const restaurantsRouter = Router();
export const publicRestaurantsRouter = Router();
export const platformRestaurantsRouter = Router();

// GET /api/v1/restaurants — annuaire public, restaurants actifs, filtres + pagination
restaurantsRouter.get(
  '/',
  validateQuery(publicRestaurantDirectoryQuerySchema),
  async (req, res) => {
    const query = req.query as unknown as PublicRestaurantDirectoryQuery;
    res.json(await listPublicDirectory(query));
  },
);

// POST /api/v1/restaurants — accès : utilisateur connecté
restaurantsRouter.post('/', authenticate, validateBody(createRestaurantSchema), async (req, res) => {
  const created = await createRestaurant(req.body as CreateRestaurantInput, req.user!.id);
  res.status(201).json(created);
});

// GET /api/v1/restaurants/mine — accès : utilisateur connecté
restaurantsRouter.get('/mine', authenticate, async (req, res) => {
  res.json({ restaurants: await listMyRestaurants(req.user!.id) });
});

// GET /api/v1/r/:slug — accès : public, restaurant actif uniquement
publicRestaurantsRouter.get('/:slug', async (req, res) => {
  res.json({ restaurant: await getPublicRestaurant(readSlug(req.params.slug)) });
});

// GET /api/v1/r/:slug/me — identité + rôle actif dans ce restaurant
defineTenantRoute('get', '/me', ['authenticated'], async (req, res) => {
  res.json(await getRestaurantSelf(req.tenant!.id, req.user!.id));
});

// PATCH /api/v1/r/:slug — owner/manager ; slug + status non modifiables (champs inconnus refusés)
defineTenantRoute('patch', '/', ['owner', 'manager'], validateBody(restaurantPatchSchema), async (req, res) => {
  const restaurant = await patchRestaurant(req.tenant!.id, req.body as RestaurantPatchInput);
  res.json({ restaurant });
});

// GET /api/v1/platform/restaurants — administration plateforme, vérification avant activation
platformRestaurantsRouter.get(
  '/',
  authenticate,
  requirePlatformAdmin,
  validateQuery(platformRestaurantListQuerySchema),
  async (req, res) => {
    const query = req.query as unknown as PlatformRestaurantListQuery;
    res.json(await listPlatformRestaurants(query));
  },
);

// PATCH /api/v1/platform/restaurants/:id/status — accès : admin plateforme
platformRestaurantsRouter.patch(
  '/:id/status',
  authenticate,
  requirePlatformAdmin,
  validateBody(updateRestaurantStatusSchema),
  async (req, res) => {
    const { status } = req.body as UpdateRestaurantStatusInput;
    res.json({ restaurant: await updateRestaurantStatus(readId(req.params.id), status) });
  },
);
