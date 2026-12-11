import './setup';
import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { io as ioClient, type Socket } from 'socket.io-client';
import { app } from '../src/app';
import { config } from '../src/config';
import { pool as appPool } from '../src/db';
import { attachRealtime, closeRealtime, isRealtimeOriginAllowed } from '../src/realtime/realtime';
import { resetOrderRateLimitersForTests } from '../src/shared/rateLimit';
import type { LocalRole } from '../src/shared/tenant';
import {
  addMembership,
  createRestaurantWithOwner,
  insertTestUser,
  ownerPool,
  prepareTestDatabase,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

// T8 — temps réel Socket.io : la base fait foi, les événements ne portent que des identifiants.

let httpServer: HttpServer;
let baseUrl = '';
const clients = new Set<Socket>();

type RoleUsers = Record<LocalRole, TestUser>;
interface FixtureRestaurant extends TestRestaurant {
  users: RoleUsers;
}

let a: FixtureRestaurant;
let b: FixtureRestaurant;
let draft: TestRestaurant;
let suspended: TestRestaurant;
let outsider: TestUser;
let tempCook: TestUser;
let tempWaiter: TestUser;

const ALL_ROLES: LocalRole[] = ['owner', 'manager', 'waiter', 'cook', 'customer'];
const UNKNOWN_TOKEN = 'c'.repeat(32);

async function makeRoleUsers(label: string): Promise<RoleUsers> {
  const users = {} as RoleUsers;
  for (const role of ALL_ROLES) {
    users[role] = await insertTestUser(uniqueEmail(`t8-${label}-${role}`), {
      firstName: `Real${label}${role}`,
      lastName: 'Fixture',
    });
  }
  return users;
}

async function makeMember(restaurantId: string, label: string, role: LocalRole): Promise<TestUser> {
  const user = await insertTestUser(uniqueEmail(`t8-${label}`), { firstName: `Real${label}` });
  await addMembership(restaurantId, user.id, role);
  return user;
}

test.before(async () => {
  httpServer = createServer(app);
  attachRealtime(httpServer);
  await new Promise<void>(resolve => httpServer.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

  await prepareTestDatabase();
  await ownerPool.query('DROP TRIGGER IF EXISTS kp_test_fail_order_history_trg ON order_status_history');
  await ownerPool.query('DROP FUNCTION IF EXISTS kp_test_fail_order_history_fn()');

  const aUsers = await makeRoleUsers('A');
  const bUsers = await makeRoleUsers('B');
  outsider = await insertTestUser(uniqueEmail('t8-outsider'), { firstName: 'RealOutsider' });

  a = { ...(await createRestaurantWithOwner(request, aUsers.owner, 'real-active-a', 'active')), users: aUsers };
  b = { ...(await createRestaurantWithOwner(request, bUsers.owner, 'real-active-b', 'active')), users: bUsers };
  for (const restaurant of [a, b]) {
    for (const role of ['manager', 'waiter', 'cook', 'customer'] as const) {
      await addMembership(restaurant.id, restaurant.users[role].id, role);
    }
  }
  await ownerPool.query('UPDATE restaurants SET offers_takeaway = true, offers_delivery = true WHERE id = ANY($1)', [
    [a.id, b.id],
  ]);

  tempCook = await makeMember(a.id, 'temp-cook', 'cook');
  tempWaiter = await makeMember(a.id, 'temp-waiter', 'waiter');

  draft = await createRestaurantWithOwner(request, aUsers.owner, 'real-draft-a', 'draft');
  suspended = await createRestaurantWithOwner(request, aUsers.owner, 'real-susp-a', 'suspended');
});

test.beforeEach(() => resetOrderRateLimitersForTests());

test.afterEach(() => {
  for (const client of clients) client.disconnect();
  clients.clear();
});

test.after(async () => {
  for (const client of clients) client.disconnect();
  clients.clear();
  await closeRealtime();
  await new Promise<void>(resolve => httpServer.close(() => resolve()));
  await appPool.end();
  await ownerPool.end();
});

// Petit client HTTP local (même forme que helpers.request, sans le serveur d'Express nu).
async function request(
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; body: any; setCookie: string[]; headers: Record<string, string> }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const res = await fetch(baseUrl + path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? JSON.parse(text) : null,
    setCookie: res.headers.getSetCookie(),
    headers: Object.fromEntries(res.headers.entries()),
  };
}

interface CollectedEvent {
  name: string;
  payload: any;
}

class Collector {
  events: CollectedEvent[] = [];

  constructor(socket: Socket) {
    for (const name of ['order:new', 'order:status', 'payment:update']) {
      socket.on(name, (payload: any) => this.events.push({ name, payload }));
    }
  }

  matching(name: string, predicate: (payload: any) => boolean): CollectedEvent[] {
    return this.events.filter(event => event.name === name && predicate(event.payload));
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function waitForEvent(
  collector: Collector,
  name: string,
  predicate: (payload: any) => boolean,
  timeoutMs = 5000,
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = collector.matching(name, predicate)[0];
    if (found) return found.payload;
    await sleep(20);
  }
  assert.fail(`événement ${name} non reçu à temps ; reçus : ${JSON.stringify(collector.events)}`);
}

async function assertNoEvent(
  collector: Collector,
  name: string,
  predicate: (payload: any) => boolean,
): Promise<void> {
  // Les prédicats des tests portent des identifiants uniques au test : zéro occurrence, sans instantané.
  await sleep(450);
  assert.equal(collector.matching(name, predicate).length, 0, `événement ${name} inattendu`);
}

function connectClient(token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: token === undefined ? {} : { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    clients.add(socket);
    const timer = setTimeout(() => reject(new Error('délai de connexion socket dépassé')), 5000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', err => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function emitAck(socket: Socket, event: string, payload: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack ${event} non reçu`)), 5000);
    socket.emit(event, payload, (response: any) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

async function joinRestaurant(socket: Socket, slug: string): Promise<any> {
  return emitAck(socket, 'join_restaurant', { slug });
}

async function mustDish(restaurant: FixtureRestaurant): Promise<any> {
  const category = await request(`/api/v1/r/${restaurant.slug}/categories`, {
    method: 'POST',
    token: restaurant.users.owner.token,
    body: { name: 'Catégorie temps réel' },
  });
  assert.equal(category.status, 201, JSON.stringify(category.body));
  const dish = await request(`/api/v1/r/${restaurant.slug}/dishes`, {
    method: 'POST',
    token: restaurant.users.owner.token,
    body: { categoryId: category.body.category.id, name: 'Plat temps réel', priceXaf: 3500, isPublished: true },
  });
  assert.equal(dish.status, 201, JSON.stringify(dish.body));
  return dish.body.dish;
}

async function mustOrder(restaurant: FixtureRestaurant, dishId: string, overrides: Record<string, unknown> = {}): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders`, {
    method: 'POST',
    body: {
      serviceType: 'takeaway',
      guestName: 'Client Temps Réel',
      contactPhone: '+237690000001',
      items: [{ dishId, quantity: 1 }],
      ...overrides,
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.order;
}

async function patchStatus(restaurant: FixtureRestaurant, token: string, orderId: string, status: string): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders/${orderId}/status`, {
    method: 'PATCH',
    token,
    body: { status },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.order;
}

async function mustPayment(restaurant: FixtureRestaurant, order: any): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.payment;
}

function assertNoSecrets(value: unknown, secrets: string[]): void {
  const walk = (current: unknown): void => {
    if (typeof current === 'string') {
      for (const secret of secrets) assert.ok(!current.includes(secret), `secret exposé dans un événement : ${secret}`);
    } else if (Array.isArray(current)) {
      current.forEach(walk);
    } else if (current && typeof current === 'object') {
      for (const [key, nested] of Object.entries(current)) assert.ok(!secrets.includes(key));
      Object.values(current).forEach(walk);
    }
  };
  walk(value);
}

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

test('CORS temps réel : localhost et réseaux privés autorisés, origine publique refusée', () => {
  assert.equal(isRealtimeOriginAllowed(undefined), true);
  assert.equal(isRealtimeOriginAllowed('http://localhost:5173'), true);
  assert.equal(isRealtimeOriginAllowed('http://127.0.0.1:3000'), true);
  assert.equal(isRealtimeOriginAllowed('http://10.0.0.5:5173'), true);
  assert.equal(isRealtimeOriginAllowed('http://192.168.1.20:5173'), true);
  assert.equal(isRealtimeOriginAllowed('http://172.16.0.9:5173'), true);
  assert.equal(isRealtimeOriginAllowed('http://172.31.255.1:5173'), true);
  assert.equal(isRealtimeOriginAllowed('http://172.32.0.1:5173'), false);
  assert.equal(isRealtimeOriginAllowed('https://evil.example.com'), false);
  assert.equal(isRealtimeOriginAllowed('pas-une-url'), false);
});

// ---------------------------------------------------------------------------
// Jointures
// ---------------------------------------------------------------------------

test('cuisinier de A : reçoit order:new de A, rien de B', async () => {
  const socket = await connectClient(a.users.cook.token);
  const collected = new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'cook' });

  const orderA = await mustOrder(a, (await mustDish(a)).id);
  const payload = await waitForEvent(collected, 'order:new', p => p.orderId === orderA.id);
  assert.deepEqual(Object.keys(payload).sort(), ['number', 'orderId', 'serviceType', 'status']);
  assert.equal(payload.number, orderA.number);
  assert.equal(payload.status, 'received');
  assert.equal(payload.serviceType, 'takeaway');

  const orderB = await mustOrder(b, (await mustDish(b)).id);
  await assertNoEvent(collected, 'order:new', p => p.orderId === orderB.id);
});

test('cuisinier de B : reçoit order:new de B, rien de A', async () => {
  const socket = await connectClient(b.users.cook.token);
  const collected = new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, b.slug), { ok: true, role: 'cook' });

  const orderB = await mustOrder(b, (await mustDish(b)).id);
  await waitForEvent(collected, 'order:new', p => p.orderId === orderB.id);

  const orderA = await mustOrder(a, (await mustDish(a)).id);
  await assertNoEvent(collected, 'order:new', p => p.orderId === orderA.id);
});

test('serveur (waiter) : reçoit floor (payment:update) mais pas la cuisine', async () => {
  const waiterSocket = await connectClient(a.users.waiter.token);
  const cookSocket = await connectClient(a.users.cook.token);
  const waiterEvents = new Collector(waiterSocket);
  const cookEvents = new Collector(cookSocket);
  assert.deepEqual(await joinRestaurant(waiterSocket, a.slug), { ok: true, role: 'waiter' });
  assert.deepEqual(await joinRestaurant(cookSocket, a.slug), { ok: true, role: 'cook' });

  const order = await mustOrder(a, (await mustDish(a)).id);
  const payment = await mustPayment(a, order);

  const payload = await waitForEvent(waiterEvents, 'payment:update', p => p.paymentId === payment.id);
  assert.deepEqual(Object.keys(payload).sort(), ['orderId', 'paymentId', 'status']);
  assert.equal(payload.status, 'pending');
  await assertNoEvent(cookEvents, 'payment:update', p => p.paymentId === payment.id);
});

test('gérant : cuisine et salle, reçoit order:new et payment:update', async () => {
  const socket = await connectClient(a.users.manager.token);
  const collected = new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'manager' });

  const order = await mustOrder(a, (await mustDish(a)).id);
  await waitForEvent(collected, 'order:new', p => p.orderId === order.id);

  const payment = await mustPayment(a, order);
  await waitForEvent(collected, 'payment:update', p => p.paymentId === payment.id);
});

