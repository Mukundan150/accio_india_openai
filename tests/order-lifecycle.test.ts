/**
 * Cart, checkout and order lifecycle, numbered as in the Phase 5 test matrix. Runs the real REST and MCP
 * paths on an embedded database. Time is controlled by moving an order's creation time back.
 * Case 33 (restart) is in restart.test.ts, because it needs a database on disk.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import { db } from '../backend/src/database/db.js';
import { config } from '../backend/src/config.js';

const FLOW = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.stop(); });

/** A fresh, isolated user with shortcuts for the web API. */
async function user(profile: object = {}) {
  const token = await s.evalToken({ diet: 'nonveg', budget: 100000, ...profile });
  const get = (path: string) => s.call('GET', path, token);
  const post = (path: string, body: unknown = {}) => s.call('POST', path, token, body);
  const add = (dish_id: unknown, more: object = {}) => post('/api/cart/items', { dish_id, ...more });
  const set = (dish_id: string, quantity: unknown) => s.call('PATCH', `/api/cart/items/${dish_id}`, token, { quantity });
  const cart = async () => (await get('/api/cart')).body;
  const preview = async () => (await post('/api/orders/preview')).body;
  const place = (confirmation_id?: string, more: object = {}) => post('/api/orders/place', { confirmation_id, ...more });
  const orders = async () => (await get('/api/orders')).body as any[];
  /** Fill the cart, preview and place. */
  const order = async (dishId: string, quantity = 1) => {
    await add(dishId, { quantity });
    return (await place((await preview()).confirmation_id)).body;
  };
  return { token, get, post, add, set, cart, preview, place, orders, order };
}

type Dish = { id: string; name: string; price: number; restaurant_id: string };
/** Open Bengaluru dishes matching an SQL condition. */
async function dishes(where = 'true', limit = 1): Promise<Dish[]> {
  const rows = await db.query<Dish>(
    `select d.id, d.name, d.price, d.restaurant_id from dishes d join restaurants r on r.id=d.restaurant_id
     where r.city='Bengaluru' and r.is_open and ${where} order by d.id limit ${limit}`);
  expect(rows.length, where).toBe(limit);
  return rows;
}
/** Two different dishes of one restaurant, and one of another. */
async function three() {
  const [a] = await dishes();
  const [, b] = await dishes(`d.restaurant_id='${a.restaurant_id}'`, 2);
  const [other] = await dishes(`d.restaurant_id<>'${a.restaurant_id}'`);
  return { a, b, other };
}
const lines = (cart: any) => cart.items.map((i: any) => [i.dish_id, i.quantity]);
/** Make an order look this many simulator steps old. */
const age = (orderId: string, steps: number) => db.query(
  `update orders set created_at = now() - make_interval(secs => $2) where id=$1`, [orderId, steps * config.orderStepSeconds + 1]);

/** Reads an order's event stream, calling back for each status, until the server ends it. */
async function watch(token: string, orderId: string, onStatus: (status: string) => unknown = () => {}) {
  const res = await fetch(`${s.base}/api/orders/${orderId}/events`, { headers: { authorization: `Bearer ${token}` } });
  const seen: string[] = [];
  if (!res.ok) return { status: res.status, seen };
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body as any) {
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop()!;
    for (const block of blocks) {
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (!data) continue;
      seen.push(JSON.parse(data).status);
      await onStatus(seen.at(-1)!);
    }
  }
  return { status: res.status, seen };
}

describe('catalogue and delivery estimate', () => {
  it('is seeded exactly as supplied', async () => {
    for (const table of ['restaurants', 'dishes']) {
      const supplied = JSON.parse(readFileSync(new URL(`../dataset/${table}.json`, import.meta.url), 'utf8')) as any[];
      const rows = await db.query(`select * from ${table} order by id`);
      expect(rows.length).toBe(table === 'restaurants' ? 120 : 3000);
      expect(rows).toEqual(supplied.sort((x, y) => x.id.localeCompare(y.id)));
    }
  });

  it('uses preparation plus travel time, the slowest dish for a cart, in search, cart, preview and order', async () => {
    const u = await user();
    const { a, b } = await three();
    const found = (await u.get('/api/restaurants?limit=20&sort=rating')).body.restaurants.flatMap((r: any) => r.matching_dishes);
    await u.add(a.id);
    const cart = (await u.add(b.id)).body;
    const [{ slowest }] = await db.query('select max(prep_minutes)::int as slowest from dishes where id = any($1)', [[a.id, b.id]]);
    expect(cart.eta.eta_minutes).toBe(slowest + Math.ceil((cart.eta.distance_km / config.speedKmph) * 60));
    for (const d of found) expect(d.eta_minutes).toBeGreaterThan(d.prep_minutes - 1);
    const preview = await u.preview();
    const order = (await u.place(preview.confirmation_id)).body;
    expect([preview.eta.eta_minutes, order.eta_minutes]).toEqual([cart.eta.eta_minutes, cart.eta.eta_minutes]);
    const strict = await u.add(a.id, { max_eta_minutes: 1 });
    expect(strict.body.error.code).toBe('ETA_EXCEEDED');
    expect((await u.cart()).items).toEqual([]);
  });

  it('places the user at the city centre when no coordinates are given', async () => {
    const u = await user();
    const profile = (await u.get('/api/profile')).body;
    expect([profile.lat, profile.lng]).toEqual([12.9716, 77.5946]);
  });
});

