import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from './errors';

export const validateBody = <T>(schema: ZodType<T>): RequestHandler => (req, _res, next) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const detail = parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new AppError(400, 'validation_error', detail);
  }
  req.body = parsed.data;
  next();
};