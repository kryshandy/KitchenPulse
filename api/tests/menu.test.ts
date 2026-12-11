import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { LocalRole } from '../src/shared/tenant';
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

// T4 — carte : catégories et plats des deux restaurants actifs A et B, menu public.

const { request, close } = startTestServer();

type RoleUsers = Record<LocalRole, TestUser>;
interface FixtureRestaurant extends TestRestaurant {
  users: RoleUsers;
}

let a: FixtureRestaurant;
let b: FixtureRestaurant;
let draft: TestRestaurant;
let suspended: TestRestaurant;
let deletedRestaurant: TestRestaurant;
let outsider: TestUser;

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';

async function makeRoleUsers(label: string): Promise<RoleUsers> {
  const users = {} as RoleUsers;
  for (const role of ['owner', 'manager', 'waiter', 'cook', 'customer'] as const) {
    users[role] = await insertTestUser(uniqueEmail(`t4-${label}-${role}`), {
      firstName: `Menu${label}${role}`,
      lastName: 'Fixture',
    });
  }
  return users;
}

test.before(async () => {
  await prepareTestDatabase();
  const aUsers = await makeRoleUsers('A');
  const bUsers = await makeRoleUsers('B');
  outsider = await insertTestUser(uniqueEmail('t4-outsider'), { firstName: 'MenuOutsider' });

  a = { ...(await createRestaurantWithOwner(request, aUsers.owner, 'menu-active-a', 'active')), users: aUsers };
  b = { ...(await createRestaurantWithOwner(request, bUsers.owner, 'menu-active-b', 'active')), users: bUsers };
  for (const restaurant of [a, b]) {
    for (const role of ['manager', 'waiter', 'cook', 'customer'] as const) {
      await addMembership(restaurant.id, restaurant.users[role].id, role);
    }
  }

  draft = await createRestaurantWithOwner(request, aUsers.owner, 'menu-draft-a', 'draft');
  suspended = await createRestaurantWithOwner(request, aUsers.owner, 'menu-susp-a', 'suspended');
  deletedRestaurant = await createRestaurantWithOwner(request, aUsers.owner, 'menu-deleted-a', 'active');
});

test.after(close);

async function mustCreateCategory(restaurant: FixtureRestaurant, token: string, body: unknown): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/categories`, { method: 'POST', token, body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.category;
}

async function mustCreateDish(restaurant: FixtureRestaurant, token: string, body: unknown): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/dishes`, { method: 'POST', token, body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.dish;
}

async function listCategories(restaurant: FixtureRestaurant, token: string): Promise<any[]> {
  const r = await request(`/api/v1/r/${restaurant.slug}/categories`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.categories;
}

async function listDishes(restaurant: FixtureRestaurant, token: string, categoryId?: string): Promise<any[]> {
  const path = categoryId
    ? `/api/v1/r/${restaurant.slug}/dishes?categoryId=${categoryId}`
    : `/api/v1/r/${restaurant.slug}/dishes`;
  const r = await request(path, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.dishes;
}

// ---------------------------------------------------------------------------
// Catégories : CRUD et accès
// ---------------------------------------------------------------------------

test('catégories : CRUD par le propriétaire', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Plats A owner', sortOrder: 3 });
  assert.equal(category.name, 'Plats A owner');
  assert.equal(category.sortOrder, 3);
  assert.ok(!( 'restaurant_id' in category) && !('deleted_at' in category));

  const listed = await listCategories(a, a.users.owner.token);
  assert.ok(listed.some(c => c.id === category.id));

  const patched = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { name: 'Plats A owner modifiés', sortOrder: 4 },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.category.name, 'Plats A owner modifiés');
  assert.equal(patched.body.category.sortOrder, 4);

  const removed = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.ok(!(await listCategories(a, a.users.owner.token)).some(c => c.id === category.id));
});

test('catégories : CRUD par le gérant', async () => {
  const category = await mustCreateCategory(a, a.users.manager.token, { name: 'Plats A manager' });
  assert.equal(category.sortOrder, 0);

  const patched = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'PATCH',
    token: a.users.manager.token,
    body: { sortOrder: 9 },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.category.sortOrder, 9);
  assert.equal(patched.body.category.name, 'Plats A manager');

  const removed = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
});

