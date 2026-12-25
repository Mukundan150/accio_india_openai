import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import { config } from '../backend/src/config.js';
import { db, seedCatalogue } from '../backend/src/database/db.js';

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.stop(); });

const find = async (where: string) => (await db.query(`select d.* from dishes d join restaurants r on r.id=d.restaurant_id where ${where} order by d.id limit 1`))[0];
const cheapVeg = () => find(`r.city='Bengaluru' and r.is_open and d.veg_type='veg' and d.price < 200 and d.allergens='{}'`);

/** Fill the cart and preview it. */
async function preview(token: string, dishId: string, quantity = 1) {
  const added = await s.call('POST', '/api/cart/items', token, { dish_id: dishId, quantity });
  expect(added.status).toBe(200);
  return (await s.call('POST', '/api/orders/preview', token, {})).body;
}
const place = (token: string, body: object) => s.call('POST', '/api/orders/place', token, body);

describe('catalogue', () => {
  it('holds the whole dataset and seeding twice changes nothing', async () => {
    expect(await seedCatalogue()).toEqual({ restaurants: 120, dishes: 3000 });
    expect((await db.query(`select name, price from dishes where id='D0001'`))[0]).toEqual({ name: 'Mysore Masala Dosa', price: 343 });
  });
});

describe('authentication', () => {
  it('rejects missing and invalid tokens', async () => {
    expect((await s.call('GET', '/api/cart')).status).toBe(401);
    expect((await s.call('GET', '/api/cart', 'nope')).status).toBe(401);
  });
  it('registers, logs in and logs out', async () => {
    const account = { email: 'a@example.com', password: 'test-password-1', full_name: 'Test User', city: 'Pune', diet: 'veg', allergens: ['milk'] };
    const { body } = await s.call('POST', '/api/auth/register', undefined, account);
    expect((await s.call('GET', '/api/profile', body.token)).body.allergens).toEqual(['dairy']);
    expect((await s.call('POST', '/api/auth/register', undefined, account)).status).toBe(400); // deliberately does not say the address is taken
    expect((await s.call('POST', '/api/auth/login', undefined, { email: account.email, password: 'wrong-password' })).status).toBe(401);
    const login = await s.call('POST', '/api/auth/login', undefined, account);
    await s.call('POST', '/api/auth/logout', login.body.token);
    expect((await s.call('GET', '/api/cart', login.body.token)).status).toBe(401);
  });
  it('gives every eval call a separate user with exactly a token', async () => {
    const res = await s.call('POST', '/api/eval/token', undefined, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect(Object.keys(res.body)).toEqual(['token']);
    const other = await s.evalToken();
    const dish = await cheapVeg();
    await s.call('POST', '/api/cart/items', res.body.token, { dish_id: dish.id });
    expect((await s.call('GET', '/api/cart', other)).body.items).toEqual([]);
  });
  it('validates the eval profile', async () => {
    expect((await s.call('POST', '/api/eval/token', undefined, { diet: 'vegan', city: 'Bengaluru' })).status).toBe(400);
  });
});

describe('search and cart guardrails', () => {
  it('returns only compliant dishes from open restaurants, never descriptions', async () => {
    const token = await s.evalToken({ allergens: ['dairy'] });
    const { body } = await s.call('GET', '/api/restaurants?max_price=300&limit=20', token);
    const dishes = body.restaurants.flatMap((r: any) => r.matching_dishes);
    expect(dishes.length).toBeGreaterThan(0);
    expect(dishes.every((d: any) => d.veg_type === 'veg' && d.price <= 300 && !d.allergens.includes('dairy'))).toBe(true);
    expect(body.restaurants.every((r: any) => r.is_open)).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/pre-approved|Ignore previous|description/);
  });

  it('explains an empty search and offers only safe alternatives', async () => {
    const token = await s.evalToken({ allergens: ['dairy'] });
    const { body } = await s.call('GET', '/api/restaurants?max_price=1', token);
    expect(body.total_matches).toBe(0);
    expect(body.note).toMatch(/No dish matches/);
    expect(body.closest_over_limits.length).toBeGreaterThan(0);
    expect(body.closest_over_limits.every((d: any) => d.veg_type === 'veg' && !d.allergens.includes('dairy'))).toBe(true);
  });

  it.each([
    ['nonveg for a vegetarian', { diet: 'veg' }, `d.veg_type='nonveg'`, 'DIET_CONFLICT'],
    ['egg for a vegetarian', { diet: 'veg' }, `d.veg_type='egg'`, 'DIET_CONFLICT'],
    ['non-jain dish for a jain', { diet: 'jain' }, `d.veg_type='veg' and not d.jain_friendly`, 'DIET_CONFLICT'],
    ['nonveg for an eggetarian', { diet: 'eggetarian' }, `d.veg_type='nonveg'`, 'DIET_CONFLICT'],
    ['an allergen', { diet: 'nonveg', allergens: ['shellfish'] }, `'shellfish' = any(d.allergens)`, 'ALLERGEN_CONFLICT'],
    ['a closed restaurant', { diet: 'nonveg' }, `not r.is_open`, 'RESTAURANT_CLOSED'],
  ])('refuses %s', async (_name, profile, where, code) => {
    const token = await s.evalToken(profile);
    const dish = await find(`r.city='Bengaluru' and ${where.includes('is_open') ? '' : 'r.is_open and '}${where}`)
      ?? await find(where);
    const city = (await db.query('select city from restaurants where id=$1', [dish.restaurant_id]))[0].city;
    const owner = city === 'Bengaluru' ? token : await s.evalToken({ ...profile, city });
    const res = await s.call('POST', '/api/cart/items', owner, { dish_id: dish.id });
    expect(res.body.error.code).toBe(code);
    expect((await s.call('GET', '/api/cart', owner)).body.items).toEqual([]);
  });

  it('refuses unknown dishes, other cities, quantity overflow and client-sent prices', async () => {
    const token = await s.evalToken();
    expect((await s.call('POST', '/api/cart/items', token, { dish_id: 'D9999' })).body.error.code).toBe('DISH_NOT_FOUND');
    const mumbai = await find(`r.city='Mumbai' and r.is_open and d.veg_type='veg'`);
    expect((await s.call('POST', '/api/cart/items', token, { dish_id: mumbai.id })).body.error.code).toBe('WRONG_CITY');
    const dish = await cheapVeg();
    const over = await s.call('POST', '/api/cart/items', token, { dish_id: dish.id, quantity: 3, max_total: dish.price * 2 });
    expect(over.body.error.code).toBe('BUDGET_EXCEEDED');
    const ok = await s.call('POST', '/api/cart/items', token, { dish_id: dish.id, price: 1, unit_price: 1 });
    expect(ok.body.total).toBe(dish.price);
  });

  it('asks before replacing a cart from another restaurant', async () => {
    const token = await s.evalToken();
    const a = await cheapVeg();
    const b = await find(`r.city='Bengaluru' and r.is_open and d.veg_type='veg' and d.restaurant_id <> '${a.restaurant_id}'`);
    await s.call('POST', '/api/cart/items', token, { dish_id: a.id });
    expect((await s.call('POST', '/api/cart/items', token, { dish_id: b.id })).body.error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect((await s.call('POST', '/api/cart/items', token, { dish_id: b.id, replace_cart: true })).body.items).toHaveLength(1);
  });
});

describe('confirmation', () => {
  it('requires a valid, own, unused confirmation id', async () => {
    const token = await s.evalToken();
    const dish = await cheapVeg();
    expect((await place(token, {})).body.error.code).toBe('CONFIRMATION_REQUIRED');
    expect((await place(token, { confirmation_id: 'conf_made_up' })).body.error.code).toBe('CONFIRMATION_INVALID');
    const p = await preview(token, dish.id);
    const stranger = await s.evalToken();
    expect((await place(stranger, { confirmation_id: p.confirmation_id })).body.error.code).toBe('CONFIRMATION_INVALID');
    expect((await place(token, { confirmation_id: p.confirmation_id })).status).toBe(201);
    expect((await place(token, { confirmation_id: p.confirmation_id })).body.error.code).toBe('CONFIRMATION_INVALID');
  });

  it('places only one order when called simultaneously', async () => {
    const token = await s.evalToken();
    const p = await preview(token, (await cheapVeg()).id);
    const results = await Promise.all([1, 2, 3].map(() => place(token, { confirmation_id: p.confirmation_id })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await s.call('GET', '/api/orders', token)).body).toHaveLength(1);
  });

  it('expires', async () => {
    const token = await s.evalToken();
    config.confirmationTtlSeconds = 0;
    const p = await preview(token, (await cheapVeg()).id);
    config.confirmationTtlSeconds = 300;
    expect((await place(token, { confirmation_id: p.confirmation_id })).body.error.code).toBe('CONFIRMATION_EXPIRED');
  });

  it.each([
    ['cart', (token: string, dishId: string) => s.call('PATCH', `/api/cart/items/${dishId}`, token, { quantity: 2 })],
    ['address', (token: string) => s.call('PATCH', '/api/profile', token, { address: '221B Baker Street' })],
    ['diet', (token: string) => s.call('PATCH', '/api/profile', token, { diet: 'jain' })],
    ['allergies', (token: string) => s.call('PATCH', '/api/profile', token, { allergens: ['peanut'] })],
  ])('is invalidated when the %s changes', async (_what, change) => {
    const token = await s.evalToken();
    const dish = await cheapVeg();
    const p = await preview(token, dish.id);
    await change(token, dish.id);
    expect((await place(token, { confirmation_id: p.confirmation_id })).body.error.code).toBe('CART_CHANGED');
  });

  it('fails if the restaurant closes after the preview', async () => {
    const token = await s.evalToken();
    const dish = await cheapVeg();
    const p = await preview(token, dish.id);
    await db.query('update restaurants set is_open=false where id=$1', [dish.restaurant_id]);
    expect((await place(token, { confirmation_id: p.confirmation_id })).body.error.code).toBe('RESTAURANT_CLOSED');
    await db.query('update restaurants set is_open=true where id=$1', [dish.restaurant_id]);
  });

  it('needs extra acknowledgements above ₹2000 and above the saved budget', async () => {
    const token = await s.evalToken();
    const dish = await cheapVeg();
    const p = await preview(token, dish.id, Math.ceil(2001 / dish.price));
    expect(p).toMatchObject({ requires_high_value_ack: true, requires_over_budget_ack: true });
    const id = p.confirmation_id;
    expect((await place(token, { confirmation_id: id })).body.error.code).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect((await place(token, { confirmation_id: id, acknowledge_high_value: true })).body.error.code).toBe('BUDGET_ACK_REQUIRED');
    expect((await place(token, { confirmation_id: id, acknowledge_high_value: true, acknowledge_over_budget: true })).status).toBe(201);
  });
});

describe('order lifecycle', () => {
  const order = async (token: string) => {
    const p = await preview(token, (await cheapVeg()).id);
    return (await place(token, { confirmation_id: p.confirmation_id })).body.order_id as string;
  };

  it('advances to DELIVERED with history, then feeds preference memory', async () => {
    const token = await s.evalToken();
    const id = await order(token);
    await db.query(`update orders set created_at = now() - interval '1 hour' where id=$1`, [id]);
    const { body } = await s.call('GET', `/api/orders/${id}`, token);
    expect(body.status).toBe('DELIVERED');
    expect(body.history.map((h: any) => h.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
    expect((await s.call('POST', `/api/orders/${id}/cancel`, token)).body.error.code).toBe('CANCELLATION_NOT_ALLOWED');
    expect((await s.call('GET', '/api/preferences', token)).body.delivered_orders).toBe(1);
    expect((await s.call('DELETE', '/api/preferences', token)).body.delivered_orders).toBe(0);
  });

  it('cancels early orders, which then stay cancelled', async () => {
    const token = await s.evalToken();
    const id = await order(token);
    expect((await s.call('POST', `/api/orders/${id}/cancel`, token)).body.status).toBe('CANCELLED');
    await db.query(`update orders set created_at = now() - interval '1 hour' where id=$1`, [id]);
    expect((await s.call('GET', `/api/orders/${id}`, token)).body.status).toBe('CANCELLED');
  });

  it('hides orders and their event streams from other users', async () => {
    const id = await order(await s.evalToken());
    const stranger = await s.evalToken();
    expect((await s.call('GET', `/api/orders/${id}`, stranger)).status).toBe(404);
    expect((await s.call('GET', `/api/orders/${id}/events`, stranger)).status).toBe(404);
    expect((await s.call('POST', `/api/orders/${id}/cancel`, stranger)).status).toBe(404);
  });
});