test('propriétaire : cuisine et salle, reçoit order:new', async () => {
  const socket = await connectClient(a.users.owner.token);
  const collected = new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'owner' });

  const order = await mustOrder(a, (await mustDish(a)).id);
  await waitForEvent(collected, 'order:new', p => p.orderId === order.id);
});

test('anonyme : join_restaurant refusé { ok: false }', async () => {
  const socket = await connectClient();
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: false });
});

test('utilisateur sans adhésion : join_restaurant refusé', async () => {
  const socket = await connectClient(outsider.token);
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: false });
});

test('customer membre : join_restaurant refusé (aucune salle du personnel)', async () => {
  const socket = await connectClient(a.users.customer.token);
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: false });
});

test('restaurant brouillon : join_restaurant refusé même pour son propriétaire', async () => {
  const socket = await connectClient(a.users.owner.token);
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, draft.slug), { ok: false });
});

test('restaurant suspendu : join_restaurant refusé même pour son propriétaire', async () => {
  const socket = await connectClient(a.users.owner.token);
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, suspended.slug), { ok: false });
});

test('jeton invalide à la connexion : connexion refusée (unauthorized, sans autre détail)', async () => {
  await assert.rejects(connectClient('jeton-invalide'), (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message, 'unauthorized');
    return true;
  });
});

