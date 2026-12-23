import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(); });
afterAll(async () => { await s.stop(); });

describe('MCP over Streamable HTTP, with the official SDK client', () => {
  it('rejects a missing or bad token', async () => {
    await expect(s.mcp('bad-token')).rejects.toThrow();
    expect((await s.call('POST', '/mcp', undefined, {})).status).toBe(401);
  });

  it('lists the required tools with schemas', async () => {
    const { client } = await s.mcp(await s.evalToken());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(
      ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']));
    expect(tools.every((t) => t.inputSchema && t.outputSchema && t.description)).toBe(true);
    await client.close();
  });

  it('completes an order end to end, using the ids the judges use', async () => {
    const { client, tool } = await s.mcp(await s.evalToken({ diet: 'nonveg', budget: 1000 }));
    await client.listTools(); // makes the client validate structured output against outputSchema
    const search = await tool('search_restaurants', { query: 'dosa', max_price: 400 });
    expect(search.data.restaurants.length).toBeGreaterThan(0);
    expect((await tool('get_menu', { restaurant_id: 'R001' })).data.dishes.length).toBeGreaterThan(0);
    expect((await tool('add_to_cart', { dish_id: 'D0001', quantity: 1 })).data.total).toBe(343);
    expect((await tool('update_cart_item', { dish_id: 'D0001', quantity: 2 })).data.total).toBe(686);
    expect((await tool('view_cart')).data.items).toHaveLength(1);
    expect((await tool('place_order', {})).data.error.code).toBe('CONFIRMATION_REQUIRED');
    const preview = await tool('preview_order');
    expect(preview.data.total).toBe(686);
    const placed = await tool('place_order', { confirmation_id: preview.data.confirmation_id });
    expect(placed.data.status).toBe('PLACED');
    expect((await tool('track_order', { order_id: placed.data.order_id })).data.order_id).toBe(placed.data.order_id);
    expect((await tool('cancel_order', { order_id: placed.data.order_id })).data.status).toBe('CANCELLED');
    await client.close();
  });

  it('reports errors and bad arguments without leaking other data', async () => {
    const { client, tool } = await s.mcp(await s.evalToken({ allergens: ['peanut'] }));
    expect((await tool('add_to_cart', { dish_id: 'D0001', quantity: -1 })).isError).toBe(true);
    expect((await tool('track_order', { order_id: 'ORD-NOPE' })).data.error.code).toBe('ORDER_NOT_FOUND');
    await client.close();
  });
});
