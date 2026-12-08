import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { RealtimeEvent } from '../../realtime/realtime';
import { AppError } from '../../shared/errors';
import { withTenant, type Tenant } from '../../shared/tenant';
import type { OrderStatus } from '../orders/orders.state';
import type { PaymentMethod } from './payments.schemas';

// Le montant vient toujours de orders.total_xaf ; un paiement n'est réussi que par confirmation du personnel.
export interface PaymentView {
  id: string;
  orderId: string;
  method: string;
  amountXaf: number;
  status: string;
  paidAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface CreatePaymentResult {
  payment: PaymentView;
  httpStatus: 200 | 201;
  created: boolean;
  events: RealtimeEvent[];
}

export interface ConfirmPaymentResult {
  payment: PaymentView;
  orderId: string;
  orderStatusAfter: OrderStatus;
  closedOrder: boolean;
  events: RealtimeEvent[];
}

interface PaymentRow {
  id: string;
  order_id: string;
  method: string;
  amount_xaf: number;
  status: string;
  paid_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}

interface OrderRef {
  id: string;
  number: string;
  status: OrderStatus;
  total_xaf: number;
}

const PAYMENT_FIELDS = `id, order_id, method, amount_xaf, status, paid_at, created_at, updated_at, version`;
const ORDER_REF_FIELDS = `id, number, status, total_xaf`;

const notFound = () => new AppError(404, 'not_found', 'Restaurant introuvable');
const orderNotFound = () => new AppError(404, 'order_not_found', 'Commande introuvable');
const paymentNotFound = () => new AppError(404, 'payment_not_found', 'Paiement introuvable');
const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';

function toPaymentView(row: PaymentRow): PaymentView {
  return {
    id: row.id,
    orderId: row.order_id,
    method: row.method,
    amountXaf: row.amount_xaf,
    status: row.status,
    paidAt: row.paid_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

async function insertSyncOutbox(
  client: PoolClient,
  restaurantId: string,
  entity: string,
  entityId: string,
  operation: 'insert' | 'update',
  payload: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO sync_outbox (restaurant_id, entity, entity_id, operation, payload)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [restaurantId, entity, entityId, operation, JSON.stringify(payload)],
  );
}

async function findPaymentByIdempotencyKey(
  client: PoolClient,
  restaurantId: string,
  idempotencyKey: string,
): Promise<PaymentRow | undefined> {
  const { rows } = await client.query<PaymentRow>(
    `SELECT ${PAYMENT_FIELDS} FROM payments
      WHERE restaurant_id = $1 AND idempotency_key = $2 AND deleted_at IS NULL`,
    [restaurantId, idempotencyKey],
  );
  return rows[0];
}

async function findPaymentByStatus(
  client: PoolClient,
  restaurantId: string,
  orderId: string,
  status: string,
): Promise<PaymentRow | undefined> {
  const { rows } = await client.query<PaymentRow>(
    `SELECT ${PAYMENT_FIELDS} FROM payments
      WHERE restaurant_id = $1 AND order_id = $2 AND status = $3 AND deleted_at IS NULL
      ORDER BY created_at DESC, id DESC`,
    [restaurantId, orderId, status],
  );
  return rows[0];
}

// ---------------------------------------------------------------------------
// Création
// ---------------------------------------------------------------------------

async function createForOrder(
  client: PoolClient,
  tenant: Tenant,
  order: OrderRef,
  method: PaymentMethod,
  idempotencyKey: string | null,
): Promise<CreatePaymentResult> {
  if (idempotencyKey) {
    const existing = await findPaymentByIdempotencyKey(client, tenant.id, idempotencyKey);
    if (existing) return { payment: toPaymentView(existing), httpStatus: 200, created: false, events: [] };
  }
  if (order.status === 'cancelled') {
    throw new AppError(409, 'order_cancelled', 'Une commande annulée ne peut pas être payée');
  }
  if (order.total_xaf === 0) {
    throw new AppError(422, 'nothing_to_pay', 'Cette commande est à 0 XAF, rien à payer');
  }
  if (await findPaymentByStatus(client, tenant.id, order.id, 'succeeded')) {
    throw new AppError(409, 'already_paid', 'Cette commande est déjà payée');
  }
  const pending = await findPaymentByStatus(client, tenant.id, order.id, 'pending');
  if (pending) return { payment: toPaymentView(pending), httpStatus: 200, created: false, events: [] };

  const key = idempotencyKey ?? `srv-${randomBytes(24).toString('hex')}`;
  const { rows } = await client.query<PaymentRow>(
    `INSERT INTO payments (restaurant_id, order_id, method, amount_xaf, status, idempotency_key)
     VALUES ($1, $2, $3, $4, 'pending', $5)
     RETURNING ${PAYMENT_FIELDS}`,
    [tenant.id, order.id, method, order.total_xaf, key],
  );
  const payment = toPaymentView(rows[0]);
  await insertSyncOutbox(client, tenant.id, 'payment', payment.id, 'insert', {
    orderId: order.id,
    paymentId: payment.id,
    status: payment.status,
    method: payment.method,
    amountXaf: payment.amountXaf,
  });
  return {
    payment,
    httpStatus: 201,
    created: true,
    events: [
      { type: 'payment:update', restaurantId: tenant.id, orderId: order.id, paymentId: payment.id, status: payment.status },
    ],
  };
}

async function createPaymentInternal(
  tenant: Tenant,
  resolveOrder: (client: PoolClient) => Promise<OrderRef>,
  method: PaymentMethod,
  idempotencyKey: string | null,
): Promise<CreatePaymentResult> {
  try {
    return await withTenant(tenant.id, async client => {
      const order = await resolveOrder(client);
      return createForOrder(client, tenant, order, method, idempotencyKey);
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Course sur les index uniques partiels (pending/succeeded) ou la clé d'idempotence :
    // la transaction gagnante est relue dans une nouvelle transaction.
    return withTenant(tenant.id, async client => {
      const order = await resolveOrder(client);
      if (idempotencyKey) {
        const existing = await findPaymentByIdempotencyKey(client, tenant.id, idempotencyKey);
        if (existing) return { payment: toPaymentView(existing), httpStatus: 200, created: false, events: [] };
      }
      if (await findPaymentByStatus(client, tenant.id, order.id, 'succeeded')) {
        throw new AppError(409, 'already_paid', 'Cette commande est déjà payée');
      }
      const pending = await findPaymentByStatus(client, tenant.id, order.id, 'pending');
      if (pending) return { payment: toPaymentView(pending), httpStatus: 200, created: false, events: [] };
      throw err;
    });
  }
}

export async function createPaymentByTrackToken(
  tenant: Tenant,
  token: string,
  method: PaymentMethod,
): Promise<CreatePaymentResult> {
  if (tenant.status !== 'active') throw notFound();
  return createPaymentInternal(
    tenant,
    async client => {
      const { rows } = await client.query<OrderRef>(
        `SELECT ${ORDER_REF_FIELDS} FROM orders
          WHERE restaurant_id = $1 AND track_token = $2 AND deleted_at IS NULL`,
        [tenant.id, token],
      );
      if (!rows[0]) throw orderNotFound();
      return rows[0];
    },
    method,
    null,
  );
}

export async function createPaymentForOrder(
  tenant: Tenant,
  orderId: string,
  method: PaymentMethod,
  idempotencyKey: string | null,
): Promise<CreatePaymentResult> {
  return createPaymentInternal(
    tenant,
    async client => {
      const { rows } = await client.query<OrderRef>(
        `SELECT ${ORDER_REF_FIELDS} FROM orders
          WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenant.id, orderId],
      );
      if (!rows[0]) throw orderNotFound();
      return rows[0];
    },
    method,
    idempotencyKey,
  );
}

// ---------------------------------------------------------------------------
// Confirmation et annulation (personnel)
// ---------------------------------------------------------------------------

export async function confirmPayment(
  tenant: Tenant,
  paymentId: string,
  actorUserId: string,
): Promise<ConfirmPaymentResult> {
  return withTenant(tenant.id, async client => {
    const found = await client.query<PaymentRow>(
      `SELECT ${PAYMENT_FIELDS} FROM payments
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, paymentId],
    );
    const payment = found.rows[0];
    if (!payment) throw paymentNotFound();
    if (payment.status !== 'pending') {
      throw new AppError(409, 'payment_not_pending', 'Ce paiement n’est pas en attente');
    }

    const orderResult = await client.query<OrderRef>(
      `SELECT ${ORDER_REF_FIELDS} FROM orders
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, payment.order_id],
    );
    const order = orderResult.rows[0];
    if (!order) throw orderNotFound();
    if (payment.amount_xaf !== order.total_xaf) {
      throw new AppError(409, 'amount_mismatch', 'Le montant du paiement ne correspond plus au total de la commande');
    }

    const updated = await client.query<PaymentRow>(
      `UPDATE payments SET status = 'succeeded', paid_at = now()
        WHERE restaurant_id = $1 AND id = $2 AND status = 'pending'
        RETURNING ${PAYMENT_FIELDS}`,
      [tenant.id, paymentId],
    );
    if (!updated.rows[0]) {
      throw new AppError(409, 'payment_not_pending', 'Ce paiement n’est pas en attente');
    }
    const succeeded = toPaymentView(updated.rows[0]);

    await insertSyncOutbox(client, tenant.id, 'payment', succeeded.id, 'update', {
      orderId: order.id,
      paymentId: succeeded.id,
      status: succeeded.status,
      method: succeeded.method,
      amountXaf: succeeded.amountXaf,
    });

    let orderStatusAfter = order.status;
    let closedOrder = false;
    if (order.status === 'served') {
      const closed = await client.query<{ id: string }>(
        `UPDATE orders SET status = 'closed'
          WHERE restaurant_id = $1 AND id = $2 AND status = 'served'
          RETURNING id`,
        [tenant.id, order.id],
      );
      if (closed.rows[0]) {
        closedOrder = true;
        orderStatusAfter = 'closed';
        await client.query(
          `INSERT INTO order_status_history (restaurant_id, order_id, from_status, to_status, actor_user_id)
           VALUES ($1, $2, 'served', 'closed', $3)`,
          [tenant.id, order.id, actorUserId],
        );
        await insertSyncOutbox(client, tenant.id, 'order', order.id, 'update', {
          number: order.number,
          fromStatus: 'served',
          toStatus: 'closed',
        });
      }
    }

    const events: RealtimeEvent[] = [
      {
        type: 'payment:update',
        restaurantId: tenant.id,
        orderId: order.id,
        paymentId: succeeded.id,
        status: succeeded.status,
      },
    ];
    if (closedOrder) {
      events.push({ type: 'order:status', restaurantId: tenant.id, orderId: order.id, status: 'closed' });
    }
    return { payment: succeeded, orderId: order.id, orderStatusAfter, closedOrder, events };
  });
}

export async function cancelPayment(
  tenant: Tenant,
  paymentId: string,
): Promise<{ payment: PaymentView; events: RealtimeEvent[] }> {
  return withTenant(tenant.id, async client => {
    const found = await client.query<PaymentRow>(
      `SELECT ${PAYMENT_FIELDS} FROM payments
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, paymentId],
    );
    if (!found.rows[0]) throw paymentNotFound();
    if (found.rows[0].status !== 'pending') {
      throw new AppError(409, 'payment_not_pending', 'Ce paiement n’est pas en attente');
    }

    const updated = await client.query<PaymentRow>(
      `UPDATE payments SET status = 'cancelled'
        WHERE restaurant_id = $1 AND id = $2 AND status = 'pending'
        RETURNING ${PAYMENT_FIELDS}`,
      [tenant.id, paymentId],
    );
    if (!updated.rows[0]) {
      throw new AppError(409, 'payment_not_pending', 'Ce paiement n’est pas en attente');
    }
    const cancelled = toPaymentView(updated.rows[0]);
    await insertSyncOutbox(client, tenant.id, 'payment', cancelled.id, 'update', {
      orderId: cancelled.orderId,
      paymentId: cancelled.id,
      status: cancelled.status,
      method: cancelled.method,
      amountXaf: cancelled.amountXaf,
    });
    return {
      payment: cancelled,
      events: [
        {
          type: 'payment:update',
          restaurantId: tenant.id,
          orderId: cancelled.orderId,
          paymentId: cancelled.id,
          status: cancelled.status,
        },
      ],
    };
  });
}

export async function listPaymentsForOrder(tenant: Tenant, orderId: string): Promise<PaymentView[]> {
  return withTenant(tenant.id, async client => {
    const order = await client.query<{ id: string }>(
      `SELECT id FROM orders WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenant.id, orderId],
    );
    if (!order.rows[0]) throw orderNotFound();

    const { rows } = await client.query<PaymentRow>(
      `SELECT ${PAYMENT_FIELDS} FROM payments
        WHERE restaurant_id = $1 AND order_id = $2 AND deleted_at IS NULL
        ORDER BY created_at DESC, id DESC`,
      [tenant.id, orderId],
    );
    return rows.map(toPaymentView);
  });
}
