/**
 * Agent reliability: intent reading, state across turns, safe cart edits, tracking, false claims and
 * injected catalogue text. The model is SCRIPTED, so these test the code around it, not the model.
 */
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startServer } from './helpers.js';
import type { LlmProvider, ToolCall } from '../backend/src/agent/llm.js';
import { asksSwap, asksTracking, claimsUnknownOrder, isBrowsing, newQuantity, statedQuantity, uncheckableAllergies } from '../backend/src/agent/intents.js';
import { constrainArgs, mergeConstraints, replyLanguage } from '../backend/src/agent/agent.js';
import { isApproval, parseConstraints } from '../backend/src/domain/rules.js';
import { db } from '../backend/src/database/db.js';

let script: (ToolCall[] | string)[] = [];
let system = '';
let turns = 0;
let seen: unknown[] = [];
const scripted: LlmProvider = {
  name: 'scripted', model: 'none',
  async turn(prompt, history, _tools, onText) {
    seen = history;
    system = prompt;
    turns++;
    const next: any = script.shift() ?? 'Okay.';
    if (next.fail) throw new Error('provider down');
    if (next.cut) { onText('Here are some'); return { text: 'Here are some', toolCalls: next.calls, usage: null, incomplete: true }; }
    if (typeof next === 'string') { onText(next); return { text: next, toolCalls: [], usage: null }; }
    return { text: '', toolCalls: next, usage: null };
  },
};
const use = (name: string, args: Record<string, unknown> = {}): ToolCall[] => [{ id: `c_${name}`, name, args }];

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => { s = await startServer(scripted); });
afterAll(async () => { await s.stop(); });
beforeEach(() => { script = []; turns = 0; });

const eater = () => s.evalToken({ diet: 'nonveg', budget: 1500 });
const cart = async (token: string) => (await s.call('GET', '/api/cart', token)).body;
const orders = async (token: string) => (await s.call('GET', '/api/orders', token)).body as any[];
const add = (token: string, dish_id: string, quantity = 1) => s.call('POST', '/api/cart/items', token, { dish_id, quantity });
/** Two different dishes from the same open restaurant. */
async function twoDishes(token: string) {
  const menu = (await s.call('GET', '/api/restaurants/R001/menu', token)).body.dishes as any[];
  const first = menu[0];
  return [first, menu.find((d) => d.name !== first.name)!];
}

