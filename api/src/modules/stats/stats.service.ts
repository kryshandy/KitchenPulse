import { AppError } from '../../shared/errors';
import { withTenant, type Tenant } from '../../shared/tenant';
import { ORDER_STATUSES, type OrderStatus } from '../orders/orders.state';
import type { StatsQuery } from './stats.schemas';

export type ServiceType = 'dine_in' | 'takeaway' | 'delivery';
export type ByStatus = Record<OrderStatus, number>;
export type ByServiceType = Record<ServiceType, number>;

export interface StatsByDay {
  date: string;
  orders: number;
  revenuePaidXaf: number;
}

export interface TopDish {
  name: string;
  quantity: number;
  totalXaf: number;
}

export interface RestaurantStats {
  ordersCount: number;
  revenuePaidXaf: number;
  ordersTotalXaf: number;
  averageOrderXaf: number;
  byStatus: ByStatus;
  byServiceType: ByServiceType;
  byDay: StatsByDay[];
  topDishes: TopDish[];
}

const SERVICE_TYPES: readonly ServiceType[] = ['dine_in', 'takeaway', 'delivery'];
const TIME_ZONE = 'Africa/Douala';
const DAY_MS = 86_400_000;
const MAX_PERIOD_DAYS = 366;

function validationError(message: string): never {
  throw new AppError(400, 'validation_error', message);
}

function assertDateOnly(value: string, name: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) validationError(`${name} : date YYYY-MM-DD requise`);
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    validationError(`${name} : date invalide`);
  }
}

