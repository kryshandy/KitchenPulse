import type { PoolClient } from 'pg';
import type { RealtimeEvent } from '../../realtime/realtime';
import { AppError } from '../../shared/errors';
import { withTenant, type LocalRole, type Tenant } from '../../shared/tenant';
import type { CreateOrderInput, OrderCursor } from './orders.schemas';
import {
  evaluateTransition,
  ORDER_STATUSES,
  type OrderStatus,
} from './orders.state';

// Réponse de création : exactement les champs annoncés, prix figés lus en base.
export interface CreatedOrderItemView {
  dishId: string;
  name: string;
  quantity: number;
  unitPriceXaf: number;
  lineTotalXaf: number;
}

export interface CreateOrderResult {
  order: CreatedOrderView;
  events: RealtimeEvent[];
}

export interface CreatedOrderView {
  id: string;
  number: string;
  status: OrderStatus;
  serviceType: string;
  totalXaf: number;
  trackToken: string;
  items: CreatedOrderItemView[];
}

export type OrderPaymentStatus = 'unpaid' | 'pending' | 'paid';

// Vue publique (suivi par jeton) : jamais de téléphone, d'adresse, ni de jeton/données d'autres commandes.
export interface PublicOrderView {
  number: string;
  status: OrderStatus;
  serviceType: string;
  totalXaf: number;
  paymentStatus: OrderPaymentStatus;
  items: CreatedOrderItemView[];
  createdAt: Date;
}

// Vue personnel / propriétaire de la commande : jamais de trackToken ; téléphone et adresse
// seulement pour waiter/manager/owner (et pour le propriétaire via /mine), jamais pour le cook.
export interface StaffOrderView {
  id: string;
  number: string;
  status: OrderStatus;
  serviceType: string;
  totalXaf: number;
  customerId: string | null;
  guestName: string | null;
  contactPhone?: string | null;
  deliveryAddress?: string | null;
  tableId: string | null;
  tableNumber: number | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  items: CreatedOrderItemView[];
}

interface OrderRow {
  id: string;
  number: string;
  status: OrderStatus;
  service_type: string;
  total_xaf: number;
  track_token: string;
  customer_id: string | null;
  guest_name: string | null;
  contact_phone: string | null;
  delivery_address: string | null;
  table_id: string | null;
  table_number?: number | null;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  payment_status?: OrderPaymentStatus;
}

interface OrderItemRow {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price_xaf: number;
  line_total_xaf: number;
}

const ORDER_FIELDS = `id, number, status, service_type, total_xaf, track_token, customer_id, guest_name,
  contact_phone, delivery_address, table_id, notes, created_at, updated_at, version`;

// Numéro de table pour les commandes dine_in ; nul pour takeaway/delivery.
const ORDER_FIELDS_WITH_TABLE = `${ORDER_FIELDS},
  CASE WHEN orders.service_type = 'dine_in'
    THEN (SELECT dt.number FROM dining_tables dt
           WHERE dt.restaurant_id = orders.restaurant_id AND dt.id = orders.table_id)
    ELSE NULL
  END AS table_number`;

// Statut de paiement dérivé des paiements, sans jamais exposer d'identifiant de paiement en public.
const PAYMENT_STATUS_EXPR = `CASE
    WHEN EXISTS (SELECT 1 FROM payments p WHERE p.restaurant_id = orders.restaurant_id AND p.order_id = orders.id AND p.status = 'succeeded' AND p.deleted_at IS NULL) THEN 'paid'
    WHEN EXISTS (SELECT 1 FROM payments p WHERE p.restaurant_id = orders.restaurant_id AND p.order_id = orders.id AND p.status = 'pending' AND p.deleted_at IS NULL) THEN 'pending'
    ELSE 'unpaid' END AS payment_status`;

const notFound = () => new AppError(404, 'not_found', 'Restaurant introuvable');
const orderNotFound = () => new AppError(404, 'order_not_found', 'Commande introuvable');
const validationError = (message: string) => new AppError(400, 'validation_error', message);

