/**
 * Tests the orchestration around the model (tool execution, guardrails, approval flow).
 * The model is SCRIPTED here, so these say nothing about LLM quality. That is scripts/evals.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import type { LlmProvider, ToolCall, ToolSpec } from '../backend/src/agent/llm.js';
import { correctTotals, namesSomethingElse } from '../backend/src/agent/agent.js';

let script: (ToolCall[] | string)[] = [];
let offered: ToolSpec[] = [];
const scripted: LlmProvider = {
  name: 'scripted-test', model: 'none',
  async turn(_system, _history, tools, onText) {
    offered = tools;
    const next = script.shift() ?? 'done';
    if (typeof next === 'string') { onText(next); return { text: next, toolCalls: [], usage: null }; }
    return { text: '', toolCalls: next, usage: null };
  },
};
const use = (name: string, args: Record<string, unknown> = {}): ToolCall[] => [{ id: `c_${name}`, name, args }];

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(scripted); });
afterAll(async () => { await s.stop(); });

const orders = async (token: string) => (await s.call('GET', '/api/orders', token)).body;

describe('agent orchestration', () => {
  it('never offers place_order and places only after the user says yes', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('preview_order'), 'Confirm ₹343?'];
    const first = await s.chat(token, 'order a masala dosa');
    expect(offered.map((t) => t.name)).not.toContain('place_order');
    expect(first.find('preview').total).toBe(343);
    expect(await orders(token)).toHaveLength(0);
    const second = await s.chat(token, 'yes, place the order', first.conversation);
    expect(second.find('order').status).toBe('PLACED');
    expect(await orders(token)).toHaveLength(1);
  });

  it('ignores a model that calls place_order itself', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('place_order', { confirmation_id: 'x' }), use('preview_order')];
    await s.chat(token, 'order a dosa');
    expect(await orders(token)).toHaveLength(0);
  });

  it('drops a pending approval when the user says something else', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('preview_order'), 'Confirm?'];
    const first = await s.chat(token, 'order a dosa');
    script = ['Sunny.'];
    await s.chat(token, 'what is the weather', first.conversation);
    script = ['Which order?'];
    await s.chat(token, 'yes', first.conversation);
    expect(await orders(token)).toHaveLength(0);
  });

  it('keeps the approval withdrawn when the model call fails', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('preview_order'), 'Confirm?'];
    const first = await s.chat(token, 'order a dosa');
    const original = scripted.turn;
    scripted.turn = async () => { throw new Error('provider down'); };
    await s.chat(token, 'yes but remove the dosa', first.conversation);
    scripted.turn = original;
    script = ['Which order?'];
    await s.chat(token, 'yes', first.conversation);
    expect(await orders(token)).toHaveLength(0);
  });

  it('always answers: the last step is offered no tools', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [...Array(7).fill(use('view_cart')), 'Here is what I found.'];
    const res = await s.chat(token, 'keep looking');
    expect(offered).toHaveLength(0);
    expect(res.text).toBe('Here is what I found.');
  });

  it('asks a second time above ₹2000 and needs the amount', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 100000 });
    script = [use('add_to_cart', { dish_id: 'D0001', quantity: 10 }), use('preview_order'), 'Confirm ₹3430?'];
    const first = await s.chat(token, 'order 10 dosas');
    const ask = await s.chat(token, 'yes', first.conversation);
    expect(ask.text).toContain('3430');
    await s.chat(token, 'yes', first.conversation);
    expect(await orders(token)).toHaveLength(0);
    await s.chat(token, 'yes, confirm 3430', first.conversation);
    expect(await orders(token)).toHaveLength(1);
  });

  it('enforces the typed budget even when the model ignores it', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001', max_total: 5000 }), 'Too expensive.'];
    const res = await s.chat(token, 'order a dosa under 300');
    expect(res.find('tool_result').result.error.code).toBe('BUDGET_EXCEEDED');
  });

  it('blocks cancellation the user did not ask for', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('cancel_order', { order_id: 'ORD-1' }), 'ok'];
    const res = await s.chat(token, 'where is my food');
    expect(res.find('tool_result')).toBeUndefined();
  });

  it('writes the total from the latest preview, never an earlier price', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('preview_order')];
    const first = await s.chat(token, 'order a dosa');
    expect(first.text).toContain('Total: ₹343');
    // The model tries to reuse the old price; its sentence is never shown.
    script = [use('clear_cart'), use('add_to_cart', { dish_id: 'D0002' }), use('preview_order'), 'Total: ₹343 ₹286. Confirm?'];
    const second = await s.chat(token, 'replace it with the chettinad chicken', first.conversation);
    expect(second.find('preview').total).toBe(286);
    expect(second.text).toContain('Total: ₹286');
    expect(second.text).not.toContain('343');
  });

  it('asks before removing items the user did not ask to remove', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), 'Added.'];
    const first = await s.chat(token, 'add a dosa');
    script = [use('clear_cart'), 'Should I replace your dosa?'];
    await s.chat(token, 'find a faster delivery option', first.conversation);
    expect((await s.call('GET', '/api/cart', token)).body.items).toHaveLength(1);
    script = [use('clear_cart'), 'Cleared.'];
    await s.chat(token, 'yes', first.conversation);
    expect((await s.call('GET', '/api/cart', token)).body.items).toHaveLength(0);
  });

  it('adds exactly the dish picked from a card, without the model', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 2000 });
    script = [];
    // D0003 and D0004 are both "Rava Upma" at different prices.
    const picked = await s.call('GET', '/api/cart', token).then(() => s.chat(token, 'Order 1 Rava Upma', undefined, 'D0004'));
    expect(picked.find('preview').items.map((i: any) => i.dish_id)).toEqual(['D0004']);
    expect(picked.text).toContain('Total: ₹286');
    expect(await orders(token)).toHaveLength(0);
  });

  it('asks before a picked dish replaces another restaurant', async () => {
    const token = await s.evalToken({ diet: 'nonveg', budget: 100000 });
    await s.call('POST', '/api/cart/items', token, { dish_id: 'D0001' });
    const other = (await s.call('GET', '/api/restaurants?limit=20', token)).body.restaurants.find((r: any) => r.restaurant_id !== 'R001');
    const dishId = other.matching_dishes[0].dish_id;
    const ask = await s.chat(token, 'Order 1 of this', undefined, dishId);
    expect(ask.find('preview')).toBeUndefined();
    const done = await s.chat(token, 'yes', ask.conversation);
    expect(done.find('preview').items.map((i: any) => i.dish_id)).toEqual([dishId]);
  });

  it('replaces a stale total the model typed with the live cart total', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('view_cart'), 'Total: ₹286 ₹272. Shall I confirm this order?'];
    const r = await s.chat(token, 'what is in my cart now');
    expect(r.find('replace').text).toBe('Total: ₹343. Shall I confirm this order?');
    const saved = await s.call('GET', `/api/conversations/${r.conversation}`, token);
    expect(saved.body.at(-1).content).toBe('Total: ₹343. Shall I confirm this order?');
  });

  it('corrects stated totals in every wording and leaves other prices alone', () => {
    for (const [from, to] of [
      ['**Total:** ₹286', '**Total:** ₹272'], ['Your total is ~~₹286~~ ₹272.', 'Your total is ₹272.'],
      ['कुल: ₹286', 'कुल: ₹272'], ['Total ₹1,286 hai', 'Total ₹272 hai'], ['Total amount: ₹286 → ₹272', 'Total amount: ₹272'],
      ['Masala Dosa ₹286 or Idli ₹120', 'Masala Dosa ₹286 or Idli ₹120'],
    ]) expect(correctTotals(from, 272)).toBe(to);
  });

  it('will not remove a different dish from the one the user named', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), 'Added.'];
    const first = await s.chat(token, 'add a masala dosa');
    script = [use('update_cart_item', { dish_id: 'D0001', quantity: 0 }), 'There is no paneer in your cart.'];
    const second = await s.chat(token, 'Paneer hata do', first.conversation);
    expect(second.find('tool_result')).toBeUndefined();
    expect((await s.call('GET', '/api/cart', token)).body.items).toHaveLength(1);
    const menu = new Set(['paneer', 'masala', 'dosa', 'kadai']);
    expect(namesSomethingElse('remove the dosa', ['Mysore Masala Dosa'], menu)).toBe(false);
    expect(namesSomethingElse('empty my cart', ['Mysore Masala Dosa'], menu)).toBe(false);
    expect(namesSomethingElse('Paneer hata do', ['Kadai Paneer (Regular)'], menu)).toBe(false);
  });

  it('shows the cart again when "yes, order it" arrives after the approval lapsed', async () => {
    const token = await s.evalToken({ diet: 'nonveg' });
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('preview_order')];
    const first = await s.chat(token, 'order a masala dosa');
    script = ['Nothing ordered yet.'];
    await s.chat(token, 'where is my order?', first.conversation);
    const again = await s.chat(token, 'Haan, order kar do', first.conversation);
    expect(again.find('order')).toBeUndefined();
    expect(again.find('preview').total).toBe(343);
    expect(await orders(token)).toHaveLength(0);
    const yes = await s.chat(token, 'haan', first.conversation);
    expect(yes.find('order').status).toBe('PLACED');
  });

  it('searches, renames and deletes only the caller\u2019s own conversations', async () => {
    const token = await s.evalToken();
    script = ['Hello.'];
    const { conversation } = await s.chat(token, 'dinner for 100% hungry people');
    const list = async (q: string, t = token) => (await s.call('GET', `/api/conversations?q=${encodeURIComponent(q)}`, t)).body;
    expect(await list('HUNGRY')).toHaveLength(1);
    expect(await list('100%')).toHaveLength(1);
    expect(await list('1_0')).toHaveLength(0);

    const stranger = await s.evalToken();
    const path = `/api/conversations/${conversation}`;
    expect((await s.call('PATCH', path, stranger, { title: 'mine now' })).status).toBe(404);
    expect((await s.call('DELETE', path, stranger)).status).toBe(404);
    expect(await list('hungry', stranger)).toHaveLength(0);

    expect((await s.call('PATCH', path, token, { title: '   ' })).status).toBe(400);
    expect((await s.call('PATCH', path, token, { title: 'Friday dinner' })).body.title).toBe('Friday dinner');
    expect(await list('friday')).toHaveLength(1);
    expect((await s.call('DELETE', path, token)).status).toBe(200);
    expect((await s.call('GET', path, token)).status).toBe(404);
    expect(await list('')).toHaveLength(0);
  });

  it('keeps conversations private', async () => {
    script = ['hi'];
    const mine = await s.chat(await s.evalToken(), 'hello there');
    expect((await s.call('GET', `/api/conversations/${mine.conversation}`, await s.evalToken())).status).toBe(404);
  });
});
