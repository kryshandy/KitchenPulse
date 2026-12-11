import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { AppError } from '../../shared/errors';
import { withTenant } from '../../shared/tenant';
import { imageUrlForKey, randomHex16, safeResolveUploadPath, safeUnlink, safeUnlinkUploadKey } from '../../shared/uploads';
import { config } from '../../config';

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp';

const MEDIA_TO_EXTENSION: Record<ImageMediaType, 'jpg' | 'png' | 'webp'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function mediaType(contentType: string | undefined): ImageMediaType | undefined {
  if (!contentType) return undefined;
  const value = contentType.split(';')[0].trim().toLowerCase();
  if (value === 'image/jpeg' || value === 'image/png' || value === 'image/webp') return value;
  return undefined;
}

function validSignature(type: ImageMediaType, body: Buffer): boolean {
  if (type === 'image/jpeg') return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
  if (type === 'image/png') {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return body.length >= png.length && body.subarray(0, png.length).equals(png);
  }
  return (
    body.length >= 12 &&
    body.subarray(0, 4).toString('ascii') === 'RIFF' &&
    body.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

const unsupportedMediaType = () => new AppError(415, 'unsupported_media_type', 'Type d’image non pris en charge');
const invalidImage = () => new AppError(400, 'invalid_image', 'Image invalide ou type incohérent');
const payloadTooLarge = () => new AppError(413, 'payload_too_large', 'Image trop volumineuse');
const dishNotFound = () => new AppError(404, 'dish_not_found', 'Plat introuvable');

export async function putDishImage(
  restaurantId: string,
  dishId: string,
  contentType: string | undefined,
  body: Buffer,
): Promise<{ imageUrl: string | null; imageKey: string }> {
  const type = mediaType(contentType);
  if (!type) throw unsupportedMediaType();
  if (!Buffer.isBuffer(body) || body.length === 0) throw invalidImage();
  if (body.length > config.MAX_IMAGE_BYTES) throw payloadTooLarge();
  if (!validSignature(type, body)) throw invalidImage();

  const extension = MEDIA_TO_EXTENSION[type];
  const fileName = `${dishId}-${randomHex16()}.${extension}`;
  const relativeKey = `${restaurantId}/dishes/${fileName}`;
  const absolutePath = safeResolveUploadPath(relativeKey);
  if (!absolutePath) throw invalidImage();

  let oldImageKey: string | null = null;
  let writtenPath: string | undefined;

  try {
    await withTenant(restaurantId, async client => {
      const current = await client.query<{ image_key: string | null }>(
        `SELECT image_key FROM dishes
          WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
          FOR UPDATE`,
        [restaurantId, dishId],
      );
      if (!current.rows[0]) throw dishNotFound();
      oldImageKey = current.rows[0].image_key;

      await mkdir(dirname(absolutePath), { recursive: true });
      writtenPath = absolutePath;
      await writeFile(absolutePath, body);

      await client.query(
        `UPDATE dishes SET image_key=$3
          WHERE restaurant_id=$1 AND id=$2 AND deleted_at IS NULL`,
        [restaurantId, dishId, relativeKey],
      );
    });
  } catch (err) {
    await safeUnlink(writtenPath);
    throw err;
  }

  if (oldImageKey && oldImageKey !== relativeKey) await safeUnlinkUploadKey(oldImageKey);
  return { imageUrl: imageUrlForKey(relativeKey), imageKey: relativeKey };
}

export async function deleteDishImage(restaurantId: string, dishId: string): Promise<void> {
  let oldImageKey: string | null = null;

  await withTenant(restaurantId, async client => {
    const current = await client.query<{ image_key: string | null }>(
      `SELECT image_key FROM dishes
        WHERE restaurant_id = $1 AND id = $2 AND deleted_at IS NULL
        FOR UPDATE`,
      [restaurantId, dishId],
    );
    if (!current.rows[0]) throw dishNotFound();
    oldImageKey = current.rows[0].image_key;

    await client.query(
      `UPDATE dishes SET image_key=NULL
        WHERE restaurant_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [restaurantId, dishId],
    );
  });

  await safeUnlinkUploadKey(oldImageKey);
}
