import { z } from 'zod';

// Un owner ne peut jamais être invité : la contrainte existe aussi en base (migration 004).
export const invitationRoleSchema = z.enum(['manager', 'waiter', 'cook']);

export const createInvitationSchema = z.object({
  role: invitationRoleSchema,
});

// 32 octets encodés en base64url donnent 43 caractères ; on garde une marge pour les tests.
export const invitationCodeSchema = z
  .string()
  .trim()
  .min(20)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;
export type InvitationRole = z.infer<typeof invitationRoleSchema>;