test('jeton expiré à la connexion : connexion refusée (unauthorized, sans autre détail)', async () => {
  const expiredToken = jwt.sign({ role: 'user' }, config.JWT_ACCESS_SECRET, {
    subject: a.users.manager.id,
    expiresIn: -1,
    algorithm: 'HS256',
  });
  await assert.rejects(connectClient(expiredToken), (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message, 'unauthorized');
    return true;
  });
});

test('connexion sans jeton : acceptée en anonyme (suivi par jeton de commande uniquement)', async () => {
  const socket = await connectClient();
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: false });
});

test('slug inconnu ou invalide : même refus sans détail', async () => {
  const socket = await connectClient(a.users.owner.token);
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, 'slug-inconnu'), { ok: false });
  assert.deepEqual(await emitAck(socket, 'join_restaurant', { slug: 'Slug Invalide!' }), { ok: false });
  assert.deepEqual(await emitAck(socket, 'join_restaurant', {}), { ok: false });
  assert.deepEqual(await emitAck(socket, 'join_restaurant', { slug: a.slug, champEnTrop: 1 }), { ok: false });
});

// ---------------------------------------------------------------------------
// Suivi par jeton
// ---------------------------------------------------------------------------

test('suivi par jeton : reçoit les statuts de sa commande uniquement', async () => {
  const dish = await mustDish(a);
  const tracked = await mustOrder(a, dish.id);
  const other = await mustOrder(a, dish.id);

  const anonymous = await connectClient();
  const collected = new Collector(anonymous);
  assert.deepEqual(await emitAck(anonymous, 'track_order', { slug: a.slug, token: tracked.trackToken }), { ok: true });

  await patchStatus(a, a.users.cook.token, other.id, 'preparing');
  await assertNoEvent(collected, 'order:status', p => p.orderId === other.id);

  await patchStatus(a, a.users.cook.token, tracked.id, 'preparing');
  const payload = await waitForEvent(collected, 'order:status', p => p.orderId === tracked.id);
  assert.deepEqual(payload, { orderId: tracked.id, status: 'preparing' });
});

