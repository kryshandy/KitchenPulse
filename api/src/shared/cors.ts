import type { RequestHandler } from 'express';
import { isRealtimeOriginAllowed } from '../realtime/realtime';

export const CORS_METHODS = ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export const CORS_ALLOWED_HEADERS = ['Content-Type', 'Authorization', 'Idempotency-Key'] as const;

// CORS HTTP : même liste blanche que le temps réel ; jamais « * » ; origine non autorisée = aucun en-tête CORS.
export const corsMiddleware: RequestHandler = (req, res, next) => {
  const origin = req.get('origin');
  const allowed = origin === undefined ? true : isRealtimeOriginAllowed(origin);

  if (origin !== undefined && allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', CORS_METHODS.join(', '));
    res.setHeader('Access-Control-Allow-Headers', CORS_ALLOWED_HEADERS.join(', '));
    res.vary('Origin');
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
};
