import { z } from 'zod';
import { ORDER_STATUSES } from './orders.state';

// Même format de téléphone que l'inscription (auth.schemas) : espaces retirés avant stockage.
const contactPhoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ]{8,16}$/, 'numéro de téléphone invalide')
  .transform(s => s.replace(/ /g, ''));

export const createOrderSchema = z.strictObject({
  serviceType: z.enum(['dine_in', 'takeaway', 'delivery']),
  tableToken: z.string().trim().min(1).max(128).optional(),
  guestName: z.string().trim().min(1).max(60).optional(),
  contactPhone: contactPhoneSchema.optional(),
  deliveryAddress: z.string().trim().min(1).max(200).optional(),
  notes: z.string().trim().max(300).optional(),
  items: z
    .array(
      z.strictObject({
        dishId: z.uuid(),
        quantity: z.number().int().min(1).max(20),
      }),
    )
    .min(1)
    .max(50),
});

export const updateOrderStatusSchema = z.strictObject({
  status: z.enum(ORDER_STATUSES),
});

export const listOrdersQuerySchema = z.strictObject({
  status: z.enum(ORDER_STATUSES).optional(),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit doit être un entier')
    .transform(value => Number(value))
    .refine(value => value >= 1 && value <= 100, 'limit doit être entre 1 et 100')
    .optional(),
  cursor: z.string().min(1).max(512).optional(),
});

export const orderIdParamSchema = z.object({ id: z.uuid() });
export const trackTokenParamSchema = z.object({ token: z.string().regex(/^[0-9a-f]{32}$/) });

export const orderCursorSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
export type OrderCursor = z.infer<typeof orderCursorSchema>;
