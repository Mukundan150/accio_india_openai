/**
 * Security regression tests against a real HTTP server on an in-memory database.
 * Supabase is not configured here, so password checks exercise the local (scrypt) path only.
 * Each `describe` starts its own server, which gives it fresh rate limiters.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import { config } from '../backend/src/config.js';
import { db } from '../backend/src/database/db.js';
import { sha256 } from '../backend/src/auth/auth.js';

type Server = Awaited<ReturnType<typeof startServer>>;
const account = (email: string) => ({ email, password: 'correct-horse-1', full_name: 'Test User', city: 'Bengaluru', diet: 'nonveg' });
const rpc = (name: string, args: object = {}, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

/** A raw request, for headers, statuses and bodies the JSON helper would hide. */
const raw = (s: Server, path: string, init: RequestInit & { token?: string } = {}) =>
  fetch(s.base + path, {
    method: 'POST', ...init,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...init.headers },
  });

const placed = async (s: Server, token: string) => {
  await s.call('POST', '/api/cart/items', token, { dish_id: 'D0001' });
  const preview = (await s.call('POST', '/api/orders/preview', token, {})).body;
  return { preview, order: (await s.call('POST', '/api/orders/place', token, { confirmation_id: preview.confirmation_id })).body };
};

describe('accounts and sessions', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); });
  afterAll(async () => { await s.stop(); });

  it('registers once, without saying that an address is taken', async () => {
    expect((await s.call('POST', '/api/auth/register', undefined, account('one@example.test'))).status).toBe(201);
    const again = await s.call('POST', '/api/auth/register', undefined, account('ONE@example.test'));
    expect(again.status).toBe(400);
    expect(again.body.error.message).not.toMatch(/exists|taken|already registered/i);
    expect(await db.query(`select 1 from users where email='one@example.test'`)).toHaveLength(1);
  });

  it('gives the same answer for a wrong password and an unknown address', async () => {
    const wrong = await s.call('POST', '/api/auth/login', undefined, { email: 'one@example.test', password: 'wrong-password' });
    const unknown = await s.call('POST', '/api/auth/login', undefined, { email: 'nobody@example.test', password: 'wrong-password' });
    expect(wrong.status).toBe(401);
    expect(unknown).toEqual(wrong);
  });

  it('rejects weak or malformed credentials', async () => {
    for (const body of [{ email: 'not-an-email', password: 'long-enough-1' }, { email: 'a@example.test', password: 'short' }]) {
      expect((await s.call('POST', '/api/auth/register', undefined, { ...account('x@example.test'), ...body })).status).toBe(400);
    }
  });

  it('ends a session at logout and at expiry, and rejects bad tokens', async () => {
    const login = () => s.call('POST', '/api/auth/login', undefined, { email: 'one@example.test', password: 'correct-horse-1' });
    const first = (await login()).body.token;
    const second = (await login()).body.token;
    expect(first).not.toBe(second);
    expect(await db.query('select 1 from auth_tokens where token_hash=$1', [first])).toHaveLength(0); // only the hash is stored
    await s.call('POST', '/api/auth/logout', first, {});
    expect((await s.call('GET', '/api/profile', first)).status).toBe(401);
    expect((await s.call('GET', '/api/profile', second)).status).toBe(200);
    await db.query(`update auth_tokens set expires_at = now() - interval '1 second' where token_hash=$1`, [sha256(second)]);
    expect((await s.call('GET', '/api/profile', second)).status).toBe(401);
    expect((await raw(s, '/mcp', { token: second, body: JSON.stringify(rpc('view_cart')) })).status).toBe(401);
    for (const bad of ['', 'tgs_forged', `${first} x`, 'null']) {
      expect((await s.call('GET', '/api/profile', bad)).status).toBe(401);
    }
  });

  it('protects every private endpoint', async () => {
    const paths: [string, string][] = [
      ['GET', '/api/profile'], ['PATCH', '/api/profile'], ['GET', '/api/cart'], ['POST', '/api/cart/items'], ['DELETE', '/api/cart'],
      ['POST', '/api/orders/preview'], ['POST', '/api/orders/place'], ['GET', '/api/orders'], ['GET', '/api/orders/ORD-1/events'],
      ['POST', '/api/orders/ORD-1/cancel'], ['GET', '/api/preferences'], ['DELETE', '/api/preferences'], ['GET', '/api/suggestions'],
      ['GET', '/api/restaurants'], ['GET', '/api/conversations'], ['DELETE', '/api/conversations/x'], ['POST', '/api/chat'], ['POST', '/mcp'],
    ];
    for (const [method, path] of paths) expect([path, (await s.call(method, path)).status]).toEqual([path, 401]);
  });

  it('never caches API answers, and sends security headers', async () => {
    const token = await s.evalToken();
    const res = await raw(s, '/api/profile', { method: 'GET', token });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const cross = await raw(s, '/api/profile', { method: 'GET', token, headers: { origin: 'https://evil.example' } });
    expect(cross.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('one user cannot reach another', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); });
  afterAll(async () => { await s.stop(); });

  it('over the API and MCP', async () => {
    const a = await s.evalToken({ diet: 'nonveg', budget: 1000 });
    const b = await s.evalToken({ diet: 'nonveg', budget: 1000 });
    const { order } = await placed(s, a);
    await s.call('POST', '/api/cart/items', a, { dish_id: 'D0001' });
    const preview = (await s.call('POST', '/api/orders/preview', a, {})).body;

    expect((await s.call('GET', '/api/cart', b)).body.items).toHaveLength(0);
    expect((await s.call('GET', '/api/orders', b)).body).toHaveLength(0);
    for (const [method, path] of [['GET', ''], ['GET', '/events'], ['POST', '/cancel']]) {
      expect((await s.call(method, `/api/orders/${order.order_id}${path}`, b, method === 'POST' ? {} : undefined)).status).toBe(404);
    }
    expect((await s.call('POST', '/api/orders/place', b, { confirmation_id: preview.confirmation_id })).body.error.code).toBe('CONFIRMATION_INVALID');

    const mcp = await s.mcp(b);
    for (const [tool, args] of [['track_order', { order_id: order.order_id }], ['cancel_order', { order_id: order.order_id }],
      ['place_order', { confirmation_id: preview.confirmation_id }]] as const) {
      expect((await mcp.tool(tool, args)).isError).toBe(true);
    }
    // A user id smuggled into the arguments is ignored.
    const [owner] = await db.query('select user_id from orders where id=$1', [order.order_id]);
    expect((await mcp.tool('view_cart', { user_id: owner.user_id })).data.items).toHaveLength(0);
    await mcp.client.close();
    expect((await s.call('GET', `/api/orders/${order.order_id}`, a)).body.status).not.toBe('CANCELLED');
  });
});

