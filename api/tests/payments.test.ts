import './setup';
import assert from 'node:assert/strict';
import test from 'node:test';
import { resetOrderRateLimitersForTests } from '../src/shared/rateLimit';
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

// T7 — paiement en caisse : montant toujours lu en base, succès seulement par confirmation du personnel.

const { request, close } = startTestServer();

type RoleUsers = Record<LocalRole, TestUser>;
interface FixtureRestaurant extends TestRestaurant {
  users: RoleUsers;
}
interface AnyRestaurant {
  id: string;
  slug: string;
}

let a: FixtureRestaurant;
let b: FixtureRestaurant;
let outsider: TestUser;

const UNKNOWN_UUID = '00000000-0000-4000-8000-000000000000';
const UNKNOWN_TOKEN = 'd'.repeat(32);
const ALL_ROLES: LocalRole[] = ['owner', 'manager', 'waiter', 'cook', 'customer'];

async function makeRoleUsers(label: string): Promise<RoleUsers> {
  const users = {} as RoleUsers;
  for (const role of ALL_ROLES) {
    users[role] = await insertTestUser(uniqueEmail(`t7-${label}-${role}`), {
      firstName: `Pay${label}${role}`,
      lastName: 'Fixture',
    });
  }
  return users;
}

test.before(async () => {
  await prepareTestDatabase();
  const aUsers = await makeRoleUsers('A');
  const bUsers = await makeRoleUsers('B');
  outsider = await insertTestUser(uniqueEmail('t7-outsider'), { firstName: 'PayOutsider' });

  a = { ...(await createRestaurantWithOwner(request, aUsers.owner, 'pay-active-a', 'active')), users: aUsers };
  b = { ...(await createRestaurantWithOwner(request, bUsers.owner, 'pay-active-b', 'active')), users: bUsers };
  for (const restaurant of [a, b]) {
    for (const role of ['manager', 'waiter', 'cook', 'customer'] as const) {
      await addMembership(restaurant.id, restaurant.users[role].id, role);
    }
  }
  await ownerPool.query('UPDATE restaurants SET offers_takeaway = true, offers_delivery = true WHERE id = ANY($1)', [
    [a.id, b.id],
  ]);
});

test.beforeEach(() => resetOrderRateLimitersForTests());
test.afterEach(() => resetOrderRateLimitersForTests());
test.after(close);

async function mustDish(restaurant: AnyRestaurant, token: string, overrides: Record<string, unknown> = {}): Promise<any> {
  const categoryRes = await request(`/api/v1/r/${restaurant.slug}/categories`, {
    method: 'POST',
    token,
    body: { name: 'Catégorie paiements' },
  });
  assert.equal(categoryRes.status, 201, JSON.stringify(categoryRes.body));
  const dishRes = await request(`/api/v1/r/${restaurant.slug}/dishes`, {
    method: 'POST',
    token,
    body: {
      categoryId: categoryRes.body.category.id,
      name: 'Plat payable',
      priceXaf: 3500,
      isPublished: true,
      isAvailable: true,
      ...overrides,
    },
  });
  assert.equal(dishRes.status, 201, JSON.stringify(dishRes.body));
  return dishRes.body.dish;
}

async function mustOrder(restaurant: AnyRestaurant, dishId: string, overrides: Record<string, unknown> = {}): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders`, {
    method: 'POST',
    body: {
      serviceType: 'takeaway',
      guestName: 'Client Paiement',
      contactPhone: '+237690000001',
      items: [{ dishId, quantity: 1 }],
      ...overrides,
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.order;
}

async function mustPayableOrder(restaurant: FixtureRestaurant = a): Promise<any> {
  const dish = await mustDish(restaurant, restaurant.users.owner.token);
  return mustOrder(restaurant, dish.id);
}

async function mustPaymentPublic(order: any, restaurant: FixtureRestaurant = a, method = 'cash'): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.payment;
}

async function mustPaymentStaff(
  restaurant: FixtureRestaurant,
  orderId: string,
  token: string,
  headers?: Record<string, string>,
): Promise<any> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders/${orderId}/payments`, {
    method: 'POST',
    token,
    body: { method: 'cash' },
    headers,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.payment;
}

