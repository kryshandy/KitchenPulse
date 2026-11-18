import { Router } from 'express';
import { authenticate, requirePlatformAdmin } from '../../shared/auth';
import { AppError } from '../../shared/errors';
import { validateBody } from '../../shared/validate';
import {
  createRestaurantSchema,
  slugParamSchema,
  updateRestaurantStatusSchema,
  uuidParamSchema,
  type CreateRestaurantInput,
  type UpdateRestaurantStatusInput,
} from './restaurants.schemas';
import {
  createRestaurant,
  getPublicRestaurant,
  listMyRestaurants,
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