async function fetchItems(client: PoolClient, restaurantId: string, orderId: string): Promise<CreatedOrderItemView[]> {
  const { rows } = await client.query<OrderItemRow>(
    `SELECT oi.dish_id, d.name, oi.quantity, oi.unit_price_xaf, oi.line_total_xaf
       FROM order_items oi
       JOIN dishes d ON d.restaurant_id = oi.restaurant_id AND d.id = oi.dish_id
      WHERE oi.restaurant_id = $1 AND oi.order_id = $2 AND oi.deleted_at IS NULL
      ORDER BY d.name, oi.dish_id`,
    [restaurantId, orderId],
  );
  return rows.map(row => ({
    dishId: row.dish_id,
    name: row.name,
    quantity: row.quantity,
    unitPriceXaf: row.unit_price_xaf,
    lineTotalXaf: row.line_total_xaf,
  }));
}

async function insertStatusHistory(
  client: PoolClient,
  restaurantId: string,
  orderId: string,
  fromStatus: OrderStatus | null,
  toStatus: OrderStatus,
  actorUserId: string | null,
): Promise<void> {
  await client.query(
    `INSERT INTO order_status_history (restaurant_id, order_id, from_status, to_status, actor_user_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [restaurantId, orderId, fromStatus, toStatus, actorUserId],
  );
}

async function insertSyncOutbox(
  client: PoolClient,
  restaurantId: string,
  orderId: string,
  operation: 'insert' | 'update',
  payload: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO sync_outbox (restaurant_id, entity, entity_id, operation, payload)
     VALUES ($1, 'order', $2, $3, $4::jsonb)`,
    [restaurantId, orderId, operation, JSON.stringify(payload)],
  );
}

function toPublicView(row: OrderRow, items: CreatedOrderItemView[]): PublicOrderView {
  return {
    number: row.number,
    status: row.status,
    serviceType: row.service_type,
    totalXaf: row.total_xaf,
    paymentStatus: row.payment_status ?? 'unpaid',
    items,
    createdAt: row.created_at,
  };
}

function toStaffView(row: OrderRow, items: CreatedOrderItemView[], includeContact: boolean): StaffOrderView {
  const view: StaffOrderView = {
    id: row.id,
    number: row.number,
    status: row.status,
    serviceType: row.service_type,
    totalXaf: row.total_xaf,
    customerId: row.customer_id,
    guestName: row.guest_name,
    tableId: row.table_id,
    tableNumber: row.service_type === 'dine_in' ? (row.table_number ?? null) : null,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
    items,
  };
  if (includeContact) {
    view.contactPhone = row.contact_phone;
    view.deliveryAddress = row.delivery_address;
  }
  return view;
}

// Le téléphone et l'adresse ne sont visibles que par la salle (waiter, manager, owner).
export const canSeeOrderContact = (role: LocalRole): boolean =>
  role === 'waiter' || role === 'manager' || role === 'owner';

// ---------------------------------------------------------------------------
// Création (public, authentification facultative)
// ---------------------------------------------------------------------------

