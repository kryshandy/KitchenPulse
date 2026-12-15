import { cartStorageKey, readStorage, writeStorage } from './storage';
import type { CartLine } from './types';

export function readCart(slug: string): CartLine[] {
  const raw = readStorage(cartStorageKey(slug));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const lines: CartLine[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      if (typeof r.dishId !== 'string' || typeof r.name !== 'string') continue;
      if (typeof r.priceXaf !== 'number' || !Number.isFinite(r.priceXaf) || r.priceXaf < 0) continue;
      if (typeof r.quantity !== 'number' || !Number.isInteger(r.quantity) || r.quantity < 1) continue;
      lines.push({ dishId: r.dishId, name: r.name, priceXaf: Math.round(r.priceXaf), quantity: r.quantity });
    }
    return lines;
  } catch {
    return [];
  }
}

export function writeCart(slug: string, lines: CartLine[]): void {
  writeStorage(cartStorageKey(slug), JSON.stringify(lines));
}

export function clearCart(slug: string): void {
  writeCart(slug, []);
}

export function cartTotalXaf(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.priceXaf * l.quantity, 0);
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}
