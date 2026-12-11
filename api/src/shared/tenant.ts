import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../db';
import { authenticate, optionalAuthenticate } from './auth';
import { AppError } from './errors';

// Rôles locaux : jamais stockés dans le jeton, toujours relus dans memberships.
export const LOCAL_ROLES = ['owner', 'manager', 'waiter', 'cook', 'customer'] as const;
export type LocalRole = (typeof LOCAL_ROLES)[number];

// Les pseudo-rôles servent à déclarer explicitement le niveau d'accès de chaque route.
// 'optional' est un modificateur de 'public' : authentification facultative (jeton invalide = 401).
export const TENANT_ACCESS_ROLES = [...LOCAL_ROLES, 'public', 'optional', 'authenticated', 'platform_admin'] as const;
export type TenantAccessRole = (typeof TENANT_ACCESS_ROLES)[number];

export type TenantStatus = 'draft' | 'pending_review' | 'active' | 'suspended' | 'closed';
export type TenantMethod = 'get' | 'post' | 'patch' | 'put' | 'delete';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
}

export interface Member {
  userId: string;
  role: LocalRole;
  isActive: boolean;
}

export interface TenantRouteDefinition {
  method: Uppercase<TenantMethod>;
  path: string;
  roles: readonly TenantAccessRole[];
}

declare global {
  namespace Express {
    interface Request {
      tenant?: Tenant;
      member?: Member;
    }
  }
}

// Registre consommé par T3 pour parcourir toutes les routes /api/v1/r/:slug/... existantes.
export const tenantRoutes: TenantRouteDefinition[] = [];
export const tenantRouter = Router({ mergeParams: true });

const slugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,40}$/);
const notFound = () => new AppError(404, 'not_found', 'Restaurant introuvable');

// Une adhésion inactive ou supprimée est traitée comme absente.
export async function loadMembership(restaurantId: string, userId: string): Promise<Member | undefined> {
  const { rows } = await pool.query<{ user_id: string; role: LocalRole; is_active: boolean }>(
    `SELECT user_id, role, is_active
       FROM memberships
      WHERE restaurant_id = $1 AND user_id = $2
        AND is_active AND deleted_at IS NULL`,
    [restaurantId, userId],
  );
  const row = rows[0];
  return row ? { userId: row.user_id, role: row.role, isActive: row.is_active } : undefined;
}

export const resolveTenant: RequestHandler = async (req, _res, next) => {
  const parsed = slugSchema.safeParse(req.params.slug);
  if (!parsed.success) throw notFound();

  const { rows } = await pool.query<Tenant>(
    `SELECT id, slug, name, status
       FROM restaurants
      WHERE slug = $1 AND deleted_at IS NULL`,
    [parsed.data],
  );
  const tenant = rows[0];
  if (!tenant) throw notFound();
  req.tenant = tenant;

  // Le rôle est relu ici pour la visibilité, puis relu à nouveau dans requireRole.
  if (req.user) req.member = await loadMembership(tenant.id, req.user.id);

  const isPlatformAdmin = req.user?.platformRole === 'platform_admin';
  if (tenant.status === 'suspended' || tenant.status === 'closed') {
    // Même un membre ne voit pas un restaurant suspendu/fermé : seul l'admin plateforme peut intervenir.
    if (!isPlatformAdmin) throw notFound();
  } else if (tenant.status === 'draft' || tenant.status === 'pending_review') {
    // Un admin plateforme non membre ne révèle pas l'existence d'un brouillon.
    if (!req.member) throw notFound();
  }

  next();
};

export function requireRole(...roles: readonly TenantAccessRole[]): RequestHandler {
  return async (req, _res, next) => {
    const tenant = req.tenant;
    if (!tenant) throw notFound();

    if (roles.includes('public')) {
      next();
      return;
    }
    if (!req.user) throw new AppError(401, 'unauthenticated', 'Authentification requise');

    // Relecture systématique : une adhésion retirée coupe immédiatement une session déjà ouverte.
    const member = await loadMembership(tenant.id, req.user.id);
    req.member = member;

    const restricted = tenant.status === 'suspended' || tenant.status === 'closed';
    if (restricted && req.user.platformRole === 'platform_admin') {
      next();
      return;
    }
    if (roles.includes('platform_admin') && req.user.platformRole === 'platform_admin') {
      next();
      return;
    }
    if (roles.includes('authenticated')) {
      next();
      return;
    }
    if (member && roles.includes(member.role)) {
      next();
      return;
    }
    if (tenant.status !== 'active') throw notFound();
    throw new AppError(403, 'forbidden', 'Accès refusé');
  };
}

// Helper de déclaration : registre + montage des middlewares de sécurité dans un seul geste.
export function defineTenantRoute(
  method: TenantMethod,
  path: string,
  roles: readonly TenantAccessRole[],
  ...handlers: RequestHandler[]
): void {
  const routePath = path === '/' ? '' : path;
  tenantRoutes.push({ method: method.toUpperCase() as Uppercase<TenantMethod>, path: routePath, roles: [...roles] });
  const chain: RequestHandler[] = roles.includes('public')
    ? roles.includes('optional')
      ? [optionalAuthenticate]
      : []
    : [authenticate];
  chain.push(resolveTenant, requireRole(...roles), ...handlers);
  (tenantRouter[method] as (routePath: string, ...middlewares: RequestHandler[]) => void)(routePath, ...chain);
}

// Prévu pour la RLS : toutes les écritures métier passent par une transaction avec ce réglage local.
export async function withTenant<T>(
  restaurantId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.restaurant_id', $1, true)", [restaurantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
