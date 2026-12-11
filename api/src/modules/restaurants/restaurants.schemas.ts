import { z } from 'zod';

// Le slug est imposé à la création : c'est l'identifiant public du restaurant dans les URL
export const createRestaurantSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{3,40}$/, 'slug invalide'),
  city: z.string().trim().max(120).optional(),
  address: z.string().trim().max(240).optional(),
  offersDineIn: z.boolean().optional(),
  offersTakeaway: z.boolean().optional(),
  offersDelivery: z.boolean().optional(),
});

export const updateRestaurantStatusSchema = z.object({
  status: z.enum(['draft', 'pending_review', 'active', 'suspended', 'closed']),
});

export const restaurantStatusFilterSchema = z.enum(['draft', 'pending_review', 'active', 'suspended', 'closed']);

const colorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'couleur #RRGGBB requise');

export const restaurantThemeSchema = z.strictObject({
  primaryColor: colorSchema.optional(),
  accentColor: colorSchema.optional(),
});

export const restaurantPatchSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(80).optional(),
    city: z.string().trim().max(80).optional(),
    address: z.string().trim().max(200).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    theme: restaurantThemeSchema.optional(),
    offersDineIn: z.boolean().optional(),
    offersTakeaway: z.boolean().optional(),
    offersDelivery: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value).length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Au moins un champ doit être fourni' });
    }

    const latitudeProvided = value.latitude !== undefined;
    const longitudeProvided = value.longitude !== undefined;
    if (latitudeProvided !== longitudeProvided) {
      ctx.addIssue({ code: 'custom', message: 'latitude et longitude sont requis ensemble' });
      return;
    }
    if (latitudeProvided && longitudeProvided) {
      const bothNull = value.latitude === null && value.longitude === null;
      const bothNumbers = typeof value.latitude === 'number' && typeof value.longitude === 'number';
      if (!bothNull && !bothNumbers) {
        ctx.addIssue({ code: 'custom', message: 'latitude et longitude sont ensemble nuls ou renseignés' });
      }
    }
  });

export const publicRestaurantDirectoryQuerySchema = z.strictObject({
  q: z.string().trim().max(120).optional(),
  city: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const platformRestaurantListQuerySchema = z.strictObject({
  status: restaurantStatusFilterSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

// Les paramètres d'URL passent aussi par zod : une valeur invalide ne doit pas révéler d'existence
export const slugParamSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{3,40}$/);
export const uuidParamSchema = z.uuid();

export type CreateRestaurantInput = z.infer<typeof createRestaurantSchema>;
export type UpdateRestaurantStatusInput = z.infer<typeof updateRestaurantStatusSchema>;
export type RestaurantStatus = UpdateRestaurantStatusInput['status'];
export type RestaurantTheme = z.infer<typeof restaurantThemeSchema>;
export type RestaurantPatchInput = z.infer<typeof restaurantPatchSchema>;
export type PublicRestaurantDirectoryQuery = z.infer<typeof publicRestaurantDirectoryQuerySchema>;
export type PlatformRestaurantListQuery = z.infer<typeof platformRestaurantListQuerySchema>;
