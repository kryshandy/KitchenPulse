import { describe, expect, it } from 'vitest';
import { safePath } from './safePath';

describe('safePath', () => {
  it('accepts a simple internal path', () => {
    expect(safePath('/connexion?next=/r/demo', '/')).toBe('/connexion?next=/r/demo');
    expect(safePath('/compte', '/')).toBe('/compte');
  });

  it('uses fallback for empty or non-string values', () => {
    expect(safePath('', '/')).toBe('/');
    expect(safePath(null, '/')).toBe('/');
    expect(safePath(undefined, '/')).toBe('/');
    expect(safePath(123, '/')).toBe('/');
  });

  it('rejects external or protocol-like targets', () => {
    expect(safePath('//evil.com', '/')).toBe('/');
    expect(safePath('https://evil.com', '/')).toBe('/');
    expect(safePath('http://evil.com', '/')).toBe('/');
    expect(safePath('javascript:alert(1)', '/')).toBe('/');
    expect(safePath('/\\evil.com', '/')).toBe('/');
  });

  it('rejects encoded traversal/control tricks', () => {
    expect(safePath('/%09/evil.com', '/')).toBe('/');
    expect(safePath('/%2F%2Fevil.com', '/')).toBe('/');
    expect(safePath('/foo%0d%0abar', '/')).toBe('/');
    expect(safePath('/%5Cevil.com', '/')).toBe('/');
  });

  it('rejects backslashes and control chars', () => {
    expect(safePath('/foo\\bar', '/')).toBe('/');
    expect(safePath('/foo\nbar', '/')).toBe('/');
  });
});
