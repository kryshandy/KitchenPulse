import './setup';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { app } from '../src/app';
import { config } from '../src/config';
import { pool as appPool } from '../src/db';
import { safeResolveUploadPath, safeUnlink } from '../src/shared/uploads';
import {
  createRestaurantWithOwner,
  insertTestUser,
  ownerPool,
  prepareTestDatabase,
  uniqueEmail,
  type TestRestaurant,
  type TestUser,
} from './helpers';

let server: ReturnType<typeof app.listen>;
let base = '';
let owner: TestUser;
let restaurant: TestRestaurant;
let restaurantB: TestRestaurant;
let dishId = '';
let dishBId = '';
let tempDir = '';

const originalUploadDir = config.UPLOAD_DIR;
const originalMaxImageBytes = config.MAX_IMAGE_BYTES;

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16, 1)]);
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16, 2),
]);
const webp = Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4, 3), Buffer.from('WEBP', 'ascii'), Buffer.alloc(8)]);
const falsified = Buffer.from([0xff, 0xd8, 0x00, 0x01, 0x02]);

test.before(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'kp-images-'));
  config.UPLOAD_DIR = tempDir;
  await prepareTestDatabase();
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  owner = await insertTestUser(uniqueEmail('m4-owner'));
  restaurant = await createRestaurantWithOwner(request, owner, 'm4-images', 'active');
  restaurantB = await createRestaurantWithOwner(request, owner, 'm4-images-b', 'active');
  dishId = await makeDish(restaurant.id, 'Plat image');
  dishBId = await makeDish(restaurantB.id, 'Plat B');
});

test.after(async () => {
  config.UPLOAD_DIR = originalUploadDir;
  config.MAX_IMAGE_BYTES = originalMaxImageBytes;
  await new Promise<void>(resolve => server.close(() => resolve()));
  await appPool.end();
  await ownerPool.end();
  await rm(tempDir, { recursive: true, force: true });
});

async function request(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? JSON.parse(text) : null,
    headers: Object.fromEntries(res.headers.entries()),
    setCookie: res.headers.getSetCookie(),
  };
}

async function makeDish(restaurantId: string, name: string): Promise<string> {
  const category = await ownerPool.query<{ id: string }>(
    'INSERT INTO categories (restaurant_id,name) VALUES ($1,$2) RETURNING id',
    [restaurantId, `Cat ${name}`],
  );
  const dish = await ownerPool.query<{ id: string }>(
    `INSERT INTO dishes (restaurant_id,category_id,name,price_xaf,is_published,is_available)
     VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
    [restaurantId, category.rows[0].id, name, 3500],
  );
  return dish.rows[0].id;
}

async function putImage(
  body: Buffer,
  contentType: string,
  opts: { dishId?: string; slug?: string; token?: string } = {},
): Promise<{ status: number; body: any; headers: Record<string, string> }> {
  const slug = opts.slug ?? restaurant.slug;
  const id = opts.dishId ?? dishId;
  const res = await fetch(`${base}/api/v1/r/${slug}/dishes/${id}/image`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${opts.token ?? owner.token}`, 'content-type': contentType },
    body: new Uint8Array(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: Object.fromEntries(res.headers.entries()) };
}

