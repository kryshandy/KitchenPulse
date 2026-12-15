import { fr } from '../i18n/fr';
import type { ApiErrorBody } from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly retryAfterSeconds?: number;

  constructor(params: { status: number; code: string; message: string; requestId?: string; retryAfterSeconds?: number }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.requestId = params.requestId;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }
}

type TokenProvider = () => string | null;
type TokenSetter = (token: string | null) => void;
type UnauthorizedHandler = () => void;

let accessToken: string | null = null;
let onUnauthorized: UnauthorizedHandler = () => undefined;
let refreshPromise: Promise<string | null> | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function setUnauthorizedHandler(handler: UnauthorizedHandler): void {
  onUnauthorized = handler;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fr.errors.generic;
}

function fallbackMessage(status: number, code?: string): string {
  if (code) {
    const mapped = fr.apiErrors[code];
    if (mapped) return mapped;
  }
  if (status === 400) return fr.errors.validation;
  if (status === 401) return fr.errors.unauthorized;
  if (status === 403) return fr.errors.forbidden;
  if (status === 404) return fr.errors.notFound;
  if (status === 409) return fr.errors.conflict;
  if (status === 413) return fr.errors.payloadTooLarge;
  if (status === 415) return fr.errors.unsupportedMedia;
  if (status === 422) return fr.errors.unprocessable;
  if (status === 429) return fr.errors.tooManyRequests;
  if (status >= 500) return fr.errors.server;
  return fr.errors.generic;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return undefined;
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      return (await response.json()) as unknown;
    } catch {
      return undefined;
    }
  }
  try {
    const text = await response.text();
    return text || undefined;
  } catch {
    return undefined;
  }
}

function toApiError(response: Response, body: unknown): ApiError {
  const record = body && typeof body === 'object' ? (body as Partial<ApiErrorBody>) : undefined;
  const code = typeof record?.error === 'string' ? record.error : `http_${response.status}`;
  const message = typeof record?.message === 'string' && record.message.trim() ? record.message : fallbackMessage(response.status, code);
  const retryAfter = response.headers.get('retry-after');
  const retryAfterSeconds = retryAfter ? Number.parseInt(retryAfter, 10) : undefined;
  return new ApiError({
    status: response.status,
    code,
    message,
    requestId: typeof record?.requestId === 'string' ? record.requestId : undefined,
    retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
  });
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  auth?: boolean;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  retryOnUnauthorized?: boolean;
  rawBody?: BodyInit;
  omitContentType?: boolean;
}

async function doRefresh(): Promise<string | null> {
  try {
    const response = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const body = (await parseResponseBody(response)) as { accessToken?: unknown } | undefined;
    if (!response.ok) return null;
    const token = typeof body?.accessToken === 'string' ? body.accessToken : null;
    accessToken = token;
    return token;
  } catch {
    return null;
  }
}

export function refreshSessionOnce(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = doRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) };
  const hasJsonBody = options.body !== undefined;
  const hasRawBody = options.rawBody !== undefined;

  if (hasJsonBody && !hasRawBody && !options.omitContentType) {
    headers['Content-Type'] = 'application/json';
  }

  if (options.auth && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const response = await fetch(path, {
    method,
    headers,
    body: hasRawBody ? options.rawBody : hasJsonBody ? JSON.stringify(options.body) : undefined,
    credentials: 'include',
    signal: options.signal,
  });

  if (response.status === 401 && options.auth && options.retryOnUnauthorized !== false && !path.endsWith('/auth/refresh')) {
    const newToken = await refreshSessionOnce();
    if (newToken) {
      return request<T>(path, { ...options, retryOnUnauthorized: false });
    }
    accessToken = null;
    onUnauthorized();
    throw toApiError(response, await parseResponseBody(response));
  }

  const body = await parseResponseBody(response);
  if (!response.ok) {
    throw toApiError(response, body);
  }
  return body as T;
}

export const api = {
  get: <T>(path: string, options: Omit<RequestOptions, 'method' | 'body'> = {}) => request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'method' | 'body'> = {}) => request<T>(path, { ...options, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'method' | 'body'> = {}) => request<T>(path, { ...options, method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown, options: Omit<RequestOptions, 'method' | 'body'> = {}) => request<T>(path, { ...options, method: 'PUT', body }),
  del: <T>(path: string, options: Omit<RequestOptions, 'method'> = {}) => request<T>(path, { ...options, method: 'DELETE' }),
};
