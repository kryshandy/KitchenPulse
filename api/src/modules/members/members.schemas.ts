import { z } from 'zod';

// owner est volontairement absent : la promotion passe par une autre voie que cette route.
export const assignableMemberRoleSchema = z.enum(['manager', 'waiter', 'cook', 'customer']);

export const updateMemberSchema = z
  .object({
    role: assignableMemberRoleSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .refine(value => value.role !== undefined || value.isActive !== undefined, {
    message: 'Au moins un champ doit être fourni',
  });

export const memberUserIdParamSchema = z.object({ userId: z.uuid() });

export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type AssignableMemberRole = z.infer<typeof assignableMemberRoleSchema>;