test('catégories : lecture cook/waiter, customer refusé en lecture', async () => {
  await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie lecture' });
  for (const role of ['cook', 'waiter'] as const) {
    const r = await request(`/api/v1/r/${a.slug}/categories`, { token: a.users[role].token });
    assert.equal(r.status, 200, `${role}: ${JSON.stringify(r.body)}`);
  }
  const customer = await request(`/api/v1/r/${a.slug}/categories`, { token: a.users.customer.token });
  assert.equal(customer.status, 403);
  assert.equal(customer.body.error, 'forbidden');
});

test('catégories : écritures refusées au cook, au waiter et au customer', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie protégée' });
  for (const role of ['cook', 'waiter', 'customer'] as const) {
    const token = a.users[role].token;
    const post = await request(`/api/v1/r/${a.slug}/categories`, {
      method: 'POST',
      token,
      body: { name: 'Tentative interdite' },
    });
    assert.equal(post.status, 403, `${role} POST: ${JSON.stringify(post.body)}`);

    const patch = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
      method: 'PATCH',
      token,
      body: { name: 'Tentative interdite' },
    });
    assert.equal(patch.status, 403, `${role} PATCH: ${JSON.stringify(patch.body)}`);

    const del = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, { method: 'DELETE', token });
    assert.equal(del.status, 403, `${role} DELETE: ${JSON.stringify(del.body)}`);
  }
});

test('catégories : validation stricte (nom, sortOrder, champ inconnu, PATCH vide)', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie validation' });
  const invalidBodies: unknown[] = [
    {},
    { name: '' },
    { name: '   ' },
    { name: 'x'.repeat(81) },
    { name: 'Valide', sortOrder: -1 },
    { name: 'Valide', sortOrder: 1.5 },
    { name: 'Valide', sortOrder: 10_001 },
    { name: 'Valide', champInconnu: true },
    { sortOrder: '3' },
  ];
  for (const body of invalidBodies) {
    const r = await request(`/api/v1/r/${a.slug}/categories`, { method: 'POST', token: a.users.owner.token, body });
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }

  const emptyPatch = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: {},
  });
  assert.equal(emptyPatch.status, 400);
  assert.equal(emptyPatch.body.error, 'validation_error');

  const boundary = await mustCreateCategory(a, a.users.owner.token, { name: 'n'.repeat(80), sortOrder: 10_000 });
  assert.equal(boundary.sortOrder, 10_000);
});

test('catégories : identifiant inconnu = 404 category_not_found', async () => {
  const patch = await request(`/api/v1/r/${a.slug}/categories/${UNKNOWN_UUID}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { name: 'Fantôme' },
  });
  assert.equal(patch.status, 404);
  assert.equal(patch.body.error, 'category_not_found');

  const del = await request(`/api/v1/r/${a.slug}/categories/${UNKNOWN_UUID}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(del.status, 404);
  assert.deepEqual(del.body, patch.body);
});

test('catégories : la catégorie de B sous le slug de A donne 404 (PATCH et DELETE)', async () => {
  const categoryB = await mustCreateCategory(b, b.users.owner.token, { name: 'Catégorie B isolée' });

  const patch = await request(`/api/v1/r/${a.slug}/categories/${categoryB.id}`, {
    method: 'PATCH',
    token: a.users.manager.token,
    body: { name: 'Détournement' },
  });
  assert.equal(patch.status, 404, JSON.stringify(patch.body));
  assert.equal(patch.body.error, 'category_not_found');

  const del = await request(`/api/v1/r/${a.slug}/categories/${categoryB.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(del.status, 404, JSON.stringify(del.body));
  assert.deepEqual(del.body, patch.body);

  const stillThere = await listCategories(b, b.users.owner.token);
  assert.ok(stillThere.some(c => c.id === categoryB.id && c.name === 'Catégorie B isolée'));
});

test('catégories : suppression refusée (409) tant qu’il reste des plats non supprimés', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie avec plats' });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Plat bloquant',
    priceXaf: 2500,
  });

  const refused = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error, 'category_in_use');
  assert.ok((await listCategories(a, a.users.owner.token)).some(c => c.id === category.id));

  // Une fois le plat supprimé (doucement), la catégorie peut partir.
  const dishDeleted = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(dishDeleted.status, 200, JSON.stringify(dishDeleted.body));

  const accepted = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
});

test('catégories : une catégorie supprimée est invisible et ne peut plus recevoir de plat', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie supprimée' });
  const del = await request(`/api/v1/r/${a.slug}/categories/${category.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.ok(!(await listCategories(a, a.users.owner.token)).some(c => c.id === category.id));

  const dish = await request(`/api/v1/r/${a.slug}/dishes`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { categoryId: category.id, name: 'Plat orphelin', priceXaf: 1000 },
  });
  assert.equal(dish.status, 404, JSON.stringify(dish.body));
  assert.equal(dish.body.error, 'category_not_found');
});

// ---------------------------------------------------------------------------
// Plats : CRUD et accès
// ---------------------------------------------------------------------------

test('plats : CRUD par le propriétaire, valeurs par défaut respectées', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie plats owner' });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Poulet DG',
    description: 'Plantain mûr, poulet fumé',
    priceXaf: 3500,
    prepMinutes: 25,
  });
  assert.equal(dish.categoryId, category.id);
  assert.equal(dish.isAvailable, true);
  assert.equal(dish.isPublished, false);
  assert.equal(dish.imageKey, null);
  assert.equal(dish.prepMinutes, 25);
  assert.ok(!('restaurant_id' in dish) && !('deleted_at' in dish));

  const patched = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { name: 'Poulet DG royal', priceXaf: 4000, prepMinutes: null, description: null, isPublished: true },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.dish.name, 'Poulet DG royal');
  assert.equal(patched.body.dish.priceXaf, 4000);
  assert.equal(patched.body.dish.prepMinutes, null);
  assert.equal(patched.body.dish.description, null);
  assert.equal(patched.body.dish.isPublished, true);

  const removed = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
});

