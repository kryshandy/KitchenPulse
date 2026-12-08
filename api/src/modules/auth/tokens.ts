import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../../config';

export function signAccessToken(userId: string, platformRole: string): string {
  return jwt.sign({ role: platformRole }, config.JWT_ACCESS_SECRET, {
    subject: userId,
    expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
    algorithm: 'HS256',
  });
}

export function verifyAccessToken(token: string): { sub: string; exp?: number } {
  const payload = jwt.verify(token, config.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  if (typeof payload === 'string' || !payload.sub) throw new Error('jeton invalide');
  return { sub: String(payload.sub), exp: typeof payload.exp === 'number' ? payload.exp : undefined };
}

export const newRefreshToken = (): string => randomBytes(48).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');