async function confirm(restaurant: AnyRestaurant, token: string | undefined, paymentId: string): Promise<any> {
  return request(`/api/v1/r/${restaurant.slug}/payments/${paymentId}/confirm`, { method: 'PATCH', token });
}

async function cancelPayment(restaurant: AnyRestaurant, token: string | undefined, paymentId: string): Promise<any> {
  return request(`/api/v1/r/${restaurant.slug}/payments/${paymentId}/cancel`, { method: 'PATCH', token });
}

async function patchOrderStatus(restaurant: AnyRestaurant, token: string, orderId: string, status: string): Promise<any> {
  return request(`/api/v1/r/${restaurant.slug}/orders/${orderId}/status`, { method: 'PATCH', token, body: { status } });
}

async function advanceToServed(restaurant: FixtureRestaurant, orderId: string): Promise<void> {
  for (const [token, status] of [
    [restaurant.users.cook.token, 'preparing'],
    [restaurant.users.cook.token, 'ready'],
    [restaurant.users.waiter.token, 'served'],
  ] as const) {
    const r = await patchOrderStatus(restaurant, token, orderId, status);
    assert.equal(r.status, 200, `${status}: ${JSON.stringify(r.body)}`);
  }
}

async function orderStatus(restaurant: AnyRestaurant, token: string, orderId: string): Promise<string> {
  const r = await request(`/api/v1/r/${restaurant.slug}/orders/${orderId}`, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.order.status;
}

async function countPayments(restaurantId: string, orderId: string, status?: string): Promise<number> {
  const { rows } =
    status === undefined
      ? await ownerPool.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM payments WHERE restaurant_id = $1 AND order_id = $2 AND deleted_at IS NULL',
          [restaurantId, orderId],
        )
      : await ownerPool.query<{ count: string }>(
          'SELECT count(*)::text AS count FROM payments WHERE restaurant_id = $1 AND order_id = $2 AND status = $3 AND deleted_at IS NULL',
          [restaurantId, orderId, status],
        );
  return Number(rows[0].count);
}

// ---------------------------------------------------------------------------
// Création : montant serveur, validation stricte
// ---------------------------------------------------------------------------

test('paiement public : pending créé par jeton de suivi, montant = total serveur', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  assert.equal(payment.orderId, order.id);
  assert.equal(payment.method, 'cash');
  assert.equal(payment.amountXaf, order.totalXaf);
  assert.equal(payment.status, 'pending');
  assert.equal(payment.paidAt, null);
  assert.ok(!('idempotencyKey' in payment));

  const { rows } = await ownerPool.query<{ amount_xaf: number; idempotency_key: string }>(
    'SELECT amount_xaf, idempotency_key FROM payments WHERE id = $1',
    [payment.id],
  );
  assert.equal(rows[0].amount_xaf, order.totalXaf);
  assert.ok(rows[0].idempotency_key.length >= 16);
});

test('paiement personnel : mobile_money_manual accepté, montant du serveur', async () => {
  const order = await mustPayableOrder();
  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.waiter.token,
    body: { method: 'mobile_money_manual' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.payment.method, 'mobile_money_manual');
  assert.equal(r.body.payment.amountXaf, order.totalXaf);
  assert.equal(r.body.payment.status, 'pending');
});

test('montant falsifié rejeté en public : amount dans le corps = 400 validation_error', async () => {
  const order = await mustPayableOrder();
  const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash', amount: 1 },
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.error, 'validation_error');
  assert.equal(await countPayments(a.id, order.id), 0);
});

test('montant falsifié rejeté côté personnel : amountXaf dans le corps = 400 validation_error', async () => {
  const order = await mustPayableOrder();
  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.manager.token,
    body: { method: 'cash', amountXaf: 1 },
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.error, 'validation_error');
  assert.equal(await countPayments(a.id, order.id), 0);
});

