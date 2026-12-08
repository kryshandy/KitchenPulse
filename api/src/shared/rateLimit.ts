import type { RequestHandler } from 'express';
import { AppError } from './errors';

// Limitation de débit maison : fenêtre glissante en mémoire, sans dépendance.
// L'horloge est injectable pour les tests, les entrées expirées sont nettoyées à chaque vérification.
export interface SlidingWindowRateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

export interface RateLimitCheck {
  allowed: boolean;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private readonly now: () => number;

  constructor(
    public readonly limit: number,
    public readonly windowMs: number,
    now?: () => number,
  ) {
    this.now = now ?? Date.now;
  }

  private pruneKey(key: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    const remaining = (this.hits.get(key) ?? []).filter(timestamp => timestamp > cutoff);
    if (remaining.length === 0) this.hits.delete(key);
    else this.hits.set(key, remaining);
    return remaining;
  }

  private sweep(now: number): void {
    for (const key of [...this.hits.keys()]) this.pruneKey(key, now);
  }

  peek(key: string): RateLimitCheck {
    const now = this.now();
    this.sweep(now);
    const timestamps = this.hits.get(key) ?? [];
    if (timestamps.length < this.limit) return { allowed: true, retryAfterSeconds: 0 };
    const retryAfterSeconds = Math.max(1, Math.ceil((timestamps[0] + this.windowMs - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  record(key: string): void {
    const now = this.now();
    const timestamps = this.pruneKey(key, now);
    timestamps.push(now);
    this.hits.set(key, timestamps);
  }

  reset(): void {
    this.hits.clear();
  }

  // Nombre de clés encore suivies (après nettoyage) : sert aux tests de nettoyage.
  get trackedKeys(): number {
    this.sweep(this.now());
    return this.hits.size;
  }
}

// Horloge partagée des limiteurs de commandes, remplaçable dans les tests.
let clock: () => number = Date.now;

export const orderIpRateLimiter = new SlidingWindowRateLimiter(20, 10 * 60 * 1000, () => clock());
export const orderTableRateLimiter = new SlidingWindowRateLimiter(10, 10 * 60 * 1000, () => clock());
export const paymentIpRateLimiter = new SlidingWindowRateLimiter(20, 10 * 60 * 1000, () => clock());
export const paymentTokenRateLimiter = new SlidingWindowRateLimiter(5, 10 * 60 * 1000, () => clock());

export function setOrderRateLimitClockForTests(now: (() => number) | null): void {
  clock = now ?? Date.now;
}

export function resetOrderRateLimitersForTests(): void {
  orderIpRateLimiter.reset();
  orderTableRateLimiter.reset();
  paymentIpRateLimiter.reset();
  paymentTokenRateLimiter.reset();
}

// 20 commandes par IP et 10 minutes, 10 par jeton de table et 10 minutes.
// L'adresse IP vient de la connexion socket, jamais d'un en-tête X-Forwarded-For.
export const limitOrderCreation: RequestHandler = (req, res, next) => {
  const ip = req.socket.remoteAddress ?? 'unknown';
  const tableToken = typeof req.body?.tableToken === 'string' ? (req.body.tableToken as string) : undefined;
  const tableKey = tableToken ? `${req.tenant?.id ?? 'unknown'}:${tableToken}` : undefined;

  const ipCheck = orderIpRateLimiter.peek(ip);
  const tableCheck = tableKey ? orderTableRateLimiter.peek(tableKey) : undefined;
  if (!ipCheck.allowed || (tableCheck && !tableCheck.allowed)) {
    const retryAfterSeconds = Math.max(ipCheck.retryAfterSeconds, tableCheck?.retryAfterSeconds ?? 0);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    throw new AppError(429, 'too_many_requests', 'Trop de commandes récentes, réessayez plus tard');
  }

  orderIpRateLimiter.record(ip);
  if (tableKey) orderTableRateLimiter.record(tableKey);
  next();
};

// Paiements publics par jeton de suivi : 20 par IP et 5 par jeton, par fenêtre de 10 minutes.
export const limitPaymentCreation: RequestHandler = (req, res, next) => {
  const ip = req.socket.remoteAddress ?? 'unknown';
  const token = typeof req.params?.token === 'string' ? req.params.token : undefined;
  const tokenKey = token ? `${req.tenant?.id ?? 'unknown'}:${token}` : undefined;

  const ipCheck = paymentIpRateLimiter.peek(ip);
  const tokenCheck = tokenKey ? paymentTokenRateLimiter.peek(tokenKey) : undefined;
  if (!ipCheck.allowed || (tokenCheck && !tokenCheck.allowed)) {
    const retryAfterSeconds = Math.max(ipCheck.retryAfterSeconds, tokenCheck?.retryAfterSeconds ?? 0);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    throw new AppError(429, 'too_many_requests', 'Trop de demandes de paiement récentes, réessayez plus tard');
  }

  paymentIpRateLimiter.record(ip);
  if (tokenKey) paymentTokenRateLimiter.record(tokenKey);
  next();
};