async function deleteImage(id = dishId, token = owner.token, slug = restaurant.slug) {
  const res = await fetch(`${base}/api/v1/r/${slug}/dishes/${id}/image`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${token}` },
  });
  return { status: res.status, body: await res.text() };
}

test('images : upload valide JPEG/PNG/WebP, nom généré serveur, chemin relatif, type + signature + taille + Content-Type', async () => {
  // Taille testée séparément avec un plat dédié pour ne pas perturber remplacement.
  const valid = await makeDish(restaurant.id, 'Plat image valide');

  const jpgRes = await putImage(jpeg, 'image/jpeg', { dishId: valid });
  assert.equal(jpgRes.status, 200, JSON.stringify(jpgRes.body));
  assert.match(jpgRes.body.imageKey, new RegExp(`^${restaurant.id}/dishes/${valid}-[0-9a-f]{16}\\.jpg$`));
  assert.equal(jpgRes.body.imageUrl, `/uploads/${jpgRes.body.imageKey}`);
  assert.ok(!jpgRes.body.imageKey.includes('..'));
  const jpgPath = safeResolveUploadPath(jpgRes.body.imageKey);
  assert.ok(jpgPath);
  assert.deepEqual(await readFile(jpgPath!), jpeg);
  await deleteImage(valid);

  const pngDish = await makeDish(restaurant.id, 'Plat PNG');
  const pngRes = await putImage(png, 'image/png', { dishId: pngDish });
  assert.equal(pngRes.status, 200, JSON.stringify(pngRes.body));
  assert.match(pngRes.body.imageKey, /\.png$/);
  const pngPath = safeResolveUploadPath(pngRes.body.imageKey);
  assert.ok(pngPath);
  assert.deepEqual(await readFile(pngPath!), png);
  await deleteImage(pngDish);

  const webpDish = await makeDish(restaurant.id, 'Plat WebP');
  const webpRes = await putImage(webp, 'image/webp', { dishId: webpDish });
  assert.equal(webpRes.status, 200, JSON.stringify(webpRes.body));
  assert.match(webpRes.body.imageKey, /\.webp$/);
  const webpPath = safeResolveUploadPath(webpRes.body.imageKey);
  assert.ok(webpPath);
  assert.deepEqual(await readFile(webpPath!), webp);
  await deleteImage(webpDish);
});

test('images : signature falsifiée, type incohérent, trop gros, mauvais type refusés ; autre restaurant 404', async () => {
  const id = await makeDish(restaurant.id, 'Plat refus');

  const fake = await putImage(falsified, 'image/jpeg', { dishId: id });
  assert.equal(fake.status, 400);
  assert.equal(fake.body.error, 'invalid_image');

  const pngAsJpeg = await putImage(png, 'image/jpeg', { dishId: id });
  assert.equal(pngAsJpeg.status, 400);
  assert.equal(pngAsJpeg.body.error, 'invalid_image');

  const wrongType = await putImage(jpeg, 'image/gif', { dishId: id });
  assert.equal(wrongType.status, 415);
  assert.equal(wrongType.body.error, 'unsupported_media_type');

  const tooLarge = Buffer.alloc(config.MAX_IMAGE_BYTES + 1, 0x61);
  tooLarge[0] = 0xff;
  tooLarge[1] = 0xd8;
  tooLarge[2] = 0xff;
  const large = await putImage(tooLarge, 'image/jpeg', { dishId: id });
  assert.equal(large.status, 413);
  assert.equal(large.body.error, 'payload_too_large');

  const otherRestaurant = await putImage(jpeg, 'image/jpeg', { dishId: dishBId });
  assert.equal(otherRestaurant.status, 404);
  assert.equal(otherRestaurant.body.error, 'dish_not_found');

  const slugOther = await putImage(jpeg, 'image/jpeg', { dishId: id, slug: restaurantB.slug });
  assert.equal(slugOther.status, 404);
});

test('images : ancien fichier remplacé, échec de suppression ancien ignoré, image supprimée, imageUrl menu public + fichier servi', async () => {
  const id = await makeDish(restaurant.id, 'Plat remplacement');
  const first = await putImage(jpeg, 'image/jpeg', { dishId: id });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const firstKey = first.body.imageKey as string;
  const firstPath = safeResolveUploadPath(firstKey);
  assert.ok(firstPath);
  await readFile(firstPath!);

  const second = await putImage(png, 'image/png', { dishId: id });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const secondKey = second.body.imageKey as string;
  const secondPath = safeResolveUploadPath(secondKey);
  assert.ok(secondPath);
  await readFile(secondPath!);
  await assert.rejects(readFile(firstPath!));
  assert.notEqual(secondKey, firstKey);

  const menu = await request(`/api/v1/r/${restaurant.slug}/menu`);
  const dish = (menu.body.menu as any[])
    .flatMap(category => category.dishes)
    .find((item: any) => item.id === id);
  assert.ok(dish);
  assert.equal(dish.imageUrl, `/uploads/${secondKey}`);

  const file = await fetch(base + `/uploads/${secondKey}`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(file.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);

  const removed = await deleteImage(id);
  assert.equal(removed.status, 204);
  const { rows } = await ownerPool.query<{ image_key: string | null }>('SELECT image_key FROM dishes WHERE id=$1', [id]);
  assert.equal(rows[0].image_key, null);
  await assert.rejects(readFile(secondPath!));
  await safeUnlink(join(tempDir, 'already-absent-or-unremovable.tmp')); // ne rejette pas
  await safeUnlink(undefined);
  assert.equal((await fetch(base + `/uploads/${secondKey}`)).status, 404);
});

test('images : traversée de dossier refusée (.., %2e%2e, barres obliques inverses, slash), 404 JSON', async () => {
  const id = await makeDish(restaurant.id, 'Plat traversal');
  const uploaded = await putImage(jpeg, 'image/jpeg', { dishId: id });
  const key = uploaded.body.imageKey as string;
  const fileName = key.split('/').pop()!;
  const goodUrl = `${base}/uploads/${restaurant.id}/dishes/${fileName}`;
  assert.equal((await fetch(goodUrl)).status, 200);

  const attempts = [
    `${base}/uploads/${restaurant.id}/dishes/..`,
    `${base}/uploads/${restaurant.id}/dishes/%2e%2e`,
    `${base}/uploads/${restaurant.id}/dishes/%2e%2e%2f${fileName}`,
    `${base}/uploads/${restaurant.id}/dishes/..%2F${fileName}`,
    `${base}/uploads/${restaurant.id}/dishes/..%5C${fileName}`,
    `${base}/uploads/${restaurant.id}/dishes/%5C..%5C${fileName}`,
    `${base}/uploads/${restaurant.id}/dishes/%2F${fileName}`,
    `${base}/uploads/${restaurant.id}/dishes/${fileName}%2Fsecret`,
    `${base}/uploads/${restaurant.id}/dishes/${fileName}%5Csecret`,
    `${base}/uploads/%2e%2e/dishes/${fileName}`,
  ];
  for (const url of attempts) {
    const res = await fetch(url);
    assert.equal(res.status, 404, url);
    const body = await res.json();
    assert.equal(body.error, 'not_found');
  }

  assert.equal(safeResolveUploadPath('../x'), undefined);
  assert.equal(safeResolveUploadPath('a\\..\\x'), undefined);
});