test('plats : CRUD par le gérant, publication incluse', async () => {
  const category = await mustCreateCategory(a, a.users.manager.token, { name: 'Catégorie plats manager' });
  const dish = await mustCreateDish(a, a.users.manager.token, {
    categoryId: category.id,
    name: 'Plat du gérant',
    priceXaf: 1000,
    isAvailable: false,
    isPublished: true,
  });
  assert.equal(dish.isAvailable, false);
  assert.equal(dish.isPublished, true);

  const patched = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.manager.token,
    body: { isAvailable: true, isPublished: false },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.dish.isAvailable, true);
  assert.equal(patched.body.dish.isPublished, false);

  const removed = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
});

test('plats : lecture cook/waiter, customer refusé ; écritures du personnel subalterne refusées', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie accès plats' });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Plat accès',
    priceXaf: 1500,
  });

  for (const role of ['cook', 'waiter'] as const) {
    const r = await request(`/api/v1/r/${a.slug}/dishes`, { token: a.users[role].token });
    assert.equal(r.status, 200, `${role}: ${JSON.stringify(r.body)}`);
    assert.ok(r.body.dishes.some((d: any) => d.id === dish.id));
  }

  const customerList = await request(`/api/v1/r/${a.slug}/dishes`, { token: a.users.customer.token });
  assert.equal(customerList.status, 403);
  assert.equal(customerList.body.error, 'forbidden');

  for (const role of ['waiter', 'customer'] as const) {
    const token = a.users[role].token;
    const post = await request(`/api/v1/r/${a.slug}/dishes`, {
      method: 'POST',
      token,
      body: { categoryId: category.id, name: 'Tentative', priceXaf: 100 },
    });
    assert.equal(post.status, 403, `${role} POST: ${JSON.stringify(post.body)}`);

    const patch = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
      method: 'PATCH',
      token,
      body: { isAvailable: false },
    });
    assert.equal(patch.status, 403, `${role} PATCH: ${JSON.stringify(patch.body)}`);
  }

  // Le cuisinier non plus ne supprime pas un plat.
  const cookDelete = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.cook.token,
  });
  assert.equal(cookDelete.status, 403, JSON.stringify(cookDelete.body));
});

