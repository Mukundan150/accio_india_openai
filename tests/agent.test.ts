/**
 * Tests the orchestration around the model (tool execution, guardrails, approval flow).
 * The model is SCRIPTED here, so these say nothing about LLM quality. That is scripts/evals.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import type { LlmProvider, ToolCall, ToolSpec } from '../backend/src/agent/llm.js';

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
    script = [use('add_to_cart', { dish_id: 'D0001' }), use('preview_order'), use('place_order', { confirmation_id: 'x' }), 'ok'];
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

  it('keeps conversations private', async () => {
    script = ['hi'];
    const mine = await s.chat(await s.evalToken(), 'hello there');
    expect((await s.call('GET', `/api/conversations/${mine.conversation}`, await s.evalToken())).status).toBe(404);
  });
});
