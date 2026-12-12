import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3002),
  // Connexion de l'application : rôle non privilégié (kp_app), utilisé par src/db.ts.
  DATABASE_URL: z.string().url(),
  // Connexion du propriétaire des tables, réservée aux migrations ; par défaut DATABASE_URL.
  MIGRATION_DATABASE_URL: z.string().url().optional(),
  // Mot de passe appliqué à kp_app à la fin des migrations, si défini ; jamais journalisé.
  APP_DB_PASSWORD: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET doit faire au moins 32 caractères'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(60),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform(v => v === 'true'),
  // Nombre de reverse proxies de confiance ; 0 par défaut (X-Forwarded-For ignoré).
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // Photos des plats : stockage local, taille maximale en octets.
  UPLOAD_DIR: z.string().trim().min(1).default('data/uploads'),
  MAX_IMAGE_BYTES: z.coerce.number().int().positive().default(5 * 1024 * 1024),
  // Frontend build déjà construit, servi uniquement si le dossier existe.
  WEB_DIST_DIR: z.string().trim().min(1).optional(),
  // Origines CORS supplémentaires pour Socket.io (liste séparée par des virgules, jamais « * »).
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform(v =>
      v
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean)
        .filter(origin => origin !== '*'),
    ),
});

export type AppConfig = Omit<z.infer<typeof schema>, 'MIGRATION_DATABASE_URL'> & {
  MIGRATION_DATABASE_URL: string;
};

export function parseConfig(rawInput: Record<string, string | undefined>): AppConfig {
  const raw = { ...rawInput };

  if (raw.NODE_ENV === 'test') {
    // La suite de test tourne sous kp_app ; aucun repli silencieux vers le propriétaire.
    if (!raw.TEST_APP_DATABASE_URL) {
      throw new Error(
        'TEST_APP_DATABASE_URL est requis en environnement de test : connexion applicative kp_app, ' +
          'aucun repli silencieux sur le propriétaire.',
      );
    }
    raw.DATABASE_URL = raw.TEST_APP_DATABASE_URL;
    if (!raw.TEST_DATABASE_URL) {
      throw new Error(
        'TEST_DATABASE_URL est requis en environnement de test pour les migrations du propriétaire ; ' +
          'aucun repli silencieux sur la connexion applicative.',
      );
    }
    raw.MIGRATION_DATABASE_URL = raw.TEST_DATABASE_URL;
  }

  const parsed = schema.parse(raw);

  return {
    ...parsed,
    MIGRATION_DATABASE_URL: parsed.MIGRATION_DATABASE_URL ?? parsed.DATABASE_URL,
  };
}

export const config = parseConfig({ ...process.env });