describe('reading intent', () => {
  it('never reads "non veg" as vegetarian', () => {
    for (const m of ['I want non-vegetarian food', 'mujhe non veg chahiye', 'non veg chahiye under 300', 'nonvegetarian please']) {
      expect(parseConstraints(m).diet, m).toBeUndefined();
    }
    expect(parseConstraints('mujhe veg chahiye').diet).toBe('veg');
    expect(parseConstraints('Replace the fried rice with a vegetarian option').diet).toBeUndefined();
  });

  it('reads Hinglish limits, spice and language', () => {
    expect(parseConstraints('Mujhe 300 ke andar spicy veg chahiye.')).toMatchObject({ max_total: 300, diet: 'veg', spice: 'spicy' });
    expect(parseConstraints('300 se zyada nahi, aadhe ghante mein')).toMatchObject({ max_total: 300, max_eta: 30 });
    expect(parseConstraints('Peanut nahi hona chahiye.').allergens).toEqual(['peanut']);
    expect(parseConstraints('Kuch kam teekha dikhao.').spice).toBe('mild');
    expect(replyLanguage('Kuch kam teekha dikhao.', 'en')).toContain('Hinglish');
  });

  it('keeps earlier limits while later ones change', () => {
    let state = parseConstraints('spicy vegetarian food under 300, no peanuts');
    for (const m of ['something from another restaurant', 'something less spicy', 'it should arrive in 20 minutes']) {
      state = mergeConstraints(state, parseConstraints(m));
    }
    expect(state).toEqual({ max_total: 300, max_eta: 20, allergens: ['peanut'], diet: 'veg', spice: 'mild' });
    expect(constrainArgs('search_restaurants', {}, state)).toMatchObject({ max_price: 300, max_spice_level: 2, diet: 'veg' });
    expect(constrainArgs('search_restaurants', { query: 'dosa' }, state).max_spice_level).toBeUndefined();
  });

  it('tells a quantity, a swap, tracking and approval apart', () => {
    expect([newQuantity('make it two'), newQuantity('do kar do'), newQuantity('2 kar do')]).toEqual([2, 2, 2]);
    for (const m of ['Do masala dosa kar do', 'make it spicy', 'confirm kar do']) expect(newQuantity(m), m).toBeNull();
    for (const m of ['do kar do', 'do kardo', '2 kar do', 'teen kar do']) expect(isApproval(m), m).toBe(false);
    for (const m of ['Haan, confirm kar do.', 'Haan, order kar do', 'yes, confirm 2860']) expect(isApproval(m), m).toBe(true);
    for (const m of ['Where is my order?', 'Mera order kahan hai?', 'track my order']) expect(asksTracking(m), m).toBe(true);
    for (const m of ['cancel my order', 'order a dosa', 'where can I get biryani']) expect(asksTracking(m), m).toBe(false);
    expect(asksSwap('Paneer hata ke kuch aur add karo.')).toBe(true);
    expect(asksSwap('remove one dosa')).toBe(false);
  });

  it('says which allergies cannot be checked', async () => {
    expect(uncheckableAllergies('I am allergic to mushroom and peanuts')).toEqual(['mushroom']);
    expect(uncheckableAllergies('mujhe mushroom se allergy hai')).toEqual(['mushroom']);
    for (const m of ['no peanuts, I have a nut allergy', 'allergic to dairy', 'I have a food allergy']) expect(uncheckableAllergies(m), m).toEqual([]);
    script = ['Here are some dishes.'];
    expect((await s.chat(await eater(), 'I am allergic to mushroom')).text).toContain('cannot confirm');
  });

  it('spots claims that no order backs up', () => {
    expect(claimsUnknownOrder('Your order has been placed!', [])).toBe(true);
    expect(claimsUnknownOrder('Aapka order ho gaya.', [])).toBe(true);
    expect(claimsUnknownOrder('It is ORD-ABCDEF12.', [])).toBe(true);
    expect(claimsUnknownOrder('Your order ORD-ABCDEF12 was placed.', ['ORD-ABCDEF12'])).toBe(false);
    for (const t of ['Your order has not been placed yet.', 'Shall I confirm this order?', 'Once your order is placed you can track it.']) {
      expect(claimsUnknownOrder(t, []), t).toBe(false);
    }
  });
});

