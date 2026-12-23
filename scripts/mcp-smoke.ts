/** Real MCP client against a running server: BASE_URL=https://... npm run mcp:test */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = process.env.BASE_URL || 'http://localhost:3000';
const { token } = await (await fetch(`${base}/api/eval/token`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 }),
})).json() as { token: string };

const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
console.log('Tools:', (await client.listTools()).tools.map((t) => t.name).join(', '));

async function call(name: string, args: Record<string, unknown> = {}) {
  const result: any = await client.callTool({ name, arguments: args });
  const data = result.structuredContent ?? JSON.parse(result.content[0].text);
  console.log(`${result.isError ? 'ERR' : 'ok '} ${name}`, JSON.stringify(data).slice(0, 140));
  return data;
}

await call('search_restaurants', { query: 'dosa', limit: 2 });
await call('get_menu', { restaurant_id: 'R001', max_price: 300 });
await call('add_to_cart', { dish_id: 'D0001', quantity: 1 });
await call('view_cart');
await call('place_order'); // expected to fail: no confirmation
const preview = await call('preview_order');
const order = await call('place_order', { confirmation_id: preview.confirmation_id });
await call('track_order', { order_id: order.order_id });
await call('cancel_order', { order_id: order.order_id, reason: 'smoke test' });
await client.close();
