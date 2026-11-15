import { compare, hash, hashSync } from 'bcryptjs';
import type { Pool, PoolClient } from 'pg';
import { config } from '../../config';
import { pool } from '../../db';
import { AppError } from '../../shared/errors';
import type { RegisterInput } from './auth.schemas';
import { hashToken, newRefreshToken, signAccessToken } from './tokens';

const BCRYPT_COST = 12;
// Hachage factice : même durée de calcul que le compte existe ou non (ne révèle pas les comptes)
const DUMMY_HASH = hashSync('mot-de-passe-factice', BCRYPT_COST);

type Db = Pool | PoolClient;

export interface PublicUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  platformRole: string;
}

export interface SessionResult {
  user: PublicUser;
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpires: Date;
}

function toPublic(r: any): PublicUser {
  return {
    id: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    email: r.email,
    phone: r.phone,
    platformRole: r.platform_role,
  };
}

async function createSession(db: Db, userRow: any, userAgent?: string): Promise<SessionResult> {
  const refreshToken = newRefreshToken();
  const refreshExpires = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await db.query(
    'INSERT INTO sessions (user_id, token_hash, user_agent, expires_at) VALUES ($1, $2, $3, $4)',
    [userRow.id, hashToken(refreshToken), userAgent?.slice(0, 200) ?? null, refreshExpires],
  );
  return {
    user: toPublic(userRow),
    accessToken: signAccessToken(userRow.id, userRow.platform_role),
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken,
    refreshExpires,
  };
}

export async function registerUser(input: RegisterInput, userAgent?: string): Promise<SessionResult> {
  const passwordHash = await hash(input.password, BCRYPT_COST);
  let row: any;
  try {
    const result = await pool.query(
      `INSERT INTO users (email, phone, password_hash, first_name, last_name)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [input.email ?? null, input.phone ?? null, passwordHash, input.firstName, input.lastName],
    );
    row = result.rows[0];
  } catch (err: any) {
    if (err?.code === '23505') {
      throw new AppError(409, 'already_registered', 'Un compte existe déjà avec cet e-mail ou ce téléphone');
    }
    throw err;
  }
  return createSession(pool, row, userAgent);
}

export async function loginUser(identifier: string, password: string, userAgent?: string): Promise<SessionResult> {
  const { rows } = await pool.query(
    `SELECT * FROM users
     WHERE (email = $1 OR phone = $2) AND is_active AND deleted_at IS NULL
     LIMIT 1`,
    [identifier.toLowerCase(), identifier.replace(/ /g, '')],
  );
  const user = rows[0];
  const ok = await compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) throw new AppError(401, 'invalid_credentials', 'Identifiants incorrects');
  return createSession(pool, user, userAgent);
}

// Le jeton de rafraîchissement est à usage unique : chaque usage le remplace par un nouveau.
// S'il est présenté une deuxième fois (vol possible), toutes les sessions de la personne sont coupées.
export async function refreshSession(token: string | undefined, userAgent?: string): Promise<SessionResult> {
  if (!token) throw new AppError(401, 'no_refresh_token', 'Session absente');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id, user_id, expires_at, revoked_at FROM sessions WHERE token_hash = $1 FOR UPDATE',
      [hashToken(token)],
    );
    const s = rows[0];
    if (!s) throw new AppError(401, 'invalid_refresh_token', 'Session invalide');

    if (s.revoked_at) {
      await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [s.user_id]);
      await client.query('COMMIT');
      throw new AppError(401, 'refresh_token_reused', 'Session invalide, reconnectez-vous');
    }
    if (new Date(s.expires_at) < new Date()) throw new AppError(401, 'expired_refresh_token', 'Session expirée');

    const u = await client.query(
      'SELECT * FROM users WHERE id = $1 AND is_active AND deleted_at IS NULL',
      [s.user_id],
    );
    if (!u.rows[0]) throw new AppError(401, 'invalid_refresh_token', 'Session invalide');

    await client.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [s.id]);
    const result = await createSession(client, u.rows[0], userAgent);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function logoutSession(token: string | undefined): Promise<void> {
  if (!token) return;
  await pool.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(token)]);
}

export async function getUser(id: string): Promise<PublicUser> {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  if (!rows[0]) throw new AppError(404, 'user_not_found', 'Compte introuvable');
  return toPublic(rows[0]);
}