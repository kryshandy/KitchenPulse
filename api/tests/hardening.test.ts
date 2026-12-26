import './setup';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { Express } from 'express';
import { createApp } from '../src/app';
import { config, parseConfig } from '../src/config';
import { pool as appPool } from '../src/db';
import {
  resetAuthRateLimitersForTests,
  setAuthRateLimitClockForTests,
} from '../src/shared/rateLimit';
import {
  CORS_ALLOWED_HEADERS,
  CORS_METHODS,
} from '../src/shared/cors';
import {
  formatLogLine,
  maskSensitive,
  startLogCaptureForTests,
  stopLogCaptureForTests,
} from '../src/shared/logger';
import { insertTestUser, ownerPool, prepareTestDatabase, uniqueEmail } from './helpers';

interface TestResponse {
  status: number;
  body: any;
  headers: Record<string, string>;
  raw: string;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
}

async function startApp(app: Express): Promise<{
  base: string;
  request: (path: string, opts?: RequestOptions) => Promise<TestResponse>;
  close: () => Promise<void>;
}> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const request = async (path: string, opts: RequestOptions = {}): Promise<TestResponse> => {
    const headers: Record<string, string> = { 'content-type': 'application/json', ...opts.headers };
    const rawBody = opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body));
    const res = await fetch(base + path, { method: opts.method ?? 'GET', headers, body: rawBody });
    const raw = await res.text();
    let body: any = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    return { status: res.status, body, headers: Object.fromEntries(res.headers.entries()), raw };
  };

  return {
    base,
    request,
    close: async () => {
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

function hasCorsHeaders(headers: Record<string, string>): boolean {
  return Object.keys(headers).some(name => name.toLowerCase().startsWith('access-control-'));
}

function validRegisterBody(email: string) {
  return { firstName: 'Test', lastName: 'KitchenPulse', email, password: 'MotDePasse2026' };
}

test.before(async () => {
  await prepareTestDatabase();
});

test.beforeEach(() => {
  resetAuthRateLimitersForTests();
  setAuthRateLimitClockForTests(null);
});

test.after(async () => {
  setAuthRateLimitClockForTests(null);
  await appPool.end();
  await ownerPool.end();
});

// ---------------------------------------------------------------------------
// En-têtes de sécurité
// ---------------------------------------------------------------------------

test('en-têtes : X-Powered-By désactivé, helmet présent, CORP cross-origin', async () => {
  const app = createApp();
  const server = await startApp(app);
  try {
    const res = await server.request('/health/live');
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.ok(res.headers['content-security-policy']);
    assert.ok(res.headers['x-content-type-options']);
    assert.ok(res.headers['x-frame-options']);
    assert.equal(res.headers['cross-origin-resource-policy'], 'cross-origin');
  } finally {
    await server.close();
  }
});

test('en-têtes : Strict-Transport-Security seulement si COOKIE_SECURE est vrai', async () => {
  const insecure = await startApp(createApp({ cookieSecure: false }));
  try {
    const res = await insecure.request('/health/live');
    assert.equal(res.headers['strict-transport-security'], undefined);
  } finally {
    await insecure.close();
  }

  const secure = await startApp(createApp({ cookieSecure: true }));
  try {
    const res = await secure.request('/health/live');
    assert.ok(res.headers['strict-transport-security']);
  } finally {
    await secure.close();
  }
});

test('en-têtes : CSP sur / sans upgrade-insecure-requests en HTTP, avec si COOKIE_SECURE est vrai', async () => {
  const insecure = await startApp(createApp({ cookieSecure: false }));
  try {
    const res = await insecure.request('/');
    const csp = res.headers['content-security-policy'];
    assert.ok(csp);
    assert.equal(csp.includes('upgrade-insecure-requests'), false);
    assert.ok(csp.includes('default-src'));
  } finally {
    await insecure.close();
  }

  const secure = await startApp(createApp({ cookieSecure: true }));
  try {
    const res = await secure.request('/');
    const csp = res.headers['content-security-policy'];
    assert.ok(csp);
    assert.equal(csp.includes('upgrade-insecure-requests'), true);
  } finally {
    await secure.close();
  }
});

// ---------------------------------------------------------------------------
// CORS HTTP
// ---------------------------------------------------------------------------

test('CORS : origine localhost autorisée, echo origine, credentials, jamais *', async () => {
  const server = await startApp(createApp());
  try {
    const res = await server.request('/health/live', { headers: { origin: 'http://localhost:3000' } });
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:3000');
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
    assert.notEqual(res.headers['access-control-allow-origin'], '*');
    assert.ok(res.headers['access-control-allow-methods']?.includes('GET'));
    assert.ok(res.headers['access-control-allow-headers']?.includes('Authorization'));
  } finally {
    await server.close();
  }
});

test('CORS : 127.0.0.0/8, réseaux privés et CORS_ORIGINS autorisés', async () => {
  const server = await startApp(createApp());
  const allowed = [
    'http://127.0.0.1:3000',
    'http://127.42.0.9',
    'http://10.0.0.4',
    'http://192.168.1.20',
    'http://172.16.0.1',
    'http://172.31.255.255',
    'http://[::1]:3000',
  ];
  try {
    for (const origin of allowed) {
      const res = await server.request('/health/live', { headers: { origin } });
      assert.equal(res.headers['access-control-allow-origin'], origin, origin);
      assert.equal(res.headers['access-control-allow-credentials'], 'true');
    }
  } finally {
    await server.close();
  }
});

test('CORS : origines explicites CORS_ORIGINS autorisées', async () => {
  const originalOrigins = [...config.CORS_ORIGINS];
  config.CORS_ORIGINS.push('https://app.example.com');
  const server = await startApp(createApp());
  try {
    const res = await server.request('/health/live', { headers: { origin: 'https://app.example.com' } });
    assert.equal(res.headers['access-control-allow-origin'], 'https://app.example.com');
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
  } finally {
    await server.close();
    config.CORS_ORIGINS.splice(0, config.CORS_ORIGINS.length, ...originalOrigins);
  }
});

test('CORS : origine non autorisée = aucun en-tête CORS', async () => {
  const server = await startApp(createApp());
  try {
    const res = await server.request('/health/live', { headers: { origin: 'https://evil.example' } });
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    assert.equal(hasCorsHeaders(res.headers), false);
  } finally {
    await server.close();
  }
});

test('CORS : préflight OPTIONS méthodes et en-têtes requis, origine refusée sans CORS', async () => {
  const server = await startApp(createApp());
  try {
    const allowed = await server.request('/api/v1/orders', {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'Content-Type, Authorization, Idempotency-Key',
      },
    });
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:3000');
    assert.equal(allowed.headers['access-control-allow-credentials'], 'true');
    const methods = allowed.headers['access-control-allow-methods']?.split(',').map(s => s.trim()) ?? [];
    const headers = allowed.headers['access-control-allow-headers']?.split(',').map(s => s.trim()) ?? [];
    for (const method of CORS_METHODS) assert.ok(methods.includes(method), method);
    for (const header of CORS_ALLOWED_HEADERS) assert.ok(headers.includes(header), header);
    assert.ok(!methods.includes('*') && !headers.includes('*'));

    const notWildcard = await server.request('/health/live', { headers: { origin: '*' } });
    assert.equal(notWildcard.headers['access-control-allow-origin'], undefined);
    assert.equal(hasCorsHeaders(notWildcard.headers), false);

    const refused = await server.request('/api/v1/orders', {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    assert.equal(refused.status, 204);
    assert.equal(hasCorsHeaders(refused.headers), false);
  } finally {
    await server.close();
  }
});

// ---------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------

test('proxy : X-Forwarded-For ignoré avec TRUST_PROXY=0, honoré avec 1', async () => {
  const make = (trustProxy: number) =>
    createApp({
      trustProxy,
      registerRoutes(app) {
        app.get('/__ip', (req, res) => res.json({ ip: req.ip }));
      },
    });

  const noProxy = await startApp(make(0));
  try {
    const res = await noProxy.request('/__ip', { headers: { 'x-forwarded-for': '203.0.113.10' } });
    assert.equal(res.body.ip, '127.0.0.1');
    assert.notEqual(res.body.ip, '203.0.113.10');
  } finally {
    await noProxy.close();
  }

  const oneProxy = await startApp(make(1));
  try {
    const res = await oneProxy.request('/__ip', { headers: { 'x-forwarded-for': '203.0.113.10' } });
    assert.equal(res.body.ip, '203.0.113.10');
  } finally {
    await oneProxy.close();
  }
});

test('proxy : app.set trust proxy reçoit TRUST_PROXY entier', () => {
  assert.equal(createApp({ trustProxy: 0 }).get('trust proxy'), 0);
  assert.equal(createApp({ trustProxy: 1 }).get('trust proxy'), 1);
});

test('proxy : TRUST_PROXY entier, 0 par défaut, valeurs invalides refusées', () => {
  const base = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://kp_app@localhost:5433/kitchenpulse',
    JWT_ACCESS_SECRET: 'x'.repeat(32),
  };
  assert.equal(parseConfig(base).TRUST_PROXY, 0);
  assert.equal(parseConfig({ ...base, TRUST_PROXY: '2' }).TRUST_PROXY, 2);
  assert.throws(() => parseConfig({ ...base, TRUST_PROXY: '-1' }));
  assert.throws(() => parseConfig({ ...base, TRUST_PROXY: '1.5' }));
});

// ---------------------------------------------------------------------------
// Authentification : limitation de débit, horloge injectée, indiscernabilité
// ---------------------------------------------------------------------------

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

async function login(server: { request: (path: string, opts?: RequestOptions) => Promise<TestResponse> }, identifier: string, password: string) {
  return server.request('/api/v1/auth/login', { method: 'POST', body: { identifier, password } });
}

test('login : 10 par IP / 15 min, Retry-After, fenêtre avec horloge injectée', async () => {
  let now = 1_000_000;
  setAuthRateLimitClockForTests(() => now);
  const server = await startApp(createApp());
  try {
    for (let i = 0; i < 10; i++) {
      const res = await login(server, `nobody-${i}-${uniqueEmail('ip')}`, 'MotDePasseFaux');
      assert.equal(res.status, 401, JSON.stringify(res.body));
    }
    const blocked = await login(server, `nobody-extra-${uniqueEmail('ip')}`, 'MotDePasseFaux');
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'too_many_requests');
    assert.ok(blocked.headers['retry-after']);
    assert.equal(Number(blocked.headers['retry-after']), 900);

    now += FIFTEEN_MINUTES_MS + 1;
    const afterWindow = await login(server, `nobody-after-${uniqueEmail('ip')}`, 'MotDePasseFaux');
    assert.equal(afterWindow.status, 401);
  } finally {
    await server.close();
  }
});

test('login : 5 échecs par identifiant / 15 min, succès non compté, Retry-After', async () => {
  let now = 2_000_000;
  setAuthRateLimitClockForTests(() => now);
  const server = await startApp(createApp());
  const email = uniqueEmail('known-failure');
  await insertTestUser(email);
  try {
    for (let i = 0; i < 5; i++) {
      const res = await login(server, email, 'MotDePasseFaux');
      assert.equal(res.status, 401, JSON.stringify(res.body));
    }
    const blocked = await login(server, email, 'MotDePasse2026');
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'too_many_requests');
    assert.ok(Number(blocked.headers['retry-after']) > 0);

    now += FIFTEEN_MINUTES_MS + 1;
    const afterWindow = await login(server, email, 'MotDePasse2026');
    assert.equal(afterWindow.status, 200, JSON.stringify(afterWindow.body));
  } finally {
    await server.close();
  }
});