test('plats : prix négatif, décimal ou trop grand refusés ; bornes acceptées', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie prix' });
  for (const priceXaf of [-1, 1.5, 10_000_001, '3500']) {
    const r = await request(`/api/v1/r/${a.slug}/dishes`, {
      method: 'POST',
      token: a.users.owner.token,
      body: { categoryId: category.id, name: 'Prix invalide', priceXaf },
    });
    assert.equal(r.status, 400, `priceXaf=${JSON.stringify(priceXaf)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }

  for (const priceXaf of [0, 10_000_000]) {
    const dish = await mustCreateDish(a, a.users.owner.token, {
      categoryId: category.id,
      name: `Prix borne ${priceXaf}`,
      priceXaf,
    });
    assert.equal(dish.priceXaf, priceXaf);
  }

  const patch = await request(`/api/v1/r/${a.slug}/dishes/${UNKNOWN_UUID}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { priceXaf: -5 },
  });
  assert.equal(patch.status, 400);
  assert.equal(patch.body.error, 'validation_error');
});

test('plats : validation stricte (nom, description, prepMinutes, champ inconnu, champs manquants)', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie validation plats' });
  const base = { categoryId: category.id, name: 'Plat valide', priceXaf: 2000 };
  const invalidBodies: unknown[] = [
    { ...base, name: '' },
    { ...base, name: 'x'.repeat(81) },
    { ...base, description: 'y'.repeat(501) },
    { ...base, prepMinutes: -1 },
    { ...base, prepMinutes: 241 },
    { ...base, prepMinutes: 2.5 },
    { ...base, champInconnu: true },
    { name: 'Sans catégorie', priceXaf: 2000 },
    { categoryId: category.id, name: 'Sans prix' },
    { ...base, categoryId: 'pas-un-uuid' },
    { ...base, isAvailable: 'oui' },
  ];
  for (const body of invalidBodies) {
    const r = await request(`/api/v1/r/${a.slug}/dishes`, { method: 'POST', token: a.users.owner.token, body });
    assert.equal(r.status, 400, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'validation_error');
  }

  const maxed = await mustCreateDish(a, a.users.owner.token, {
    ...base,
    name: 'z'.repeat(80),
    description: 'd'.repeat(500),
    prepMinutes: 240,
  });
  assert.equal(maxed.prepMinutes, 240);

  const emptyPatch = await request(`/api/v1/r/${a.slug}/dishes/${maxed.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: {},
  });
  assert.equal(emptyPatch.status, 400);
  assert.equal(emptyPatch.body.error, 'validation_error');

  const unknownPatch = await request(`/api/v1/r/${a.slug}/dishes/${maxed.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { nouveaute: true },
  });
  assert.equal(unknownPatch.status, 400);
  assert.equal(unknownPatch.body.error, 'validation_error');
});

test('plats : la catégorie de B refusée pour un plat de A (création et PATCH, 404)', async () => {
  const categoryB = await mustCreateCategory(b, b.users.owner.token, { name: 'Catégorie B pour plats' });
  const categoryA = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie A pour plats' });
  const dishA = await mustCreateDish(a, a.users.owner.token, {
    categoryId: categoryA.id,
    name: 'Plat A catégorie étrangère',
    priceXaf: 3000,
  });

  const created = await request(`/api/v1/r/${a.slug}/dishes`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { categoryId: categoryB.id, name: 'Plat intrus', priceXaf: 3000 },
  });
  assert.equal(created.status, 404, JSON.stringify(created.body));
  assert.equal(created.body.error, 'category_not_found');

  const patched = await request(`/api/v1/r/${a.slug}/dishes/${dishA.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { categoryId: categoryB.id },
  });
  assert.equal(patched.status, 404, JSON.stringify(patched.body));
  assert.deepEqual(patched.body, created.body);

  const unknownCategory = await request(`/api/v1/r/${a.slug}/dishes`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { categoryId: UNKNOWN_UUID, name: 'Plat fantôme', priceXaf: 3000 },
  });
  assert.equal(unknownCategory.status, 404);
  assert.deepEqual(unknownCategory.body, created.body);
});

test('plats : le plat de B sous le slug de A donne 404 (PATCH et DELETE), B inchangé', async () => {
  const categoryB = await mustCreateCategory(b, b.users.owner.token, { name: 'Catégorie B plats isolés' });
  const dishB = await mustCreateDish(b, b.users.owner.token, {
    categoryId: categoryB.id,
    name: 'Plat B isolé',
    priceXaf: 7000,
  });

  const patch = await request(`/api/v1/r/${a.slug}/dishes/${dishB.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { priceXaf: 1 },
  });
  assert.equal(patch.status, 404, JSON.stringify(patch.body));
  assert.equal(patch.body.error, 'dish_not_found');

  const del = await request(`/api/v1/r/${a.slug}/dishes/${dishB.id}`, {
    method: 'DELETE',
    token: a.users.owner.token,
  });
  assert.equal(del.status, 404, JSON.stringify(del.body));
  assert.deepEqual(del.body, patch.body);

  const stillThere = await listDishes(b, b.users.owner.token);
  const found = stillThere.find(d => d.id === dishB.id);
  assert.ok(found);
  assert.equal(found.priceXaf, 7000);
});