export async function createOrder(
  tenant: Tenant,
  actorUserId: string | null,
  input: CreateOrderInput,
): Promise<CreateOrderResult> {
  if (tenant.status !== 'active') throw notFound();

  return withTenant(tenant.id, async client => {
    const restaurant = await client.query<{
      offers_dine_in: boolean;
      offers_takeaway: boolean;
      offers_delivery: boolean;
    }>(
      `SELECT offers_dine_in, offers_takeaway, offers_delivery FROM restaurants
        WHERE id = $1 AND deleted_at IS NULL`,
      [tenant.id],
    );
    if (!restaurant.rows[0]) throw notFound();
    const offers = restaurant.rows[0];
    const offered =
      input.serviceType === 'dine_in'
        ? offers.offers_dine_in
        : input.serviceType === 'takeaway'
          ? offers.offers_takeaway
          : offers.offers_delivery;
    if (!offered) {
      throw new AppError(422, 'service_not_offered', "Ce mode de commande n'est pas proposé par le restaurant");
    }

    // Règles de contact selon le mode et l'authentification.
    if ((input.serviceType === 'takeaway' || input.serviceType === 'delivery') && !input.contactPhone) {
      throw validationError('contactPhone est requis pour les commandes à emporter ou en livraison');
    }
    if (input.serviceType === 'delivery' && !input.deliveryAddress) {
      throw validationError('deliveryAddress est requise pour la livraison');
    }
    if (!actorUserId && !input.guestName) {
      throw validationError('guestName est requis pour une commande sans compte');
    }

    let guestName = input.guestName ?? null;
    if (actorUserId) {
      const user = await client.query<{ first_name: string }>(
        `SELECT first_name FROM users WHERE id = $1 AND is_active AND deleted_at IS NULL`,
        [actorUserId],
      );
      if (!user.rows[0]) throw new AppError(401, 'invalid_token', 'Session invalide ou expirée');
      guestName = user.rows[0].first_name;
    }

    // Table du QR code : active, non supprimée, de ce restaurant.
    let tableId: string | null = null;
    if (input.serviceType === 'dine_in') {
      if (!input.tableToken) throw new AppError(404, 'table_not_found', 'Table introuvable');
      const table = await client.query<{ id: string }>(
        `SELECT id FROM dining_tables
          WHERE restaurant_id = $1 AND qr_token = $2 AND is_active AND deleted_at IS NULL`,
        [tenant.id, input.tableToken],
      );
      if (!table.rows[0]) throw new AppError(404, 'table_not_found', 'Table introuvable');
      tableId = table.rows[0].id;
    }

    // Plats publiés, disponibles, non supprimés et du même restaurant ; prix lus en base.
    const dishIds = [...new Set(input.items.map(item => item.dishId))];
    const dishes = await client.query<{ id: string; name: string; price_xaf: number }>(
      `SELECT id, name, price_xaf FROM dishes
        WHERE restaurant_id = $1 AND id = ANY($2) AND deleted_at IS NULL AND is_published AND is_available`,
      [tenant.id, dishIds],
    );
    const dishById = new Map(dishes.rows.map(dish => [dish.id, dish]));
    if (input.items.some(item => !dishById.has(item.dishId))) {
      throw new AppError(422, 'dish_unavailable', 'Un plat demandé est indisponible dans ce restaurant');
    }

    // Total calculé une seule fois, en entiers XAF, à partir des prix en base.
    const totalXaf = input.items.reduce((sum, item) => sum + item.quantity * dishById.get(item.dishId)!.price_xaf, 0);

    const numbered = await client.query<{ number: string }>('SELECT next_order_number($1) AS number', [tenant.id]);
    const orderNumber = numbered.rows[0].number;

    const inserted = await client.query<OrderRow>(
      `INSERT INTO orders
         (restaurant_id, number, service_type, table_id, customer_id, guest_name, contact_phone, delivery_address, notes, total_xaf)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${ORDER_FIELDS}`,
      [
        tenant.id,
        orderNumber,
        input.serviceType,
        tableId,
        actorUserId,
        guestName,
        input.contactPhone ?? null,
        input.deliveryAddress ?? null,
        input.notes ?? null,
        totalXaf,
      ],
    );
    const order = inserted.rows[0];

    const itemViews: CreatedOrderItemView[] = [];
    for (const item of input.items) {
      const dish = dishById.get(item.dishId)!;
      const line = await client.query<{ line_total_xaf: number }>(
        `INSERT INTO order_items (restaurant_id, order_id, dish_id, quantity, unit_price_xaf)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING line_total_xaf`,
        [tenant.id, order.id, item.dishId, item.quantity, dish.price_xaf],
      );
      itemViews.push({
        dishId: item.dishId,
        name: dish.name,
        quantity: item.quantity,
        unitPriceXaf: dish.price_xaf,
        lineTotalXaf: line.rows[0].line_total_xaf,
      });
    }

    await insertStatusHistory(client, tenant.id, order.id, null, 'received', actorUserId);
    await insertSyncOutbox(client, tenant.id, order.id, 'insert', {
      number: order.number,
      status: order.status,
      serviceType: order.service_type,
      totalXaf: order.total_xaf,
    });

    return {
      order: {
        id: order.id,
        number: order.number,
        status: order.status,
        serviceType: order.service_type,
        totalXaf: order.total_xaf,
        trackToken: order.track_token,
        items: itemViews,
      },
      events: [
        {
          type: 'order:new',
          restaurantId: tenant.id,
          orderId: order.id,
          number: order.number,
          status: order.status,
          serviceType: order.service_type,
        },
      ],
    };
  });
}

// ---------------------------------------------------------------------------
// Suivi public et annulation client
// ---------------------------------------------------------------------------