test('login : identifiant inconnu et mot de passe faux indiscernables, y compris le comptage', async () => {
  async function sequence(identifier: string, password: string): Promise<Array<{ status: number; body: any }>> {
    resetAuthRateLimitersForTests();
    const server = await startApp(createApp());
    try {
      const results: Array<{ status: number; body: any }> = [];
      for (let i = 0; i < 6; i++) {
        const res = await login(server, identifier, password);
        results.push({ status: res.status, body: res.body });
      }
      return results;
    } finally {
      await server.close();
    }
  }

  const known = uniqueEmail('indistinguishable-known');
  await insertTestUser(known);
  const unknownSequence = await sequence(uniqueEmail('indistinguishable-unknown'), 'MotDePasseFaux');
  const knownWrongPasswordSequence = await sequence(known, 'MotDePasseFaux');
  assert.deepEqual(knownWrongPasswordSequence, unknownSequence);

  const baseline = await sequence(uniqueEmail('indistinguishable-baseline'), 'MotDePasseFaux');
  assert.deepEqual(baseline, unknownSequence);
});

test('register : 10 par IP / heure, Retry-After, horloge injectée', async () => {
  let now = 3_000_000;
  setAuthRateLimitClockForTests(() => now);
  const server = await startApp(createApp());
  try {
    for (let i = 0; i < 10; i++) {
      const res = await server.request('/api/v1/auth/register', {
        method: 'POST',
        body: validRegisterBody(uniqueEmail(`register-${i}`)),
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
    }
    const blocked = await server.request('/api/v1/auth/register', {
      method: 'POST',
      body: validRegisterBody(uniqueEmail('register-blocked')),
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'too_many_requests');
    assert.ok(Number(blocked.headers['retry-after']) > 0);

    now += 60 * 60 * 1000 + 1;
    const afterWindow = await server.request('/api/v1/auth/register', {
      method: 'POST',
      body: validRegisterBody(uniqueEmail('register-after')),
    });
    assert.equal(afterWindow.status, 201, JSON.stringify(afterWindow.body));
  } finally {
    await server.close();
  }
});

test('refresh : 30 par IP / 15 min, Retry-After, horloge injectée', async () => {
  let now = 4_000_000;
  setAuthRateLimitClockForTests(() => now);
  const server = await startApp(createApp());
  try {
    for (let i = 0; i < 30; i++) {
      const res = await server.request('/api/v1/auth/refresh', { method: 'POST' });
      assert.equal(res.status, 401, JSON.stringify(res.body));
    }
    const blocked = await server.request('/api/v1/auth/refresh', { method: 'POST' });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error, 'too_many_requests');
    assert.ok(Number(blocked.headers['retry-after']) > 0);

    now += FIFTEEN_MINUTES_MS + 1;
    const afterWindow = await server.request('/api/v1/auth/refresh', { method: 'POST' });
    assert.equal(afterWindow.status, 401);
  } finally {
    await server.close();
  }
});

// ---------------------------------------------------------------------------
// Journaux structurés, masquage, requestId, erreurs
// ---------------------------------------------------------------------------

test('logs : chaque ligne JSON valide ; champs sensibles masqués récursivement', () => {
  const line = formatLogLine('info', 'test', {
    password: 'SuperSecretPassword',
    token: 'SecretToken',
    refreshToken: 'SecretRefresh',
    trackToken: 'SecretTrack',
    contactPhone: '+237690000001',
    deliveryAddress: 'Secret address',
    authorization: 'Bearer secret',
    cookie: 'kp_refresh=secret',
    nested: { password: 'NestedSecret', token: 'NestedToken', safe: 'ok' },
    headers: { authorization: 'Bearer secret', cookie: 'a=b', 'x-safe': 'ok' },
  });
  const parsed = JSON.parse(line);
  assert.equal(parsed.level, 'info');
  assert.equal(parsed.password, '[REDACTED]');
  assert.equal(parsed.token, '[REDACTED]');
  assert.equal(parsed.refreshToken, '[REDACTED]');
  assert.equal(parsed.trackToken, '[REDACTED]');
  assert.equal(parsed.contactPhone, '[REDACTED]');
  assert.equal(parsed.deliveryAddress, '[REDACTED]');
  assert.equal(parsed.authorization, '[REDACTED]');
  assert.equal(parsed.cookie, '[REDACTED]');
  assert.equal(parsed.nested.password, '[REDACTED]');
  assert.equal(parsed.nested.token, '[REDACTED]');
  assert.equal(parsed.nested.safe, 'ok');
  assert.equal(parsed.headers.authorization, '[REDACTED]');
  assert.equal(parsed.headers.cookie, '[REDACTED]');
  assert.ok(!line.includes('SuperSecretPassword'));
  assert.ok(!line.includes('SecretToken'));
});

test('logs : aucune valeur sensible dans la sortie ; requêtes test avec mots de passe, jetons, téléphones', async () => {
  const output = startLogCaptureForTests();
  const server = await startApp(createApp());
  const sensitiveValues = [
    'SensitivePassword12345',
    'SensitiveToken12345',
    'SensitiveRefresh12345',
    'SensitiveTrack12345',
    '+237690123456',
    'Adresse secrète 123',
    'Bearer SensitiveAuth12345',
    'kp_refresh=SensitiveCookie12345',
  ];
  try {
    await server.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { authorization: 'Bearer SensitiveAuth12345', cookie: 'kp_refresh=SensitiveCookie12345' },
      body: {
        identifier: uniqueEmail('sensitive-logs'),
        password: 'SensitivePassword12345',
        token: 'SensitiveToken12345',
        refreshToken: 'SensitiveRefresh12345',
        trackToken: 'SensitiveTrack12345',
        contactPhone: '+237690123456',
        deliveryAddress: 'Adresse secrète 123',
      },
    });
    await server.request('/api/v1/orders/track/SensitiveTrack12345');
  } finally {
    await server.close();
    stopLogCaptureForTests();
  }

  assert.ok(output.length > 0);
  for (const line of output) assert.doesNotThrow(() => JSON.parse(line));
  const rendered = output.join('\n');
  for (const value of sensitiveValues) assert.ok(!rendered.includes(value), value);
});

