import { z } from 'zod';

// Validation zod stricte : z.strictObject rejette tout champ inconnu (400).
export const createTableSchema = z.strictObject({
  number: z.number().int().min(1).max(9999),
  capacity: z.number().int().min(1).max(50),
});

export const updateTableSchema = z
  .strictObject({
    number: z.number().int().min(1).max(9999).optional(),
    capacity: z.number().int().min(1).max(50).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(value => value.number !== undefined || value.capacity !== undefined || value.isActive !== undefined, {
    message: 'Au moins un champ doit être fourni',
  });

export const tableIdParamSchema = z.object({ id: z.uuid() });

// Un jeton de QR code fait exactement 32 caractères hexadécimaux (16 octets générés en base).
export const tableTokenParamSchema = z.object({ token: z.string().regex(/^[0-9a-f]{32}$/) });

export type CreateTableInput = z.infer<typeof createTableSchema>;
export type UpdateTableInput = z.infer<typeof updateTableSchema>;
