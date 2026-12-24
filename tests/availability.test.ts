/**
 * Availability is the dataset's is_open flag. open_hours is information only, so the clock must not change
 * any answer. Times are controlled, in India time, including both sides of midnight.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startServer } from './helpers.js';
import { db } from '../backend/src/database/db.js';

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.stop(); });
afterEach(() => { vi.useRealTimers(); });

const TIMES = ['03:00', '09:59', '13:00', '23:30', '00:30', '02:01'];
const at = (time: string) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(`2026-12-24T${time}:00+05:30`));
};

/** A restaurant with these hours and this flag, and one of its dishes. */
async function place(hours: string, open: boolean) {
  const [row] = await db.query(
    `select r.id as restaurant_id, r.name, r.city, d.id as dish_id from restaurants r join dishes d on d.restaurant_id=r.id
     where r.open_hours=$1 and r.is_open=$2 order by d.id limit 1`, [hours, open]);
  expect(row, `${hours} ${open}`).toBeTruthy();
  return row as { restaurant_id: string; name: string; city: string; dish_id: string };
}
const setOpen = (id: string, open: boolean) => db.query('update restaurants set is_open=$2 where id=$1', [id, open]);

async function user(city = 'Bengaluru') {
  const token = await s.evalToken({ diet: 'nonveg', budget: 100000, city });
  const { client, tool } = await s.mcp(token);
  const found = async (name: string) =>
    (await tool('search_restaurants', { restaurant_name: name, limit: 20 })).data.restaurants as any[];
  return { token, client, tool, found };
}

describe('restaurant availability', () => {
  it.each(TIMES)('at %s India time, only the is_open flag decides', async (time) => {
    const day = await place('10:00-23:00', true);
    const overnight = await place('18:00-02:00', true);
    const closed = await place('10:00-23:00', false);
    at(time);
    for (const r of [day, overnight]) {
      const u = await user(r.city);
      expect((await u.found(r.name)).map((x) => x.restaurant_id)).toContain(r.restaurant_id);
      expect((await u.tool('add_to_cart', { dish_id: r.dish_id })).isError).toBe(false);
      const { confirmation_id } = (await u.tool('preview_order')).data;
      expect((await u.tool('place_order', { confirmation_id })).isError).toBe(false);
      await u.client.close();
    }
    const u = await user(closed.city);
    expect((await u.found(closed.name)).map((x) => x.restaurant_id)).not.toContain(closed.restaurant_id);
    expect((await u.tool('add_to_cart', { dish_id: closed.dish_id })).data.error.code).toBe('RESTAURANT_CLOSED');
    await u.client.close();
  });

  it('refuses a restaurant that closes, at every step from search to placement, on MCP and REST', async () => {
    at('13:00');
    const r = await place('10:00-23:00', true);
    const u = await user(r.city);
    await u.tool('add_to_cart', { dish_id: r.dish_id });
    const { confirmation_id } = (await u.tool('preview_order')).data;
    await setOpen(r.restaurant_id, false);
    try {
      expect((await u.found(r.name)).map((x) => x.restaurant_id)).not.toContain(r.restaurant_id);
      for (const [name, args] of [['add_to_cart', { dish_id: r.dish_id }], ['update_cart_item', { dish_id: r.dish_id, quantity: 2 }],
        ['preview_order', {}], ['place_order', { confirmation_id }]] as const) {
        expect((await u.tool(name, args)).data.error?.code, name).toBe('RESTAURANT_CLOSED');
      }
      for (const [path, body] of [['/api/cart/items', { dish_id: r.dish_id }], ['/api/orders/preview', {}],
        ['/api/orders/place', { confirmation_id }]] as const) {
        expect((await s.call('POST', path, u.token, body)).body.error.code, path).toBe('RESTAURANT_CLOSED');
      }
      expect((await u.tool('view_cart')).data.warning).toContain('closed');
      expect((await s.call('GET', '/api/orders', u.token)).body).toEqual([]);
    } finally {
      await setOpen(r.restaurant_id, true);
      await u.client.close();
    }
  });
});
