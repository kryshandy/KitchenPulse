import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { config } from '../config';

export const API_ROOT = resolve(__dirname, '..', '..');
export const UPLOAD_DIR_DEFAULT = 'data/uploads';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const UPLOAD_FILE_RE = new RegExp(
  `^${UUID_RE.source.slice(1, -1)}-[0-9a-f]{16}\\.(jpg|png|webp)$`,
);

export function uploadRoot(): string {
  return resolve(API_ROOT, config.UPLOAD_DIR ?? UPLOAD_DIR_DEFAULT);
}

export function safeResolveUploadPath(relativePath: string): string | undefined {
  if (relativePath.includes('\0') || relativePath.includes('\\')) return undefined;
  if (relativePath.startsWith('/') || relativePath.includes('..')) return undefined;
  const parts = relativePath.split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..')) return undefined;

  const root = uploadRoot();
  const resolved = resolve(root, ...parts);
  const rootWithSep = root.endsWith(sep) ? root : root + sep;
  if (resolved !== root && !resolved.startsWith(rootWithSep)) return undefined;
  return resolved;
}

export function safeStaticUploadPath(restaurantId: string, file: string): string | undefined {
  if (!UUID_RE.test(restaurantId) || !UPLOAD_FILE_RE.test(file)) return undefined;
  return safeResolveUploadPath(`${restaurantId}/dishes/${file}`);
}

export function imageUrlForKey(imageKey: string | null): string | null {
  if (!imageKey) return null;
  return `/uploads/${imageKey}`;
}

export async function safeUnlink(absolutePath: string | undefined): Promise<void> {
  if (!absolutePath) return;
  try {
    await unlink(absolutePath);
  } catch {
    // Une ancienne image déjà absente, ou un nettoyage impossible, ne renverse pas l'opération.
  }
}

export function safeUnlinkUploadKey(relativeKey: string | null): Promise<void> {
  if (!relativeKey) return Promise.resolve();
  return safeUnlink(safeResolveUploadPath(relativeKey));
}

export function randomHex16(): string {
  return randomBytes(8).toString('hex');
}