describe('order confirmations', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); });
  afterAll(async () => { await s.stop(); });

  it('places one order however many times the same confirmation arrives at once', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 1000 });
    await s.call('POST', '/api/cart/items', token, { dish_id: 'D0001' });
    const { confirmation_id } = (await s.call('POST', '/api/orders/preview', token, {})).body;
    const results = await Promise.all(Array.from({ length: 6 }, () => s.call('POST', '/api/orders/place', token, { confirmation_id })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await s.call('GET', '/api/orders', token)).body).toHaveLength(1);
  });

  it('refuses an expired one and ignores prices sent by the client', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 1000 });
    await s.call('POST', '/api/cart/items', token, { dish_id: 'D0001', price: 1, total: 1 });
    const preview = (await s.call('POST', '/api/orders/preview', token, { total: 1 })).body;
    expect(preview.total).toBe(343);
    await db.query(`update order_confirmations set expires_at = now() - interval '1 second' where token_hash=$1`, [sha256(preview.confirmation_id)]);
    expect((await s.call('POST', '/api/orders/place', token, { confirmation_id: preview.confirmation_id, total: 1 })).body.error.code).toBe('CONFIRMATION_EXPIRED');
  });
});

describe('hostile input', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); });
  afterAll(async () => { await s.stop(); });

  it('answers malformed and oversized requests with a 4xx and no internals', async () => {
    const token = await s.evalToken();
    const cases: [string, number][] = [['{"email":', 400], [JSON.stringify({ email: 'a'.repeat(60_000) }), 413]];
    for (const [body, status] of cases) {
      const res = await raw(s, '/api/auth/login', { body });
      expect(res.status).toBe(status);
      expect(await res.text()).not.toMatch(/at \w+ \(|node_modules|SyntaxError/);
    }
    const nul = await s.call('PATCH', '/api/profile', token, { full_name: 'a\u0000b' });
    expect(nul.status).toBe(400);
    expect((await s.call('GET', '/api/conversations/not-a-uuid', token)).status).toBe(400);
    expect((await s.call('GET', `/api/orders/${encodeURIComponent("' or 1=1 --")}`, token)).status).toBe(404);
    expect((await s.call('GET', `/api/restaurants?query=a&query=b`, token)).status).toBe(400);
  });

  it('limits how many MCP calls fit in one request', async () => {
    const token = await s.evalToken();
    const batch = (n: number) => raw(s, '/mcp', { token, body: JSON.stringify(Array.from({ length: n }, (_, i) => rpc('view_cart', {}, i + 1))) });
    expect((await batch(3)).status).toBe(200);
    expect((await batch(50)).status).toBe(400);
  });
});

describe('abuse limits', () => {
  let s: Server;
  beforeAll(async () => { s = await startServer(); });
  afterAll(async () => { await s.stop(); });

  const statuses = async (n: number, make: (i: number) => Promise<{ status: number }>) => {
    const seen: number[] = [];
    for (let i = 0; i < n; i++) seen.push((await make(i)).status);
    return seen;
  };

  it('slows password guessing against one account', async () => {
    const guess = () => s.call('POST', '/api/auth/login', undefined, { email: 'target@example.test', password: 'wrong-password' });
    const seen = await statuses(12, guess);
    expect(seen.slice(0, 10).every((x) => x === 401)).toBe(true);
    expect(seen.slice(10)).toEqual([429, 429]);
  });

  it('limits order requests per user', async () => {
    const token = await s.evalToken();
    expect(await statuses(40, () => s.call('POST', '/api/orders/preview', token, {}))).toContain(429);
    expect((await s.call('GET', '/api/profile', await s.evalToken())).status).toBe(200);
  });

  it('allows only a few live order streams per user', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 1000 });
    const { order } = await placed(s, token);
    const abort = new AbortController();
    const open = () => raw(s, `/api/orders/${order.order_id}/events`, { method: 'GET', token, signal: abort.signal });
    const seen = [];
    for (let i = 0; i < 5; i++) seen.push((await open()).status);
    expect((await open()).status).toBe(429);
    expect(seen).toEqual([200, 200, 200, 200, 200]);
    abort.abort();
  });

  it('caps the AI chat that evaluation users can use in a day, all together', async () => {
    const cap = config.evalChatDailyCap;
    config.evalChatDailyCap = 2;
    const chat = async () => (await raw(s, '/api/chat', { token: await s.evalToken(), body: JSON.stringify({ message: 'hi' }) })).status;
    expect([await chat(), await chat(), await chat()]).toEqual([200, 200, 429]);
    config.evalChatDailyCap = cap;
  });
});
