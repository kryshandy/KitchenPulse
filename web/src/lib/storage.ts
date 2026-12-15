// localStorage n'est autorisé que pour : panier (par restaurant), jetons de suivi
// de commande de l'utilisateur, préférence clair/sombre et jeton de table ?t=
// (par restaurant, validé 32 hexadécimaux avant stockage).
// Jamais de jeton d'accès ni de refresh dans le stockage.

export const STORAGE_KEYS = {
  theme: 'kp_theme',
  cartPrefix: 'kp_cart_',
  trackPrefix: 'kp_track_',
  tablePrefix: 'kp_table_',
} as const;

const ALLOWED_EXACT = new Set<string>([STORAGE_KEYS.theme]);
const ALLOWED_PREFIXES = [STORAGE_KEYS.cartPrefix, STORAGE_KEYS.trackPrefix, STORAGE_KEYS.tablePrefix] as const;

export function isAllowedStorageKey(key: string): boolean {
  if (ALLOWED_EXACT.has(key)) return true;
  return ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function readStorage(key: string): string | null {
  if (!canUseStorage() || !isAllowedStorageKey(key)) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  if (!canUseStorage() || !isAllowedStorageKey(key)) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Stockage indisponible (quota, mode privé) : on ignore sans bloquer l'UI.
  }
}

export function removeStorage(key: string): void {
  if (!canUseStorage() || !isAllowedStorageKey(key)) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export const TABLE_TOKEN_RE = /^[0-9a-f]{32}$/;

export function isValidTableToken(value: unknown): value is string {
  return typeof value === 'string' && TABLE_TOKEN_RE.test(value);
}

export function tableTokenStorageKey(slug: string): string {
  return `${STORAGE_KEYS.tablePrefix}${slug}`;
}

export function cartStorageKey(slug: string): string {
  return `${STORAGE_KEYS.cartPrefix}${slug}`;
}

export function trackTokensStorageKey(slug: string): string {
  return `${STORAGE_KEYS.trackPrefix}${slug}`;
}

export function readTableToken(slug: string): string | null {
  const value = readStorage(tableTokenStorageKey(slug));
  return isValidTableToken(value) ? value : null;
}

export function writeTableToken(slug: string, token: string): void {
  if (!isValidTableToken(token)) return;
  writeStorage(tableTokenStorageKey(slug), token);
}
