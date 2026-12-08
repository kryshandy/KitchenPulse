import { z } from 'zod';

export const PAYMENT_METHODS = ['cash', 'mobile_money_manual'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// Corps strict : tout montant envoyé par le client (amount, amountXaf…) est rejeté (400).
// Le montant vient toujours de orders.total_xaf, jamais du client.
export const createPaymentSchema = z.strictObject({
  method: z.enum(PAYMENT_METHODS),
});

export const orderIdParamSchema = z.object({ id: z.uuid() });
export const paymentIdParamSchema = z.object({ id: z.uuid() });
export const trackTokenParamSchema = z.object({ token: z.string().regex(/^[0-9a-f]{32}$/) });

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
