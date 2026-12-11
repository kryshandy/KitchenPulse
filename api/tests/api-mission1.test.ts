import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addMembership,
  createRestaurantWithOwner,
  insertTestUser,
  ownerPool,
  prepareTestDatabase,
  startTestServer,
  uniqueEmail,
  type TestUser,
} from './helpers';

const { request, close } = startTestServer();

let owner: TestUser;
let manager: TestUser;
let waiter: TestUser;
let customer: TestUser;
let outsider: TestUser;
let activeRestaurantId = '';
let activeSlug = '';

async function activeRestaurant(slug: string, name: string, city = 'Yaoundé') {
  const restaurant = await createRestaurantWithOwner(request, owner, slug, 'active');
  await ownerPool.query(
    `UPDATE restaurants
        SET name=$2, city=$3, address='Rue test', latitude=3.866, longitude=11.516,
            logo_key='logos/demo.png', theme='{"primaryColor":"#112233","accentColor":"#445566"}'::jsonb,
            offers_dine_in=true, offers_takeaway=true, offers_delivery=true
      WHERE id=$1`,
    [restaurant.id, name, city],
  );
  return restaurant;
}

test.before(async () => {
  await prepareTestDatabase();
  owner = await insertTestUser(uniqueEmail('m1-owner'));
  manager = await insertTestUser(uniqueEmail('m1-manager'));
  waiter = await insertTestUser(uniqueEmail('m1-waiter'));
  customer = await insertTestUser(uniqueEmail('m1-customer'));
  outsider = await insertTestUser(uniqueEmail('m1-outsider'));
});

test.after(close);

async function patch(slug: string, token: string, body: unknown) {
  return request(`/api/v1/r/${slug}`, { method: 'PATCH', token, body });
}

// ---------------------------------------------------------------------------
// Annuaire public
// ---------------------------------------------------------------------------

test('annuaire : restaurants active et non supprimés, champs explicites, jamais internes', async () => {
  const a = await activeRestaurant('m1-alpha', 'Chez Alpha');
  await activeRestaurant('m1-alphabet', 'Chez Beta', 'Douala');
  await createRestaurantWithOwner(request, owner, 'm1-draft', 'draft');
  const suspended = await createRestaurantWithOwner(request, owner, 'm1-suspended', 'suspended');
  void suspended;
  const removed = await activeRestaurant('m1-removed', 'Chez Removed');
  await ownerPool.query('UPDATE restaurants SET deleted_at=now() WHERE id=$1', [removed.id]);

  const res = await request('/api/v1/restaurants?q=Chez');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const items = res.body.items as any[];
  assert.ok(items.some(item => item.slug === a.slug));
  assert.ok(!items.some(item => item.slug === 'm1-draft'));
  assert.ok(!items.some(item => item.slug === 'm1-suspended'));
  assert.ok(!items.some(item => item.slug === removed.slug));

  const item = items.find(i => i.slug === a.slug);
  assert.deepEqual(Object.keys(item).sort(), [
    'address',
    'city',
    'latitude',
    'logoKey',
    'longitude',
    'name',
    'offersDineIn',
    'offersDelivery',
    'offersTakeaway',
    'slug',
    'theme',
  ].sort());
  assert.equal(item.name, 'Chez Alpha');
  assert.equal(item.city, 'Yaoundé');
  assert.equal(item.address, 'Rue test');
  assert.equal(item.latitude, 3.866);
  assert.equal(item.longitude, 11.516);
  assert.equal(item.logoKey, 'logos/demo.png');
  assert.deepEqual(item.theme, { primaryColor: '#112233', accentColor: '#445566' });
  assert.equal(item.offersDineIn, true);
  assert.equal(item.offersTakeaway, true);
  assert.equal(item.offersDelivery, true);
  for (const forbidden of ['id', 'version', 'deleted_at', 'created_at', 'updated_at', 'restaurant_id']) {
    assert.ok(!(forbidden in item), forbidden);
  }
});