export async function getOrderByTrackToken(tenant: Tenant, token: string): Promise<PublicOrderView> {
  if (tenant.status !== 'active') throw notFound();
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<OrderRow>(
      `SELECT ${ORDER_FIELDS_WITH_TABLE}, ${PAYMENT_STATUS_EXPR} FROM orders
        WHERE restaurant_id = $1 AND track_token = $2 AND deleted_at IS NULL`,
      [tenant.id, token],
    );
    if (!rows[0]) throw orderNotFound();
    return toPublicView(rows[0], await fetchItems(client, tenant.id, rows[0].id));
  });
}

export async function cancelOrderByTrackToken(
  tenant: Tenant,
  token: string,
): Promise<{ order: PublicOrderView; events: RealtimeEvent[] }> {
  if (tenant.status !== 'active') throw notFound();
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<OrderRow>(
      `SELECT ${ORDER_FIELDS_WITH_TABLE}, ${PAYMENT_STATUS_EXPR} FROM orders
        WHERE restaurant_id = $1 AND track_token = $2 AND deleted_at IS NULL
          FOR UPDATE`,
      [tenant.id, token],
    );
    const current = rows[0];
    if (!current) throw orderNotFound();
    if (current.status !== 'received') {
      throw new AppError(409, 'cannot_cancel', 'Cette commande ne peut plus être annulée');
    }

    const updated = await client.query<OrderRow>(
      `UPDATE orders SET status = 'cancelled'
        WHERE restaurant_id = $1 AND id = $2 AND status = 'received'
        RETURNING ${ORDER_FIELDS}`,
      [tenant.id, current.id],
    );
    if (!updated.rows[0]) {
      throw new AppError(409, 'cannot_cancel', 'Cette commande ne peut plus être annulée');
    }

    await insertStatusHistory(client, tenant.id, current.id, 'received', 'cancelled', null);
    await insertSyncOutbox(client, tenant.id, current.id, 'update', {
      number: current.number,
      fromStatus: 'received',
      toStatus: 'cancelled',
    });

    return {
      order: toPublicView(
        { ...updated.rows[0], payment_status: current.payment_status },
        await fetchItems(client, tenant.id, current.id),
      ),
      events: [{ type: 'order:status', restaurantId: tenant.id, orderId: current.id, status: 'cancelled' }],
    };
  });
}

// ---------------------------------------------------------------------------
// Commandes de l'utilisateur et listes du personnel
// ---------------------------------------------------------------------------

export interface OrderBoardItem {
  id: string;
  number: string;
  status: OrderStatus;
  serviceType: string;
  tableNumber: number | null;
  guestName: string | null;
  notes: string | null;
  createdAt: Date;
  items: Array<{ name: string; quantity: number }>;
  contactPhone?: string | null;
  deliveryAddress?: string | null;
}

export async function listOrderBoard(tenant: Tenant, includeContact: boolean): Promise<OrderBoardItem[]> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<OrderRow>(
      `SELECT ${ORDER_FIELDS_WITH_TABLE} FROM orders
        WHERE restaurant_id = $1
          AND status IN ('received', 'preparing', 'ready', 'served')
          AND deleted_at IS NULL
        ORDER BY created_at ASC, id ASC
        LIMIT 100`,
      [tenant.id],
    );

    const views: OrderBoardItem[] = [];
    for (const row of rows) {
      const fullItems = await fetchItems(client, tenant.id, row.id);
      const view: OrderBoardItem = {
        id: row.id,
        number: row.number,
        status: row.status,
        serviceType: row.service_type,
        tableNumber: row.service_type === 'dine_in' ? (row.table_number ?? null) : null,
        guestName: row.guest_name,
        notes: row.notes,
        createdAt: row.created_at,
        items: fullItems.map(item => ({ name: item.name, quantity: item.quantity })),
      };
      if (includeContact) {
        view.contactPhone = row.contact_phone;
        view.deliveryAddress = row.delivery_address;
      }
      views.push(view);
    }
    return views;
  });
}

export async function listMyOrders(tenant: Tenant, userId: string): Promise<StaffOrderView[]> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<OrderRow>(
      `SELECT ${ORDER_FIELDS_WITH_TABLE} FROM orders
        WHERE restaurant_id = $1 AND customer_id = $2 AND deleted_at IS NULL
        ORDER BY created_at DESC, id DESC`,
      [tenant.id, userId],
    );
    const views: StaffOrderView[] = [];
    for (const row of rows) views.push(toStaffView(row, await fetchItems(client, tenant.id, row.id), true));
    return views;
  });
}

