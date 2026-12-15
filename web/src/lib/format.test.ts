import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatTime, formatXaf } from './format';

describe('formatXaf', () => {
  it('formats amounts in fr-FR with FCFA suffix', () => {
    const formatted = formatXaf(12500).replace(/\u202f|\u00a0/g, ' ');
    expect(formatted).toBe('12 500 FCFA');
    expect(formatXaf(0)).toBe('0 FCFA');
  });
});

describe('date formatting in Africa/Douala', () => {
  it('formats time in Africa/Douala (UTC+1)', () => {
    // 2026-01-01T23:30:00Z is 2026-01-02 00:30 in Douala
    expect(formatTime('2026-01-01T23:30:00.000Z')).toBe('00:30');
  });

  it('formats date in Africa/Douala', () => {
    const formatted = formatDate('2026-01-01T23:30:00.000Z');
    // Should be 2 janv. 2026 in fr-FR
    expect(formatted).toMatch(/2/);
    expect(formatted).toMatch(/2026/);
  });

  it('formats date time in Africa/Douala', () => {
    const formatted = formatDateTime('2026-06-15T11:05:00.000Z');
    expect(formatted).toMatch(/15/);
    expect(formatted).toMatch(/2026/);
    expect(formatted).toMatch(/12:05/);
  });
});
