import type { TenantAccessRole } from './tenant';

export type ApiMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'OPTIONS';

export interface NonTenantRouteDefinition {
  method: ApiMethod;
  path: string;
  roles: readonly TenantAccessRole[];
}

// Registre des routes hors `tenantRouter`, pour la complétude de la documentation et des tests.
export const nonTenantRoutes: readonly NonTenantRouteDefinition[] = [
  { method: 'GET', path: '/health', roles: ['public'] },
  { method: 'GET', path: '/health/live', roles: ['public'] },

  { method: 'POST', path: '/api/v1/auth/register', roles: ['public'] },
  { method: 'POST', path: '/api/v1/auth/login', roles: ['public'] },
  { method: 'POST', path: '/api/v1/auth/refresh', roles: ['public'] },
  { method: 'POST', path: '/api/v1/auth/logout', roles: ['public'] },
  { method: 'GET', path: '/api/v1/auth/me', roles: ['authenticated'] },
  { method: 'POST', path: '/api/v1/auth/change-password', roles: ['authenticated'] },
  { method: 'POST', path: '/api/v1/auth/reset-password', roles: ['public'] },

  { method: 'GET', path: '/api/v1/restaurants', roles: ['public'] },
  { method: 'POST', path: '/api/v1/restaurants', roles: ['authenticated'] },
  { method: 'GET', path: '/api/v1/restaurants/mine', roles: ['authenticated'] },
  { method: 'GET', path: '/api/v1/r/:slug', roles: ['public'] },
  { method: 'POST', path: '/api/v1/invitations/:code/accept', roles: ['authenticated'] },
  { method: 'GET', path: '/api/v1/platform/restaurants', roles: ['platform_admin'] },
  { method: 'PATCH', path: '/api/v1/platform/restaurants/:id/status', roles: ['platform_admin'] },

  { method: 'GET', path: '/uploads/:restaurantId/dishes/:file', roles: ['public'] },
];

export const routeKey = (method: string, path: string): string => `${method.toUpperCase()} ${path}`;
