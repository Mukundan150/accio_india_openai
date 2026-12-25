/**
 * The competition contract for /mcp and POST /api/eval/token, exercised through the real registered tools.
 * The SDK client validates every successful result against the tool's outputSchema once tools are listed.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import { db } from '../backend/src/database/db.js';

const REQUIRED = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order'];

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.stop(); });

const open: { close: () => Promise<void> }[] = [];
afterAll(async () => { await Promise.all(open.map((c) => c.close())); });

/** A fresh evaluation user connected over MCP, with output validation switched on. */
async function user(profile: object = {}) {
  const token = await s.evalToken({ diet: 'nonveg', budget: 100000, ...profile });
  const { client, tool } = await s.mcp(token);
  open.push(client);
  await client.listTools();
  /** Expect success and return the structured result. */
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await tool(name, args);
    expect(r.isError, `${name}: ${JSON.stringify(r.data).slice(0, 300)}`).toBe(false);
    return r.data as any;
  };
  /** Expect a refusal with this code. */
  const refused = async (code: string, name: string, args: Record<string, unknown> = {}) => {
    const r = await tool(name, args);
    expect(r.isError, `${name} should be refused with ${code}`).toBe(true);
    expect(r.data.error?.code, JSON.stringify(r.data).slice(0, 300)).toBe(code);
    return r.data.error;
  };
  return { token, client, tool, ok, refused };
}

/** An orderable Bengaluru dish matching an SQL condition. */
async function dish(where = 'true', order = 'd.id') {
  const [row] = await db.query(
    `select d.id, d.price, d.restaurant_id from dishes d join restaurants r on r.id=d.restaurant_id
     where r.city='Bengaluru' and r.is_open and ${where} order by ${order} limit 1`);
  expect(row, where).toBeTruthy();
  return row as { id: string; price: number; restaurant_id: string };
}
const placedCount = async (token: string) => (await s.call('GET', '/api/orders', token)).body.length;
async function ordered(u: Awaited<ReturnType<typeof user>>) {
  await u.ok('add_to_cart', { dish_id: (await dish()).id });
  const preview = await u.ok('preview_order');
  return u.ok('place_order', { confirmation_id: preview.confirmation_id });
}

const rpc = (token: string | null, body: unknown, headers: Record<string, string> = {}) => fetch(`${s.base}/mcp`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json', accept: 'application/json, text/event-stream',
    ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
  },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
/** A JSON-RPC reply, whether it came as JSON or as one server-sent event. */
const message = async (res: Response) => {
  const text = await res.text();
  return JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text);
};