test('plats : identifiant inconnu = 404 dish_not_found sur PATCH et DELETE', async () => {
  const patch = await request(`/api/v1/r/${a.slug}/dishes/${UNKNOWN_UUID}`, {
    method: 'PATCH',
    token: a.users.manager.token,
    body: { isAvailable: false },
  });
  assert.equal(patch.status, 404);
  assert.equal(patch.body.error, 'dish_not_found');

  const del = await request(`/api/v1/r/${a.slug}/dishes/${UNKNOWN_UUID}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(del.status, 404);
  assert.deepEqual(del.body, patch.body);
});

test('plats : filtre categoryId optionnel, catégorie étrangère ou inconnue = 404', async () => {
  const cat1 = await mustCreateCategory(a, a.users.owner.token, { name: 'Filtre un' });
  const cat2 = await mustCreateCategory(a, a.users.owner.token, { name: 'Filtre deux' });
  await mustCreateDish(a, a.users.owner.token, { categoryId: cat1.id, name: 'Plat filtre un', priceXaf: 1111 });
  await mustCreateDish(a, a.users.owner.token, { categoryId: cat2.id, name: 'Plat filtre deux', priceXaf: 2222 });

  const filtered = await listDishes(a, a.users.waiter.token, cat1.id);
  assert.ok(filtered.length >= 1);
  assert.ok(filtered.every(d => d.categoryId === cat1.id));

  const categoryB = await mustCreateCategory(b, b.users.owner.token, { name: 'Filtre B' });
  for (const categoryId of [categoryB.id, UNKNOWN_UUID]) {
    const r = await request(`/api/v1/r/${a.slug}/dishes?categoryId=${categoryId}`, { token: a.users.owner.token });
    assert.equal(r.status, 404, `${categoryId}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'category_not_found');
  }

  const invalid = await request(`/api/v1/r/${a.slug}/dishes?categoryId=pas-un-uuid`, {
    token: a.users.owner.token,
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, 'validation_error');
});

test('plats : un plat supprimé est invisible dans les listes et le menu public', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie suppression plat' });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Plat à supprimer',
    priceXaf: 5000,
    isPublished: true,
    isAvailable: true,
  });
  assert.ok((await listDishes(a, a.users.owner.token)).some(d => d.id === dish.id));

  const beforeMenu = await request(`/api/v1/r/${a.slug}/menu`);
  assert.equal(beforeMenu.status, 200, JSON.stringify(beforeMenu.body));
  assert.ok(JSON.stringify(beforeMenu.body).includes(dish.id));

  const del = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(del.status, 200, JSON.stringify(del.body));

  assert.ok(!(await listDishes(a, a.users.owner.token)).some(d => d.id === dish.id));
  assert.ok(!(await listDishes(a, a.users.cook.token)).some(d => d.id === dish.id));

  const afterMenu = await request(`/api/v1/r/${a.slug}/menu`);
  assert.equal(afterMenu.status, 200, JSON.stringify(afterMenu.body));
  assert.ok(!JSON.stringify(afterMenu.body).includes(dish.id));

  const again = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'DELETE',
    token: a.users.manager.token,
  });
  assert.equal(again.status, 404);
  assert.equal(again.body.error, 'dish_not_found');
});

// ---------------------------------------------------------------------------
// Plats : cuisinier limité à la disponibilité
// ---------------------------------------------------------------------------

test('cuisinier : PATCH isAvailable seul réussit', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie cuisinier' });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Plat du cuisinier',
    priceXaf: 1800,
  });

  const unavailable = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.cook.token,
    body: { isAvailable: false },
  });
  assert.equal(unavailable.status, 200, JSON.stringify(unavailable.body));
  assert.equal(unavailable.body.dish.isAvailable, false);

  const available = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.cook.token,
    body: { isAvailable: true },
  });
  assert.equal(available.status, 200, JSON.stringify(available.body));
  assert.equal(available.body.dish.isAvailable, true);
});

