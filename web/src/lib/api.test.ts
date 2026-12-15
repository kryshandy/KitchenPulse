import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, getAccessToken, refreshSessionOnce, request, setAccessToken, setUnauthorizedHandler } from './api';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('api client', () => {
  const unauthorized = vi.fn();

  beforeEach(() => {
    setAccessToken(null);
    setUnauthorizedHandler(unauthorized);
    unauthorized.mockReset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('shares a single refresh for concurrent 401 responses and retries once', async () => {
    setAccessToken('expired-token');

    const calls: Array<{ url: string; auth?: string; method?: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('Authorization') ?? undefined;
      calls.push({ url, auth, method: init?.method });

      if (url.endsWith('/auth/refresh')) {
        return jsonResponse({ accessToken: 'new-token', expiresIn: 900, user: { id: 'u1' } });
      }

      if (url.endsWith('/orders/a')) {
        if (auth === 'Bearer expired-token') return jsonResponse({ error: 'invalid_token' }, 401);
        return jsonResponse({ ok: 'a' });
      }

      if (url.endsWith('/orders/b')) {
        if (auth === 'Bearer expired-token') return jsonResponse({ error: 'invalid_token' }, 401);
        return jsonResponse({ ok: 'b' });
      }

      return jsonResponse({ error: 'not_found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([
      api.get<{ ok: string }>('/api/v1/orders/a', { auth: true }),
      api.get<{ ok: string }>('/api/v1/orders/b', { auth: true }),
    ]);

    expect(a).toEqual({ ok: 'a' });
    expect(b).toEqual({ ok: 'b' });

    const refreshCalls = calls.filter((c) => c.url.endsWith('/auth/refresh'));
    expect(refreshCalls).toHaveLength(1);

    const retriedA = calls.filter((c) => c.url.endsWith('/orders/a') && c.auth === 'Bearer new-token');
    const retriedB = calls.filter((c) => c.url.endsWith('/orders/b') && c.auth === 'Bearer new-token');
    expect(retriedA).toHaveLength(1);
    expect(retriedB).toHaveLength(1);

    expect(getAccessToken()).toBe('new-token');
    expect(unauthorized).not.toHaveBeenCalled();
  });

  it('cleans session when refresh fails after 401', async () => {
    setAccessToken('expired-token');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return jsonResponse({ error: 'invalid_token' }, 401);
      return jsonResponse({ error: 'invalid_token' }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.get('/api/v1/r/demo-resto/me', { auth: true })).rejects.toBeInstanceOf(ApiError);
    expect(getAccessToken()).toBeNull();
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('maps API errors to a French message', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'invalid_credentials' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.post('/api/v1/auth/login', { identifier: 'x', password: 'y' })).rejects.toMatchObject({
      status: 401,
      code: 'invalid_credentials',
      message: 'Identifiant ou mot de passe incorrect.',
    });
  });

  it('refreshSessionOnce dedupes concurrent refresh calls', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ accessToken: 't1', expiresIn: 900, user: { id: 'u1' } }));
    vi.stubGlobal('fetch', fetchMock);

    const [r1, r2] = await Promise.all([refreshSessionOnce(), refreshSessionOnce()]);
    expect(r1).toBe('t1');
    expect(r2).toBe('t1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null when refresh fails', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'invalid_token' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    await expect(refreshSessionOnce()).resolves.toBeNull();
  });

  it('does not loop on refresh endpoint 401', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'invalid_token' }, 401));
    vi.stubGlobal('fetch', fetchMock);
    await expect(request('/api/v1/auth/refresh', { method: 'POST', auth: true })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