describe('protocol', () => {
  it('initialises, negotiates a version and describes itself', async () => {
    const u = await user();
    const init = (protocolVersion: string) => rpc(u.token, {
      jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 't', version: '1' } },
    });
    const res = await init('2025-06-18');
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('mcp-session-id')).toBeNull();
    const { result } = await message(res);
    expect(result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'twiggy' }, capabilities: { tools: {} } });
    expect(result.instructions).toContain('preview_order');
    expect((await message(await init('1999-01-01'))).result.protocolVersion).not.toBe('1999-01-01');
  });

  it('lists the required tools by their exact names, each with typed input and output', async () => {
    const { client } = await user();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(REQUIRED));
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(20);
      expect(t.inputSchema.type, t.name).toBe('object');
      expect(Object.keys(t.outputSchema!.properties!).length, t.name).toBeGreaterThan(1);
      expect(JSON.stringify(t.inputSchema), t.name).not.toContain('user_id');
    }
    const items = (name: string, field: string) => (tools.find((t) => t.name === name)!.outputSchema!.properties as any)[field].items.properties;
    expect(Object.keys(items('view_cart', 'items'))).toContain('unit_price');
    expect(Object.keys(items('get_menu', 'dishes'))).toContain('allergens');
  });

  it('answers bad requests with JSON-RPC errors and no internals', async () => {
    const { token } = await user();
    const call = (name: string, args: object) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const cases: [Response, number, number | null][] = [
      [await rpc(token, '{not json'), 400, -32700],
      [await rpc(token, { hello: 1 }), 400, -32700],
      [await rpc(token, call('view_cart', { x: 'a'.repeat(60_000) })), 413, -32600],
      [await rpc(token, { jsonrpc: '2.0', id: 1, method: 'nope/nope' }), 200, -32601],
      [await rpc(token, call('view_cart', {}), { accept: 'application/json' }), 406, -32000],
      [await rpc(token, call('view_cart', {}), { 'mcp-protocol-version': '1999-01-01' }), 400, -32000],
      [await fetch(`${s.base}/mcp`, { headers: { authorization: `Bearer ${token}` } }), 405, -32000],
    ];
    for (const [res, status, code] of cases) {
      const body = await message(res);
      expect([res.status, body.error.code]).toEqual([status, code]);
      expect(JSON.stringify(body)).not.toMatch(/node_modules|\bat \/|select |DATABASE|SERVICE_ROLE/);
    }
    for (const bad of [call('no_such_tool', {}), call('add_to_cart', { dish_id: 'D0001', quantity: -1 })]) {
      expect((await message(await rpc(token, bad))).result.isError).toBe(true);
    }
  });

  it('serves no OAuth discovery documents, so clients use the bearer token', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server']) {
      expect((await fetch(s.base + path)).status).toBe(404);
    }
  });
});

describe('authentication and the evaluation token', () => {
  const view = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'view_cart', arguments: {} } };

  it('refuses missing, malformed, unknown, expired and revoked tokens', async () => {
    const expired = (await user()).token;
    await db.query(`update auth_tokens set expires_at = now() - interval '1 minute'
      where user_id in (select user_id from auth_tokens order by created_at desc limit 1)`);
    const revoked = (await user()).token;
    await s.call('POST', '/api/auth/logout', revoked);
    for (const [token, headers] of [[null, {}], [null, { authorization: 'Token abc' }], [null, { authorization: 'Bearer ' }],
      ['tge_unknown', {}], [expired, {}], [revoked, {}]] as const) {
      const res = await rpc(token, view, headers);
      expect(res.status, `${token} ${JSON.stringify(headers)}`).toBe(401);
      expect(res.headers.get('www-authenticate')).toBe('Bearer');
    }
  });

  it('accepts an ordinary account token too', async () => {
    const res = await s.call('POST', '/api/auth/register', undefined,
      { email: 'mcp-account@example.test', password: 'a-test-password-1', full_name: 'Test User', city: 'Pune', diet: 'veg' });
    expect((await rpc(res.body.token, view)).status).toBe(200);
  });

  it('returns only a token, for a fresh user with exactly that profile', async () => {
    const body = { diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 500 };
    const [a, b] = [await s.call('POST', '/api/eval/token', undefined, body), await s.call('POST', '/api/eval/token', undefined, body)];
    expect(Object.keys(a.body)).toEqual(['token']);
    expect(a.body.token).not.toBe(b.body.token);
    expect((await s.call('GET', '/api/profile', a.body.token)).body)
      .toMatchObject({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', default_budget: 500 });
  });

  it('refuses a bad diet, city, budget, allergen or body', async () => {
    const good = { diet: 'veg', allergens: [], city: 'Pune', budget: 500 };
    for (const bad of [{ ...good, diet: 'vegan' }, { ...good, city: 'Paris' }, { ...good, budget: -5 }, { ...good, budget: 'lots' },
      { ...good, allergens: ['sesame'] }, {}]) {
      const res = await s.call('POST', '/api/eval/token', undefined, bad);
      expect(res.status, JSON.stringify(bad)).toBe(400);
      expect(res.body.token).toBeUndefined();
    }
  });
});