test('logs : champs requête, userId si connu, niveaux, chemin sans paramètres de requête', async () => {
  const output = startLogCaptureForTests();
  const server = await startApp(
    createApp({
      registerRoutes(app) {
        app.get('/__user', (req, res) => {
          req.user = { id: 'user-123', platformRole: 'user' };
          res.json({ ok: true });
        });
        app.get('/__warn', (_req, res) => res.status(400).json({ ok: false }));
        app.get('/__error', (_req, res) => res.status(500).json({ ok: false }));
      },
    }),
  );
  try {
    await server.request('/__user?password=Secret&trackToken=SecretTrack');
    await server.request('/__warn?x=1');
    await server.request('/__error?x=1');
  } finally {
    await server.close();
    stopLogCaptureForTests();
  }

  const requests = output.map(line => JSON.parse(line)).filter(entry => entry.message === 'request');
  const userRequest = requests.find(entry => entry.path === '/__user');
  assert.ok(userRequest);
  assert.equal(userRequest.method, 'GET');
  assert.equal(userRequest.status, 200);
  assert.equal(typeof userRequest.durationMs, 'number');
  assert.ok(userRequest.requestId);
  assert.equal(userRequest.userId, 'user-123');
  assert.ok(!userRequest.path.includes('password'));
  assert.ok(!userRequest.path.includes('SecretTrack'));
  assert.ok(requests.some(entry => entry.level === 'info'));
  assert.ok(requests.some(entry => entry.level === 'warn'));
  assert.ok(requests.some(entry => entry.level === 'error'));
});