test('validation : méthode manquante ou inconnue refusée (400)', async () => {
  const order = await mustPayableOrder();
  for (const body of [{}, { method: 'card' }, { method: 'CASH' }, { method: 42 }]) {
    const pub = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
      method: 'POST',
      body,
    });
    assert.equal(pub.status, 400, `public ${JSON.stringify(body)}: ${JSON.stringify(pub.body)}`);

    const staff = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
      method: 'POST',
      token: a.users.owner.token,
      body,
    });
    assert.equal(staff.status, 400, `staff ${JSON.stringify(body)}: ${JSON.stringify(staff.body)}`);
  }
  assert.equal(await countPayments(a.id, order.id), 0);
});

// ---------------------------------------------------------------------------
// Une seule demande en attente, idempotence
// ---------------------------------------------------------------------------

test('unicité pending (séquentiel) : la seconde demande renvoie le pending existant (200)', async () => {
  const order = await mustPayableOrder();
  const first = await mustPaymentPublic(order);

  const second = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'mobile_money_manual' },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.payment.id, first.id);
  assert.equal(second.body.payment.method, 'cash', 'le paiement existant est renvoyé tel quel');
  assert.equal(await countPayments(a.id, order.id, 'pending'), 1);
});

test('unicité pending (concurrence Promise.all) : une seule ligne pending, un seul 201', async () => {
  const order = await mustPayableOrder();
  const call = () =>
    request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
      method: 'POST',
      body: { method: 'cash' },
    });

  const [first, second] = await Promise.all([call(), call()]);
  assert.deepEqual([first.status, second.status].sort(), [200, 201]);
  assert.equal(first.body.payment.id, second.body.payment.id);
  assert.equal(await countPayments(a.id, order.id, 'pending'), 1);
  assert.equal(await countPayments(a.id, order.id), 1);
});

test('idempotence personnel : même Idempotency-Key renvoie le paiement existant (200)', async () => {
  const order = await mustPayableOrder();
  const headers = { 'Idempotency-Key': 'caisse-test-1' };
  const first = await mustPaymentStaff(a, order.id, a.users.waiter.token, headers);

  const second = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { method: 'mobile_money_manual' },
    headers,
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.payment.id, first.id);
  assert.equal(await countPayments(a.id, order.id), 1);
});

test('idempotence personnel : autre clé pendant le pending renvoie aussi le pending existant', async () => {
  const order = await mustPayableOrder();
  const first = await mustPaymentStaff(a, order.id, a.users.waiter.token, { 'Idempotency-Key': 'cle-une' });

  const second = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.manager.token,
    body: { method: 'cash' },
    headers: { 'Idempotency-Key': 'cle-deux' },
  });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal(second.body.payment.id, first.id);
  assert.equal(await countPayments(a.id, order.id), 1);
});

test('idempotence : en-tête trop long (101 caractères) refusé (400)', async () => {
  const order = await mustPayableOrder();
  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { method: 'cash' },
    headers: { 'Idempotency-Key': 'x'.repeat(101) },
  });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.error, 'validation_error');
  assert.equal(await countPayments(a.id, order.id), 0);
});

// ---------------------------------------------------------------------------
// Commandes non payables
// ---------------------------------------------------------------------------