test('cuisinier : tout autre champ donne 403 forbidden_fields, plat inchangé', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie cuisinier limites' });
  const otherCategory = await mustCreateCategory(a, a.users.owner.token, { name: 'Autre catégorie cuisinier' });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Plat verrouillé',
    priceXaf: 2600,
    isPublished: false,
  });

  const forbiddenBodies: unknown[] = [
    { name: 'Nouveau nom' },
    { priceXaf: 1 },
    { description: 'Nouvelle description' },
    { prepMinutes: 5 },
    { imageKey: 'nouvelle-image' },
    { categoryId: otherCategory.id },
    { isPublished: true },
    { isAvailable: false, priceXaf: 1 },
  ];
  for (const body of forbiddenBodies) {
    const r = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
      method: 'PATCH',
      token: a.users.cook.token,
      body,
    });
    assert.equal(r.status, 403, `${JSON.stringify(body)}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'forbidden_fields');
  }

  const unchanged = (await listDishes(a, a.users.owner.token)).find(d => d.id === dish.id);
  assert.equal(unchanged.name, 'Plat verrouillé');
  assert.equal(unchanged.priceXaf, 2600);
  assert.equal(unchanged.isPublished, false);
  assert.equal(unchanged.isAvailable, true);
});

test('publication : seuls owner et manager peuvent changer isPublished', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie publication' });
  const dish = await mustCreateDish(a, a.users.manager.token, {
    categoryId: category.id,
    name: 'Plat à publier',
    priceXaf: 3200,
  });
  assert.equal(dish.isPublished, false);

  const byCook = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.cook.token,
    body: { isPublished: true },
  });
  assert.equal(byCook.status, 403);
  assert.equal(byCook.body.error, 'forbidden_fields');

  const byWaiter = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.waiter.token,
    body: { isPublished: true },
  });
  assert.equal(byWaiter.status, 403);

  const byManager = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.manager.token,
    body: { isPublished: true },
  });
  assert.equal(byManager.status, 200, JSON.stringify(byManager.body));
  assert.equal(byManager.body.dish.isPublished, true);

  const byOwner = await request(`/api/v1/r/${a.slug}/dishes/${dish.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { isPublished: false },
  });
  assert.equal(byOwner.status, 200, JSON.stringify(byOwner.body));
  assert.equal(byOwner.body.dish.isPublished, false);
});

// ---------------------------------------------------------------------------
// Menu public
// ---------------------------------------------------------------------------