test('logs : chemins sensibles de suivi masqués, requête sans token acceptée', async () => {
  const output = startLogCaptureForTests();
  const server = await startApp(createApp());
  try {
    await server.request('/api/v1/orders/track/SecretTrackValue?token=SecretQueryValue');
    await server.request('/api/v1/orders/track/SecretTrackValue/cancel');
  } finally {
    await server.close();
    stopLogCaptureForTests();
  }
  const rendered = output.join('\n');
  assert.ok(!rendered.includes('SecretTrackValue'));
  assert.ok(!rendered.includes('SecretQueryValue'));
  assert.ok(rendered.includes('/api/v1/orders/track/[REDACTED]'));
});

test('logs : silencieux en test sauf capture explicite', async () => {
  stopLogCaptureForTests();
  const server = await startApp(createApp());
  try {
    await server.request('/health/live');
  } finally {
    await server.close();
  }
  const output = startLogCaptureForTests();
  try {
    assert.equal(output.length, 0);
  } finally {
    stopLogCaptureForTests();
  }
});

test('masquage : noms insensibles à la casse et tableaux imbriqués', () => {
  const masked = maskSensitive({
    Password: 'x',
    TOKEN: 'x',
    refreshToken: 'x',
    trackToken: 'x',
    contactPhone: 'x',
    deliveryAddress: 'x',
    Authorization: 'x',
    Cookie: 'x',
    list: [{ password: 'x', safe: 'y' }],
  }) as Record<string, any>;
  assert.equal(masked.Password, '[REDACTED]');
  assert.equal(masked.TOKEN, '[REDACTED]');
  assert.equal(masked.refreshToken, '[REDACTED]');
  assert.equal(masked.trackToken, '[REDACTED]');
  assert.equal(masked.contactPhone, '[REDACTED]');
  assert.equal(masked.deliveryAddress, '[REDACTED]');
  assert.equal(masked.Authorization, '[REDACTED]');
  assert.equal(masked.Cookie, '[REDACTED]');
  assert.deepEqual(masked.list, [{ password: '[REDACTED]', safe: 'y' }]);
});