function dateToMs(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function addDays(date: string, days: number): string {
  return new Date(dateToMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

function dayCountInclusive(from: string, to: string): number {
  return Math.round((dateToMs(to) - dateToMs(from)) / DAY_MS) + 1;
}

function allDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

function emptyByStatus(): ByStatus {
  return Object.fromEntries(ORDER_STATUSES.map(status => [status, 0])) as ByStatus;
}

function emptyByServiceType(): ByServiceType {
  return Object.fromEntries(SERVICE_TYPES.map(serviceType => [serviceType, 0])) as ByServiceType;
}

function number(value: string | number | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

function period(restaurantAlias: string, dateAlias: string): string {
  return `${restaurantAlias}.restaurant_id = $1
    AND ${dateAlias} >= (($2::date)::timestamp AT TIME ZONE '${TIME_ZONE}')
    AND ${dateAlias} <  ((($3::date + 1))::timestamp AT TIME ZONE '${TIME_ZONE}')`;
}

export async function getRestaurantStats(tenant: Tenant, query: StatsQuery): Promise<RestaurantStats> {
  return withTenant(tenant.id, async client => {
    const todayResult = await client.query<{ today: string }>(
      `SELECT (now() AT TIME ZONE '${TIME_ZONE}')::date::text AS today`,
    );
    const today = todayResult.rows[0]?.today ?? new Date().toISOString().slice(0, 10);

    let from: string;
    let to: string;
    if (query.from !== undefined && query.to !== undefined) {
      from = query.from;
      to = query.to;
    } else if (query.from !== undefined) {
      from = query.from;
      to = today;
    } else if (query.to !== undefined) {
      to = query.to;
      from = addDays(to, -29);
    } else {
      to = today;
      from = addDays(to, -29);
    }

    assertDateOnly(from, 'from');
    assertDateOnly(to, 'to');
    if (from > to) validationError('from doit précéder to');
    if (dayCountInclusive(from, to) > MAX_PERIOD_DAYS) validationError('période limitée à 366 jours');

    const params = [tenant.id, from, to];
    const orderPeriod = period('o', 'o.created_at');
    const paymentPeriod = period('p', 'p.paid_at');

    const summary = await client.query<{ orders_count: string; orders_total_xaf: string }>(
      `SELECT count(*)::text AS orders_count,
              COALESCE(sum(o.total_xaf), 0)::text AS orders_total_xaf
         FROM orders o
        WHERE ${orderPeriod}
          AND o.deleted_at IS NULL
          AND o.status <> 'cancelled'`,
      params,
    );

    const revenue = await client.query<{ revenue_paid_xaf: string }>(
      `SELECT COALESCE(sum(p.amount_xaf), 0)::text AS revenue_paid_xaf
         FROM payments p
        WHERE ${paymentPeriod}
          AND p.deleted_at IS NULL
          AND p.status = 'succeeded'`,
      params,
    );

    const byStatus = emptyByStatus();
    const statusRows = await client.query<{ status: OrderStatus; count: string }>(
      `SELECT o.status::text AS status, count(*)::text AS count
         FROM orders o
        WHERE ${orderPeriod} AND o.deleted_at IS NULL
        GROUP BY o.status`,
      params,
    );
    for (const row of statusRows.rows) byStatus[row.status] = number(row.count);

    const byServiceType = emptyByServiceType();
    const serviceRows = await client.query<{ service_type: ServiceType; count: string }>(
      `SELECT o.service_type::text AS service_type, count(*)::text AS count
         FROM orders o
        WHERE ${orderPeriod}
          AND o.deleted_at IS NULL
          AND o.status <> 'cancelled'
        GROUP BY o.service_type`,
      params,
    );
    for (const row of serviceRows.rows) byServiceType[row.service_type] = number(row.count);

    const ordersByDayRows = await client.query<{ day: string; orders: string }>(
      `SELECT (o.created_at AT TIME ZONE '${TIME_ZONE}')::date::text AS day,
              count(*)::text AS orders
         FROM orders o
        WHERE ${orderPeriod}
          AND o.deleted_at IS NULL
          AND o.status <> 'cancelled'
        GROUP BY 1
        ORDER BY 1`,
      params,
    );
    const revenueByDayRows = await client.query<{ day: string; revenue_paid_xaf: string }>(
      `SELECT (p.paid_at AT TIME ZONE '${TIME_ZONE}')::date::text AS day,
              COALESCE(sum(p.amount_xaf), 0)::text AS revenue_paid_xaf
         FROM payments p
        WHERE ${paymentPeriod}
          AND p.deleted_at IS NULL
          AND p.status = 'succeeded'
        GROUP BY 1
        ORDER BY 1`,
      params,
    );

    const ordersByDay = new Map(ordersByDayRows.rows.map(row => [row.day, number(row.orders)]));
    const revenueByDay = new Map(revenueByDayRows.rows.map(row => [row.day, number(row.revenue_paid_xaf)]));
    const byDay: StatsByDay[] = allDays(from, to).map(day => ({
      date: day,
      orders: ordersByDay.get(day) ?? 0,
      revenuePaidXaf: revenueByDay.get(day) ?? 0,
    }));

    const topDishesRows = await client.query<{ name: string; quantity: string; total_xaf: string }>(
      `SELECT d.name,
              sum(oi.quantity)::text AS quantity,
              COALESCE(sum(oi.line_total_xaf), 0)::text AS total_xaf
         FROM order_items oi
         JOIN orders o ON o.restaurant_id = oi.restaurant_id AND o.id = oi.order_id
         JOIN dishes d ON d.restaurant_id = oi.restaurant_id AND d.id = oi.dish_id
        WHERE o.restaurant_id = $1
          AND o.created_at >= (($2::date)::timestamp AT TIME ZONE '${TIME_ZONE}')
          AND o.created_at <  ((($3::date + 1))::timestamp AT TIME ZONE '${TIME_ZONE}')
          AND oi.restaurant_id = o.restaurant_id
          AND oi.deleted_at IS NULL
          AND o.deleted_at IS NULL
          AND o.status <> 'cancelled'
        GROUP BY d.name
        ORDER BY total_xaf DESC, d.name ASC
        LIMIT 10`,
      params,
    );

    const ordersCount = number(summary.rows[0]?.orders_count);
    const ordersTotalXaf = number(summary.rows[0]?.orders_total_xaf);
    const revenuePaidXaf = number(revenue.rows[0]?.revenue_paid_xaf);

    return {
      ordersCount,
      revenuePaidXaf,
      ordersTotalXaf,
      averageOrderXaf: ordersCount === 0 ? 0 : Math.round(ordersTotalXaf / ordersCount),
      byStatus,
      byServiceType,
      byDay,
      topDishes: topDishesRows.rows.map(row => ({
        name: row.name,
        quantity: number(row.quantity),
        totalXaf: number(row.total_xaf),
      })),
    };
  });
}