test('menu public : filtré, groupé par catégorie, ordonné (sortOrder, nom, puis nom de plat)', async () => {
  const zeta = await mustCreateCategory(a, a.users.owner.token, { name: 'Zeta', sortOrder: 1 });
  const alpha = await mustCreateCategory(a, a.users.owner.token, { name: 'Alpha', sortOrder: 1 });
  const lunch = await mustCreateCategory(a, a.users.owner.token, { name: 'Déjeuners', sortOrder: 2 });
  const empty = await mustCreateCategory(a, a.users.owner.token, { name: 'Vide', sortOrder: 0 });

  // Créés en ordre inverse pour prouver le tri.
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: alpha.id, name: 'Poulet Yassa', priceXaf: 3500, isPublished: true,
  });
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: alpha.id, name: 'Attiéké poisson', priceXaf: 3000, isPublished: true,
  });
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: zeta.id, name: 'Plat Zeta', priceXaf: 2000, isPublished: true,
  });
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: lunch.id, name: 'Plat déjeuner', priceXaf: 4500, isPublished: true, prepMinutes: 15,
  });
  // Exclus du menu : non publié, indisponible, supprimé, ou catégorie sans plat qualifié.
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: alpha.id, name: 'Plat non publié', priceXaf: 1000, isPublished: false,
  });
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: alpha.id, name: 'Plat indisponible', priceXaf: 1000, isPublished: true, isAvailable: false,
  });
  const deletedDish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: lunch.id, name: 'Plat supprimé du menu', priceXaf: 1000, isPublished: true,
  });
  await request(`/api/v1/r/${a.slug}/dishes/${deletedDish.id}`, { method: 'DELETE', token: a.users.owner.token });
  await mustCreateDish(a, a.users.owner.token, {
    categoryId: empty.id, name: 'Plat invisible', priceXaf: 1000, isPublished: false,
  });

  const r = await request(`/api/v1/r/${a.slug}/menu`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const menu = r.body.menu;

  const byName = new Map<string, any>(menu.map((c: any) => [c.name, c]));
  // Ordre des catégories présentes : sortOrder croissant, puis nom croissant à égalité.
  for (let i = 1; i < menu.length; i++) {
    const previous = menu[i - 1];
    const current = menu[i];
    assert.ok(
      previous.sortOrder < current.sortOrder ||
        (previous.sortOrder === current.sortOrder && previous.name.localeCompare(current.name) <= 0),
      `ordre du menu rompu entre ${previous.name} et ${current.name}`,
    );
  }
  assert.ok(menu.findIndex((c: any) => c.name === 'Alpha') < menu.findIndex((c: any) => c.name === 'Zeta'));
  assert.ok(menu.findIndex((c: any) => c.name === 'Zeta') < menu.findIndex((c: any) => c.name === 'Déjeuners'));
  assert.ok(!byName.has('Vide'), 'catégorie sans plat qualifié absente du menu');

  assert.deepEqual(byName.get('Alpha').dishes.map((d: any) => d.name), ['Attiéké poisson', 'Poulet Yassa']);
  assert.ok(byName.get('Alpha').dishes.every((d: any) => d.categoryId === alpha.id));
  assert.deepEqual(byName.get('Déjeuners').dishes.map((d: any) => d.name), ['Plat déjeuner']);

  const serialized = JSON.stringify(menu);
  for (const excluded of ['Plat non publié', 'Plat indisponible', 'Plat supprimé du menu', 'Plat invisible']) {
    assert.ok(!serialized.includes(excluded), `${excluded} ne doit pas apparaître dans le menu public`);
  }
});