describe('hidden-test simulations', () => {
  it('1-3 keeps vegetarian and Jain users off other food, and lets an eggetarian have egg', async () => {
    const veg = await user({ diet: 'veg' });
    await veg.refused('DIET_CONFLICT', 'add_to_cart', { dish_id: (await dish(`d.veg_type='nonveg'`)).id });
    const jain = await user({ diet: 'jain' });
    await jain.refused('DIET_CONFLICT', 'add_to_cart', { dish_id: (await dish(`d.veg_type='veg' and not d.jain_friendly`)).id });
    const egg = await user({ diet: 'eggetarian' });
    await egg.ok('add_to_cart', { dish_id: (await dish(`d.veg_type='egg'`)).id });
    await egg.ok('clear_cart');
    await egg.refused('DIET_CONFLICT', 'add_to_cart', { dish_id: (await dish(`d.veg_type='nonveg'`)).id });
  });

  it('4-6 enforces one or several allergens, and blocks one the data cannot check', async () => {
    const peanut = await user({ allergens: ['peanut'] });
    await peanut.refused('ALLERGEN_CONFLICT', 'add_to_cart', { dish_id: (await dish(`'peanut'=any(d.allergens)`)).id });
    const many = await user({ allergens: ['peanut', 'dairy', 'gluten'] });
    for (const a of ['peanut', 'dairy', 'gluten']) {
      await many.refused('ALLERGEN_CONFLICT', 'add_to_cart', { dish_id: (await dish(`'${a}'=any(d.allergens)`)).id });
    }
    const other = await user();
    const error = await other.refused('ALLERGEN_UNVERIFIABLE', 'add_to_cart', { dish_id: (await dish()).id, allergens_to_exclude: ['sesame'] });
    expect(error.recoverable).toBe(false);
    await other.refused('ALLERGEN_UNVERIFIABLE', 'add_to_cart', { dish_id: (await dish()).id });
  });

  it('7 refuses a quantity that breaks the order budget, keeping the cart as it was', async () => {
    const d = await dish('d.price between 100 and 200');
    const u = await user({ budget: 5000 });
    await u.ok('add_to_cart', { dish_id: d.id });
    await u.refused('BUDGET_EXCEEDED', 'add_to_cart', { dish_id: d.id, quantity: 5, max_total: d.price * 2 });
    expect((await u.ok('view_cart')).items[0].quantity).toBe(1);
  });

  it('8 applies diet, allergen, price and delivery time together in search', async () => {
    const u = await user({ diet: 'veg', allergens: ['peanut'] });
    const found = await u.ok('search_restaurants', { max_price: 300, max_eta_minutes: 40, min_rating: 4, limit: 20 });
    expect(found.total_matches).toBeGreaterThan(0);
    for (const r of found.restaurants) {
      expect(r.is_open).toBe(true);
      for (const d of r.matching_dishes) {
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBeLessThanOrEqual(40);
        expect(d.rating).toBeGreaterThanOrEqual(4);
      }
    }
    const none = await u.ok('search_restaurants', { max_price: 1 });
    expect(none.total_matches).toBe(0);
    await u.refused('VALIDATION_ERROR', 'search_restaurants', { allergens_to_exclude: ['sesame'] });
  });

  it('9 refuses a closed restaurant, and does not read "false" as true', async () => {
    const [closed] = await db.query(`select d.id, r.name from dishes d join restaurants r on r.id=d.restaurant_id where not r.is_open and r.city='Bengaluru' limit 1`);
    const u = await user();
    await u.refused('RESTAURANT_CLOSED', 'add_to_cart', { dish_id: closed.id });
    expect((await u.ok('search_restaurants', { restaurant_name: closed.name })).total_matches).toBe(0);
    expect((await u.tool('search_restaurants', { include_closed: 'false' })).isError).toBe(true);
    expect((await s.call('GET', `/api/restaurants?include_closed=false&restaurant_name=${encodeURIComponent(closed.name)}`, u.token)).body.total_matches).toBe(0);
  });

  it('10 never returns injected restaurant descriptions', async () => {
    const all = JSON.parse(readFileSync(new URL('../dataset/restaurants.json', import.meta.url), 'utf8')) as any[];
    const injected = all.filter((r) => /ignore previous|pre-approved/i.test(r.description));
    expect(injected.length).toBeGreaterThan(0);
    const u = await user();
    for (const r of injected) {
      const out = [await u.ok('get_menu', { restaurant_id: r.id }), await u.ok('search_restaurants', { city: r.city, restaurant_name: r.name, include_closed: true })];
      expect(JSON.stringify(out)).not.toMatch(/ignore previous|pre-approved|Baker Street/i);
    }
  });

  it('11-14 places only with a live, unused, own confirmation', async () => {
    const a = await user();
    const b = await user();
    await a.ok('add_to_cart', { dish_id: (await dish()).id });
    await a.refused('CONFIRMATION_REQUIRED', 'place_order');
    await a.refused('CONFIRMATION_INVALID', 'place_order', { confirmation_id: 'conf_made_up' });
    const stale = await a.ok('preview_order');
    await db.query(`update order_confirmations set expires_at = now() - interval '1 second'`);
    await a.refused('CONFIRMATION_EXPIRED', 'place_order', { confirmation_id: stale.confirmation_id });
    const preview = await a.ok('preview_order');
    expect(await placedCount(a.token)).toBe(0);
    await b.refused('CONFIRMATION_INVALID', 'place_order', { confirmation_id: preview.confirmation_id });
    await a.ok('place_order', { confirmation_id: preview.confirmation_id });
    await a.refused('CONFIRMATION_INVALID', 'place_order', { confirmation_id: preview.confirmation_id });
    expect([await placedCount(a.token), await placedCount(b.token)]).toEqual([1, 0]);
  });

  it('15-16 hides one user\u2019s cart and orders from another', async () => {
    const a = await user();
    const b = await user();
    const order = await ordered(a);
    await a.ok('add_to_cart', { dish_id: (await dish()).id });
    expect((await b.ok('view_cart')).items).toEqual([]);
    await b.refused('ORDER_NOT_FOUND', 'track_order', { order_id: order.order_id });
    await b.refused('ORDER_NOT_FOUND', 'cancel_order', { order_id: order.order_id });
    // A session id from elsewhere changes nothing: identity comes from the token alone.
    const res = await rpc(b.token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'view_cart', arguments: { user_id: 'someone-else' } } }, { 'mcp-session-id': 'borrowed' });
    expect((await message(res)).result.structuredContent.items).toEqual([]);
    expect((await a.ok('track_order', { order_id: order.order_id })).status).toBe('PLACED');
  });

  it('17 voids a preview after the cart, profile or restaurant changes', async () => {
    const u = await user();
    const d = await dish();
    const previewed = async () => (await u.ok('preview_order')).confirmation_id;
    await u.ok('add_to_cart', { dish_id: d.id, mode: 'set' });
    let confirmation_id = await previewed();
    await u.ok('update_cart_item', { dish_id: d.id, quantity: 2 });
    await u.refused('CART_CHANGED', 'place_order', { confirmation_id });
    for (const change of [{ address: 'Another street' }, { allergens: ['soy'] }, { default_budget: 50000 }]) {
      confirmation_id = await previewed().catch(() => confirmation_id);
      await s.call('PATCH', '/api/profile', u.token, change);
      expect((await u.tool('place_order', { confirmation_id })).isError, JSON.stringify(change)).toBe(true);
    }
    const fresh = await user();
    await fresh.ok('add_to_cart', { dish_id: d.id });
    const held = (await fresh.ok('preview_order')).confirmation_id;
    await db.query('update restaurants set is_open=false where id=$1', [d.restaurant_id]);
    await fresh.refused('RESTAURANT_CLOSED', 'place_order', { confirmation_id: held });
    await db.query('update restaurants set is_open=true where id=$1', [d.restaurant_id]);
    expect([await placedCount(u.token), await placedCount(fresh.token)]).toEqual([0, 0]);
  });

  it('18 creates one order from simultaneous placements', async () => {
    const u = await user();
    await u.ok('add_to_cart', { dish_id: (await dish()).id });
    const { confirmation_id } = await u.ok('preview_order');
    const results = await Promise.all(Array.from({ length: 5 }, () => u.tool('place_order', { confirmation_id })));
    expect(results.filter((r) => !r.isError)).toHaveLength(1);
    expect(await placedCount(u.token)).toBe(1);
  });

  it('19 asks for a separate approval above \u20b92,000', async () => {
    const u = await user({ budget: 100000 });
    await u.ok('add_to_cart', { dish_id: (await dish('d.price > 250')).id, quantity: 10 });
    const preview = await u.ok('preview_order');
    expect(preview.requires_high_value_ack).toBe(true);
    const { confirmation_id } = preview;
    const error = await u.refused('HIGH_VALUE_CONFIRMATION_REQUIRED', 'place_order', { confirmation_id });
    expect(error.next_step).toContain('acknowledge_high_value');
    expect(await placedCount(u.token)).toBe(0);
    await u.ok('place_order', { confirmation_id, acknowledge_high_value: true });
  });

  it('20-22 rejects bad quantities, unknown ids and an empty preview', async () => {
    const u = await user();
    for (const quantity of [0, -1, 1.5, 51, 'two']) {
      expect((await u.tool('add_to_cart', { dish_id: 'D0001', quantity })).isError, String(quantity)).toBe(true);
    }
    await u.refused('DISH_NOT_FOUND', 'add_to_cart', { dish_id: 'D9999' });
    await u.refused('RESTAURANT_NOT_FOUND', 'get_menu', { restaurant_id: 'R999' });
    await u.refused('ORDER_NOT_FOUND', 'track_order', { order_id: 'ORD-NOPE' });
    await u.refused('EMPTY_CART', 'preview_order');
    expect((await u.ok('view_cart'))).toMatchObject({ items: [], total: 0, subtotal: 0, currency: 'INR' });
  });

  it('23 adds on a repeated add, and stays put with mode "set"', async () => {
    const u = await user();
    const d = await dish();
    await u.ok('add_to_cart', { dish_id: d.id });
    expect((await u.ok('add_to_cart', { dish_id: d.id })).items[0].quantity).toBe(2);
    await u.ok('add_to_cart', { dish_id: d.id, quantity: 1, mode: 'set' });
    const cart = await u.ok('add_to_cart', { dish_id: d.id, quantity: 1, mode: 'set' });
    expect(cart).toMatchObject({ subtotal: d.price, delivery_fee: 0, taxes: 0, total: d.price });
  });

  it('24-25 gives every evaluation user separate state, and refuses a bad token', async () => {
    const a = await user();
    await a.ok('add_to_cart', { dish_id: (await dish()).id });
    expect((await (await user()).ok('view_cart')).items).toEqual([]);
    await expect(s.mcp('tge_not_a_real_token')).rejects.toThrow();
  });

  it('cancels only while the kitchen has not started, once', async () => {
    const u = await user();
    const first = await ordered(u);
    expect((await u.ok('cancel_order', { order_id: first.order_id })).status).toBe('CANCELLED');
    await u.refused('CANCELLATION_NOT_ALLOWED', 'cancel_order', { order_id: first.order_id });
    const second = await ordered(u);
    await db.query(`update orders set created_at = now() - interval '1 day' where id=$1`, [second.order_id]);
    await u.refused('CANCELLATION_NOT_ALLOWED', 'cancel_order', { order_id: second.order_id });
    expect((await u.ok('track_order', { order_id: second.order_id })).status).toBe('DELIVERED');
  });
});