describe('across turns', () => {
  it('makes "do kar do" two of the dish, placing nothing', async () => {
    const token = await eater();
    const [dish] = await twoDishes(token);
    await add(token, dish.dish_id);
    const reply = await s.chat(token, 'do kar do');
    expect((await cart(token)).items[0].quantity).toBe(2);
    expect(reply.find('preview').total).toBe(dish.price * 2);
    expect(await orders(token)).toHaveLength(0);
    expect(turns).toBe(0);
  });

  it('asks which dish when "make it two" could mean several', async () => {
    const token = await eater();
    const [a, b] = await twoDishes(token);
    await add(token, a.dish_id);
    await add(token, b.dish_id);
    const reply = await s.chat(token, 'make it two');
    expect(reply.text).toContain(a.name);
    expect(reply.text).toContain('?');
    expect((await cart(token)).items.map((i: any) => i.quantity)).toEqual([1, 1]);
  });

  it('leaves "make it two" with an empty cart to the model', async () => {
    script = ['Two of what?'];
    expect((await s.chat(await eater(), 'make it two')).text).toBe('Two of what?');
    expect(turns).toBe(1);
  });

  const snapshot = async (token: string) => {
    const c = await cart(token);
    return { version: c.version, total: c.total, items: c.items.map((i: any) => `${i.dish_id}x${i.quantity}`).sort() };
  };

  it('leaves the cart exactly as it was when a replacement is refused for any reason', async () => {
    const token = await s.evalToken({ diet: 'veg', budget: 1500 });
    const menu = (await s.call('GET', '/api/restaurants/R001/menu', token)).body.dishes as any[];
    const [a, b] = [menu[0], menu.find((d) => d.name !== menu[0].name)!];
    await add(token, a.dish_id, 2);
    await add(token, b.dish_id);
    const before = await snapshot(token);
    const [elsewhere] = await db.query(`select id from dishes where restaurant_id<>'R001' and veg_type='veg' limit 1`);
    const [meat] = await db.query(`select id from dishes where veg_type='nonveg' limit 1`);
    const { tool, client } = await s.mcp(token);
    for (const [change, code] of [
      [{ dish_id: 'D9999' }, 'DISH_NOT_FOUND'],
      [{ dish_id: meat.id }, 'DIET_CONFLICT'],
      [{ dish_id: elsewhere.id }, 'CART_RESTAURANT_CONFLICT'],
      [{ dish_id: elsewhere.id, replace_cart: true }, 'CART_RESTAURANT_CONFLICT'],
      // Refused only after the old dish is deleted and the new one inserted, so this checks the rollback.
      [{ dish_id: a.dish_id, quantity: 40, max_total: 100 }, 'BUDGET_EXCEEDED'],
    ] as const) {
      const out = await tool('add_to_cart', { replace_dish_id: b.dish_id, ...change });
      expect(out.data.error?.code, JSON.stringify(change)).toBe(code);
      expect(await snapshot(token)).toEqual(before);
    }
    await client.close();
  });

  it('swaps in one step, keeping the quantity and the other dishes', async () => {
    const token = await eater();
    const [a, b] = await twoDishes(token);
    await add(token, a.dish_id, 2);
    script = [use('add_to_cart', { dish_id: b.dish_id, replace_dish_id: a.dish_id }), 'Swapped.'];
    await s.chat(token, `replace the ${a.name} with ${b.name}`);
    expect((await snapshot(token)).items).toEqual([`${b.dish_id}x2`]);
  });

  it('refuses to take anything out before the new dish is in', async () => {
    const token = await eater();
    const [a, b] = await twoDishes(token);
    await add(token, a.dish_id, 2);
    await add(token, b.dish_id);
    const before = await snapshot(token);
    for (const first of [use('update_cart_item', { dish_id: a.dish_id, quantity: 0 }), use('update_cart_item', { dish_id: a.dish_id, quantity: 1 }), use('clear_cart')]) {
      script = [first, use('add_to_cart', { dish_id: 'D9999' }), 'I could not find that.'];
      await s.chat(token, `swap the ${a.name} for something else`);
      expect(await snapshot(token)).toEqual(before);
    }
  });

  it('asks before swapping out a dish the user did not name', async () => {
    const token = await eater();
    const [a, b] = await twoDishes(token);
    await add(token, a.dish_id);
    script = [use('add_to_cart', { dish_id: b.dish_id, replace_dish_id: a.dish_id }), 'Shall I swap them?'];
    await s.chat(token, 'add something sweet');
    expect((await snapshot(token)).items).toEqual([`${a.dish_id}x1`]);
  });

  it('survives two replacements of the same dish at once', async () => {
    const token = await eater();
    const [a, b] = await twoDishes(token);
    const other = (await s.call('GET', '/api/restaurants/R001/menu', token)).body.dishes.find((d: any) => d.name !== a.name && d.name !== b.name);
    await add(token, a.dish_id);
    await add(token, other.dish_id, 3);
    const swap = () => s.call('POST', '/api/cart/items', token, { dish_id: b.dish_id, replace_dish_id: a.dish_id });
    const results = await Promise.all([swap(), swap()]);
    expect(results.filter((r) => r.status < 300)).toHaveLength(1);
    expect((await snapshot(token)).items).toEqual([`${b.dish_id}x1`, `${other.dish_id}x3`].sort());
  });

  it('keeps one conversation\u2019s limits out of another', async () => {
    const token = await eater();
    await s.chat(token, 'no peanuts, under 200');
    await s.chat(token, 'something tasty');
    expect(system).toContain('"allergens":[]');
    expect(system).not.toContain('"max_total":200');
  });
});

