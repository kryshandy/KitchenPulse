import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3002),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET doit faire au moins 32 caractères'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  // Origines CORS supplémentaires pour Socket.io (liste séparée par des virgules, jamais « * »).
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform(v =>
      v
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean),
    ),
});

const raw = { ...process.env };
// En test, on utilise toujours la base de test
if (raw.NODE_ENV === 'test' && raw.TEST_DATABASE_URL) raw.DATABASE_URL = raw.TEST_DATABASE_URL;

export const config = schema.parse(raw);