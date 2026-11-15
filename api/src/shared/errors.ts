import type { ErrorRequestHandler, RequestHandler } from 'express';

export class AppError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not_found' });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  // Erreurs de lecture du corps de la requête (JSON invalide, corps trop gros...)
  if (typeof err?.status === 'number' && err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: 'bad_request' });
    return;
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'internal_error' });
};