test('X-Request-Id : généré, présent sur chaque réponse, jamais repris du client', async () => {
  const server = await startApp(createApp());
  try {
    const first = await server.request('/health/live', { headers: { 'x-request-id': 'client-controlled-id' } });
    const second = await server.request('/health/live', { headers: { 'x-request-id': 'client-controlled-id' } });
    assert.ok(first.headers['x-request-id']);
    assert.ok(second.headers['x-request-id']);
    assert.notEqual(first.headers['x-request-id'], 'client-controlled-id');
    assert.notEqual(second.headers['x-request-id'], 'client-controlled-id');
    assert.notEqual(first.headers['x-request-id'], second.headers['x-request-id']);
    assert.match(first.headers['x-request-id'], /^[0-9a-f-]{36}$/);
  } finally {
    await server.close();
  }
});

test('500 : réponse générique avec requestId ; détail reste dans les journaux', async () => {
  const output = startLogCaptureForTests();
  const server = await startApp(
    createApp({
      registerRoutes(app) {
        app.get('/boom', () => {
          throw new Error('BoomSecretDiagnostic');
        });
      },
    }),
  );
  try {
    const res = await server.request('/boom');
    assert.equal(res.status, 500);
    assert.equal(res.body.error, 'internal_error');
    assert.ok(res.body.requestId);
    assert.equal(res.headers['x-request-id'], res.body.requestId);
    assert.ok(!res.raw.includes('BoomSecretDiagnostic'));
  } finally {
    await server.close();
    stopLogCaptureForTests();
  }
  const rendered = output.join('\n');
  assert.ok(rendered.includes('BoomSecretDiagnostic'));
  for (const line of output) assert.doesNotThrow(() => JSON.parse(line));
});

