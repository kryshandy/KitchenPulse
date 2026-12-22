import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === 'node_modules' || entry.name === 'dist') continue;
      out.push(...walk(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('localStorage usage policy', () => {
  it('uses only approved localStorage keys', () => {
    const srcRoot = path.resolve(__dirname, '..');
    const files = walk(srcRoot);
    const allowed = new Set(['kp_theme', 'kp_server_address']);
    const allowedPrefixes = ['kp_cart_', 'kp_track_', 'kp_table_'];

    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      // Find string literals passed to localStorage.getItem/setItem/removeItem or storage helpers
      const regex = /localStorage\.(?:getItem|setItem|removeItem)\(\s*(['"`])([^'"`]+)\1/g;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(content)) !== null) {
        const key = m[2];
        const ok = allowed.has(key) || allowedPrefixes.some((p) => key.startsWith(p));
        if (!ok) offenders.push(`${path.relative(srcRoot, file)} -> ${key}`);
      }

      // Also catch direct literal key constants that look suspicious
      const literalRegex = /['"`](kp_[a-z0-9_]+)['"`]/g;
      let lm: RegExpExecArray | null;
      while ((lm = literalRegex.exec(content)) !== null) {
        const key = lm[1];
        const ok = allowed.has(key) || allowedPrefixes.some((p) => key.startsWith(p)) || key === 'kp_cart_' || key === 'kp_track_' || key === 'kp_table_' || key === 'kp_refresh';
        // kp_refresh is cookie name mentioned? no. Disallow as localStorage key.
        if (!ok) offenders.push(`${path.relative(srcRoot, file)} -> ${key}`);
      }
    }

    // filter out the storage constants file which defines prefixes/keys by design
    const filtered = offenders.filter((o) => !o.startsWith(`lib${path.sep}storage.ts`) && !o.startsWith('lib/storage.ts'));
    expect(filtered).toEqual([]);
  });
});
