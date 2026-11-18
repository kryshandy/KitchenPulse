import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pool } from './db';

// Les tests appellent cette fonction : elle ne ferme jamais le pool.
export async function runMigrations(): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name       text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  const dir   = join(process.cwd(), 'migrations');
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const { rows } = await pool.query<{ name: string }>('SELECT name FROM schema_migrations');
  const done = new Set(rows.map(r => r.name));

  for (const file of files) {
    if (done.has(file)) continue;
    const sql    = readFileSync(join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log('✔ appliquée :', file);
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('✘ échec :', file, err);
      throw err;
    } finally {
      client.release();
    }
  }
}

// En ligne de commande, on garde le comportement historique : fermeture du pool et code d'erreur.
async function main() {
  try {
    await runMigrations();
  } catch {
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) void main();
