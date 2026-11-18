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
