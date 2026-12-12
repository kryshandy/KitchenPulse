import './setup';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { resetOrderRateLimitersForTests } from '../src/shared/rateLimit';
import {
  LOCAL_ROLES,
  tenantRoutes,
  tenantRouter,
  type LocalRole,
  type TenantRouteDefinition,
} from '../src/shared/tenant';
import {
  addMembership,
  createRestaurantWithOwner,
  insertTestUser,
  ownerPool,
  prepareTestDatabase,
  startTestServer,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

// T3 — isolation entre restaurants, générée depuis le registre tenantRoutes.
// Deux restaurants actifs A et B (un utilisateur par rôle local chacun), un brouillon,
// un suspendu, un platform_admin et un utilisateur sans adhésion (outsider).
// Exceptions explicites, héritées de T1/T2 et vérifiées comme telles ci-dessous :
// - la fiche publique GET /api/v1/r/:slug (T1) n'est pas une route tenant : elle est
//   montée avant tenantRouter et doit rester hors registre, seule exception admise
//   par le test de complétude ;
// - POST /join (T2) est un accès libre-service : tout utilisateur connecté peut y
//   adhérer comme customer, sans dépasser ce rôle (vérifié après coup).

type RoleUsers = Record<LocalRole, TestUser>;

interface FixtureRestaurant extends TestRestaurant {
  users: RoleUsers;
}

const { request, close } = startTestServer();

let a: FixtureRestaurant;
let b: FixtureRestaurant;
let draft: TestRestaurant;
let suspended: TestRestaurant;
let outsider: TestUser;
let candidate: TestUser;
let platformAdmin: TestUser;

const routeKey = (route: TenantRouteDefinition) => `${route.method} ${route.path}`;

// Numéros de table frais à chaque exemple POST /tables (l'unicité par restaurant est vérifiée en base).
let tableNumberCounter = 6000;
const nextTableNumber = () => ++tableNumberCounter;

async function buildExample(route: TenantRouteDefinition, slug: string, targetUserId: string) {
  // Le serveur de test partage une seule IP : sans réinitialisation, la limitation de débit
  // des POST /orders (testée dans orders.test.ts) masquerait les codes d'accès de la matrice.
  resetOrderRateLimitersForTests();
  const base = `/api/v1/r/${slug}`;
  const fixture = slug === a.slug ? a : slug === b.slug ? b : undefined;
  assert.ok(fixture, `restaurant de fixture introuvable pour le slug ${slug}`);

  // Les exemples T4 créent une ressource fraîche du restaurant visé (via son owner) à chaque appel :
  // la matrice rejoue la même route pour chaque rôle, y compris DELETE, sans dépendre de l'ordre.
  const createCategory = async (): Promise<string> => {
    const created = await request(`${base}/categories`, {
      method: 'POST',
      token: fixture.users.owner.token,
      body: { name: 'Iso matrix category', sortOrder: 1 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.category.id;
  };
  const createTable = async (): Promise<any> => {
    const created = await request(`${base}/tables`, {
      method: 'POST',
      token: fixture.users.owner.token,
      body: { number: nextTableNumber(), capacity: 4 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.table;
  };
  const createDish = async (): Promise<string> => {
    const categoryId = await createCategory();
    const created = await request(`${base}/dishes`, {
      method: 'POST',
      token: fixture.users.owner.token,
      body: { categoryId, name: 'Iso matrix dish', priceXaf: 3500 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.dish.id;
  };
  const createPublishedDish = async (): Promise<any> => {
    const categoryId = await createCategory();
    const created = await request(`${base}/dishes`, {
      method: 'POST',
      token: fixture.users.owner.token,
      body: { categoryId, name: 'Iso matrix dish', priceXaf: 3500, isPublished: true, isAvailable: true },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.dish;
  };
  const createOrder = async (): Promise<any> => {
    const table = await createTable();
    const dish = await createPublishedDish();
    const created = await request(`${base}/orders`, {
      method: 'POST',
      body: {
        serviceType: 'dine_in',
        tableToken: table.qrToken,
        guestName: 'Iso Guest',
        contactPhone: '+237690000001',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.order;
  };
  const createPayment = async (): Promise<any> => {
    const order = await createOrder();
    const created = await request(`${base}/orders/${order.id}/payments`, {
      method: 'POST',
      token: fixture.users.owner.token,
      body: { method: 'cash' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    return created.body.payment;
  };

  switch (routeKey(route)) {
    case 'PATCH ':
      return { path: base, body: { name: 'Iso restaurant patch' }, success: 200 };
    case 'GET /me':
      return { path: `${base}/me`, body: undefined, success: 200 };
    case 'GET /members':
      return { path: `${base}/members`, body: undefined, success: 200 };
    case 'POST /invitations':
      return { path: `${base}/invitations`, body: { role: 'waiter' }, success: 201 };
    case 'POST /join':
      return { path: `${base}/join`, body: undefined, success: 200 };
    case 'PATCH /members/:userId':
      // Cible : le serveur du restaurant visé, rôle inchangé (requête sans effet).
      return { path: `${base}/members/${targetUserId}`, body: { role: 'waiter' }, success: 200 };
    case 'POST /members/:userId/password-reset':
      return { path: `${base}/members/${targetUserId}/password-reset`, body: {}, success: 200 };
    case 'GET /categories':
      return { path: `${base}/categories`, body: undefined, success: 200 };
    case 'POST /categories':
      return { path: `${base}/categories`, body: { name: 'Iso matrix category', sortOrder: 1 }, success: 201 };
    case 'PATCH /categories/:id': {
      const categoryId = await createCategory();
      return { path: `${base}/categories/${categoryId}`, body: { sortOrder: 2 }, success: 200 };
    }
    case 'DELETE /categories/:id': {
      const categoryId = await createCategory();
      return { path: `${base}/categories/${categoryId}`, body: undefined, success: 200 };
    }
    case 'GET /dishes':
      return { path: `${base}/dishes`, body: undefined, success: 200 };
    case 'POST /dishes': {
      const categoryId = await createCategory();
      return {
        path: `${base}/dishes`,
        body: { categoryId, name: 'Iso matrix dish', priceXaf: 3500 },
        success: 201,
      };
    }
    case 'PATCH /dishes/:id': {
      // Corps limité à isAvailable : valable pour owner/manager comme pour le cuisinier.
      const dishId = await createDish();
      return { path: `${base}/dishes/${dishId}`, body: { isAvailable: true }, success: 200 };
    }
    case 'PUT /dishes/:id/image': {
      const dishId = await createDish();
      return {
        path: `${base}/dishes/${dishId}/image`,
        body: Buffer.from([0xff, 0xd8, 0xff]),
        success: 200,
      };
    }
    case 'DELETE /dishes/:id/image': {
      const dishId = await createDish();
      return { path: `${base}/dishes/${dishId}/image`, body: undefined, success: 204 };
    }
    case 'DELETE /dishes/:id': {
      const dishId = await createDish();
      return { path: `${base}/dishes/${dishId}`, body: undefined, success: 200 };
    }
    case 'GET /menu':
      return { path: `${base}/menu`, body: undefined, success: 200 };
    case 'GET /tables':
      return { path: `${base}/tables`, body: undefined, success: 200 };
    case 'POST /tables':
      return { path: `${base}/tables`, body: { number: nextTableNumber(), capacity: 4 }, success: 201 };
    case 'PATCH /tables/:id': {
      const table = await createTable();
      return { path: `${base}/tables/${table.id}`, body: { capacity: 6 }, success: 200 };
    }
    case 'DELETE /tables/:id': {
      const table = await createTable();
      return { path: `${base}/tables/${table.id}`, body: undefined, success: 200 };
    }
    case 'POST /tables/:id/regenerate-token': {
      const table = await createTable();
      return { path: `${base}/tables/${table.id}/regenerate-token`, body: undefined, success: 200 };
    }
    case 'GET /tables/by-token/:token': {
      const table = await createTable();
      return { path: `${base}/tables/by-token/${table.qrToken}`, body: undefined, success: 200 };
    }
    case 'POST /orders': {
      const table = await createTable();
      const dish = await createPublishedDish();
      return {
        path: `${base}/orders`,
        body: {
          serviceType: 'dine_in',
          tableToken: table.qrToken,
          guestName: 'Iso Guest',
          contactPhone: '+237690000001',
          items: [{ dishId: dish.id, quantity: 1 }],
        },
        success: 201,
      };
    }
    case 'GET /orders/track/:token': {
      const order = await createOrder();
      return { path: `${base}/orders/track/${order.trackToken}`, body: undefined, success: 200 };
    }
    case 'POST /orders/track/:token/cancel': {
      const order = await createOrder();
      return { path: `${base}/orders/track/${order.trackToken}/cancel`, body: undefined, success: 200 };
    }
    case 'GET /orders/mine':
      return { path: `${base}/orders/mine`, body: undefined, success: 200 };
    case 'GET /orders':
      return { path: `${base}/orders`, body: undefined, success: 200 };
    case 'GET /orders/board':
      return { path: `${base}/orders/board`, body: undefined, success: 200 };
    case 'GET /stats':
      return { path: `${base}/stats`, body: undefined, success: 200 };
    case 'GET /orders/:id': {
      const order = await createOrder();
      return { path: `${base}/orders/${order.id}`, body: undefined, success: 200 };
    }
    case 'PATCH /orders/:id/status': {
      const order = await createOrder();
      return { path: `${base}/orders/${order.id}/status`, body: { status: 'preparing' }, success: 200 };
    }
    case 'POST /orders/track/:token/payments': {
      const order = await createOrder();
      return { path: `${base}/orders/track/${order.trackToken}/payments`, body: { method: 'cash' }, success: 201 };
    }
    case 'POST /orders/:id/payments': {
      const order = await createOrder();
      return { path: `${base}/orders/${order.id}/payments`, body: { method: 'cash' }, success: 201 };
    }
    case 'GET /orders/:id/payments': {
      const order = await createOrder();
      return { path: `${base}/orders/${order.id}/payments`, body: undefined, success: 200 };
    }
    case 'PATCH /payments/:id/confirm': {
      const payment = await createPayment();
      return { path: `${base}/payments/${payment.id}/confirm`, body: undefined, success: 200 };
    }
    case 'PATCH /payments/:id/cancel': {
      const payment = await createPayment();
      return { path: `${base}/payments/${payment.id}/cancel`, body: undefined, success: 200 };
    }
    default:
      assert.fail(`route du registre sans exemple dans la matrice : ${routeKey(route)}`);
  }
}

// Le rôle figure-t-il dans la liste de la route ? 'authenticated' couvre tout compte connecté,
// 'public' couvre tout le monde, jeton ou non.
function isAllowed(route: TenantRouteDefinition, role: LocalRole): boolean {
  return route.roles.includes('public') || route.roles.includes('authenticated') || route.roles.includes(role);
}

async function makeRoleUsers(label: 'A' | 'B'): Promise<RoleUsers> {
  const users = {} as RoleUsers;
  for (const role of LOCAL_ROLES) {
    users[role] = await insertTestUser(uniqueEmail(`t3-${label}-${role}`), {
      firstName: `Iso${label}${role}`,
      lastName: `Fixture${label}`,
    });
  }
  return users;
}

test.before(async () => {
  await prepareTestDatabase();

  const aUsers = await makeRoleUsers('A');
  const bUsers = await makeRoleUsers('B');
  outsider = await insertTestUser(uniqueEmail('t3-outsider'), { firstName: 'IsoOutsider' });
  candidate = await insertTestUser(uniqueEmail('t3-candidate'), { firstName: 'IsoCandidate' });
  platformAdmin = await insertTestUser(uniqueEmail('t3-platform-admin'), {
    firstName: 'IsoPlatformAdmin',
    platformAdmin: true,
  });

  const createdA = await createRestaurantWithOwner(request, aUsers.owner, 'iso-active-a', 'active');
  a = { ...createdA, users: aUsers };
  const createdB = await createRestaurantWithOwner(request, bUsers.owner, 'iso-active-b', 'active');
  b = { ...createdB, users: bUsers };

  for (const restaurant of [a, b]) {
    for (const role of LOCAL_ROLES) {
      if (role !== 'owner') await addMembership(restaurant.id, restaurant.users[role].id, role);
    }
  }

  draft = await createRestaurantWithOwner(request, aUsers.owner, 'iso-draft-a', 'draft');
  await addMembership(draft.id, aUsers.manager.id, 'manager');
  await addMembership(draft.id, aUsers.waiter.id, 'waiter');

  suspended = await createRestaurantWithOwner(request, aUsers.owner, 'iso-suspended-a', 'suspended');
  await addMembership(suspended.id, aUsers.manager.id, 'manager');
  await addMembership(suspended.id, aUsers.waiter.id, 'waiter');
});

test.after(close);

// ---------------------------------------------------------------------------
// Complétude : aucune route sous /api/v1/r/:slug hors du registre tenantRoutes.
// Express 5 ne publie pas les chemins de montage (compilés dans des fermetures),
// donc double preuve : pile runtime de tenantRouter + scan des fichiers de routes.
// ---------------------------------------------------------------------------

const PUBLIC_DIRECT_ROUTE = 'GET /api/v1/r/:slug';

function findSrcDir(): string {
  const candidates = [join(process.cwd(), 'src'), join(process.cwd(), 'api', 'src')];
  const found = candidates.find(candidate => existsSync(candidate));
  assert.ok(found, 'dossier src/ introuvable depuis le répertoire courant');
  return found;
}

function listRouteFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listRouteFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.routes.ts')) files.push(full);
  }
  return files.sort();
}

// Retire les commentaires de fin de ligne (aucune chaîne des fichiers scannés ne contient '//').
function stripLineComments(content: string): string {
  return content
    .split('\n')
    .map(line => line.replace(/\/\/.*$/, ''))
    .join('\n');
}

function joinMount(mount: string, path: string): string {
  const cleanMount = mount.endsWith('/') ? mount.slice(0, -1) : mount;
  return path === '/' ? cleanMount : cleanMount + path;
}

function isTenantArea(fullPath: string): boolean {
  return fullPath === '/api/v1/r/:slug' || fullPath.startsWith('/api/v1/r/:slug/');
}

test('complétude : les routes montées sur tenantRouter correspondent exactement au registre', () => {
  interface RouteLayer {
    route?: { path: string; methods?: Record<string, boolean> };
  }
  const stack = (tenantRouter as unknown as { stack: RouteLayer[] }).stack;
  const runtimeKeys = stack
    .filter(layer => layer.route)
    .flatMap(layer =>
      Object.keys(layer.route!.methods ?? {})
        .filter(method => method !== 'head')
        .map(method => `${method.toUpperCase()} ${layer.route!.path}`),
    )
    .sort();
  const registryKeys = tenantRoutes.map(routeKey).sort();

  assert.equal(new Set(registryKeys).size, registryKeys.length, 'route en double dans le registre');
  assert.deepEqual(runtimeKeys, registryKeys);
});

test('complétude : aucun fichier de routes ne contourne defineTenantRoute sous /api/v1/r/:slug', () => {
  const srcDir = findSrcDir();
  const appContent = stripLineComments(readFileSync(join(srcDir, 'app.ts'), 'utf8'));

  // Montages déclarés dans app.ts : seuls publicRestaurantsRouter (fiche T1) et
  // tenantRouter peuvent vivre sous /api/v1/r...
  const mounts = new Map<string, string>();
  for (const match of appContent.matchAll(/\bapp\.use\(\s*['"`]([^'"`]+)['"`]\s*,\s*([A-Za-z_$][\w$]*)\s*\)/g)) {
    mounts.set(match[2], match[1]);
  }
  const tenantMounts = [...mounts.entries()]
    .filter(([, mount]) => mount === '/api/v1/r' || mount.startsWith('/api/v1/r/'))
    .map(([router, mount]) => `${mount} -> ${router}`)
    .sort();
  assert.deepEqual(tenantMounts, ['/api/v1/r -> publicRestaurantsRouter', '/api/v1/r/:slug -> tenantRouter']);

  const routeFiles = listRouteFiles(srcDir);
  const undeclared: string[] = [];
  const declared = new Set<string>();

  for (const file of routeFiles) {
    const content = stripLineComments(readFileSync(file, 'utf8'));
    const fileName = file.slice(srcDir.length + 1).replaceAll('\\', '/');

    for (const match of content.matchAll(
      /\bdefineTenantRoute\(\s*['"`](get|post|patch|put|delete)['"`]\s*,\s*['"`]([^'"`]+)['"`]/g,
    )) {
      const routeSuffix = match[2] === '/' ? '' : match[2];
      declared.add(`${match[1].toUpperCase()} ${routeSuffix}`);
    }

    const directCall =
      /\b((?:[A-Za-z_$][\w$]*Router)|router)\.(get|post|patch|put|delete|all|use|route)\s*\(\s*['"`]([^'"`]+)['"`]/g;
    for (const match of content.matchAll(directCall)) {
      const [, routerVar, method, path] = match;
      const mount = mounts.get(routerVar);
      if (!mount) {
        undeclared.push(`${fileName} : routeur ${routerVar} non monté dans app.ts (${method} '${path}')`);
        continue;
      }
      const fullPath = joinMount(mount, path);
      if (isTenantArea(fullPath) && `${method.toUpperCase()} ${fullPath}` !== PUBLIC_DIRECT_ROUTE) {
        undeclared.push(`${fileName} : ${method.toUpperCase()} ${fullPath} hors defineTenantRoute`);
      }
    }
  }

  // Routes déclarées directement sur l'app sous la zone tenant.
  for (const match of appContent.matchAll(
    /\bapp\.(get|post|patch|put|delete|all)\s*\(\s*['"`]([^'"`]+)['"`]/g,
  )) {
    if (isTenantArea(match[2])) undeclared.push(`app.ts : ${match[1].toUpperCase()} ${match[2]} hors defineTenantRoute`);
  }

  assert.deepEqual(undeclared, []);
  assert.deepEqual([...declared].sort(), tenantRoutes.map(routeKey).sort());
});

// ---------------------------------------------------------------------------
// Matrice automatique, générée depuis tenantRoutes.
// ---------------------------------------------------------------------------

test('matrice (a) : sur son restaurant, succès si et seulement si le rôle est dans la liste', async t => {
  for (const route of tenantRoutes) {
    for (const role of LOCAL_ROLES) {
      await t.test(`${routeKey(route)} — ${role}`, async () => {
        const example = await buildExample(route, a.slug, a.users.waiter.id);
        const r = await request(example.path, {
          method: route.method,
          token: a.users[role].token,
          body: example.body,
        });
        if (routeKey(route) === 'PATCH /orders/:id/status' && role === 'waiter') {
          // La route autorise le waiter en général (ready→served, served→closed), mais pas
          // received→preparing, réservé à cook/manager/owner : transition valide, rôle refusé.
          assert.equal(r.status, 403, JSON.stringify(r.body));
          assert.equal(r.body?.error, 'forbidden');
        } else if (isAllowed(route, role)) {
          assert.equal(r.status, example.success, JSON.stringify(r.body));
        } else {
          assert.equal(r.status, 403, JSON.stringify(r.body));
          assert.equal(r.body?.error, 'forbidden');
        }
      });
    }
  }
});

// Liste explicite des routes publiques du registre : le menu public T4 et la résolution QR T5.
// La fiche publique GET /api/v1/r/:slug reste hors registre, testée séparément ci-dessous.
const PUBLIC_ROUTE_KEYS = new Set<string>([
  'GET /menu',
  'GET /tables/by-token/:token',
  'POST /orders',
  'GET /orders/track/:token',
  'POST /orders/track/:token/cancel',
  'POST /orders/track/:token/payments',
]);

test('matrice (c) : sans jeton, 401 sauf routes publiques explicites', async t => {
  const registryPublicKeys = tenantRoutes
    .filter(route => route.roles.includes('public'))
    .map(routeKey)
    .sort();
  assert.deepEqual([...PUBLIC_ROUTE_KEYS].sort(), registryPublicKeys);

  for (const route of tenantRoutes) {
    await t.test(`${routeKey(route)} — anonyme`, async () => {
      const example = await buildExample(route, a.slug, a.users.waiter.id);
      const r = await request(example.path, { method: route.method, body: example.body });
      if (PUBLIC_ROUTE_KEYS.has(routeKey(route))) {
        assert.equal(r.status, example.success, JSON.stringify(r.body));
      } else {
        assert.equal(r.status, 401, JSON.stringify(r.body));
        assert.equal(r.body?.error, 'unauthenticated');
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Fuites de données (avant la matrice croisée : /join y ajoute des adhésions customer).
// ---------------------------------------------------------------------------

test('fuites : la liste des membres de A ne contient aucun identifiant de B', async () => {
  const r = await request(`/api/v1/r/${a.slug}/members`, { token: a.users.owner.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const ids = (r.body.members as Array<{ id: string }>).map(member => member.id).sort();
  assert.deepEqual(ids, Object.values(a.users).map(user => user.id).sort());

  const serialized = JSON.stringify(r.body);
  for (const bUser of Object.values(b.users)) assert.ok(!serialized.includes(bUser.id), 'identifiant B dans la liste A');
  assert.ok(!serialized.includes(b.id), 'id du restaurant B dans la liste A');
  assert.ok(!serialized.includes(b.slug), 'slug du restaurant B dans la liste A');
  assert.ok(!serialized.includes('IsoBowner'), 'nom d’un utilisateur B dans la liste A');
});

test('fuites : la liste des membres de B ne contient aucun identifiant de A', async () => {
  const r = await request(`/api/v1/r/${b.slug}/members`, { token: b.users.manager.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const ids = (r.body.members as Array<{ id: string }>).map(member => member.id).sort();
  assert.deepEqual(ids, Object.values(b.users).map(user => user.id).sort());

  const serialized = JSON.stringify(r.body);
  for (const aUser of Object.values(a.users)) assert.ok(!serialized.includes(aUser.id), 'identifiant A dans la liste B');
  assert.ok(!serialized.includes(a.id), 'id du restaurant A dans la liste B');
  assert.ok(!serialized.includes(a.slug), 'slug du restaurant A dans la liste B');
});

test('fuites : un identifiant de B sous le slug de A donne 404, indiscernable d’un inconnu', async () => {
  const patch = (token: string, userId: string) =>
    request(`/api/v1/r/${a.slug}/members/${userId}`, {
      method: 'PATCH',
      token,
      body: { isActive: false },
    });

  const bWaiter = await patch(a.users.owner.token, b.users.waiter.id);
  assert.equal(bWaiter.status, 404, JSON.stringify(bWaiter.body));
  assert.equal(bWaiter.body?.error, 'member_not_found');

  const bOwner = await patch(a.users.manager.token, b.users.owner.id);
  assert.equal(bOwner.status, 404, JSON.stringify(bOwner.body));

  const unknown = await patch(a.users.owner.token, '00000000-0000-4000-8000-000000000000');
  assert.equal(unknown.status, 404, JSON.stringify(unknown.body));
  assert.deepEqual(unknown.body, bWaiter.body);

  // Aucune route tenant ne prend un identifiant d'invitation : présenté comme userId
  // sous le slug de A, il est introuvable de la même façon (l'invitation appartient à B).
  const invitation = await request(`/api/v1/r/${b.slug}/invitations`, {
    method: 'POST',
    token: b.users.owner.token,
    body: { role: 'waiter' },
  });
  assert.equal(invitation.status, 201, JSON.stringify(invitation.body));
  const invitationId = await patch(a.users.owner.token, invitation.body.invitation.id);
  assert.equal(invitationId.status, 404, JSON.stringify(invitationId.body));
  assert.deepEqual(invitationId.body, bWaiter.body);
  assert.ok(!JSON.stringify(invitationId.body).includes(b.slug));
});

test('invitation de B : acceptée, elle n’ouvre aucun droit sur A', async () => {
  const invitation = await request(`/api/v1/r/${b.slug}/invitations`, {
    method: 'POST',
    token: b.users.owner.token,
    body: { role: 'cook' },
  });
  assert.equal(invitation.status, 201, JSON.stringify(invitation.body));

  const accepted = await request(`/api/v1/invitations/${invitation.body.invitation.code}/accept`, {
    method: 'POST',
    token: candidate.token,
  });
  assert.equal(accepted.status, 201, JSON.stringify(accepted.body));
  assert.equal(accepted.body.membership.slug, b.slug);
  assert.equal(accepted.body.membership.role, 'cook');

  const onA = await request(`/api/v1/r/${a.slug}/members`, { token: candidate.token });
  assert.equal(onA.status, 403, JSON.stringify(onA.body));
});

// ---------------------------------------------------------------------------
// Matrice croisée.
// ---------------------------------------------------------------------------

test('matrice (b) : même requête avec le slug de l’autre restaurant, jamais de succès personnel', async t => {
  for (const route of tenantRoutes) {
    for (const role of LOCAL_ROLES) {
      await t.test(`${routeKey(route)} — ${role} de A sur B`, async () => {
        const example = await buildExample(route, b.slug, b.users.waiter.id);
        const r = await request(example.path, {
          method: route.method,
          token: a.users[role].token,
          body: example.body,
        });

        if (routeKey(route) === 'POST /join') {
          // Exception self-service T2 : adhésion customer libre sur un restaurant actif,
          // mais aucun accès personnel derrière (vérifié juste après).
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.equal(r.body.membership.role, 'customer');
          assert.equal(r.body.membership.id, a.users[role].id);
          const members = await request(`/api/v1/r/${b.slug}/members`, { token: a.users[role].token });
          assert.equal(members.status, 403, JSON.stringify(members.body));
          return;
        }

        if (route.roles.includes('public')) {
          // Route publique (menu T4, commandes T6) : accessible depuis n'importe quel slug actif.
          assert.equal(r.status, example.success, JSON.stringify(r.body));
          return;
        }

        if (routeKey(route) === 'GET /me') {
          // GET /me : identité restaurant B + rôle actif B éventuel, jamais de donnée A.
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.equal(r.body.restaurant.slug, b.slug);
          assert.ok(['owner', 'manager', 'waiter', 'cook', 'customer', null].includes(r.body.role));
          const serialized = JSON.stringify(r.body);
          assert.ok(!serialized.includes(a.slug), `slug A exposé : ${serialized}`);
          assert.ok(!serialized.includes(a.id), `id A exposé : ${serialized}`);
          return;
        }

        if (route.roles.includes('authenticated')) {
          // GET /orders/mine : un connecté d'un autre restaurant ne voit que ses propres commandes.
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.ok(Array.isArray(r.body.orders), JSON.stringify(r.body));
          assert.ok(
            r.body.orders.every((order: any) => order.customerId === a.users[role].id),
            `commandes d'un autre utilisateur exposées : ${JSON.stringify(r.body)}`,
          );
          return;
        }

        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.equal(r.body?.error, 'forbidden');
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Statuts, non-membre et admin plateforme.
// ---------------------------------------------------------------------------

test('visibilité : non-membre actif = 403, brouillon = 404, suspendu = 404 sauf admin', async () => {
  const staffOnActive = await request(`/api/v1/r/${a.slug}/invitations`, {
    method: 'POST',
    token: outsider.token,
    body: { role: 'waiter' },
  });
  assert.equal(staffOnActive.status, 403, JSON.stringify(staffOnActive.body));

  const onDraft = await request(`/api/v1/r/${draft.slug}/members`, { token: outsider.token });
  assert.equal(onDraft.status, 404, JSON.stringify(onDraft.body));

  const onDraftJoin = await request(`/api/v1/r/${draft.slug}/join`, {
    method: 'POST',
    token: outsider.token,
  });
  assert.equal(onDraftJoin.status, 404, JSON.stringify(onDraftJoin.body));

  // Brouillon : les membres passent resolveTenant, puis requireRole tranche.
  const managerDraft = await request(`/api/v1/r/${draft.slug}/members`, { token: a.users.manager.token });
  assert.equal(managerDraft.status, 200, JSON.stringify(managerDraft.body));
  const waiterDraft = await request(`/api/v1/r/${draft.slug}/members`, { token: a.users.waiter.token });
  assert.equal(waiterDraft.status, 404, JSON.stringify(waiterDraft.body));

  // Suspendu : 404 pour les membres, 200 pour le seul admin plateforme.
  for (const role of ['owner', 'manager', 'waiter'] as const) {
    const r = await request(`/api/v1/r/${suspended.slug}/members`, { token: a.users[role].token });
    assert.equal(r.status, 404, `${role}: ${JSON.stringify(r.body)}`);
  }
  const adminSuspended = await request(`/api/v1/r/${suspended.slug}/members`, { token: platformAdmin.token });
  assert.equal(adminSuspended.status, 200, JSON.stringify(adminSuspended.body));

  // L'admin plateforme n'a aucun passe-droit sur un restaurant actif ou brouillon.
  const adminActive = await request(`/api/v1/r/${a.slug}/members`, { token: platformAdmin.token });
  assert.equal(adminActive.status, 403, JSON.stringify(adminActive.body));
  const adminDraft = await request(`/api/v1/r/${draft.slug}/members`, { token: platformAdmin.token });
  assert.equal(adminDraft.status, 404, JSON.stringify(adminDraft.body));
});

test('join : adhésion customer libre, puis toujours aucun accès personnel', async () => {
  const joined = await request(`/api/v1/r/${a.slug}/join`, { method: 'POST', token: candidate.token });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal(joined.body.membership.role, 'customer');

  const members = await request(`/api/v1/r/${a.slug}/members`, { token: candidate.token });
  assert.equal(members.status, 403, JSON.stringify(members.body));

  await ownerPool.query('DELETE FROM memberships WHERE restaurant_id = $1 AND user_id = $2', [a.id, candidate.id]);
  const afterRemoval = await request(`/api/v1/r/${a.slug}/members`, { token: candidate.token });
  assert.equal(afterRemoval.status, 403, JSON.stringify(afterRemoval.body));
});

test('fiche publique (hors registre) : actif seulement, sans jeton', async () => {
  const active = await request(`/api/v1/r/${a.slug}`);
  assert.equal(active.status, 200, JSON.stringify(active.body));
  assert.equal(active.body.restaurant.id, a.id);

  const draftView = await request(`/api/v1/r/${draft.slug}`);
  assert.equal(draftView.status, 404, JSON.stringify(draftView.body));

  const suspendedView = await request(`/api/v1/r/${suspended.slug}`);
  assert.equal(suspendedView.status, 404, JSON.stringify(suspendedView.body));

  const memberDraftView = await request(`/api/v1/r/${draft.slug}`, { token: a.users.owner.token });
  assert.equal(memberDraftView.status, 404, JSON.stringify(memberDraftView.body));
});
