import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
// L'import de l'application monte toutes les routes et remplit le registre tenantRoutes.
import '../src/app';
import { tenantRoutes, type TenantAccessRole } from '../src/shared/tenant';

// Verrou de politique d'accès (T4, étape 2) — table ÉCRITE À LA MAIN, indépendante du registre.
// Toute modification d'accès à une route exige de modifier consciemment EXPECTED_POLICY :
// ce test compare les deux sens (route ou rôle en trop, route ou rôle manquant) et échoue sinon.
// Ne jamais générer cette table depuis tenantRoutes.
const EXPECTED_POLICY: Record<string, readonly TenantAccessRole[]> = {
  'PATCH /api/v1/r/:slug': ['owner', 'manager'],
  'GET /api/v1/r/:slug/me': ['authenticated'],
  'POST /api/v1/r/:slug/invitations': ['owner', 'manager'],
  'POST /api/v1/r/:slug/join': ['authenticated'],
  'GET /api/v1/r/:slug/members': ['owner', 'manager'],
  'PATCH /api/v1/r/:slug/members/:userId': ['owner', 'manager'],
  'POST /api/v1/r/:slug/members/:userId/password-reset': ['owner', 'manager'],
  // T4 — carte
  'GET /api/v1/r/:slug/categories': ['owner', 'manager', 'cook', 'waiter'],
  'POST /api/v1/r/:slug/categories': ['owner', 'manager'],
  'PATCH /api/v1/r/:slug/categories/:id': ['owner', 'manager'],
  'DELETE /api/v1/r/:slug/categories/:id': ['owner', 'manager'],
  'GET /api/v1/r/:slug/dishes': ['owner', 'manager', 'cook', 'waiter'],
  'POST /api/v1/r/:slug/dishes': ['owner', 'manager'],
  'PATCH /api/v1/r/:slug/dishes/:id': ['owner', 'manager', 'cook'],
  'PUT /api/v1/r/:slug/dishes/:id/image': ['owner', 'manager'],
  'DELETE /api/v1/r/:slug/dishes/:id/image': ['owner', 'manager'],
  'DELETE /api/v1/r/:slug/dishes/:id': ['owner', 'manager'],
  'GET /api/v1/r/:slug/menu': ['public'],
  // T5 — tables et QR codes
  'GET /api/v1/r/:slug/tables': ['owner', 'manager', 'waiter'],
  'POST /api/v1/r/:slug/tables': ['owner', 'manager'],
  'PATCH /api/v1/r/:slug/tables/:id': ['owner', 'manager'],
  'DELETE /api/v1/r/:slug/tables/:id': ['owner', 'manager'],
  'POST /api/v1/r/:slug/tables/:id/regenerate-token': ['owner', 'manager'],
  'GET /api/v1/r/:slug/tables/by-token/:token': ['public'],
  // T6 — commandes (public+optional = authentification facultative)
  'POST /api/v1/r/:slug/orders': ['public', 'optional'],
  'GET /api/v1/r/:slug/orders/track/:token': ['public'],
  'POST /api/v1/r/:slug/orders/track/:token/cancel': ['public'],
  'GET /api/v1/r/:slug/orders/mine': ['authenticated'],
  'GET /api/v1/r/:slug/orders': ['waiter', 'cook', 'manager', 'owner'],
  'GET /api/v1/r/:slug/orders/board': ['cook', 'waiter', 'manager', 'owner'],
  'GET /api/v1/r/:slug/stats': ['owner', 'manager'],
  'GET /api/v1/r/:slug/orders/:id': ['waiter', 'cook', 'manager', 'owner'],
  'PATCH /api/v1/r/:slug/orders/:id/status': ['owner', 'manager', 'waiter', 'cook'],
  // T7 — paiement en caisse
  'POST /api/v1/r/:slug/orders/track/:token/payments': ['public'],
  'POST /api/v1/r/:slug/orders/:id/payments': ['waiter', 'manager', 'owner'],
  'GET /api/v1/r/:slug/orders/:id/payments': ['waiter', 'manager', 'owner'],
  'PATCH /api/v1/r/:slug/payments/:id/confirm': ['waiter', 'manager', 'owner'],
  'PATCH /api/v1/r/:slug/payments/:id/cancel': ['waiter', 'manager', 'owner'],
};

// Clé canonique d'une route du registre, en chemin complet.
const routeKey = (method: string, path: string) => `${method} /api/v1/r/:slug${path}`;

test('politique d’accès : EXPECTED_POLICY correspond exactement à tenantRoutes', () => {
  const problems: string[] = [];

  const actual = new Map<string, readonly TenantAccessRole[]>();
  for (const route of tenantRoutes) {
    const key = routeKey(route.method, route.path);
    if (actual.has(key)) problems.push(`route en double dans le registre : ${key}`);
    if (new Set(route.roles).size !== route.roles.length) {
      problems.push(`rôle en double dans le registre pour ${key} : [${route.roles.join(', ')}]`);
    }
    actual.set(key, route.roles);
  }

  for (const [key, expectedRoles] of Object.entries(EXPECTED_POLICY)) {
    const actualRoles = actual.get(key);
    if (!actualRoles) {
      problems.push(`route manquante dans tenantRoutes : ${key} (attendu : [${expectedRoles.join(', ')}])`);
      continue;
    }
    const missing = expectedRoles.filter(role => !actualRoles.includes(role));
    const extra = actualRoles.filter(role => !expectedRoles.includes(role));
    if (missing.length > 0) {
      problems.push(`${key} — rôle(s) manquant(s) dans tenantRoutes : [${missing.join(', ')}]`);
    }
    if (extra.length > 0) {
      problems.push(`${key} — rôle(s) en trop dans tenantRoutes : [${extra.join(', ')}]`);
    }
  }

  for (const key of actual.keys()) {
    if (!(key in EXPECTED_POLICY)) {
      problems.push(`route en trop dans tenantRoutes (absente de EXPECTED_POLICY) : ${key}`);
    }
  }

  assert.deepEqual(
    problems,
    [],
    'Écart entre EXPECTED_POLICY (écrit à la main) et tenantRoutes — modifier consciemment EXPECTED_POLICY si le changement d’accès est voulu :\n' +
      problems.join('\n'),
  );
});