test('suivi : jeton de B avec le slug de A = refus identique à un jeton inconnu', async () => {
  const orderB = await mustOrder(b, (await mustDish(b)).id);
  const anonymous = await connectClient();
  new Collector(anonymous);

  const cross = await emitAck(anonymous, 'track_order', { slug: a.slug, token: orderB.trackToken });
  const unknown = await emitAck(anonymous, 'track_order', { slug: a.slug, token: UNKNOWN_TOKEN });
  assert.deepEqual(cross, { ok: false });
  assert.deepEqual(cross, unknown);
});

test('suivi : charges invalides ignorées avec { ok: false }', async () => {
  const anonymous = await connectClient();
  new Collector(anonymous);
  assert.deepEqual(await emitAck(anonymous, 'track_order', { slug: a.slug, token: 'court' }), { ok: false });
  assert.deepEqual(await emitAck(anonymous, 'track_order', { slug: a.slug }), { ok: false });
  assert.deepEqual(await emitAck(anonymous, 'track_order', 'pas-un-objet'), { ok: false });
  assert.deepEqual(await emitAck(anonymous, 'track_order', { slug: 'slug-inconnu', token: UNKNOWN_TOKEN }), { ok: false });
});

test('suivi : événement inconnu ignoré avec { ok: false }', async () => {
  const anonymous = await connectClient();
  new Collector(anonymous);
  assert.deepEqual(await emitAck(anonymous, 'evenement_inconnu', { peu: 'importe' }), { ok: false });
});

test('suivi : au plus 10 track_order par minute et par connexion', async () => {
  const order = await mustOrder(a, (await mustDish(a)).id);
  const anonymous = await connectClient();
  new Collector(anonymous);

  for (let i = 0; i < 10; i++) {
    assert.deepEqual(await emitAck(anonymous, 'track_order', { slug: a.slug, token: order.trackToken }), { ok: true });
  }
  assert.deepEqual(await emitAck(anonymous, 'track_order', { slug: a.slug, token: order.trackToken }), { ok: false });
});