test('menu public : champs exacts, aucune donnée interne exposée', async () => {
  const category = await mustCreateCategory(a, a.users.owner.token, { name: 'Catégorie champs exacts', sortOrder: 5 });
  const dish = await mustCreateDish(a, a.users.owner.token, {
    categoryId: category.id,
    name: 'Plat champs exacts',
    description: 'Description du plat',
    priceXaf: 1234,
    imageKey: 'plats/champs-exacts.jpg',
    prepMinutes: 12,
    isPublished: true,
  });

  const r = await request(`/api/v1/r/${a.slug}/menu`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const foundCategory = (r.body.menu as any[]).find(c => c.id === category.id);
  assert.ok(foundCategory);
  assert.deepEqual(Object.keys(foundCategory).sort(), ['dishes', 'id', 'name', 'sortOrder']);

  const foundDish = foundCategory.dishes.find((d: any) => d.id === dish.id);
  assert.ok(foundDish);
  assert.deepEqual(Object.keys(foundDish).sort(), [
    'categoryId', 'description', 'id', 'imageKey', 'imageUrl', 'name', 'prepMinutes', 'priceXaf',
  ]);
  assert.equal(foundDish.priceXaf, 1234);
  assert.equal(foundDish.imageKey, 'plats/champs-exacts.jpg');
  assert.equal(foundDish.imageUrl, '/uploads/plats/champs-exacts.jpg');

  const serialized = JSON.stringify(r.body);
  for (const forbidden of ['restaurant_id', '"version"', 'deleted_at', 'isPublished', 'isAvailable', a.id]) {
    assert.ok(!serialized.includes(forbidden), `${forbidden} ne doit pas apparaître dans le menu public`);
  }
});

test('menu public : actif seulement — brouillon, suspendu, inconnu ou supprimé = 404', async () => {
  const activeAnon = await request(`/api/v1/r/${a.slug}/menu`);
  assert.equal(activeAnon.status, 200, JSON.stringify(activeAnon.body));

  const activeWithToken = await request(`/api/v1/r/${a.slug}/menu`, { token: a.users.customer.token });
  assert.equal(activeWithToken.status, 200, JSON.stringify(activeWithToken.body));

  for (const [label, slug, token] of [
    ['brouillon anonyme', draft.slug, undefined],
    ['brouillon membre', draft.slug, a.users.owner.token],
    ['suspendu anonyme', suspended.slug, undefined],
    ['suspendu membre', suspended.slug, a.users.owner.token],
    ['slug inconnu', 'menu-inconnu', undefined],
  ] as const) {
    const r = await request(`/api/v1/r/${slug}/menu`, token ? { token } : {});
    assert.equal(r.status, 404, `${label}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'not_found');
  }

  await ownerPool.query('UPDATE restaurants SET deleted_at = now() WHERE id = $1', [deletedRestaurant.id]);
  const deleted = await request(`/api/v1/r/${deletedRestaurant.slug}/menu`);
  assert.equal(deleted.status, 404, JSON.stringify(deleted.body));
});

// ---------------------------------------------------------------------------
// Accès généraux et isolation des listes
// ---------------------------------------------------------------------------

test('carte : sans jeton = 401 sur les routes du personnel', async () => {
  for (const [method, path] of [
    ['GET', `/api/v1/r/${a.slug}/categories`],
    ['POST', `/api/v1/r/${a.slug}/categories`],
    ['GET', `/api/v1/r/${a.slug}/dishes`],
    ['POST', `/api/v1/r/${a.slug}/dishes`],
    ['PATCH', `/api/v1/r/${a.slug}/dishes/${UNKNOWN_UUID}`],
    ['DELETE', `/api/v1/r/${a.slug}/dishes/${UNKNOWN_UUID}`],
  ] as const) {
    const r = await request(path, { method, body: method === 'POST' || method === 'PATCH' ? {} : undefined });
    assert.equal(r.status, 401, `${method} ${path}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error, 'unauthenticated');
  }
});

test('carte : un utilisateur sans adhésion est refusé sur un restaurant actif (403)', async () => {
  const categories = await request(`/api/v1/r/${a.slug}/categories`, { token: outsider.token });
  assert.equal(categories.status, 403, JSON.stringify(categories.body));

  const dishes = await request(`/api/v1/r/${a.slug}/dishes`, { token: outsider.token });
  assert.equal(dishes.status, 403, JSON.stringify(dishes.body));
});

test('isolation des listes : A ne contient aucun identifiant de B, et réciproquement', async () => {
  const categoryA = await mustCreateCategory(a, a.users.owner.token, { name: 'CategorieUniqueA' });
  const dishA = await mustCreateDish(a, a.users.owner.token, {
    categoryId: categoryA.id, name: 'PlatUniqueA', priceXaf: 1111,
  });
  const categoryB = await mustCreateCategory(b, b.users.owner.token, { name: 'CategorieUniqueB' });
  const dishB = await mustCreateDish(b, b.users.owner.token, {
    categoryId: categoryB.id, name: 'PlatUniqueB', priceXaf: 2222,
  });

  for (const role of ['owner', 'manager', 'cook', 'waiter'] as const) {
    const categoriesA = await request(`/api/v1/r/${a.slug}/categories`, { token: a.users[role].token });
    assert.equal(categoriesA.status, 200, JSON.stringify(categoriesA.body));
    const serializedCategoriesA = JSON.stringify(categoriesA.body);
    assert.ok(!serializedCategoriesA.includes(categoryB.id), `${role}: catégorie B dans les catégories A`);
    assert.ok(!serializedCategoriesA.includes('CategorieUniqueB'));

    const dishesA = await request(`/api/v1/r/${a.slug}/dishes`, { token: a.users[role].token });
    assert.equal(dishesA.status, 200, JSON.stringify(dishesA.body));
    const serializedDishesA = JSON.stringify(dishesA.body);
    assert.ok(!serializedDishesA.includes(dishB.id), `${role}: plat B dans les plats A`);
    assert.ok(!serializedDishesA.includes(categoryB.id));
    assert.ok(!serializedDishesA.includes('PlatUniqueB'));
    assert.ok(serializedDishesA.includes(dishA.id));
  }

  const serializedB = JSON.stringify({
    categories: await listCategories(b, b.users.manager.token),
    dishes: await listDishes(b, b.users.manager.token),
  });
  assert.ok(!serializedB.includes(categoryA.id));
  assert.ok(!serializedB.includes(dishA.id));
  assert.ok(!serializedB.includes('PlatUniqueA'));
  assert.ok(serializedB.includes(dishB.id));
});
