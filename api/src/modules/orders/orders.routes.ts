import { emitRealtimeEvents } from '../../realtime/realtime';
import { AppError } from '../../shared/errors';
import { limitOrderCreation } from '../../shared/rateLimit';
import { defineTenantRoute } from '../../shared/tenant';
import { validateBody, validateParams } from '../../shared/validate';
import {
  createOrderSchema,
  listOrdersQuerySchema,
  orderCursorSchema,
  orderIdParamSchema,
  trackTokenParamSchema,
  updateOrderStatusSchema,
  type CreateOrderInput,
  type OrderCursor,
  type UpdateOrderStatusInput,
} from './orders.schemas';
import {
  canSeeOrderContact,
  cancelOrderByTrackToken,
  createOrder,
  getOrderByTrackToken,
  getOrderDetail,
  listMyOrders,
  listOrderBoard,
  listOrders,
  updateOrderStatus,
} from './orders.service';
import type { OrderStatus } from './orders.state';

const validationError = (message: string) => new AppError(400, 'validation_error', message);

// Le curseur est opaque pour le client : base64url du JSON { createdAt, id } de la dernière ligne vue.
function parseListOrdersQuery(query: unknown): { status?: OrderStatus; limit?: number; cursor?: OrderCursor } {
  const parsed = listOrdersQuerySchema.safeParse(query);
  if (!parsed.success) {
    const detail = parsed.error.issues.map(i => `${i.path.map(String).join('.')}: ${i.message}`).join('; ');
    throw validationError(detail);
  }
  let cursor: OrderCursor | undefined;
  if (parsed.data.cursor !== undefined) {
    try {
      const decoded: unknown = JSON.parse(Buffer.from(parsed.data.cursor, 'base64url').toString('utf8'));
      const cursorParsed = orderCursorSchema.safeParse(decoded);
      if (!cursorParsed.success) throw validationError('cursor invalide');
      cursor = cursorParsed.data;
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw validationError('cursor invalide');
    }
  }
  return { status: parsed.data.status, limit: parsed.data.limit, cursor };
}

// POST /api/v1/r/:slug/orders — accès : public, authentification facultative (invité ou compte)
defineTenantRoute(
  'post',
  '/orders',
  ['public', 'optional'],
  validateBody(createOrderSchema),
  limitOrderCreation,
  async (req, res) => {
    const result = await createOrder(req.tenant!, req.user?.id ?? null, req.body as CreateOrderInput);
    emitRealtimeEvents(result.events);
    res.status(201).json({ order: result.order });
  },
);

// GET /api/v1/r/:slug/orders/track/:token — accès : public, suivi par jeton imprévisible
defineTenantRoute('get', '/orders/track/:token', ['public'], validateParams(trackTokenParamSchema), async (req, res) => {
  res.json({ order: await getOrderByTrackToken(req.tenant!, String(req.params.token)) });
});

// POST /api/v1/r/:slug/orders/track/:token/cancel — accès : public, annulation client tant que received
defineTenantRoute(
  'post',
  '/orders/track/:token/cancel',
  ['public'],
  validateParams(trackTokenParamSchema),
  async (req, res) => {
    const result = await cancelOrderByTrackToken(req.tenant!, String(req.params.token));
    emitRealtimeEvents(result.events);
    res.json({ order: result.order });
  },
);

// GET /api/v1/r/:slug/orders/mine — accès : utilisateur connecté, ses commandes dans ce restaurant uniquement
// Déclarée avant /orders/:id pour que « mine » ne soit pas lu comme un identifiant.
defineTenantRoute('get', '/orders/mine', ['authenticated'], async (req, res) => {
  res.json({ orders: await listMyOrders(req.tenant!, req.user!.id) });
});

// GET /api/v1/r/:slug/orders — accès : waiter, cook, manager, owner du restaurant (liste paginée)
defineTenantRoute('get', '/orders', ['waiter', 'cook', 'manager', 'owner'], async (req, res) => {
  const query = parseListOrdersQuery(req.query);
  const page = await listOrders(req.tenant!, query, canSeeOrderContact(req.member!.role));
  res.json({ orders: page.orders, nextCursor: page.nextCursor });
});

// GET /api/v1/r/:slug/orders/board — tableau cuisine/service, commandes en cours, 100 max
defineTenantRoute('get', '/orders/board', ['cook', 'waiter', 'manager', 'owner'], async (req, res) => {
  res.json({ orders: await listOrderBoard(req.tenant!, canSeeOrderContact(req.member!.role)) });
});

// GET /api/v1/r/:slug/orders/:id — accès : waiter, cook, manager, owner du restaurant
defineTenantRoute('get', '/orders/:id', ['waiter', 'cook', 'manager', 'owner'], validateParams(orderIdParamSchema), async (req, res) => {
  res.json({ order: await getOrderDetail(req.tenant!, String(req.params.id), canSeeOrderContact(req.member!.role)) });
});

// PATCH /api/v1/r/:slug/orders/:id/status — accès : personnel (règle fine par transition dans le service)
defineTenantRoute(
  'patch',
  '/orders/:id/status',
  ['owner', 'manager', 'waiter', 'cook'],
  validateParams(orderIdParamSchema),
  validateBody(updateOrderStatusSchema),
  async (req, res) => {
    const result = await updateOrderStatus(
      req.tenant!,
      req.member!.role,
      req.user!.id,
      String(req.params.id),
      (req.body as UpdateOrderStatusInput).status,
    );
    emitRealtimeEvents(result.events);
    res.json({ order: result.order });
  },
);
