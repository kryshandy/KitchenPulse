import type { ErrorRequestHandler, RequestHandler } from 'express';
import { logger } from './logger';

export class AppError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not_found', message: 'Route introuvable' });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = req.requestId;

  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }

  // Erreurs de lecture du corps de la requête (JSON invalide, corps trop gros...)
  const status = typeof err?.status === 'number' ? err.status : typeof err?.statusCode === 'number' ? err.statusCode : 500;
  const type = typeof err?.type === 'string' ? err.type : '';

  if (status === 413 || type === 'entity.too.large') {
    res.status(413).json({ error: 'payload_too_large', message: 'Corps de requête trop volumineux' });
    return;
  }
  if (status === 400 && (type === 'entity.parse.failed' || type === 'entity.parse')) {
    res.status(400).json({ error: 'invalid_json', message: 'JSON invalide' });
    return;
  }
  if (status >= 400 && status < 500) {
    if (status === 400 && type.startsWith('entity.')) {
      res.status(400).json({ error: 'invalid_json', message: 'JSON invalide' });
      return;
    }
    res.status(status).json({ error: 'bad_request', message: 'Requête invalide' });
    return;
  }

  logger.error('Unhandled error', {
    requestId,
    method: req.method,
    path: (req.originalUrl || req.url || req.path || '').split('?')[0],
    err,
  });
  res.status(500).json({ error: 'internal_error', requestId });
};