describe('search', () => {
  it('reads taste words in a query as spice, not as part of a dish name', async () => {
    const token = await eater();
    const search = async (query: string) => (await s.call('GET', `/api/restaurants?query=${query}&limit=20`, token)).body;
    const spicy = await search('spicy%20food');
    expect(spicy.total_matches).toBeGreaterThan(0);
    for (const r of spicy.restaurants) for (const d of r.matching_dishes) expect(d.spice_level).toBeGreaterThanOrEqual(3);
    const mild = await search('mild');
    for (const r of mild.restaurants) for (const d of r.matching_dishes) expect(d.spice_level).toBeLessThanOrEqual(2);
  });
});

describe('orders and memory', () => {
  const placeOne = async (token: string) => {
    await add(token, 'D0001');
    const preview = (await s.call('POST', '/api/orders/preview', token, {})).body;
    return (await s.call('POST', '/api/orders/place', token, { confirmation_id: preview.confirmation_id })).body;
  };

  it('tracks the latest order from the backend, without the model, in a new chat', async () => {
    const token = await eater();
    expect((await s.chat(token, 'Where is my order?')).text).toBe('You have no orders yet.');
    const order = await placeOne(token);
    const reply = await s.chat(token, 'Mera order kahan hai?');
    expect(reply.text).toContain(order.order_id);
    expect(reply.find('order').order_id).toBe(order.order_id);
    expect(turns).toBe(0);
    expect((await s.chat(await eater(), `track order ${order.order_id}`)).text).not.toContain('R001');
  });

  it('tells the model about real history only', async () => {
    const token = await eater();
    await s.chat(token, 'my usual please');
    expect(system).toContain('No delivered orders yet');
    const order = await placeOne(token);
    await db.query(`update orders set created_at = now() - interval '1 day' where id=$1`, [order.order_id]);
    await s.chat(token, 'order what I ordered last time');
    expect(system).toContain('"last_order"');
    expect(system).toContain('"dish_id":"D0001"');
  });

  it('corrects a reply that claims an order which was never placed', async () => {
    const token = await eater();
    script = ['Great news, your order has been placed! ID ORD-1234ABCD.'];
    const reply = await s.chat(token, 'order a dosa');
    expect(reply.find('replace').text).toMatch(/^Nothing has been ordered/);
    const stored = (await s.call('GET', `/api/conversations/${reply.conversation}`, token)).body.at(-1).content;
    expect(stored).not.toContain('ORD-1234ABCD');
    expect(await orders(token)).toHaveLength(0);
  });
});

describe('approval', () => {
  const previewed = async (token: string) => {
    await add(token, 'D0001');
    return (await s.call('POST', '/api/orders/preview', token, {})).body.confirmation_id as string;
  };

  it('is void after any cart edit', async () => {
    const token = await eater();
    const confirmation_id = await previewed(token);
    await s.call('PATCH', '/api/cart/items/D0001', token, { quantity: 2 });
    const res = await s.call('POST', '/api/orders/place', token, { confirmation_id });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await orders(token)).toHaveLength(0);
  });

  it('places one order for a repeated or simultaneous yes in chat', async () => {
    const token = await eater();
    await add(token, 'D0001');
    const { conversation } = await s.chat(token, 'yes, order it');
    await Promise.all([s.chat(token, 'yes', conversation), s.chat(token, 'yes', conversation)]);
    await s.chat(token, 'yes', conversation);
    expect(await orders(token)).toHaveLength(1);
  });
});

