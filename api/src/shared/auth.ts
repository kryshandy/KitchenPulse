import type { RequestHandler } from 'express';
import { pool } from '../db';
import { verifyAccessToken } from '../modules/auth/tokens';
import { AppError } from './errors';

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; platformRole: string };
      requestId?: string;
    }
  }
}

// Le compte est relu en base à chaque requête : un compte désactivé est coupé immédiatement
export const authenticate: RequestHandler = async (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new AppError(401, 'unauthenticated', 'Authentification requise');
  }
  let sub: string;
  try {
    sub = verifyAccessToken(token).sub;
  } catch {
    throw new AppError(401, 'invalid_token', 'Session invalide ou expirée');
  }
  const { rows } = await pool.query(
    'SELECT id, platform_role FROM users WHERE id = $1 AND is_active AND deleted_at IS NULL',
    [sub],
  );
  if (!rows[0]) throw new AppError(401, 'invalid_token', 'Session invalide ou expirée');
  req.user = { id: rows[0].id, platformRole: rows[0].platform_role };
  next();
};

// Authentification facultative (commandes publiques) : sans en-tête Authorization, la requête
// continue en anonyme ; avec un en-tête présent mais invalide, refus 401 — jamais ignoré en silence.
export const optionalAuthenticate: RequestHandler = async (req, _res, next) => {
  if (req.headers.authorization === undefined) {
    next();
    return;
  }
  await authenticate(req, _res, next);
};

// Accès réservé à l'administration plateforme (rôle relu en base par authenticate)
export const requirePlatformAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.platformRole !== 'platform_admin') {
    throw new AppError(403, 'forbidden', 'Accès réservé à l’administration plateforme');
  }
  next();
};