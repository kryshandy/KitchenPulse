import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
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
import { AppError, errorHandler, notFound } from './shared/errors';
import { logger, requestLogger } from './shared/logger';
import { tenantRouter } from './shared/tenant';
import { safeStaticUploadPath } from './shared/uploads';

export interface CreateAppOptions {
  cookieSecure?: boolean;
  trustProxy?: number;
  registerRoutes?: (app: Express) => void;
  webDistDir?: string;
}

// X-Request-Id : généré côté serveur ; jamais repris d'un en-tête client.
export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
};

function directoryExists(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function fileExists(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function hasHashedFileName(filePath: string): boolean {
  return /(?:-|\.)[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9]+$/.test(basename(filePath));
}

function isExcludedSpaPath(pathname: string): boolean {
  if (pathname === '/health' || pathname.startsWith('/health/')) return true;
  return ['/api', '/socket.io', '/uploads'].some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function resolveSpaCandidate(root: string, urlPath: string): string | undefined {
  try {
    const decoded = decodeURIComponent(urlPath);
    const relative = decoded.replace(/^\/+/, '');
    const candidate = resolve(root, relative);
    const rootWithSep = root.endsWith(sep) ? root : root + sep;
    if (candidate !== root && !candidate.startsWith(rootWithSep)) return undefined;
    return candidate;
  } catch {
    return undefined;
  }
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const cookieSecure = options.cookieSecure ?? config.COOKIE_SECURE;
  app.disable('x-powered-by');
  app.set('trust proxy', options.trustProxy ?? config.TRUST_PROXY);

  app.use(requestIdMiddleware);
  app.use(requestLogger);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      strictTransportSecurity: cookieSecure,
      contentSecurityPolicy: {
        useDefaults: true,
        // En HTTP local (COOKIE_SECURE=false), retire upgrade-insecure-requests pour éviter
        // que le navigateur ne demande les ressources du site en HTTPS.
        directives: {
          'upgrade-insecure-requests': cookieSecure ? [] : null,
        },
      },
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

  // Fichiers générés pour les plats : segments stricts, aucune traversée, cache immuable.
  app.get('/uploads/:restaurantId/dishes/:file', async (req, res) => {
    const restaurantId = String(req.params.restaurantId ?? '');
    const file = String(req.params.file ?? '');
    const absolutePath = safeStaticUploadPath(restaurantId, file);
    if (!absolutePath) throw new AppError(404, 'not_found', 'Fichier introuvable');

    let contents: Buffer;
    try {
      contents = await readFile(absolutePath);
    } catch {
      throw new AppError(404, 'not_found', 'Fichier introuvable');
    }

    const contentType = file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Type', contentType);
    res.send(contents);
  });

  options.registerRoutes?.(app);

  const webDistDirRaw = options.webDistDir ?? config.WEB_DIST_DIR;
  if (webDistDirRaw) {
    const webDistDir = resolve(webDistDirRaw);
    if (directoryExists(webDistDir)) {
      const indexPath = resolve(webDistDir, 'index.html');

      app.use(
        express.static(webDistDir, {
          index: false,
          setHeaders(res, filePath) {
            if (basename(filePath) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
            else if (hasHashedFileName(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          },
        }),
      );

      app.get(/.*/, (req, res, next) => {
        if (isExcludedSpaPath(req.path)) {
          next();
          return;
        }
        const candidate = resolveSpaCandidate(webDistDir, req.path);
        if (candidate && fileExists(candidate)) {
          next();
          return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexPath);
      });
    }
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