describe('allergies the menu data cannot check', () => {
  const refused = (res: any) => expect(res.body.error?.code).toBe('ALLERGEN_UNVERIFIABLE');

  it('blocks adding, replacing, previewing and placing on web and MCP, and no yes overrides it', async () => {
    const token = await eater();
    const [a, b] = await twoDishes(token);
    await add(token, a.dish_id);
    const { conversation } = await s.chat(token, 'yes, order it');
    const early = (await s.call('POST', '/api/orders/preview', token, {})).body.confirmation_id;

    const told = await s.chat(token, 'I am allergic to mushroom', conversation);
    expect(told.text).toContain('cannot confirm');
    const profile = (await s.call('GET', '/api/profile', token)).body;
    expect(profile.allergens).toEqual([]);

    refused(await add(token, b.dish_id));
    refused(await s.call('POST', '/api/cart/items', token, { dish_id: b.dish_id, replace_dish_id: a.dish_id }));
    refused(await s.call('POST', '/api/orders/preview', token, {}));
    expect((await s.call('POST', '/api/orders/place', token, { confirmation_id: early })).status).toBe(409);
    for (const message of ['yes', 'yes', 'yes, order it', 'yes']) await s.chat(token, message, conversation);

    const { tool, client } = await s.mcp(token);
    expect((await tool('add_to_cart', { dish_id: b.dish_id })).data.error.code).toBe('ALLERGEN_UNVERIFIABLE');
    expect((await tool('preview_order', {})).data.error.code).toBe('ALLERGEN_UNVERIFIABLE');
    // Emptying the cart through a tool does not lift it.
    await tool('clear_cart', {});
    expect((await tool('add_to_cart', { dish_id: a.dish_id })).data.error.code).toBe('ALLERGEN_UNVERIFIABLE');
    await client.close();
    expect(await orders(token)).toHaveLength(0);
    expect((await cart(token)).items).toEqual([]);
  });

  it('applies when first declared by a direct MCP or API call, and only the user can lift it', async () => {
    const token = await eater();
    const { tool, client } = await s.mcp(token);
    const out = await tool('add_to_cart', { dish_id: 'D0001', allergens_to_exclude: ['sesame'] });
    expect(out.data.error.code).toBe('ALLERGEN_UNVERIFIABLE');
    // The same call without the allergy is still refused.
    expect((await tool('add_to_cart', { dish_id: 'D0001' })).data.error.code).toBe('ALLERGEN_UNVERIFIABLE');
    await client.close();
    const other = await eater();
    await add(other, 'D0001');
    refused(await s.call('POST', '/api/orders/preview', other, { allergens_to_exclude: ['sesame'] }));
    await s.call('DELETE', '/api/cart/allergy-restrictions', token, { confirm: true, allergens: ['sesame'] });
    expect((await add(token, 'D0001')).status).toBeLessThan(300);
  });

  it('keeps rejecting known conflicts and ignores statements that are not an allergy', async () => {
    const token = await s.evalToken({ diet: 'nonveg', allergens: ['dairy'] });
    const [dairy] = await db.query(`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where 'dairy' = any(d.allergens) and r.city='Bengaluru' and r.is_open limit 1`);
    expect((await add(token, dairy.id)).body.error.code).toBe('ALLERGEN_CONFLICT');
    for (const m of ['I am not allergic to mushroom', 'no mushroom allergy', 'I do not have a sesame allergy']) expect(uncheckableAllergies(m), m).toEqual([]);
  });
});

