import './setup';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { hashSync } from 'bcryptjs';
import { Pool } from 'pg';
import { app } from '../src/app';
import { config } from '../src/config';
import { pool as appPool } from '../src/db';
import { signAccessToken } from '../src/modules/auth/tokens';
import { runMigrations } from '../src/migrate';
import type { LocalRole } from '../src/shared/tenant';

export interface RequestOptions {
  method?: string;
  body?: unknown;
  token?: string;
  cookie?: string;
  headers?: Record<string, string>;
}

export interface TestResponse {
  status: number;
  body: any;
  setCookie: string[];
  headers: Record<string, string>;
}

export type RequestFn = (path: string, opts?: RequestOptions) => Promise<TestResponse>;

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

export interface TestRestaurant {
  id: string;
  slug: string;
  owner: TestUser;
}

// Fixtures de données : connexion du propriétaire. Les appels d'API utilisent appPool
// (DATABASE_URL, rôle applicatif kp_app) ; les requêtes SQL de fixture ne contournent
// pas la RLS dans le code de production, seulement dans les tests.
export const ownerPool = new Pool({ connectionString: config.MIGRATION_DATABASE_URL, max: 5 });

export function startTestServer() {
  const server = app.listen(0);
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const request: RequestFn = async (path, opts = {}) => {
    const isRawBuffer = Buffer.isBuffer(opts.body);
    const headers: Record<string, string> = { 'content-type': isRawBuffer ? 'image/jpeg' : 'application/json' };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts.cookie) headers.cookie = opts.cookie;
    Object.assign(headers, opts.headers ?? {});
    const res = await fetch(base() + path, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : isRawBuffer ? new Uint8Array(opts.body as Buffer) : JSON.stringify(opts.body),
    });
    const text = await res.text();
    return {
      status: res.status,
      body: text ? JSON.parse(text) : null,
      setCookie: res.headers.getSetCookie(),
      headers: Object.fromEntries(res.headers.entries()),
    };
  };

  const close = async () => {
    server.close();
    await appPool.end();
    await ownerPool.end();
  };

  return { request, close };
}

export async function prepareTestDatabase(): Promise<void> {
  // Garde-fou : on ne vide JAMAIS une autre base que la base de test.
  assert.ok(config.DATABASE_URL.includes('_test'), 'les tests doivent tourner sur la base *_test');
  await runMigrations();
  await ownerPool.query('TRUNCATE users, sessions, restaurants, memberships, invitations CASCADE');
}

let emailCounter = 0;
export const uniqueEmail = (prefix: string) =>
  `${prefix}-${process.pid}-${++emailCounter}-${randomUUID().slice(0, 8)}@test.cm`;

export async function issueToken(userId: string): Promise<string> {
  const { rows } = await ownerPool.query<{ platform_role: string }>(
    'SELECT platform_role FROM users WHERE id = $1',
    [userId],
  );
  assert.ok(rows[0], 'utilisateur introuvable');
  return signAccessToken(userId, rows[0].platform_role);
}

export async function promoteToPlatformAdmin(userId: string): Promise<string> {
  await ownerPool.query('UPDATE users SET platform_role = $1 WHERE id = $2', ['platform_admin', userId]);
  return issueToken(userId);
}

export async function createUser(
  request: RequestFn,
  email = uniqueEmail('user'),
  options: { firstName?: string; lastName?: string; platformAdmin?: boolean } = {},
): Promise<TestUser> {
  const response = await request('/api/v1/auth/register', {
    method: 'POST',
    body: {
      firstName: options.firstName ?? 'Test',
      lastName: options.lastName ?? 'KitchenPulse',
      email,
      password: 'MotDePasse2026',
    },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const { rows } = await ownerPool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  const token = options.platformAdmin ? await promoteToPlatformAdmin(rows[0].id) : await issueToken(rows[0].id);
  return { id: rows[0].id, email, token };
}

// Comptes de fixture : insertion directe en base (le mot de passe n'est jamais vérifié,
// les jetons sont émis par issueToken). Évite le hachage bcrypt au coût 12 de l'inscription
// pour les suites qui créent de nombreux utilisateurs (matrice d'isolation T3).
const FIXTURE_PASSWORD_HASH = hashSync('MotDePasse2026', 4);

export async function insertTestUser(
  email: string,
  options: { firstName?: string; lastName?: string; platformAdmin?: boolean } = {},
): Promise<TestUser> {
  const { rows } = await ownerPool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, first_name, last_name, platform_role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [
      email,
      FIXTURE_PASSWORD_HASH,
      options.firstName ?? 'Test',
      options.lastName ?? 'KitchenPulse',
      options.platformAdmin ? 'platform_admin' : 'user',
    ],
  );
  return { id: rows[0].id, email, token: await issueToken(rows[0].id) };
}

export async function addMembership(restaurantId: string, userId: string, role: LocalRole): Promise<void> {
  await ownerPool.query('INSERT INTO memberships (restaurant_id, user_id, role) VALUES ($1, $2, $3)', [
    restaurantId,
    userId,
    role,
  ]);
}

export async function createRestaurantWithOwner(
  request: RequestFn,
  owner: TestUser,
  slug: string,
  status: 'draft' | 'active' | 'suspended' | 'closed' = 'draft',
): Promise<TestRestaurant> {
  const response = await request('/api/v1/restaurants', {
    method: 'POST',
    token: owner.token,
    body: { name: `Restaurant ${slug}`, slug },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  const restaurant: TestRestaurant = {
    id: response.body.restaurant.id,
    slug: response.body.restaurant.slug,
    owner,
  };
  if (status !== 'draft') {
    await ownerPool.query('UPDATE restaurants SET status = $1 WHERE id = $2', [status, restaurant.id]);
  }
  return restaurant;
}
