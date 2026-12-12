import './setup';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import '../src/app';
import { tenantRoutes, type TenantMethod } from '../src/shared/tenant';
import { nonTenantRoutes } from '../src/shared/routeRegistry';

function findDocsFile(): string {
  const candidates = [join(process.cwd(), '..', 'docs', 'API.md'), join(process.cwd(), 'docs', 'API.md')];
  for (const candidate of candidates) {
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      // continue
    }
  }
  throw new Error('docs/API.md introuvable');
}

function documentedRouteKeys(): Set<string> {
  const docs = readFileSync(findDocsFile(), 'utf8');
  const keys = new Set<string>();
  for (const match of docs.matchAll(/^###\s+`((GET|POST|PATCH|PUT|DELETE|OPTIONS)\s+([^`\s]+))`/gm)) {
    keys.add(match[1].trim());
  }
  return keys;
}

function tenantKey(method: Uppercase<TenantMethod> | string, path: string): string {
  return `${method.toUpperCase()} /api/v1/r/:slug${path}`;
}

test('docs/API.md : chaque route tenantRoutes + registre non tenant apparaît avec méthode et chemin', () => {
  const documented = documentedRouteKeys();
  assert.ok(documented.size > 50);

  const required: string[] = [];
  for (const route of tenantRoutes) required.push(tenantKey(route.method, route.path));
  for (const route of nonTenantRoutes) required.push(`${route.method} ${route.path}`);

  const missing = required.filter(key => !documented.has(key)).sort();
  assert.deepEqual(missing, []);
});