export interface ListOrdersPage {
  orders: StaffOrderView[]; // sans lignes sur la liste paginée
  nextCursor: string | null;
}

export async function listOrders(
  tenant: Tenant,
  query: { status?: OrderStatus; limit?: number; cursor?: OrderCursor },
  includeContact: boolean,
): Promise<ListOrdersPage> {
  const limit = query.limit ?? 50;
  return withTenant(tenant.id, async client => {
    const values: unknown[] = [tenant.id];
    const conditions = ['restaurant_id = $1', 'deleted_at IS NULL'];
    if (query.status) {
      values.push(query.status);
      conditions.push(`status = $${values.length}`);
    }
    if (query.cursor) {
      values.push(query.cursor.createdAt, query.cursor.id);
      conditions.push(`(created_at, id) < ($${values.length - 1}, $${values.length})`);
    }
    values.push(limit + 1);

    const { rows } = await client.query<OrderRow>(
      `SELECT ${ORDER_FIELDS_WITH_TABLE} FROM orders
        WHERE ${conditions.join('\n          AND ')}
        ORDER BY created_at DESC, id DESC
        LIMIT $${values.length}`,
      values,
    );

    const pageRows = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last
        ? Buffer.from(JSON.stringify({ createdAt: last.created_at.toISOString(), id: last.id }), 'utf8').toString(
            'base64url',
          )
        : null;

    return {
      orders: pageRows.map(row => toStaffView(row, [], includeContact)),
      nextCursor,
    };
  });
}

export async function getOrderDetail(tenant: Tenant, orderId: string, includeContact: boolean): Promise<StaffOrderView> {
  return withTenant(tenant.id, async client => {
    const { rows } = await client.query<OrderRow>(
      `SELECT ${ORDER_FIELDS_WITH_TABLE} FROM orders
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenant.id, orderId],
    );
    if (!rows[0]) throw orderNotFound();
    return toStaffView(rows[0], await fetchItems(client, tenant.id, rows[0].id), includeContact);
  });
}

// ---------------------------------------------------------------------------
// Changement de statut (machine à états, mise à jour par comparaison)
// ---------------------------------------------------------------------------

export async function updateOrderStatus(
  tenant: Tenant,
  actorRole: LocalRole,
  actorUserId: string,
  orderId: string,
  targetStatus: OrderStatus,
): Promise<{ order: StaffOrderView; events: RealtimeEvent[] }> {
  return withTenant(tenant.id, async client => {
    const current = await client.query<{ number: string; status: OrderStatus }>(
      `SELECT number, status FROM orders
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenant.id, orderId],
    );
    if (!current.rows[0]) throw orderNotFound();
    const fromStatus = current.rows[0].status;

    const evaluation = evaluateTransition(fromStatus, targetStatus, actorRole);
    if (evaluation === 'invalid_transition') {
      throw new AppError(409, 'invalid_transition', 'Transition de statut invalide');
    }
    if (evaluation === 'forbidden') {
      throw new AppError(403, 'forbidden', 'Ce rôle ne peut pas effectuer cette transition');
    }

    // Comparaison sur le statut lu : si un concurrent a déjà bougé la commande, aucune ligne ne ressort.
    const updated = await client.query<OrderRow>(
      `UPDATE orders SET status = $3
        WHERE restaurant_id = $1 AND id = $2 AND status = $4 AND deleted_at IS NULL
        RETURNING ${ORDER_FIELDS}`,
      [tenant.id, orderId, targetStatus, fromStatus],
    );
    if (!updated.rows[0]) {
      throw new AppError(409, 'status_conflict', 'Le statut de la commande a changé entre-temps');
    }

    await insertStatusHistory(client, tenant.id, orderId, fromStatus, targetStatus, actorUserId);
    await insertSyncOutbox(client, tenant.id, orderId, 'update', {
      number: current.rows[0].number,
      fromStatus,
      toStatus: targetStatus,
    });

    return {
      order: toStaffView(updated.rows[0], await fetchItems(client, tenant.id, orderId), canSeeOrderContact(actorRole)),
      events: [{ type: 'order:status', restaurantId: tenant.id, orderId, status: targetStatus }],
    };
  });
}

export { ORDER_STATUSES };
