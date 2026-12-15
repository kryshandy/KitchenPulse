import { beforeEach, describe, expect, it } from 'vitest';
import {
  STORAGE_KEYS,
  cartStorageKey,
  isAllowedStorageKey,
  isValidTableToken,
  readTableToken,
  tableTokenStorageKey,
  trackTokensStorageKey,
  writeTableToken,
} from './storage';

describe('storage key policy', () => {
  it('allows only the approved key families', () => {
    expect(isAllowedStorageKey(STORAGE_KEYS.theme)).toBe(true);
    expect(isAllowedStorageKey(cartStorageKey('demo-resto'))).toBe(true);
    expect(isAllowedStorageKey(trackTokensStorageKey('demo-resto'))).toBe(true);
    expect(isAllowedStorageKey(tableTokenStorageKey('demo-resto'))).toBe(true);

    expect(isAllowedStorageKey('kp_access_token')).toBe(false);
    expect(isAllowedStorageKey('kp_refresh')).toBe(false);
    expect(isAllowedStorageKey('accessToken')).toBe(false);
    expect(isAllowedStorageKey('random')).toBe(false);
  });
});

describe('table token validation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('accepts only 32 lowercase-hex tokens', () => {
    expect(isValidTableToken('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isValidTableToken('0123456789ABCDEF0123456789ABCDEF')).toBe(false);
    expect(isValidTableToken('short')).toBe(false);
    expect(isValidTableToken('g123456789abcdef0123456789abcdef')).toBe(false);
    expect(isValidTableToken('0123456789abcdef0123456789abcde')).toBe(false);
  });

  it('does not store invalid table tokens', () => {
    const slug = 'demo-resto';
    writeTableToken(slug, 'not-a-token');
    expect(localStorage.getItem(tableTokenStorageKey(slug))).toBeNull();
    expect(readTableToken(slug)).toBeNull();
  });

  it('stores and reads a valid table token', () => {
    const slug = 'demo-resto';
    const token = '0123456789abcdef0123456789abcdef';
    writeTableToken(slug, token);
    expect(readTableToken(slug)).toBe(token);
  });

  it('ignores invalid stored token values', () => {
    const slug = 'demo-resto';
    localStorage.setItem(tableTokenStorageKey(slug), 'bad');
    expect(readTableToken(slug)).toBeNull();
  });
});
