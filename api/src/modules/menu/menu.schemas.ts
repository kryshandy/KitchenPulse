import { z } from 'zod';

// Validation zod stricte : z.strictObject rejette tout champ inconnu (400).
const nameSchema = z.string().trim().min(1).max(80);
const sortOrderSchema = z.number().int().min(0).max(10_000);

export const createCategorySchema = z.strictObject({
  name: nameSchema,
  sortOrder: sortOrderSchema.optional(),
});

export const updateCategorySchema = z
  .strictObject({
    name: nameSchema.optional(),
    sortOrder: sortOrderSchema.optional(),
  })
  .refine(value => value.name !== undefined || value.sortOrder !== undefined, {
    message: 'Au moins un champ doit être fourni',
  });

const dishDescriptionSchema = z.string().trim().max(500).nullable();
const imageKeySchema = z.string().trim().max(500).nullable();

export const createDishSchema = z.strictObject({
  categoryId: z.uuid(),
  name: nameSchema,
  description: dishDescriptionSchema.optional(),
  priceXaf: z.number().int().min(0).max(10_000_000),
  imageKey: imageKeySchema.optional(),
  prepMinutes: z.number().int().min(0).max(240).nullable().optional(),
  isAvailable: z.boolean().optional(),
  isPublished: z.boolean().optional(),
});

export const updateDishSchema = z
  .strictObject({
    categoryId: z.uuid().optional(),
    name: nameSchema.optional(),
    description: dishDescriptionSchema.optional(),
    priceXaf: z.number().int().min(0).max(10_000_000).optional(),
    imageKey: imageKeySchema.optional(),
    prepMinutes: z.number().int().min(0).max(240).nullable().optional(),
    isAvailable: z.boolean().optional(),
    isPublished: z.boolean().optional(),
  })
  .refine(value => Object.values(value).some(field => field !== undefined), {
    message: 'Au moins un champ doit être fourni',
  });

export const listDishesQuerySchema = z.strictObject({
  categoryId: z.uuid().optional(),
});

export const categoryIdParamSchema = z.object({ id: z.uuid() });
export const dishIdParamSchema = z.object({ id: z.uuid() });

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type CreateDishInput = z.infer<typeof createDishSchema>;
export type UpdateDishInput = z.infer<typeof updateDishSchema>;
export type ListDishesQuery = z.infer<typeof listDishesQuerySchema>;
