import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from './errors';

function validationDetail(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues.map(i => `${i.path.map(String).join('.')}: ${i.message}`).join('; ');
}

export const validateBody = <T>(schema: ZodType<T>): RequestHandler => (req, _res, next) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, 'validation_error', validationDetail(parsed.error));
  }
  req.body = parsed.data;
  next();
};

export const validateParams = <T>(schema: ZodType<T>): RequestHandler => (req, _res, next) => {
  const parsed = schema.safeParse(req.params);
  if (!parsed.success) {
    throw new AppError(400, 'validation_error', validationDetail(parsed.error));
  }
  req.params = parsed.data as typeof req.params;
  next();
};

export const validateQuery = <T>(schema: ZodType<T>): RequestHandler => (req, _res, next) => {
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    throw new AppError(400, 'validation_error', validationDetail(parsed.error));
  }
  const query = req.query as Record<string, unknown>;
  for (const key of Object.keys(query)) delete query[key];
  Object.assign(query, parsed.data);
  next();
};