test('annuaire : filtres q (nom/ville, ILIKE) + city, pagination, tri par nom', async () => {
  await activeRestaurant('m1-filter-a', 'Chez A', 'Yaoundé');
  await activeRestaurant('m1-filter-b', 'Chez B', 'Douala');
  await activeRestaurant('m1-filter-c', 'Chez C', 'Yaoundé');
  await activeRestaurant('m1-filter-d', 'Chez D', 'Douala');

  const yaounde = await request('/api/v1/restaurants?city=yaound%C3%A9&q=chez');
  assert.equal(yaounde.status, 200);
  const names = (yaounde.body.items as any[]).map(item => item.name);
  assert.ok(names.includes('Chez A'));
  assert.ok(names.includes('Chez C'));
  assert.ok(!names.includes('Chez B'));

  await activeRestaurant('m1-page-a', 'Chez Pagination A');
  await activeRestaurant('m1-page-b', 'Chez Pagination B');
  await activeRestaurant('m1-page-c', 'Chez Pagination C');
  const page = await request('/api/v1/restaurants?q=' + encodeURIComponent('Chez Pagination') + '&limit=1&offset=1');
  assert.equal(page.body.items.length, 1);
  assert.equal(page.body.total, 3);
  assert.equal(page.body.items[0].name, 'Chez Pagination B');
  const firstPage = await request('/api/v1/restaurants?q=' + encodeURIComponent('Chez Pagination') + '&limit=1&offset=0');
  const lastPage = await request('/api/v1/restaurants?q=' + encodeURIComponent('Chez Pagination') + '&limit=1&offset=2');
  assert.equal(firstPage.body.items[0].name, 'Chez Pagination A');
  assert.equal(lastPage.body.items[0].name, 'Chez Pagination C');
});

test('annuaire : caractères spéciaux dans q sont littéraux (% _ \\)', async () => {
  await activeRestaurant('m1-special', 'Chez 100%_\\ Demo');
  const percent = await request('/api/v1/restaurants?q=' + encodeURIComponent('100%'));
  assert.ok((percent.body.items as any[]).some(item => item.slug === 'm1-special'));
  const underscore = await request('/api/v1/restaurants?q=' + encodeURIComponent('100%_'));
  assert.ok((underscore.body.items as any[]).some(item => item.slug === 'm1-special'));
  const backslash = await request('/api/v1/restaurants?q=' + encodeURIComponent('100%_\\'));
  assert.ok((backslash.body.items as any[]).some(item => item.slug === 'm1-special'));
  const wildcardOnly = await request('/api/v1/restaurants?q=' + encodeURIComponent('Chez %'));
  assert.ok(!(wildcardOnly.body.items as any[]).some(item => item.slug === 'm1-special'));
});

test('annuaire : validation stricte query, limit 1..50, offset, champs inconnus refusés', async () => {
  for (const query of ['limit=0', 'limit=51', 'limit=1.5', 'limit=abc', 'offset=-1', 'offset=1.2', 'q=x&foo=1']) {
    const res = await request(`/api/v1/restaurants?${query}`);
    assert.equal(res.status, 400, query);
  }
  assert.equal((await request('/api/v1/restaurants?limit=1')).status, 200);
  assert.equal((await request('/api/v1/restaurants?limit=50')).status, 200);
});

// ---------------------------------------------------------------------------
// me
// ---------------------------------------------------------------------------