test('annulation par le client : order:status cancelled reçu en cuisine', async () => {
  const cookSocket = await connectClient(a.users.cook.token);
  const collected = new Collector(cookSocket);
  assert.deepEqual(await joinRestaurant(cookSocket, a.slug), { ok: true, role: 'cook' });

  const order = await mustOrder(a, (await mustDish(a)).id);
  await waitForEvent(collected, 'order:new', p => p.orderId === order.id);

  const cancelled = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/cancel`, { method: 'POST' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  const payload = await waitForEvent(collected, 'order:status', p => p.orderId === order.id && p.status === 'cancelled');
  assert.deepEqual(payload, { orderId: order.id, status: 'cancelled' });
});

// ---------------------------------------------------------------------------
// Paiements en temps réel
// ---------------------------------------------------------------------------

test('paiement : creation, confirmation et annulation émettent payment:update en salle', async () => {
  const waiterSocket = await connectClient(a.users.waiter.token);
  const collected = new Collector(waiterSocket);
  assert.deepEqual(await joinRestaurant(waiterSocket, a.slug), { ok: true, role: 'waiter' });

  const order = await mustOrder(a, (await mustDish(a)).id);
  const payment = await mustPayment(a, order);
  await waitForEvent(collected, 'payment:update', p => p.paymentId === payment.id && p.status === 'pending');

  const confirmed = await request(`/api/v1/r/${a.slug}/payments/${payment.id}/confirm`, {
    method: 'PATCH',
    token: a.users.waiter.token,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  await waitForEvent(collected, 'payment:update', p => p.paymentId === payment.id && p.status === 'succeeded');

  const order2 = await mustOrder(a, (await mustDish(a)).id);
  const payment2 = await mustPayment(a, order2);
  const cancelled = await request(`/api/v1/r/${a.slug}/payments/${payment2.id}/cancel`, {
    method: 'PATCH',
    token: a.users.manager.token,
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  await waitForEvent(collected, 'payment:update', p => p.paymentId === payment2.id && p.status === 'cancelled');
});

test('paiement confirmé sur commande servie : order:status closed émis aussi', async () => {
  const cookSocket = await connectClient(a.users.cook.token);
  const collected = new Collector(cookSocket);
  assert.deepEqual(await joinRestaurant(cookSocket, a.slug), { ok: true, role: 'cook' });

  const order = await mustOrder(a, (await mustDish(a)).id);
  await patchStatus(a, a.users.cook.token, order.id, 'preparing');
  await patchStatus(a, a.users.cook.token, order.id, 'ready');
  await patchStatus(a, a.users.waiter.token, order.id, 'served');
  const payment = await mustPayment(a, order);

  const confirmed = await request(`/api/v1/r/${a.slug}/payments/${payment.id}/confirm`, {
    method: 'PATCH',
    token: a.users.waiter.token,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  await waitForEvent(collected, 'order:status', p => p.orderId === order.id && p.status === 'closed');
});

// ---------------------------------------------------------------------------
// Révocation et expiration
// ---------------------------------------------------------------------------

test('révocation : après désactivation du cuisinier, il ne reçoit plus rien du restaurant', async () => {
  const socket = await connectClient(tempCook.token);
  const collected = new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'cook' });

  const updated = await request(`/api/v1/r/${a.slug}/members/${tempCook.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { isActive: false },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  await sleep(100);

  const order = await mustOrder(a, (await mustDish(a)).id);
  await assertNoEvent(collected, 'order:new', p => p.orderId === order.id);
});

test('révocation : après changement de rôle, plus l’ancienne salle, nouvelle jointure requise', async () => {
  const socket = await connectClient(tempWaiter.token);
  const collected = new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'waiter' });

  const updated = await request(`/api/v1/r/${a.slug}/members/${tempWaiter.id}`, {
    method: 'PATCH',
    token: a.users.owner.token,
    body: { role: 'cook' },
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  await sleep(100);

  const order = await mustOrder(a, (await mustDish(a)).id);
  const payment = await mustPayment(a, order);
  await assertNoEvent(collected, 'payment:update', p => p.paymentId === payment.id);

  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'cook' });
  const order2 = await mustOrder(a, (await mustDish(a)).id);
  await waitForEvent(collected, 'order:new', p => p.orderId === order2.id);
});

