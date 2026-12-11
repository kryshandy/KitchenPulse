import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { config } from '../config';
import { pool } from '../db';
import { verifyAccessToken } from '../modules/auth/tokens';
import { loadMembership, withTenant, type LocalRole } from '../shared/tenant';

// Temps réel Socket.io : la base reste la seule source de vérité.
// Les événements ne portent que des identifiants et des statuts — jamais de nom, téléphone,
// adresse ou jeton de suivi — et les services les décrivent pour émission APRÈS le commit.

export type RealtimeEvent =
  | { type: 'order:new'; restaurantId: string; orderId: string; number: string; status: string; serviceType: string }
  | { type: 'order:status'; restaurantId: string; orderId: string; status: string }
  | { type: 'payment:update'; restaurantId: string; orderId: string; paymentId: string; status: string };

const kitchenRoom = (restaurantId: string) => `r:${restaurantId}:kitchen`;
const floorRoom = (restaurantId: string) => `r:${restaurantId}:floor`;
const orderRoom = (orderId: string) => `o:${orderId}`;

let io: Server | null = null;

export function emitRealtimeEvent(event: RealtimeEvent): void {
  if (!io) return;
  switch (event.type) {
    case 'order:new':
      io.to(kitchenRoom(event.restaurantId))
        .to(floorRoom(event.restaurantId))
        .emit('order:new', {
          orderId: event.orderId,
          number: event.number,
          status: event.status,
          serviceType: event.serviceType,
        });
      break;
    case 'order:status':
      io.to(kitchenRoom(event.restaurantId))
        .to(floorRoom(event.restaurantId))
        .to(orderRoom(event.orderId))
        .emit('order:status', { orderId: event.orderId, status: event.status });
      break;
    case 'payment:update':
      io.to(floorRoom(event.restaurantId))
        .to(orderRoom(event.orderId))
        .emit('payment:update', { orderId: event.orderId, paymentId: event.paymentId, status: event.status });
      break;
  }
}

export function emitRealtimeEvents(events: readonly RealtimeEvent[]): void {
  for (const event of events) emitRealtimeEvent(event);
}

// Révocation immédiate des salles du personnel d'un restaurant pour toutes les connexions
// de l'utilisateur (adhésion désactivée, retirée ou changée de rôle). Une nouvelle
// adhésion à une salle exige un nouveau join_restaurant.
export function revokeRestaurantMembership(userId: string, restaurantId: string): void {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.userId !== userId) continue;
    socket.leave(kitchenRoom(restaurantId));
    socket.leave(floorRoom(restaurantId));
    socket.data.restaurantRoles?.delete(restaurantId);
  }
}

// ---------------------------------------------------------------------------
// CORS : localhost, réseaux privés et CORS_ORIGINS uniquement — jamais « * ».
// ---------------------------------------------------------------------------

function isPrivateHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  const unbracketed = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  if (unbracketed === 'localhost' || unbracketed === '::1') return true;
  const parts = unbracketed.split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d+$/.test(part))) return false;
  const [a, b] = parts.map(Number);
  if (a === 127) return true; // plage loopback, équivalent localhost
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function isRealtimeOriginAllowed(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  if (origin === '*') return false;
  if (config.CORS_ORIGINS.includes(origin)) return true;
  try {
    return isPrivateHostname(new URL(origin).hostname);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Messages clients (tous validés par zod, accusé de réception systématique)
// ---------------------------------------------------------------------------

const slugSchema = z.string().regex(/^[a-z0-9-]{3,40}$/);
const joinRestaurantSchema = z.strictObject({ slug: slugSchema });
const trackOrderSchema = z.strictObject({
  slug: slugSchema,
  token: z.string().regex(/^[0-9a-f]{32}$/),
});

type Ack = (response: { ok: boolean; role?: LocalRole }) => void;

interface SocketData {
  userId?: string;
  authPromise?: Promise<void>;
  expiryTimer?: NodeJS.Timeout;
  restaurantRoles?: Map<string, LocalRole>;
  trackAttempts?: number[];
}

async function findActiveRestaurantId(slug: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM restaurants WHERE slug = $1 AND status = 'active' AND deleted_at IS NULL`,
    [slug],
  );
  return rows[0]?.id;
}

async function authenticateSocket(socket: Socket): Promise<void> {
  const data = socket.data as SocketData;
  const token = socket.handshake.auth?.token;

  // Sans jeton, la connexion reste anonyme (suivi par jeton de commande uniquement).
  // Jeton présent mais invalide ou expiré : refus de connexion, sans aucun détail.
  if (token === undefined) return;
  if (typeof token !== 'string' || token.length === 0) throw new Error('unauthorized');

  let verified: { sub: string; exp?: number };
  try {
    verified = verifyAccessToken(token);
  } catch {
    throw new Error('unauthorized');
  }

  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE id = $1 AND is_active AND deleted_at IS NULL',
    [verified.sub],
  );
  if (!rows[0]) throw new Error('unauthorized');

  data.userId = verified.sub;
  if (verified.exp !== undefined) {
    const delayMs = verified.exp * 1000 - Date.now();
    if (delayMs <= 0) {
      data.userId = undefined;
      throw new Error('unauthorized');
    }
    data.expiryTimer = setTimeout(() => socket.disconnect(true), Math.min(delayMs, 2_147_483_647));
  }
}

async function handleJoinRestaurant(socket: Socket, payload: unknown, ack: Ack): Promise<void> {
  const data = socket.data as SocketData;
  const parsed = joinRestaurantSchema.safeParse(payload);
  if (!parsed.success || !data.userId) {
    ack({ ok: false });
    return;
  }

  const restaurantId = await findActiveRestaurantId(parsed.data.slug);
  if (!restaurantId) {
    ack({ ok: false });
    return;
  }

  const member = await loadMembership(restaurantId, data.userId);
  if (!member) {
    ack({ ok: false });
    return;
  }

  data.restaurantRoles ??= new Map();
  const previousRole = data.restaurantRoles.get(restaurantId);
  if (previousRole && previousRole !== member.role) {
    socket.leave(kitchenRoom(restaurantId));
    socket.leave(floorRoom(restaurantId));
  }
  if (member.role === 'cook' || member.role === 'manager' || member.role === 'owner') {
    socket.join(kitchenRoom(restaurantId));
  }
  if (member.role === 'waiter' || member.role === 'manager' || member.role === 'owner') {
    socket.join(floorRoom(restaurantId));
  }
  if (member.role === 'customer') {
    ack({ ok: false });
    return;
  }

  data.restaurantRoles.set(restaurantId, member.role);
  ack({ ok: true, role: member.role });
}

const TRACK_WINDOW_MS = 60_000;
const TRACK_LIMIT_PER_MINUTE = 10;

async function handleTrackOrder(socket: Socket, payload: unknown, ack: Ack): Promise<void> {
  const data = socket.data as SocketData;
  const now = Date.now();
  const attempts = (data.trackAttempts ?? []).filter(timestamp => timestamp > now - TRACK_WINDOW_MS);
  if (attempts.length >= TRACK_LIMIT_PER_MINUTE) {
    data.trackAttempts = attempts;
    ack({ ok: false });
    return;
  }
  attempts.push(now);
  data.trackAttempts = attempts;

  const parsed = trackOrderSchema.safeParse(payload);
  if (!parsed.success) {
    ack({ ok: false });
    return;
  }

  const restaurantId = await findActiveRestaurantId(parsed.data.slug);
  if (!restaurantId) {
    ack({ ok: false });
    return;
  }

  const orderId = await withTenant(restaurantId, async client => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM orders WHERE restaurant_id = $1 AND track_token = $2 AND deleted_at IS NULL`,
      [restaurantId, parsed.data.token],
    );
    return rows[0]?.id;
  });
  if (!orderId) {
    ack({ ok: false });
    return;
  }

  socket.join(orderRoom(orderId));
  ack({ ok: true });
}

export function attachRealtime(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isRealtimeOriginAllowed(origin)) callback(null, true);
        else callback(new Error('Origine non autorisée'));
      },
      credentials: true,
    },
  });

  // Authentification à la connexion : jeton absent = anonyme ; jeton présent mais invalide ou
  // expiré = refus (« unauthorized »), sans autre détail.
  io.use((socket, next) => {
    authenticateSocket(socket)
      .then(() => next())
      .catch(() => next(new Error('unauthorized')));
  });

  io.on('connection', socket => {
    const data = socket.data as SocketData;
    data.restaurantRoles ??= new Map();
    data.trackAttempts ??= [];
    data.authPromise = Promise.resolve();

    socket.on('join_restaurant', (payload: unknown, ack?: Ack) => {
      if (typeof ack !== 'function') return;
      void data.authPromise
        ?.then(() => handleJoinRestaurant(socket, payload, ack))
        .catch(() => ack({ ok: false }));
    });

    socket.on('track_order', (payload: unknown, ack?: Ack) => {
      if (typeof ack !== 'function') return;
      void data.authPromise
        ?.then(() => handleTrackOrder(socket, payload, ack))
        .catch(() => ack({ ok: false }));
    });

    // Tout autre message, charge invalide comprise : ignoré avec { ok: false } si un ack est fourni.
    socket.onAny((event: string, ...args: unknown[]) => {
      if (event === 'join_restaurant' || event === 'track_order') return;
      const ack = [...args].reverse().find(arg => typeof arg === 'function') as Ack | undefined;
      ack?.({ ok: false });
    });

    socket.on('disconnect', () => {
      const data = socket.data as SocketData;
      if (data.expiryTimer) clearTimeout(data.expiryTimer);
    });
  });

  return io;
}

export async function closeRealtime(): Promise<void> {
  if (!io) return;
  const current = io;
  io = null;
  current.disconnectSockets(true);
  await new Promise<void>(resolve => current.close(() => resolve()));
}
