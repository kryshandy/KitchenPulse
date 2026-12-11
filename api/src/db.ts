import type { Pool, QueryResult } from 'pg';
import { Pool as PgPool } from 'pg';
import { config } from './config';

export const pool = new PgPool({ connectionString: config.DATABASE_URL, max: 10 });

interface DatabaseRoleRow {
  current_user: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
}

export type DatabaseRoleSafetyDb = Pick<Pool, 'query'>;

// Garde de démarrage : l'application ne doit jamais tourner avec un rôle qui contourne la RLS.
export async function checkDatabaseRoleSafety(
  db: DatabaseRoleSafetyDb = pool,
  nodeEnv: string = config.NODE_ENV,
  warn: (message: string) => void = console.warn,
): Promise<void> {
  const result = (await db.query<DatabaseRoleRow>(
    `SELECT current_user AS current_user, rolsuper, rolbypassrls
       FROM pg_roles
      WHERE rolname = current_user`,
  )) as QueryResult<DatabaseRoleRow>;
  const role = result.rows[0];
  if (!role) throw new Error('Impossible de vérifier le rôle PostgreSQL de l’application.');

  if (role.rolsuper || role.rolbypassrls) {
    const message =
      `Rôle PostgreSQL dangereux pour l'application : ${role.current_user} ` +
      `(superuser=${role.rolsuper}, bypassrls=${role.rolbypassrls}). ` +
      'Utiliser un compte non privilégié (kp_app), sans SUPERUSER ni BYPASSRLS.';
    if (nodeEnv === 'production') throw new Error(message);
    warn(`AVERTISSEMENT SÉCURITÉ : ${message}`);
  }
}