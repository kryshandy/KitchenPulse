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
// L'adresse IP vient de req.ip ; Express n'honore X-Forwarded-For que selon TRUST_PROXY.
export const limitOrderCreation: RequestHandler = (req, res, next) => {
  const ip = req.ip ?? 'unknown';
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
  const ip = req.ip ?? 'unknown';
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

// ---------------------------------------------------------------------------
// Authentification : limitation des tentatives, horloge injectable pour tests.
// ---------------------------------------------------------------------------

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

let authClock: () => number = Date.now;

export const loginIpRateLimiter = new SlidingWindowRateLimiter(10, FIFTEEN_MINUTES_MS, () => authClock());
// Seuls les échecs sont enregistrés ; identifiant inconnu et mot de passe faux comptent pareil.
export const loginFailureRateLimiter = new SlidingWindowRateLimiter(5, FIFTEEN_MINUTES_MS, () => authClock());
export const registerIpRateLimiter = new SlidingWindowRateLimiter(10, ONE_HOUR_MS, () => authClock());
export const refreshIpRateLimiter = new SlidingWindowRateLimiter(30, FIFTEEN_MINUTES_MS, () => authClock());
export const passwordChangeIpRateLimiter = new SlidingWindowRateLimiter(10, FIFTEEN_MINUTES_MS, () => authClock());
export const resetPasswordIpRateLimiter = new SlidingWindowRateLimiter(10, FIFTEEN_MINUTES_MS, () => authClock());

export function setAuthRateLimitClockForTests(now: (() => number) | null): void {
  authClock = now ?? Date.now;
}

export function resetAuthRateLimitersForTests(): void {
  loginIpRateLimiter.reset();
  loginFailureRateLimiter.reset();
  registerIpRateLimiter.reset();
  refreshIpRateLimiter.reset();
  passwordChangeIpRateLimiter.reset();
  resetPasswordIpRateLimiter.reset();
}

export function requestIp(req: { ip?: string }): string {
  return req.ip ?? 'unknown';
}

export function identifierKey(identifier: string): string {
  return identifier.trim().toLowerCase();
}

export function throwTooManyRequests(res: { setHeader(name: string, value: string): unknown }, retryAfterSeconds: number): never {
  const retryAfter = Math.max(1, retryAfterSeconds);
  res.setHeader('Retry-After', String(retryAfter));
  throw new AppError(429, 'too_many_requests', 'Trop de tentatives récentes, réessayez plus tard');
}

export const limitRegister: RequestHandler = (req, res, next) => {
  const key = requestIp(req);
  const check = registerIpRateLimiter.peek(key);
  if (!check.allowed) throwTooManyRequests(res, check.retryAfterSeconds);
  registerIpRateLimiter.record(key);
  next();
};

export const limitRefresh: RequestHandler = (req, res, next) => {
  const key = requestIp(req);
  const check = refreshIpRateLimiter.peek(key);
  if (!check.allowed) throwTooManyRequests(res, check.retryAfterSeconds);
  refreshIpRateLimiter.record(key);
  next();
};

export const limitPasswordChange: RequestHandler = (req, res, next) => {
  const key = requestIp(req);
  const check = passwordChangeIpRateLimiter.peek(key);
  if (!check.allowed) throwTooManyRequests(res, check.retryAfterSeconds);
  passwordChangeIpRateLimiter.record(key);
  next();
};

export const limitResetPassword: RequestHandler = (req, res, next) => {
  const key = requestIp(req);
  const check = resetPasswordIpRateLimiter.peek(key);
  if (!check.allowed) throwTooManyRequests(res, check.retryAfterSeconds);
  resetPasswordIpRateLimiter.record(key);
  next();
};