describe('cart', () => {
  it('01-06 adds, adds again, raises, lowers, removes and clears', async () => {
    const u = await user();
    const { a, b } = await three();
    expect(lines((await u.add(a.id)).body)).toEqual([[a.id, 1]]);
    expect(lines((await u.add(a.id)).body)).toEqual([[a.id, 2]]);
    expect(lines((await u.set(a.id, 5)).body)).toEqual([[a.id, 5]]);
    expect(lines((await u.set(a.id, 3)).body)).toEqual([[a.id, 3]]);
    await u.add(b.id);
    expect(lines((await u.set(a.id, 0)).body)).toEqual([[b.id, 1]]);
    const cleared = (await s.call('DELETE', '/api/cart', u.token)).body;
    expect(cleared).toMatchObject({ items: [], total: 0, restaurant: null });
  });

  it('07-09 refuses an unknown dish and quantities that are not positive whole numbers', async () => {
    const u = await user();
    const [a] = await dishes();
    expect((await u.add('D9999')).body.error.code).toBe('DISH_NOT_FOUND');
    for (const quantity of [-1, 0, 1.5, 51, '2']) {
      expect((await u.add(a.id, { quantity })).status, String(quantity)).toBe(400);
    }
    await u.add(a.id);
    for (const quantity of [-1, 1.5, 51]) expect((await u.set(a.id, quantity)).status, String(quantity)).toBe(400);
    expect(lines(await u.cart())).toEqual([[a.id, 1]]);
  });

  it('10-12 keeps one restaurant per cart, and swaps a dish in one step or not at all', async () => {
    const u = await user();
    const { a, b, other } = await three();
    await u.add(a.id, { quantity: 2 });
    expect((await u.add(other.id)).body.error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect(lines((await u.add(b.id, { replace_dish_id: a.id })).body)).toEqual([[b.id, 2]]);
    for (const bad of ['D9999', other.id]) {
      const [c] = await dishes(`d.restaurant_id='${a.restaurant_id}' and d.id not in ('${a.id}','${b.id}')`);
      await u.add(c.id, { mode: 'set' });
      const before = lines(await u.cart());
      expect((await u.add(bad, { replace_dish_id: b.id })).status).toBeGreaterThanOrEqual(400);
      expect(lines(await u.cart())).toEqual(before);
    }
  });

  it('keeps the stated allergy and diet when another restaurant replaces the cart', async () => {
    const u = await user();
    const [safe] = await dishes(`d.veg_type='veg' and not 'peanut'=any(d.allergens)`);
    await u.add(safe.id, { allergens_to_exclude: ['peanut'], diet: 'veg' });
    const [peanutElsewhere] = await dishes(`d.veg_type='veg' and 'peanut'=any(d.allergens) and d.restaurant_id<>'${safe.restaurant_id}'`);
    expect((await u.add(peanutElsewhere.id, { replace_cart: true })).body.error.code).toBe('ALLERGEN_CONFLICT');
    const [safeElsewhere] = await dishes(`d.veg_type='veg' and not 'peanut'=any(d.allergens) and d.restaurant_id<>'${safe.restaurant_id}'`);
    const cart = (await u.add(safeElsewhere.id, { replace_cart: true })).body;
    expect(cart.constraints).toMatchObject({ allergens: ['peanut'], diet: 'veg' });
  });

  it('13-14, 41 keeps one authoritative total everywhere, and allows a total equal to the budget but not above', async () => {
    const u = await user();
    const { a, b } = await three();
    const total = a.price * 2 + b.price;
    await u.add(a.id, { quantity: 2, price: 1, unit_price: 1 });
    expect((await u.add(b.id, { max_total: total })).body).toMatchObject({ subtotal: total, total, currency: 'INR' });
    const over = await u.add(b.id);
    expect(over.body.error.code).toBe('BUDGET_EXCEEDED');
    const { client, tool } = await s.mcp(u.token);
    const viaMcp = (await tool('view_cart')).data;
    await client.close();
    const preview = await u.preview();
    const order = (await u.place(preview.confirmation_id)).body;
    expect([(viaMcp as any).total, preview.total, order.total, (await u.orders())[0].total]).toEqual([total, total, total, total]);
    expect(order.items.map((i: any) => i.unit_price * i.quantity).reduce((x: number, y: number) => x + y)).toBe(total);

    await db.query('update dishes set price=price+50 where id=$1', [a.id]);
    expect((await u.get(`/api/orders/${order.order_id}`)).body).toMatchObject({ total, items: order.items });
    await db.query('update dishes set price=price-50 where id=$1', [a.id]);
  });

  it('15-18 refuses allergen, unrecorded allergen, diet and closed restaurant', async () => {
    const [dairy] = await dishes(`'dairy'=any(d.allergens)`);
    expect((await (await user({ allergens: ['dairy'] })).add(dairy.id)).body.error.code).toBe('ALLERGEN_CONFLICT');
    const unknown = await user();
    expect((await unknown.add(dairy.id, { allergens_to_exclude: ['sesame'] })).body.error.code).toBe('ALLERGEN_UNVERIFIABLE');
    const [meat] = await dishes(`d.veg_type='nonveg'`);
    expect((await (await user({ diet: 'veg' })).add(meat.id)).body.error.code).toBe('DIET_CONFLICT');
    const [closed] = await db.query(`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where not r.is_open and r.city='Bengaluru' limit 1`);
    expect((await (await user()).add(closed.id)).body.error.code).toBe('RESTAURANT_CLOSED');
  });

  it('19 checks a cart again after the profile changes, and says so when a quantity is lowered', async () => {
    const u = await user();
    const [dairy] = await dishes(`'dairy'=any(d.allergens)`);
    await u.add(dairy.id, { quantity: 3 });
    const { confirmation_id } = await u.preview();
    await s.call('PATCH', '/api/profile', u.token, { allergens: ['dairy'] });
    expect((await u.place(confirmation_id)).body.error.code).toBe('CART_CHANGED');
    expect((await u.post('/api/orders/preview')).body.error.code).toBe('ALLERGEN_CONFLICT');
    expect((await u.set(dairy.id, 4)).body.error.code).toBe('ALLERGEN_CONFLICT');
    expect((await u.set(dairy.id, 2)).body.warning).toContain('dairy');
    expect(await u.orders()).toEqual([]);
  });

  it('44 returns the same cart to a later request, another chat or another client', async () => {
    const u = await user();
    const [a] = await dishes();
    await u.add(a.id, { quantity: 2 });
    const first = await u.cart();
    const { client, tool } = await s.mcp(u.token);
    expect(lines((await tool('view_cart')).data)).toEqual(lines(first));
    await client.close();
    expect(await u.cart()).toEqual(first);
  });
});

describe('checkout', () => {
  it('20-23 previews only a filled cart, orders nothing by previewing, and needs a confirmation', async () => {
    const u = await user();
    expect((await u.post('/api/orders/preview')).body.error.code).toBe('EMPTY_CART');
    const [a] = await dishes();
    await u.add(a.id);
    const preview = await u.preview();
    expect(preview).toMatchObject({ total: a.price, delivery_fee: 0, taxes: 0, restaurant: { restaurant_id: a.restaurant_id } });
    expect(preview.confirmation_id).toMatch(/^conf_/);
    expect(preview.address).toContain('Bengaluru');
    expect(Date.parse(preview.expires_at)).toBeGreaterThan(Date.now());
    expect(await u.orders()).toEqual([]);
    expect((await u.place()).body.error.code).toBe('CONFIRMATION_REQUIRED');
    expect((await u.place('conf_nope')).body.error.code).toBe('CONFIRMATION_INVALID');
  });

  it('24-25 refuses a confirmation after expiry, cart, address or price changes', async () => {
    const u = await user();
    const { a, b } = await three();
    await u.add(a.id, { quantity: 2 });
    const stale = async (change: () => Promise<unknown>, code: string) => {
      const { confirmation_id } = await u.preview();
      await change();
      expect((await u.place(confirmation_id)).body.error.code, change.toString()).toBe(code);
      await u.add(a.id, { quantity: 2, mode: 'set' });
    };
    await stale(() => db.query(`update order_confirmations set expires_at = now() - interval '1 second'`), 'CONFIRMATION_EXPIRED');
    await stale(() => u.set(a.id, 3), 'CART_CHANGED');
    await stale(async () => { await u.add(b.id); await u.set(b.id, 0); }, 'CART_CHANGED');
    await stale(() => u.add(b.id, { replace_dish_id: a.id }), 'CART_CHANGED');
    await stale(() => s.call('DELETE', '/api/cart', u.token), 'CART_CHANGED');
    await stale(() => s.call('PATCH', '/api/profile', u.token, { address: '2 New Street' }), 'CART_CHANGED');
    await stale(() => db.query('update dishes set price=price+1 where id=$1', [a.id]), 'CART_CHANGED');
    await db.query('update dishes set price=price-1 where id=$1', [a.id]);
    expect(await u.orders()).toEqual([]);
  });

  it('26-27 refuses another user\u2019s or a used confirmation, naming the order a used one placed', async () => {
    const u = await user();
    const [a] = await dishes();
    await u.add(a.id);
    const { confirmation_id } = await u.preview();
    expect((await (await user()).place(confirmation_id)).body.error.code).toBe('CONFIRMATION_INVALID');
    const order = (await u.place(confirmation_id)).body;
    const again = (await u.place(confirmation_id)).body.error;
    expect(again.code).toBe('CONFIRMATION_INVALID');
    expect(again.message).toContain(order.order_id);
    expect(await u.orders()).toHaveLength(1);
  });

  it('28, 45 creates one order from repeated web and MCP submissions at once', async () => {
    const u = await user();
    const [a] = await dishes();
    await u.add(a.id);
    const { confirmation_id } = await u.preview();
    const { client, tool } = await s.mcp(u.token);
    const [web1, web2, mcp] = await Promise.all([u.place(confirmation_id), u.place(confirmation_id), tool('place_order', { confirmation_id })]);
    await client.close();
    expect([web1.status === 201, web2.status === 201, !mcp.isError].filter(Boolean)).toHaveLength(1);
    expect(await u.orders()).toHaveLength(1);
  });

  it('29-31 needs a second approval above \u20b92,000, then records the order and empties the cart', async () => {
    const u = await user();
    const [a] = await dishes('d.price > 250');
    await u.add(a.id, { quantity: 10 });
    const preview = await u.preview();
    expect((await u.place(preview.confirmation_id)).body.error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect(await u.orders()).toEqual([]);
    expect(lines(await u.cart())).toEqual([[a.id, 10]]);
    const res = await u.place(preview.confirmation_id, { acknowledge_high_value: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'PLACED', total: preview.total, address: preview.address });
    expect(res.body.history.map((h: any) => h.status)).toEqual(['PLACED']);
    expect((await u.cart()).items).toEqual([]);
  });
});

describe('lifecycle, tracking and cancellation', () => {
  it('32 moves through every status in order, with timestamps, and stops at DELIVERED', async () => {
    const u = await user();
    const [a] = await dishes();
    const { order_id } = await u.order(a.id);
    for (let step = 1; step < FLOW.length; step++) {
      await age(order_id, step);
      const tracked = (await u.get(`/api/orders/${order_id}`)).body;
      expect(tracked.status).toBe(FLOW[step]);
      expect(tracked.history.map((h: any) => h.status)).toEqual(FLOW.slice(0, step + 1));
    }
    await age(order_id, 50);
    const done = (await u.get(`/api/orders/${order_id}`)).body;
    expect([done.status, done.history.length, done.cancellable]).toEqual(['DELIVERED', 5, false]);
    const times = done.history.slice(1).map((h: any) => Date.parse(h.at));
    expect(times).toEqual([...times].sort((x, y) => x - y));
  });

  it('34 advances several orders independently', async () => {
    const u = await user();
    const [a] = await dishes();
    const first = await u.order(a.id);
    const second = await u.order(a.id);
    await age(first.order_id, 3);
    const byId = Object.fromEntries((await u.orders()).map((o) => [o.order_id, o.status]));
    expect(byId).toEqual({ [first.order_id]: 'OUT_FOR_DELIVERY', [second.order_id]: 'PLACED' });
  });

  it('35-37 pushes status changes to open streams, restores it on reconnect and refuses strangers', async () => {
    const u = await user();
    const [a] = await dishes();
    const { order_id } = await u.order(a.id);
    expect((await watch((await user()).token, order_id)).status).toBe(404);
    expect((await watch('tge_nope', order_id)).status).toBe(401);
    let step = 0;
    const next = async () => { if (step < 4) await age(order_id, ++step); };
    const [one, two] = await Promise.all([watch(u.token, order_id, next), watch(u.token, order_id)]);
    expect(one.seen).toEqual(FLOW);
    expect(two.seen.at(-1)).toBe('DELIVERED');
    expect((await watch(u.token, order_id)).seen).toEqual(['DELIVERED']);
  }, 30_000);

  it('ends an open stream after logout', async () => {
    const u = await user();
    const [a] = await dishes();
    const { order_id } = await u.order(a.id);
    const stream = await watch(u.token, order_id, () => s.call('POST', '/api/auth/logout', u.token));
    expect(stream.seen).toEqual(['PLACED']);
  }, 15_000);

  it('38-40 cancels early orders for their owner only, and a cancelled order never moves again', async () => {
    const u = await user();
    const [a] = await dishes();
    const first = await u.order(a.id);
    const other = await u.order(a.id);
    expect((await (await user()).post(`/api/orders/${first.order_id}/cancel`)).status).toBe(404);
    await age(first.order_id, 1);
    expect((await u.post(`/api/orders/${first.order_id}/cancel`)).body.status).toBe('CANCELLED');
    expect((await u.post(`/api/orders/${first.order_id}/cancel`)).body.error.code).toBe('CANCELLATION_NOT_ALLOWED');
    await age(first.order_id, 50);
    const gone = (await u.get(`/api/orders/${first.order_id}`)).body;
    expect([gone.status, gone.history.at(-1).status]).toEqual(['CANCELLED', 'CANCELLED']);
    expect((await watch(u.token, first.order_id)).seen).toEqual(['CANCELLED']);
    expect((await u.get(`/api/orders/${other.order_id}`)).body.status).toBe('PLACED');
    await age(other.order_id, 2);
    expect((await u.post(`/api/orders/${other.order_id}/cancel`)).body.error.code).toBe('CANCELLATION_NOT_ALLOWED');
  });

  it('never delivers an order cancelled while the simulator is moving it', async () => {
    const u = await user();
    const [a] = await dishes();
    const { order_id } = await u.order(a.id);
    await age(order_id, 1);
    const [cancel] = await Promise.all([
      u.post(`/api/orders/${order_id}/cancel`), u.get(`/api/orders/${order_id}`), u.orders(),
    ]);
    expect(cancel.body.status).toBe('CANCELLED');
    await age(order_id, 50);
    expect((await u.get(`/api/orders/${order_id}`)).body.status).toBe('CANCELLED');
  });

  it('42 shows each user only their own cart and orders', async () => {
    const [u, v] = [await user(), await user()];
    const [a] = await dishes();
    await u.order(a.id);
    await u.add(a.id);
    expect((await v.cart()).items).toEqual([]);
    expect(await v.orders()).toEqual([]);
  });

  it('43 repeats a past order only under today\u2019s rules, and forgets cancelled ones', async () => {
    const u = await user();
    const [dairy] = await dishes(`'dairy'=any(d.allergens)`);
    const cancelled = await u.order(dairy.id);
    await u.post(`/api/orders/${cancelled.order_id}/cancel`);
    expect((await u.get('/api/preferences')).body.delivered_orders).toBe(0);
    const past = await u.order(dairy.id);
    await age(past.order_id, 10);
    const memory = (await u.get('/api/preferences')).body;
    expect(memory.last_order.items.map((i: any) => i.dish_id)).toEqual([dairy.id]);

    await db.query('update dishes set price=price+10 where id=$1', [dairy.id]);
    await u.add(dairy.id);
    expect((await u.preview()).total).toBe(past.total + 10);
    await db.query('update dishes set price=price-10 where id=$1', [dairy.id]);
    await s.call('DELETE', '/api/cart', u.token);
    await s.call('PATCH', '/api/profile', u.token, { allergens: ['dairy'] });
    expect((await u.add(dairy.id)).body.error.code).toBe('ALLERGEN_CONFLICT');
  });
});
