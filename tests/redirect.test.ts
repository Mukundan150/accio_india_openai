import { describe, expect, it } from 'vitest';
import { loginUrl, safeNext } from '../frontend/src/lib/redirect.js';

describe('redirect after login', () => {
  it('keeps an internal route', () => {
    expect(safeNext('/chat/ac801c38?x=1')).toBe('/chat/ac801c38?x=1');
    expect(loginUrl('/chat/abc')).toBe('/login?next=%2Fchat%2Fabc');
    expect(loginUrl('/', true)).toBe('/login?expired=1');
  });
  it('refuses anything that could leave the site or loop', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/\t/evil', '/login?next=/x', null, '']) {
      expect(safeNext(bad)).toBe('/');
    }
  });
});
