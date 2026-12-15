import { readStorage, trackTokensStorageKey, writeStorage } from './storage';

const TRACK_TOKEN_RE = /^[A-Za-z0-9_-]{20,200}$/;

export function isValidTrackToken(value: unknown): value is string {
  return typeof value === 'string' && TRACK_TOKEN_RE.test(value);
}

export function readTrackTokens(slug: string): string[] {
  const raw = readStorage(trackTokensStorageKey(slug));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidTrackToken).slice(0, 20);
  } catch {
    return [];
  }
}

export function rememberTrackToken(slug: string, token: string): void {
  if (!isValidTrackToken(token)) return;
  const existing = readTrackTokens(slug);
  const next = [token, ...existing.filter((t) => t !== token)].slice(0, 20);
  writeStorage(trackTokensStorageKey(slug), JSON.stringify(next));
}