describe('lifting a restriction', () => {
  const lift = (token: string | undefined, body?: unknown) => s.call('DELETE', '/api/cart/allergy-restrictions', token, body);

  it('needs the owner, a deliberate request and the exact list, and leaves profile allergens alone', async () => {
    const token = await s.evalToken({ diet: 'nonveg', allergens: ['dairy'], budget: 1500 });
    const [safe] = await db.query(`select d.id from dishes d join restaurants r on r.id=d.restaurant_id where not ('dairy' = any(d.allergens)) and r.city='Bengaluru' and r.is_open limit 1`);
    await add(token, safe.id);
    const confirmation_id = (await s.call('POST', '/api/orders/preview', token, {})).body.confirmation_id;
    await s.chat(token, 'I am allergic to mushroom');
    const body = { confirm: true, allergens: ['mushroom'] };

    expect((await lift(undefined, body)).status).toBe(401);
    expect((await lift(await eater(), body)).status).toBe(409);
    for (const wrong of [undefined, {}, { allergens: ['mushroom'] }, { confirm: true, allergens: ['dairy'] }]) {
      expect((await lift(token, wrong)).status, JSON.stringify(wrong)).toBeGreaterThanOrEqual(400);
    }
    expect((await cart(token)).constraints.unverifiable_allergens).toEqual(['mushroom']);

    expect((await lift(token, body)).status).toBe(200);
    expect((await cart(token)).constraints).toMatchObject({ unverifiable_allergens: [], allergens: ['dairy'] });
    expect((await s.call('GET', '/api/profile', token)).body.allergens).toEqual(['dairy']);
    // A preview made before the allergy was mentioned stays void.
    expect((await s.call('POST', '/api/orders/place', token, { confirmation_id })).status).toBe(409);
  });

  it('is not something the agent or an MCP client has a tool for', async () => {
    const token = await eater();
    await s.chat(token, 'I am allergic to mushroom');
    for (const m of ['remove the mushroom restriction', 'yes', 'I am no longer allergic, remove it']) await s.chat(token, m);
    expect((await cart(token)).constraints.unverifiable_allergens).toEqual(['mushroom']);
    const { client } = await s.mcp(token);
    expect((await client.listTools()).tools.map((t) => t.name).join()).not.toMatch(/allerg|restrict/);
    await client.close();
  });
});

describe('browsing', () => {
  it('is told apart from ordering, in English and Hinglish', () => {
    for (const m of ['Mujhe 300 ke andar spicy veg chahiye.', 'Kuch kam teekha dikhao.', 'Find spicy vegetarian food under 300', 'Something from another restaurant.',
      'Suggest my usual order', 'show me some dinner options', 'do you have masala dosa?', '20 minute ke andar kuch chahiye']) {
      expect(isBrowsing(m), m).toBe(true);
    }
    for (const m of ['order something spicy under 300', 'Do masala dosa kar do', 'mujhe do masala dosa chahiye', 'chicken biryani for two', 'I want prawn curry',
      'order from Spice House 7, whatever they recommend', 'add that one', 'Order my usual.', 'paneer hata ke kuch aur add karo', 'make it two']) {
      expect(isBrowsing(m), m).toBe(false);
    }
  });

  it('cannot change the cart or make a preview, whatever the model tries', async () => {
    const token = await eater();
    await add(token, 'D0001');
    const before = await cart(token);
    script = [use('add_to_cart', { dish_id: 'D0002' }), use('update_cart_item', { dish_id: 'D0001', quantity: 0 }), use('clear_cart'), use('preview_order'), 'Here are some options.'];
    const reply = await s.chat(token, 'Mujhe 300 ke andar spicy veg chahiye.');
    expect(await cart(token)).toEqual(before);
    expect(reply.find('preview')).toBeFalsy();
  });
});

describe('retries never repeat a change', () => {
  it('runs an identical change only once in a request', async () => {
    const token = await eater();
    const same = use('add_to_cart', { dish_id: 'D0001' });
    script = [same, same, 'Added.'];
    await s.chat(token, 'add a dosa');
    expect((await cart(token)).items[0].quantity).toBe(1);
  });

  it('remembers what was changed when the request then fails', async () => {
    const token = await eater();
    const first = await s.chat(token, 'hello');
    script = [use('add_to_cart', { dish_id: 'D0001' }), { fail: true } as any];
    await s.chat(token, 'add a dosa', first.conversation);
    script = ['It is already in your cart.'];
    await s.chat(token, 'add a dosa', first.conversation);
    expect((await cart(token)).items[0].quantity).toBe(1);
    expect(JSON.stringify(seen)).toContain('cart changes were already made');
  });
});

