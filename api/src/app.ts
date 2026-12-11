import { randomUUID } from 'node:crypto';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import { pool } from './db';
import { authRouter } from './modules/auth/auth.routes';
import { invitationsRouter } from './modules/invitations/invitations.routes';
import './modules/members/members.routes';
import './modules/menu/menu.routes';
import './modules/tables/tables.routes';
import './modules/orders/orders.routes';
import './modules/payments/payments.routes';
import './modules/stats/stats.routes';
import {
  platformRestaurantsRouter,
  publicRestaurantsRouter,
  restaurantsRouter,
} from './modules/restaurants/restaurants.routes';
import { config } from './config';
import { corsMiddleware } from './shared/cors';
import { errorHandler, notFound } from './shared/errors';
import { logger, requestLogger } from './shared/logger';
import { tenantRouter } from './shared/tenant';

export interface CreateAppOptions {
  cookieSecure?: boolean;
  trustProxy?: number;
  registerRoutes?: (app: Express) => void;
}

// X-Request-Id : généré côté serveur ; jamais repris d'un en-tête client.
export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', options.trustProxy ?? config.TRUST_PROXY);

  app.use(requestIdMiddleware);
  app.use(requestLogger);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      strictTransportSecurity: options.cookieSecure ?? config.COOKIE_SECURE,
    }),
  );
  app.use(corsMiddleware);
  app.use(express.json({ limit: '100kb' }));

  app.get('/health/live', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: 'up' });
    } catch {
      logger.warn('Health check DB error');
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/restaurants', restaurantsRouter);
  // La fiche publique T1 conserve exactement son comportement : on la monte avant le router tenant.
  app.use('/api/v1/r', publicRestaurantsRouter);
  app.use('/api/v1/r/:slug', tenantRouter);
  app.use('/api/v1/invitations', invitationsRouter);
  app.use('/api/v1/platform/restaurants', platformRestaurantsRouter);

  options.registerRoutes?.(app);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
