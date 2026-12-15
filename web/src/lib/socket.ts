import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSessionOnce } from './api';

export type RealtimeEvent = 'order:new' | 'order:status' | 'payment:update';
export interface OrderNewPayload { orderId: string; number: string; status: string; serviceType: string }
export interface OrderStatusPayload { orderId: string; status: string }
export interface PaymentUpdatePayload { orderId: string; paymentId: string; status: string }

interface AckOk { ok: true; role?: string }
interface AckKo { ok: false }
export type Ack = AckOk | AckKo;

type Listener = (...args: unknown[]) => void;

export class RealtimeClient {
  private socket: Socket | null = null;
  private reconnectListeners = new Set<() => void>();
  private statusListeners = new Set<(connected: boolean) => void>();
  private listeners = new Map<string, Set<Listener>>();
  private shouldUseAuthToken = false;

  connect(useAuthToken: boolean): Socket {
    this.shouldUseAuthToken = useAuthToken;
    if (this.socket) {
      this.syncAuth();
      if (!this.socket.connected) this.socket.connect();
      return this.socket;
    }

    const socket = io('/', {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      auth: (cb) => {
        const token = this.shouldUseAuthToken ? getAccessToken() : null;
        if (token) cb({ token });
        else cb({});
      },
    });

    socket.on('connect', () => {
      this.emitStatus(true);
    });

    socket.on('disconnect', () => {
      this.emitStatus(false);
    });

    socket.io.on('reconnect', () => {
      this.emitStatus(true);
      for (const cb of this.reconnectListeners) cb();
    });

    socket.io.on('reconnect_attempt', async () => {
      if (!this.shouldUseAuthToken) return;
      // Rafraîchit le jeton avant une tentative de reconnexion si possible.
      const refreshed = await refreshSessionOnce();
      if (refreshed) {
        socket.auth = { token: refreshed };
      } else {
        const current = getAccessToken();
        socket.auth = current ? { token: current } : {};
      }
    });

    socket.on('connect_error', async (err: Error & { message?: string }) => {
      if (this.shouldUseAuthToken && err?.message === 'unauthorized') {
        const refreshed = await refreshSessionOnce();
        if (refreshed) {
          socket.auth = { token: refreshed };
          socket.connect();
        }
      }
    });

    // Re-dispatch registered listeners after socket recreation.
    for (const [event, cbs] of this.listeners.entries()) {
      for (const cb of cbs) socket.on(event, cb);
    }

    this.socket = socket;
    socket.connect();
    return socket;
  }

  disconnect(): void {
    this.socket?.disconnect();
  }

  isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  syncAuth(): void {
    if (!this.socket) return;
    const token = this.shouldUseAuthToken ? getAccessToken() : null;
    this.socket.auth = token ? { token } : {};
  }

  onStatusChange(cb: (connected: boolean) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  onReconnect(cb: () => void): () => void {
    this.reconnectListeners.add(cb);
    return () => this.reconnectListeners.delete(cb);
  }

  on(event: string, cb: Listener): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(cb);
    this.listeners.set(event, set);
    this.socket?.on(event, cb);
    return () => this.off(event, cb);
  }

  off(event: string, cb: Listener): void {
    const set = this.listeners.get(event);
    set?.delete(cb);
    if (set && set.size === 0) this.listeners.delete(event);
    this.socket?.off(event, cb);
  }

  emitWithAck(event: string, payload: unknown): Promise<Ack> {
    const socket = this.socket;
    if (!socket) return Promise.resolve({ ok: false });
    return new Promise<Ack>((resolve) => {
      socket.timeout(8000).emit(event, payload, (err: unknown, ack?: Ack) => {
        if (err || !ack || typeof ack !== 'object' || typeof (ack as Ack).ok !== 'boolean') {
          resolve({ ok: false });
          return;
        }
        resolve(ack as Ack);
      });
    });
  }

  joinRestaurant(slug: string): Promise<Ack> {
    return this.emitWithAck('join_restaurant', { slug });
  }

  trackOrder(slug: string, token: string): Promise<Ack> {
    return this.emitWithAck('track_order', { slug, token });
  }

  private emitStatus(connected: boolean): void {
    for (const cb of this.statusListeners) cb(connected);
  }
}

export const realtime = new RealtimeClient();
