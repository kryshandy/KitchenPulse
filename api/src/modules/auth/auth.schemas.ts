import { z } from 'zod';

export const registerSchema = z
  .object({
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    email: z.string().trim().toLowerCase().email().optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 ]{8,16}$/, 'numéro de téléphone invalide')
      .transform(s => s.replace(/ /g, ''))
      .optional(),
    password: z.string().min(10, '10 caractères minimum').max(128),
  })
  .refine(d => d.email || d.phone, { message: 'email ou téléphone requis', path: ['email'] });

export const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(120),
  password: z.string().min(1).max(128),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;