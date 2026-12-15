import { beforeEach, describe, expect, it } from 'vitest';
import { isValidTrackToken, readTrackTokens, rememberTrackToken } from './track';

describe('track tokens', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('validates track token shape', () => {
    expect(isValidTrackToken('a'.repeat(32))).toBe(true);
    expect(isValidTrackToken('short')).toBe(false);
    expect(isValidTrackToken('bad token with space')).toBe(false);
  });

  it('stores unique tokens and keeps newest first', () => {
    const a = 'a'.repeat(32);
    const b = 'b'.repeat(32);
    rememberTrackToken('demo-resto', a);
    rememberTrackToken('demo-resto', b);
    rememberTrackToken('demo-resto', a);
    expect(readTrackTokens('demo-resto')).toEqual([a, b]);
  });

  it('ignores invalid tokens', () => {
    rememberTrackToken('demo-resto', 'bad');
    expect(readTrackTokens('demo-resto')).toEqual([]);
  });
});