test('commande annulée non payable en public (409 order_cancelled)', async () => {
  const order = await mustPayableOrder();
  const cancel = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/cancel`, { method: 'POST' });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));

  const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'order_cancelled');
  assert.equal(await countPayments(a.id, order.id), 0);
});

test('commande annulée non payable côté personnel (409 order_cancelled)', async () => {
  const order = await mustPayableOrder();
  const cancelled = await patchOrderStatus(a, a.users.manager.token, order.id, 'cancelled');
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));

  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.waiter.token,
    body: { method: 'cash' },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'order_cancelled');
});

test('total à 0 : rien à payer en public (422 nothing_to_pay)', async () => {
  const dish = await mustDish(a, a.users.owner.token, { priceXaf: 0, name: 'Plat gratuit' });
  const order = await mustOrder(a, dish.id);
  assert.equal(order.totalXaf, 0);

  const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, 'nothing_to_pay');
});

test('total à 0 : rien à payer côté personnel (422 nothing_to_pay)', async () => {
  const dish = await mustDish(a, a.users.owner.token, { priceXaf: 0, name: 'Plat offert' });
  const order = await mustOrder(a, dish.id);

  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { method: 'cash' },
  });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.error, 'nothing_to_pay');
  assert.equal(await countPayments(a.id, order.id), 0);
});

test('commande déjà payée : nouvelle demande publique = 409 already_paid', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);
  const confirmed = await confirm(a, a.users.waiter.token, payment.id);
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));

  const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'already_paid');
});

test('commande déjà payée : nouvelle demande personnel = 409 already_paid', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentStaff(a, order.id, a.users.manager.token);
  assert.equal((await confirm(a, a.users.owner.token, payment.id)).status, 200);

  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { method: 'cash' },
  });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'already_paid');
  assert.equal(await countPayments(a.id, order.id, 'succeeded'), 1);
});

// ---------------------------------------------------------------------------
// Confirmation : rôles, double confirmation, annulation
// ---------------------------------------------------------------------------

test('confirmation par le waiter : succeeded avec paid_at', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await confirm(a, a.users.waiter.token, payment.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payment.status, 'succeeded');
  assert.ok(r.body.payment.paidAt);
});

test('confirmation par le gérant', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentStaff(a, order.id, a.users.owner.token);

  const r = await confirm(a, a.users.manager.token, payment.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payment.status, 'succeeded');
});

test('confirmation par le propriétaire', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentStaff(a, order.id, a.users.waiter.token);

  const r = await confirm(a, a.users.owner.token, payment.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payment.status, 'succeeded');
});

test('confirmation refusée au cook (403), paiement toujours pending', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await confirm(a, a.users.cook.token, payment.id);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.error, 'forbidden');

  const list = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, { token: a.users.owner.token });
  assert.equal(list.body.payments[0].status, 'pending');
});

test('confirmation refusée au customer connecté membre (403)', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await confirm(a, a.users.customer.token, payment.id);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.error, 'forbidden');
});

test('confirmation refusée à un utilisateur connecté sans adhésion (403)', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await confirm(a, outsider.token, payment.id);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.error, 'forbidden');
});

test('confirmation refusée en anonyme (401)', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await confirm(a, undefined, payment.id);
  assert.equal(r.status, 401, JSON.stringify(r.body));
  assert.equal(r.body.error, 'unauthenticated');
});

test('création personnel refusée au cook, au customer et en anonyme', async () => {
  const order = await mustPayableOrder();

  const cook = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.cook.token,
    body: { method: 'cash' },
  });
  assert.equal(cook.status, 403, JSON.stringify(cook.body));

  const customer = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    token: a.users.customer.token,
    body: { method: 'cash' },
  });
  assert.equal(customer.status, 403, JSON.stringify(customer.body));

  const anon = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(anon.status, 401, JSON.stringify(anon.body));
  assert.equal(await countPayments(a.id, order.id), 0);
});

test('double confirmation = 409 payment_not_pending', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  assert.equal((await confirm(a, a.users.waiter.token, payment.id)).status, 200);
  const second = await confirm(a, a.users.owner.token, payment.id);
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.equal(second.body.error, 'payment_not_pending');
  assert.equal(await countPayments(a.id, order.id, 'succeeded'), 1);
});

test('confirmations simultanées (Promise.all) : une seule réussite', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const [first, second] = await Promise.all([
    confirm(a, a.users.waiter.token, payment.id),
    confirm(a, a.users.manager.token, payment.id),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  assert.equal(await countPayments(a.id, order.id, 'succeeded'), 1);
});

test('confirmation d’un paiement annulé = 409 payment_not_pending', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  assert.equal((await cancelPayment(a, a.users.waiter.token, payment.id)).status, 200);
  const r = await confirm(a, a.users.owner.token, payment.id);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'payment_not_pending');
});

test('annulation du pending par le waiter : cancelled', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await cancelPayment(a, a.users.waiter.token, payment.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payment.status, 'cancelled');
  assert.equal(await countPayments(a.id, order.id, 'pending'), 0);
});

test('annulation refusée au cook (403), paiement toujours pending', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const r = await cancelPayment(a, a.users.cook.token, payment.id);
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(await countPayments(a.id, order.id, 'pending'), 1);
});

test('annulation d’un paiement déjà réussi = 409 payment_not_pending', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);
  assert.equal((await confirm(a, a.users.owner.token, payment.id)).status, 200);

  const r = await cancelPayment(a, a.users.manager.token, payment.id);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'payment_not_pending');
});

// ---------------------------------------------------------------------------
// Confirmation et statut de la commande
// ---------------------------------------------------------------------------

test('confirmation avec commande served : elle passe à closed, historique avec l’acteur', async () => {
  const order = await mustPayableOrder();
  await advanceToServed(a, order.id);
  const payment = await mustPaymentStaff(a, order.id, a.users.owner.token);

  const r = await confirm(a, a.users.waiter.token, payment.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.payment.status, 'succeeded');
  assert.equal(await orderStatus(a, a.users.owner.token, order.id), 'closed');

  const history = await ownerPool.query<{ from_status: string; to_status: string; actor_user_id: string }>(
    `SELECT from_status, to_status, actor_user_id FROM order_status_history
      WHERE restaurant_id = $1 AND order_id = $2 AND to_status = 'closed' ORDER BY created_at DESC LIMIT 1`,
    [a.id, order.id],
  );
  assert.deepEqual(history.rows, [
    { from_status: 'served', to_status: 'closed', actor_user_id: a.users.waiter.id },
  ]);
});

test('confirmation avec commande reçue : statut inchangé', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  assert.equal((await confirm(a, a.users.manager.token, payment.id)).status, 200);
  assert.equal(await orderStatus(a, a.users.owner.token, order.id), 'received');
});

test('confirmation avec commande en préparation : statut inchangé', async () => {
  const order = await mustPayableOrder();
  const preparing = await patchOrderStatus(a, a.users.cook.token, order.id, 'preparing');
  assert.equal(preparing.status, 200, JSON.stringify(preparing.body));
  const payment = await mustPaymentPublic(order);

  assert.equal((await confirm(a, a.users.owner.token, payment.id)).status, 200);
  assert.equal(await orderStatus(a, a.users.owner.token, order.id), 'preparing');
});

test('montants : amount_xaf = total_xaf pour tout paiement créé', async () => {
  const first = await mustPayableOrder();
  await mustPaymentPublic(first);
  const second = await mustPayableOrder();
  await mustPaymentStaff(a, second.id, a.users.waiter.token);

  const { rows } = await ownerPool.query<{ mismatches: string }>(
    `SELECT count(*)::text AS mismatches
       FROM payments p JOIN orders o ON o.restaurant_id = p.restaurant_id AND o.id = p.order_id
      WHERE p.restaurant_id = $1 AND p.deleted_at IS NULL AND p.amount_xaf <> o.total_xaf`,
    [a.id],
  );
  assert.equal(rows[0].mismatches, '0');
});

test('confirmation : montant devenu incohérent = 409 amount_mismatch, paiement toujours pending', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  await ownerPool.query('UPDATE orders SET total_xaf = total_xaf + 1 WHERE id = $1', [order.id]);
  const r = await confirm(a, a.users.owner.token, payment.id);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'amount_mismatch');
  assert.equal(await countPayments(a.id, order.id, 'pending'), 1);
});

test('fermeture manuelle sans paiement toujours possible (served → closed par le waiter)', async () => {
  const order = await mustPayableOrder();
  await advanceToServed(a, order.id);

  const r = await patchOrderStatus(a, a.users.waiter.token, order.id, 'closed');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.order.status, 'closed');
  assert.equal(await countPayments(a.id, order.id), 0);
});

test('paiement confirmé après fermeture manuelle : la commande reste closed', async () => {
  const order = await mustPayableOrder();
  await advanceToServed(a, order.id);
  const payment = await mustPaymentStaff(a, order.id, a.users.owner.token);
  assert.equal((await patchOrderStatus(a, a.users.waiter.token, order.id, 'closed')).status, 200);

  const r = await confirm(a, a.users.manager.token, payment.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await orderStatus(a, a.users.owner.token, order.id), 'closed');
});

// ---------------------------------------------------------------------------
// Liste des paiements, suivi public, isolation, débit, outbox
// ---------------------------------------------------------------------------

test('liste des paiements : du plus récent au plus ancien', async () => {
  const order = await mustPayableOrder();
  const first = await mustPaymentPublic(order);
  assert.equal((await cancelPayment(a, a.users.waiter.token, first.id)).status, 200);
  const second = await mustPaymentPublic(order);

  const r = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, { token: a.users.waiter.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.payments.map((p: any) => p.id), [second.id, first.id]);
  assert.deepEqual(r.body.payments.map((p: any) => p.status), ['pending', 'cancelled']);
});

test('liste des paiements : cook refusé (403), commande inconnue = 404 order_not_found', async () => {
  const order = await mustPayableOrder();
  await mustPaymentPublic(order);

  const cook = await request(`/api/v1/r/${a.slug}/orders/${order.id}/payments`, { token: a.users.cook.token });
  assert.equal(cook.status, 403, JSON.stringify(cook.body));

  const unknown = await request(`/api/v1/r/${a.slug}/orders/${UNKNOWN_UUID}/payments`, { token: a.users.owner.token });
  assert.equal(unknown.status, 404, JSON.stringify(unknown.body));
  assert.equal(unknown.body.error, 'order_not_found');
});

test('suivi public : paymentStatus unpaid → pending → paid, sans identifiant de paiement', async () => {
  const order = await mustPayableOrder();
  const trackPath = `/api/v1/r/${a.slug}/orders/track/${order.trackToken}`;

  const unpaid = await request(trackPath);
  assert.equal(unpaid.status, 200, JSON.stringify(unpaid.body));
  assert.equal(unpaid.body.order.paymentStatus, 'unpaid');

  const payment = await mustPaymentPublic(order);
  const pending = await request(trackPath);
  assert.equal(pending.body.order.paymentStatus, 'pending');
  assert.ok(!JSON.stringify(pending.body).includes(payment.id), 'aucun identifiant interne de paiement en public');

  assert.equal((await confirm(a, a.users.waiter.token, payment.id)).status, 200);
  const paid = await request(trackPath);
  assert.equal(paid.body.order.paymentStatus, 'paid');
  assert.ok(!JSON.stringify(paid.body).includes(payment.id));
});

test('suivi public : aucune donnée personnelle ni de paiement interne', async () => {
  const dish = await mustDish(a, a.users.owner.token);
  const order = await mustOrder(a, dish.id, {
    serviceType: 'delivery',
    contactPhone: '+237699887766',
    deliveryAddress: 'Adresse Livraison Paiement',
    guestName: 'NomSecretPaiement',
  });
  const payment = await mustPaymentPublic(order);
  const { rows } = await ownerPool.query<{ idempotency_key: string }>(
    'SELECT idempotency_key FROM payments WHERE id = $1',
    [payment.id],
  );

  const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const serialized = JSON.stringify(r.body);
  for (const forbidden of ['+237699887766', 'Adresse Livraison Paiement', 'NomSecretPaiement', payment.id, rows[0].idempotency_key]) {
    assert.ok(!serialized.includes(forbidden), `${forbidden} ne doit pas fuiter dans le suivi public`);
  }
});

test('isolation : identifiant de paiement de B sous le slug de A = 404 (confirm et cancel)', async () => {
  const orderB = await mustPayableOrder(b);
  const paymentB = await mustPaymentPublic(orderB, b);

  const confirmCross = await confirm(a, a.users.owner.token, paymentB.id);
  assert.equal(confirmCross.status, 404, JSON.stringify(confirmCross.body));
  assert.equal(confirmCross.body.error, 'payment_not_found');

  const cancelCross = await cancelPayment(a, a.users.owner.token, paymentB.id);
  assert.equal(cancelCross.status, 404, JSON.stringify(cancelCross.body));
  assert.deepEqual(cancelCross.body, confirmCross.body);

  const unknown = await confirm(a, a.users.owner.token, UNKNOWN_UUID);
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, confirmCross.body);
  assert.equal(await countPayments(b.id, orderB.id, 'pending'), 1);
});

test('isolation : commande de B sous le slug de A = 404 (création personnel et liste)', async () => {
  const orderB = await mustPayableOrder(b);

  const create = await request(`/api/v1/r/${a.slug}/orders/${orderB.id}/payments`, {
    method: 'POST',
    token: a.users.owner.token,
    body: { method: 'cash' },
  });
  assert.equal(create.status, 404, JSON.stringify(create.body));
  assert.equal(create.body.error, 'order_not_found');

  const list = await request(`/api/v1/r/${a.slug}/orders/${orderB.id}/payments`, { token: a.users.owner.token });
  assert.equal(list.status, 404, JSON.stringify(list.body));
  assert.deepEqual(list.body, create.body);
});

test('isolation : jeton de suivi de B sous le slug de A = 404 identique à un jeton inconnu', async () => {
  const orderB = await mustPayableOrder(b);

  const cross = await request(`/api/v1/r/${a.slug}/orders/track/${orderB.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(cross.status, 404, JSON.stringify(cross.body));
  assert.equal(cross.body.error, 'order_not_found');

  const unknown = await request(`/api/v1/r/${a.slug}/orders/track/${UNKNOWN_TOKEN}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(unknown.status, 404);
  assert.deepEqual(cross.body, unknown.body);
});

test('sortie sync_outbox : création et confirmation dans la transaction', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);

  const created = await ownerPool.query<{ operation: string; payload: any }>(
    `SELECT operation, payload FROM sync_outbox
      WHERE restaurant_id = $1 AND entity = 'payment' AND entity_id = $2`,
    [a.id, payment.id],
  );
  assert.deepEqual(created.rows.map(r => r.operation), ['insert']);
  assert.equal(created.rows[0].payload.orderId, order.id);
  assert.equal(created.rows[0].payload.amountXaf, order.totalXaf);

  assert.equal((await confirm(a, a.users.waiter.token, payment.id)).status, 200);
  const ops = await ownerPool.query<{ operation: string }>(
    `SELECT operation FROM sync_outbox
      WHERE restaurant_id = $1 AND entity = 'payment' AND entity_id = $2 ORDER BY id`,
    [a.id, payment.id],
  );
  assert.deepEqual(ops.rows.map(r => r.operation), ['insert', 'update']);
});

test('sortie sync_outbox : rien après un échec (amount_mismatch)', async () => {
  const order = await mustPayableOrder();
  const payment = await mustPaymentPublic(order);
  await ownerPool.query('UPDATE orders SET total_xaf = total_xaf + 5 WHERE id = $1', [order.id]);

  const countOutbox = async () => {
    const { rows } = await ownerPool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM sync_outbox WHERE restaurant_id = $1 AND entity = 'payment'",
      [a.id],
    );
    return Number(rows[0].count);
  };
  const before = await countOutbox();
  const r = await confirm(a, a.users.owner.token, payment.id);
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.error, 'amount_mismatch');
  assert.equal(await countOutbox(), before);
});

test('débit paiements : 6e demande sur le même jeton de suivi = 429 avec Retry-After', async () => {
  const order = await mustPayableOrder();

  for (let i = 0; i < 5; i++) {
    const r = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
      method: 'POST',
      body: { method: 'cash' },
    });
    assert.ok(r.status === 200 || r.status === 201, `demande ${i + 1}: ${JSON.stringify(r.body)}`);
  }

  const sixth = await request(`/api/v1/r/${a.slug}/orders/track/${order.trackToken}/payments`, {
    method: 'POST',
    body: { method: 'cash' },
  });
  assert.equal(sixth.status, 429, JSON.stringify(sixth.body));
  assert.equal(sixth.body.error, 'too_many_requests');
  assert.ok(Number(sixth.headers['retry-after']) >= 1);
});