test('me : membre renvoie restaurant + rôle actif, jamais id interne', async () => {
  const restaurant = await activeRestaurant('m1-me-member', 'Chez Mem');
  activeRestaurantId = restaurant.id;
  activeSlug = restaurant.slug;
  await addMembership(restaurant.id, waiter.id, 'waiter');
  await addMembership(restaurant.id, customer.id, 'customer');

  const res = await request(`/api/v1/r/${restaurant.slug}/me`, { token: waiter.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body, {
    restaurant: {
      slug: restaurant.slug,
      name: 'Chez Mem',
      city: 'Yaoundé',
      theme: { primaryColor: '#112233', accentColor: '#445566' },
      offersDineIn: true,
      offersTakeaway: true,
      offersDelivery: true,
      status: 'active',
    },
    role: 'waiter',
  });
  assert.ok(!('id' in res.body.restaurant));
  assert.ok(!('version' in res.body.restaurant));
  assert.ok(!('deleted_at' in res.body.restaurant));
});

test('me : non-membre actif role null, anonyme 401, brouillon/suspendu non membre 404', async () => {
  const restaurant = await activeRestaurant('m1-me-outsider', 'Chez Outsider');
  const nonMember = await request(`/api/v1/r/${restaurant.slug}/me`, { token: outsider.token });
  assert.equal(nonMember.status, 200);
  assert.equal(nonMember.body.role, null);

  const anonymous = await request(`/api/v1/r/${restaurant.slug}/me`);
  assert.equal(anonymous.status, 401);

  const draft = await createRestaurantWithOwner(request, owner, 'm1-me-draft', 'draft');
  const draftNonMember = await request(`/api/v1/r/${draft.slug}/me`, { token: outsider.token });
  assert.equal(draftNonMember.status, 404);

  const suspended = await createRestaurantWithOwner(request, owner, 'm1-me-suspended', 'suspended');
  const suspendedMember = await request(`/api/v1/r/${suspended.slug}/me`, { token: owner.token });
  assert.equal(suspendedMember.status, 404);
});

test('me : brouillon visible seulement par ses membres', async () => {
  const draft = await createRestaurantWithOwner(request, owner, 'm1-me-draft-member', 'draft');
  const res = await request(`/api/v1/r/${draft.slug}/me`, { token: owner.token });
  assert.equal(res.status, 200);
  assert.equal(res.body.restaurant.status, 'draft');
  assert.equal(res.body.role, 'owner');
});

// ---------------------------------------------------------------------------
// PATCH restaurant
// ---------------------------------------------------------------------------

test('patch : owner + manager modifient champs autorisés ; slug/status/id inconnus refusés ; au moins un champ', async () => {
  const restaurant = await activeRestaurant('m1-patch', 'Chez Patch');
  await addMembership(restaurant.id, manager.id, 'manager');
  await addMembership(restaurant.id, waiter.id, 'waiter');
  await addMembership(restaurant.id, customer.id, 'customer');
  await addMembership(restaurant.id, owner.id, 'owner').catch(() => undefined);

  const ownerPatch = await patch(restaurant.slug, owner.token, {
    name: 'Nom',
    city: 'Douala',
    address: 'Adresse',
    latitude: 4.05,
    longitude: 9.7,
    theme: { primaryColor: '#ABCDEF', accentColor: '#123456' },
    offersDineIn: true,
    offersTakeaway: true,
    offersDelivery: false,
  });
  assert.equal(ownerPatch.status, 200, JSON.stringify(ownerPatch.body));

  const managerPatch = await patch(restaurant.slug, manager.token, { name: 'Nom Manager' });
  assert.equal(managerPatch.status, 200, JSON.stringify(managerPatch.body));

  for (const body of [{}, { slug: 'autre' }, { status: 'closed' }, { id: restaurant.id }, { version: 2 }, { unknown: true }]) {
    const res = await patch(restaurant.slug, owner.token, body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }

  for (const token of [waiter.token, customer.token, outsider.token]) {
    const res = await patch(restaurant.slug, token, { name: 'Interdit' });
    assert.equal(res.status, 403, JSON.stringify(res.body));
  }
  const anonymous = await request(`/api/v1/r/${restaurant.slug}`, { method: 'PATCH', body: { name: 'x' } });
  assert.equal(anonymous.status, 401);
});

test('patch : name, city, address, lat/long bornes + paires + nuls, thème strict + dernier service', async () => {
  const restaurant = await activeRestaurant('m1-patch-valid', 'Chez Valid');
  await patch(restaurant.slug, owner.token, { offersDineIn: true, offersTakeaway: false, offersDelivery: false });

  const invalidBodies = [
    { name: '' },
    { name: 'x'.repeat(81) },
    { city: 'x'.repeat(81) },
    { address: 'x'.repeat(201) },
    { latitude: -90.1, longitude: 0 },
    { latitude: 90.1, longitude: 0 },
    { latitude: 0, longitude: -180.1 },
    { latitude: 0, longitude: 180.1 },
    { latitude: 1 },
    { longitude: 1 },
    { latitude: null },
    { longitude: null },
    { latitude: null, longitude: 1 },
    { latitude: 1, longitude: null },
    { latitude: '1', longitude: '1' },
    { theme: { primaryColor: 'red' } },
    { theme: { primaryColor: '#12345' } },
    { theme: { primaryColor: '#1234567' } },
    { theme: { primaryColor: '#12345G' } },
    { theme: { accentColor: '#12345' } },
    { theme: { primaryColor: '#123456', unknown: '#123456' } },
    { theme: { primaryColor: '#123456', accentColor: '#123456', extra: '#123456' } },
    { theme: { primaryColor: '#123456', accentColor: '#123456' }, slug: 'x' },
  ];
  for (const body of invalidBodies) {
    const res = await patch(restaurant.slug, owner.token, body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }

  assert.equal((await patch(restaurant.slug, owner.token, { latitude: -90, longitude: 180 })).status, 200);
  assert.equal((await patch(restaurant.slug, owner.token, { latitude: 90, longitude: -180 })).status, 200);
  assert.equal((await patch(restaurant.slug, owner.token, { latitude: null, longitude: null })).status, 200);
  assert.equal((await patch(restaurant.slug, owner.token, { theme: {} })).status, 200);
  assert.equal((await patch(restaurant.slug, owner.token, { theme: { primaryColor: '#aAbBcC' } })).status, 200);
  assert.equal((await patch(restaurant.slug, owner.token, { theme: { accentColor: '#A1b2C3' } })).status, 200);
});

test('patch : dernier mode de service non désactivable (422 no_service_type)', async () => {
  const restaurant = await activeRestaurant('m1-services', 'Chez Services');
  await patch(restaurant.slug, owner.token, { offersDineIn: true, offersTakeaway: false, offersDelivery: false });
  const res = await patch(restaurant.slug, owner.token, { offersDineIn: false });
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.error, 'no_service_type');
});
