import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { config } from './config';

// Pool du propriétaire des tables : réservé aux migrations, jamais utilisé par l'API.
const migrationPool = new Pool({ connectionString: config.MIGRATION_DATABASE_URL, max: 2 });

// Les tests appellent cette fonction : elle ne ferme jamais le pool.
export async function runMigrations(): Promise<void> {
  await migrationPool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  const dir   = join(process.cwd(), 'migrations');
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const { rows } = await migrationPool.query<{ name: string }>('SELECT name FROM schema_migrations');
  const done = new Set(rows.map(r => r.name));

  for (const file of files) {
    if (done.has(file)) continue;
    const sql    = readFileSync(join(dir, file), 'utf8');
    const client = await migrationPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log('✔ appliquée :', file);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error('✘ échec :', file, err);
      throw err;
    } finally {
      client.release();
    }
  }

  await applyAppDbPassword();
}

// Mot de passe de kp_app : valeur échappée avec escapeLiteral, jamais journalisée.
async function applyAppDbPassword(): Promise<void> {
  if (config.APP_DB_PASSWORD === undefined) return;
  const client = await migrationPool.connect();
  try {
    await client.query(`ALTER ROLE kp_app WITH LOGIN PASSWORD ${client.escapeLiteral(config.APP_DB_PASSWORD)}`);
  } finally {
    client.release();
  }
}

// En ligne de commande, on garde le comportement historique : fermeture du pool et code d'erreur.
async function main() {
  try {
    await runMigrations();
  } catch {
    process.exitCode = 1;
  } finally {
    await migrationPool.end();
  }
}

if (require.main === module) void main();