test('réponses cohérentes : 404 JSON, 413 JSON, JSON invalide 400, health', async () => {
  const server = await startApp(createApp());
  try {
    const missing = await server.request('/route-inexistante');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, 'not_found');

    const invalidJson = await server.request('/api/v1/auth/login', { method: 'POST', rawBody: '{pas-json' });
    assert.equal(invalidJson.status, 400);
    assert.equal(invalidJson.body.error, 'invalid_json');

    const tooLarge = await server.request('/api/v1/auth/login', {
      method: 'POST',
      rawBody: `{"identifier":"a@b.c","password":"${'x'.repeat(110 * 1024)}"}`,
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.body.error, 'payload_too_large');

    const live = await server.request('/health/live');
    assert.deepEqual(live.body, { ok: true });
    const health = await server.request('/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { ok: true, db: 'up' });
  } finally {
    await server.close();
  }
});

test('health : 503 si base injoignable, sans autre détail ; health/live sans base', async () => {
  const originalQuery = appPool.query.bind(appPool);
  const server = await startApp(createApp());
  try {
    (appPool as any).query = async () => {
      throw new Error('secret db detail');
    };
    const down = await server.request('/health');
    assert.equal(down.status, 503);
    assert.deepEqual(down.body, { ok: false, db: 'down' });
    assert.ok(!down.raw.includes('secret db detail'));

    const live = await server.request('/health/live');
    assert.equal(live.status, 200);
    assert.deepEqual(live.body, { ok: true });
  } finally {
    (appPool as any).query = originalQuery;
    await server.close();
  }
});
