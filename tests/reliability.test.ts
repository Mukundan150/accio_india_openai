/** Provider failures, quota handling and what keeps working without the model. The provider is simulated. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startServer } from './helpers.js';
import { db } from '../backend/src/database/db.js';
import { LlmError, providerFromEnv } from '../backend/src/agent/llm.js';

const realFetch = globalThis.fetch;
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Runs one model turn against a provider that answers each call with the next status and body. */
async function turn(replies: [number, string][]) {
  let calls = 0;
  vi.stubGlobal('fetch', async () => {
    const [status, body] = replies[Math.min(calls++, replies.length - 1)];
    return new Response(body, { status });
  });
  vi.useFakeTimers();
  const outcome = providerFromEnv({ GEMINI_API_KEY: 'test-key' } as NodeJS.ProcessEnv)!
    .turn('system', [{ role: 'user', text: 'hi' }], [], () => {}).then(() => 'ok', (e: Error) => e);
  await vi.runAllTimersAsync();
  return { calls, result: await outcome };
}
const reply = 'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]},"finishReason":"STOP"}]}\n';

describe('model provider failures', () => {
  it('retries a per-minute limit and an outage a bounded number of times', async () => {
    expect(await turn([[429, '{"retryDelay":"1s"}'], [200, reply]])).toEqual({ calls: 2, result: 'ok' });
    const down = await turn([[503, 'unavailable']]);
    expect(down.calls).toBe(3);
    expect(down.result).toBeInstanceOf(LlmError);
  });

  it('does not retry a used-up daily quota, and says what still works', async () => {
    const out = await turn([[429, '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","retryDelay":"30s"}']]);
    expect(out.calls).toBe(1);
    expect((out.result as Error).message).toContain('used up today');
  });

  it('does not log untrusted provider error bodies', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await turn([[400, 'sensitive-provider-response']]);
      expect(log.mock.calls.flat().join(' ')).not.toContain('sensitive-provider-response');
    } finally { log.mockRestore(); }
  });
});

describe('the app without a working model', () => {
  let s: Awaited<ReturnType<typeof startServer>>;
  beforeAll(async () => {
    s = await startServer({ name: 'down', model: 'down', turn: async () => { throw new LlmError('The AI provider returned an error (503).'); } });
  });
  afterAll(async () => { await s.stop(); });

  it('reports the failure in chat, orders nothing, and keeps cart, checkout and MCP working', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 1000 });
    const chat = await s.chat(token, 'order me a dosa');
    expect(chat.find('error').code).toBe('AI_PROVIDER_ERROR');
    expect(chat.find('order')).toBeUndefined();
    expect((await s.call('GET', '/api/orders', token)).body).toEqual([]);
    expect((await s.call('GET', '/api/cart', token)).body).toMatchObject({ items: [], total: 0, version: 1, warning: null });
    await s.call('POST', '/api/cart/items', token, { dish_id: 'D0001' });
    const preview = (await s.call('POST', '/api/orders/preview', token, {})).body;
    expect((await s.call('POST', '/api/orders/place', token, { confirmation_id: preview.confirmation_id })).status).toBe(201);
    const { client, tool } = await s.mcp(token);
    expect((await tool('search_restaurants', { query: 'dosa' })).isError).toBe(false);
    await client.close();
  });

  it('advances only the caller\u2019s orders when they list them', async () => {
    const order = async () => {
      const token = await s.evalToken({ diet: 'nonveg', budget: 1000 });
      await s.call('POST', '/api/cart/items', token, { dish_id: 'D0001' });
      const { confirmation_id } = (await s.call('POST', '/api/orders/preview', token, {})).body;
      return { token, id: (await s.call('POST', '/api/orders/place', token, { confirmation_id })).body.order_id };
    };
    const mine = await order(), theirs = await order();
    await db.query(`update orders set created_at = now() - interval '1 day'`);
    expect((await s.call('GET', '/api/orders', mine.token)).body[0].status).toBe('DELIVERED');
    expect((await db.query('select status from orders where id=$1', [theirs.id]))[0].status).toBe('PLACED');
  });

  it('says which build is running and offers no password reset it cannot deliver', async () => {
    process.env.RENDER_GIT_COMMIT = '0123456789abcdef';
    expect((await (await realFetch(`${s.base}/api/health`)).json()).commit).toBe('0123456');
    delete process.env.RENDER_GIT_COMMIT;
    expect((await s.call('GET', '/api/auth/config')).body.password_reset).toBe(false);
  });
});
