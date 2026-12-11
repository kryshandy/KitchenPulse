import { z } from 'zod';

export const statsQuerySchema = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export type StatsQuery = z.infer<typeof statsQuerySchema>;
