import { randomBytes } from 'node:crypto';
import { compare, hash, hashSync } from 'bcryptjs';
import type { Pool, PoolClient } from 'pg';
import { config } from '../../config';
import { pool } from '../../db';
import { AppError } from '../../shared/errors';
import { logger } from '../../shared/logger';
import { withTenant, type LocalRole } from '../../shared/tenant';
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

async function revokeAllSessions(client: Db, userId: string): Promise<void> {
  await client.query(
    'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
    [userId],
  );
}

// Changement de mot de passe connecté : bcrypt coût 12 + révocation de toutes les sessions.
export async function changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  if (newPassword === currentPassword) throw new AppError(400, 'invalid_password', 'Le nouveau mot de passe doit différer');
  if (newPassword.length < 10 || newPassword.length > 128) {
    throw new AppError(400, 'invalid_password', '10 caractères minimum, 128 maximum');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL FOR UPDATE',
      [userId],
    );
    if (!rows[0]) throw new AppError(401, 'invalid_token', 'Session invalide ou expirée');
    const ok = await compare(currentPassword, rows[0].password_hash);
    if (!ok) throw new AppError(400, 'invalid_current_password', 'Mot de passe actuel incorrect');

    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [userId, await hash(newPassword, BCRYPT_COST)]);
    await revokeAllSessions(client, userId);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface CreatedPasswordReset {
  resetCode: string;
  expiresAt: Date;
}

// Code à usage unique : 32 octets aléatoires, base64url ; seul le SHA-256 est stocké.
export async function createPasswordReset(
  restaurantId: string,
  actorUserId: string,
  actorRole: LocalRole,
  targetUserId: string,
): Promise<CreatedPasswordReset> {
  const resetCode = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(resetCode);
  const expiresAt = new Date(Date.now() + config.PASSWORD_RESET_TTL_MINUTES * 60_000);

  await withTenant(restaurantId, async client => {
    const target = await client.query<{ role: LocalRole; user_id: string }>(
      `SELECT m.role, m.user_id
         FROM memberships m
         JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.restaurant_id = $1 AND m.user_id = $2 AND m.is_active AND m.deleted_at IS NULL`,
      [restaurantId, targetUserId],
    );
    if (!target.rows[0]) throw new AppError(404, 'member_not_found', 'Membre introuvable');

    const targetRole = target.rows[0].role;
    if (actorRole === 'owner') {
      if (targetRole === 'owner' && targetUserId !== actorUserId) {
        throw new AppError(403, 'forbidden', 'Un propriétaire ne peut pas réinitialiser un autre propriétaire');
      }
    } else if (actorRole === 'manager') {
      if (!['waiter', 'cook', 'customer'].includes(targetRole)) {
        throw new AppError(403, 'forbidden', 'Un gérant ne peut réinitialiser que serveur, cuisinier et client');
      }
    } else {
      throw new AppError(403, 'forbidden', 'Accès refusé');
    }

    await client.query(
      'UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',
      [targetUserId],
    );
    await client.query(
      `INSERT INTO password_resets (user_id, token_hash, created_by, expires_at)
       VALUES ($1,$2,$3,$4)`,
      [targetUserId, tokenHash, actorUserId, expiresAt],
    );
  });

  logger.info('password_reset_created', {
    restaurantId,
    userId: targetUserId,
    createdBy: actorUserId,
    expiresAt,
    // Jamais resetCode / tokenHash dans les journaux.
  });
  return { resetCode, expiresAt };
}

// Réinitialisation publique atomique : inconnu, expiré ou utilisé = invalid_reset_code.
export async function resetPassword(code: string, newPassword: string): Promise<void> {
  if (newPassword.length < 10 || newPassword.length > 128) {
    throw new AppError(400, 'invalid_password', '10 caractères minimum, 128 maximum');
  }

  const invalidResetCode = () => new AppError(400, 'invalid_reset_code', 'Code de réinitialisation invalide');
  const tokenHash = hashToken(code);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; user_id: string; expires_at: Date; used_at: Date | null }>(
      `SELECT id, user_id, expires_at, used_at FROM password_resets WHERE token_hash=$1 FOR UPDATE`,
      [tokenHash],
    );
    const reset = rows[0];
    if (!reset || reset.used_at !== null || new Date(reset.expires_at).getTime() <= Date.now()) throw invalidResetCode();

    const user = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL',
      [reset.user_id],
    );
    if (!user.rows[0]) throw invalidResetCode();

    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [
      reset.user_id,
      await hash(newPassword, BCRYPT_COST),
    ]);
    await client.query('UPDATE password_resets SET used_at=now() WHERE id=$1', [reset.id]);
    await revokeAllSessions(client, reset.user_id);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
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