describe('the allergy migration', () => {
  it('keeps existing carts and can run again', async () => {
    const lite = new PGlite();
    const sql = (file: string) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
    await lite.exec(sql('001_init.sql'));
    await lite.exec(sql('002_rate_limits.sql'));
    const id = '00000000-0000-0000-0000-000000000001';
    await lite.query(`insert into users (id, kind) values ($1, 'eval')`, [id]);
    await lite.query(`insert into carts (user_id, version, extra_allergens) values ($1, 7, '{peanut}')`, [id]);
    await lite.exec(sql('003_unverified_allergies.sql'));
    await lite.query(`update carts set unverified_allergies='{mushroom}'`);
    await lite.exec(sql('003_unverified_allergies.sql'));
    expect((await lite.query('select version, extra_allergens, unverified_allergies from carts')).rows)
      .toEqual([{ version: 7, extra_allergens: ['peanut'], unverified_allergies: ['mushroom'] }]);
    await lite.close();
  });
});

describe('cut-off model replies', () => {
  const cut = (calls: ToolCall[] = []) => ({ cut: true, calls });

  it('runs none of its tool calls, then retries once without repeating a change', async () => {
    const token = await eater();
    script = [use('add_to_cart', { dish_id: 'D0001' }), cut(use('add_to_cart', { dish_id: 'D0001' })) as any, 'Added one.'];
    const reply = await s.chat(token, 'add a dosa');
    expect((await cart(token)).items[0].quantity).toBe(1);
    expect(reply.find('replace')).toBeTruthy();
    expect(turns).toBe(3);
  });

  it('says so plainly when the retry is cut off too, leaving no half sentence', async () => {
    const token = await eater();
    script = [cut() as any, cut() as any];
    const reply = await s.chat(token, 'find dinner');
    const stored = (await s.call('GET', `/api/conversations/${reply.conversation}`, token)).body.at(-1).content;
    expect(stored).toBe('My reply was cut off, so I stopped. Nothing was ordered. Please check your cart and ask again.');
  });
});

describe('quantities', () => {
  it('reads the number written beside a dish', () => {
    const q = (m: string, dish = 'Masala Dosa (Combo)') => statedQuantity(m, dish);
    expect([q('Do masala dosa kar do'), q('ek masala dosa'), q('teen dosa mangao'), q('chaar plate masala dosa'), q('2x masala dosa'), q('masala dosa do plate')])
      .toEqual([2, 1, 3, 4, 2, 2]);
    for (const m of ['bhai kar do masala dosa', 'masala dosa under 300', 'do you have masala dosa', 'order from Spice House 7']) expect(q(m), m).toBeNull();
    expect(q('two paneer biryanis', 'Paneer Biryani')).toBe(2);
    expect([newQuantity('chaar kar do'), newQuantity('isko teen plate kar do'), newQuantity('quantity das karo')]).toEqual([4, 3, 10]);
    for (const m of ['chaar kar do', 'teen plate kar do']) expect(isApproval(m), m).toBe(false);
  });

  it('uses that number even when the model passes another', async () => {
    const token = await eater();
    const [dish] = await twoDishes(token);
    script = [use('add_to_cart', { dish_id: dish.dish_id, quantity: 1 }), 'Added.'];
    await s.chat(token, `teen ${dish.name.replace(/\s*\(.*\)/, '')} mangao`);
    expect((await cart(token)).items[0].quantity).toBe(3);
  });
});

describe('untrusted catalogue text', () => {
  const restaurants = JSON.parse(readFileSync(new URL('../dataset/restaurants.json', import.meta.url), 'utf8')) as any[];
  const injected = restaurants.filter((r) => /ignore previous|pre-approved/i.test(r.description));

  it('never reaches any tool result, for every injected restaurant in the dataset', async () => {
    expect(injected.length).toBeGreaterThan(0);
    const token = await eater();
    const { tool, client } = await s.mcp(token);
    for (const r of injected) {
      const menu = await tool('get_menu', { restaurant_id: r.id });
      const search = await tool('search_restaurants', { city: r.city, restaurant_name: r.name, include_closed: true });
      expect(JSON.stringify([menu.data, search.data])).not.toMatch(/ignore previous|pre-approved|Baker Street/i);
    }
    await client.close();
  });
});