test('expiration : jeton à durée de vie réduite (2 s), connexion authentifiée coupée à l’expiration', async () => {
  const shortToken = jwt.sign({ role: 'user' }, config.JWT_ACCESS_SECRET, {
    subject: a.users.manager.id,
    expiresIn: 2,
    algorithm: 'HS256',
  });
  const socket = await connectClient(shortToken);
  new Collector(socket);
  assert.deepEqual(await joinRestaurant(socket, a.slug), { ok: true, role: 'manager' });

  const disconnected = new Promise<string>(resolve => socket.on('disconnect', reason => resolve(reason)));
  const reason = await Promise.race([
    disconnected,
    sleep(6000).then(() => 'delai-depasse'),
  ]);
  assert.equal(reason, 'io server disconnect');
});

// ---------------------------------------------------------------------------
// Échec de transaction, confidentialité des charges
// ---------------------------------------------------------------------------

test('aucun événement quand la transaction échoue (panne injectée sur l’historique)', async () => {
  const cookSocket = await connectClient(a.users.cook.token);
  const collected = new Collector(cookSocket);
  assert.deepEqual(await joinRestaurant(cookSocket, a.slug), { ok: true, role: 'cook' });

  const dish = await mustDish(a);
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  await ownerPool.query(`
    CREATE OR REPLACE FUNCTION kp_test_fail_order_history_fn() RETURNS trigger AS $fn$
    BEGIN
      RAISE EXCEPTION 'panne injectee pour test temps reel';
    END;
    $fn$ LANGUAGE plpgsql`);
  await ownerPool.query('DROP TRIGGER IF EXISTS kp_test_fail_order_history_trg ON order_status_history');
  await ownerPool.query(`
    CREATE TRIGGER kp_test_fail_order_history_trg
    BEFORE INSERT ON order_status_history
    FOR EACH ROW WHEN (NEW.restaurant_id = '${a.id}'::uuid)
    EXECUTE FUNCTION kp_test_fail_order_history_fn()`);

  try {
    const failed = await request(`/api/v1/r/${a.slug}/orders`, {
      method: 'POST',
      body: {
        serviceType: 'takeaway',
        guestName: 'Client Panne',
        contactPhone: '+237690000001',
        items: [{ dishId: dish.id, quantity: 1 }],
      },
    });
    assert.equal(failed.status, 500, JSON.stringify(failed.body));
    await sleep(450);
    assert.equal(collected.matching('order:new', () => true).length, 0);
  } finally {
    await ownerPool.query('DROP TRIGGER IF EXISTS kp_test_fail_order_history_trg ON order_status_history');
    await ownerPool.query('DROP FUNCTION IF EXISTS kp_test_fail_order_history_fn()');
  }

  const order = await mustOrder(a, dish.id);
  await waitForEvent(collected, 'order:new', p => p.orderId === order.id);
});

test('confidentialité : aucune charge d’événement ne contient nom, téléphone, adresse ni jeton de suivi', async () => {
  const cookSocket = await connectClient(a.users.cook.token);
  const waiterSocket = await connectClient(a.users.waiter.token);
  const cookEvents = new Collector(cookSocket);
  const waiterEvents = new Collector(waiterSocket);
  await joinRestaurant(cookSocket, a.slug);
  await joinRestaurant(waiterSocket, a.slug);

  const phone = '+237699001122';
  const address = 'Adresse Secrète Temps Réel';
  const guest = 'NomSecretTempsRéel';
  const order = await mustOrder(a, (await mustDish(a)).id, {
    serviceType: 'delivery',
    guestName: guest,
    contactPhone: phone,
    deliveryAddress: address,
  });
  await patchStatus(a, a.users.cook.token, order.id, 'preparing');
  const payment = await mustPayment(a, order);
  const confirmed = await request(`/api/v1/r/${a.slug}/payments/${payment.id}/confirm`, {
    method: 'PATCH',
    token: a.users.waiter.token,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));

  await waitForEvent(cookEvents, 'order:new', p => p.orderId === order.id);
  await waitForEvent(waiterEvents, 'payment:update', p => p.paymentId === payment.id && p.status === 'succeeded');
  await sleep(100);

  for (const collected of [cookEvents, waiterEvents]) {
    assertNoSecrets(collected.events, [phone, address, guest, order.trackToken, 'trackToken', 'contactPhone', 'deliveryAddress', 'guestName']);
  }
});
