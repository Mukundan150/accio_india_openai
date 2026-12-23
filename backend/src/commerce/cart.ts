import { z } from 'zod';
import { db, type Query } from '../database/db.js';
import { getProfile, type Profile } from '../auth/auth.js';
import { DISH_SELECT, type DishRow } from './catalog.js';
import {
  AppError, DIETS, assertDishAllowed, distanceKm, estimateEta, normalizeAllergens, strictestDiet, type Diet,
} from '../domain/rules.js';

export const constraintFields = {
  max_total: z.number().int().positive().optional().describe('Spending cap in rupees that the user stated for this order'),
  max_eta_minutes: z.number().int().positive().optional().describe('Delivery time limit the user stated'),
  allergens_to_exclude: z.array(z.string()).optional().describe('Extra allergens the user mentioned'),
  diet: z.enum(DIETS).optional().describe('Stricter diet the user asked for in this order'),
};
export const constraintInput = z.object(constraintFields);

const quantity = z.number().int().min(1).max(50);
export const addInput = z.object({
  dish_id: z.string().max(10),
  quantity: quantity.default(1),
  mode: z.enum(['add', 'set']).default('add').describe('"add" increases the quantity, "set" replaces it'),
  replace_cart: z.boolean().default(false).describe('Set only after the user agrees to drop items from another restaurant'),
  ...constraintFields,
});
export const updateInput = z.object({ dish_id: z.string().max(10), quantity: z.number().int().min(0).max(50) });

export interface CartRow {
  user_id: string; restaurant_id: string | null; version: number; max_total: number | null; max_eta: number | null;
  extra_allergens: string[]; extra_diet: Diet | null;
}

/** Locks the user's cart row, so concurrent changes and order placement run one at a time. */
export async function lockCart(q: Query, userId: string): Promise<CartRow> {
  await q('insert into carts (user_id) values ($1) on conflict do nothing', [userId]);
  return (await q<CartRow>('select * from carts where user_id=$1 for update', [userId]))[0];
}

export async function loadItems(q: Query, userId: string) {
  return q<DishRow & { quantity: number }>(
    `select x.*, c.quantity from cart_items c join (${DISH_SELECT}) x on x.id = c.dish_id where c.user_id=$1 order by c.added_at, x.id`,
    [userId],
  );
}

export const restrictions = (profile: Profile, cart: CartRow) => ({
  diet: strictestDiet(profile.diet, cart.extra_diet ?? undefined),
  allergens: [...new Set([...profile.allergens, ...cart.extra_allergens])],
});

/** Prices and totals are always computed here from the database, never accepted from a caller. */
export function summarize(profile: Profile, cart: CartRow, rows: Awaited<ReturnType<typeof loadItems>>) {
  const items = rows.map((d) => ({
    dish_id: d.id, name: d.name, unit_price: d.price, quantity: d.quantity, line_total: d.price * d.quantity,
    veg_type: d.veg_type, jain_friendly: d.jain_friendly, spice_level: d.spice_level, allergens: d.allergens,
    prep_minutes: d.prep_minutes,
  }));
  const total = items.reduce((sum, i) => sum + i.line_total, 0);
  const first = rows[0];
  return {
    version: cart.version,
    restaurant: first ? { restaurant_id: first.restaurant_id, name: first.restaurant_name, city: first.city, is_open: first.is_open } : null,
    items,
    total,
    eta: first ? estimateEta(Math.max(...rows.map((d) => d.prep_minutes)), distanceKm(profile, first)) : null,
    constraints: { max_total: cart.max_total, max_eta_minutes: cart.max_eta, ...restrictions(profile, cart) },
  };
}

/** Throws if anything in the cart breaks a rule. Run at add, update, preview and placement. */
export function assertCartValid(profile: Profile, cart: CartRow, rows: Awaited<ReturnType<typeof loadItems>>) {
  const summary = summarize(profile, cart, rows);
  const { diet, allergens } = restrictions(profile, cart);
  for (const dish of rows) {
    if (!dish.is_open) throw new AppError('RESTAURANT_CLOSED', `${dish.restaurant_name} is closed and cannot take orders.`, 409);
    if (dish.city !== profile.city) throw new AppError('WRONG_CITY', `${dish.restaurant_name} is in ${dish.city}; your address is in ${profile.city}.`, 409);
    assertDishAllowed(dish, diet, allergens);
  }
  if (cart.max_total && summary.total > cart.max_total) {
    throw new AppError('BUDGET_EXCEEDED', `Total ₹${summary.total} is over your ₹${cart.max_total} limit for this order.`, 409);
  }
  if (cart.max_eta && summary.eta && summary.eta.eta_minutes > cart.max_eta) {
    throw new AppError('ETA_EXCEEDED', `Estimated ${summary.eta.eta_minutes} min is over your ${cart.max_eta} min limit.`, 409);
  }
  return summary;
}

/** Stores stated constraints on the cart. Allergens only accumulate until the cart is emptied. */
export function applyConstraints(cart: CartRow, c: z.infer<typeof constraintInput>): boolean {
  const before = JSON.stringify(cart);
  if (c.max_total) cart.max_total = c.max_total;
  if (c.max_eta_minutes) cart.max_eta = c.max_eta_minutes;
  if (c.diet) cart.extra_diet = strictestDiet(c.diet, cart.extra_diet ?? undefined);
  cart.extra_allergens = [...new Set([...cart.extra_allergens, ...normalizeAllergens(c.allergens_to_exclude)])];
  return JSON.stringify(cart) !== before;
}

/** Every change bumps the version, which invalidates earlier order confirmations. */
export async function saveCart(q: Query, cart: CartRow) {
  cart.version += 1;
  await q(
    'update carts set restaurant_id=$2, version=$3, max_total=$4, max_eta=$5, extra_allergens=$6, extra_diet=$7 where user_id=$1',
    [cart.user_id, cart.restaurant_id, cart.version, cart.max_total, cart.max_eta, cart.extra_allergens, cart.extra_diet],
  );
}

export async function emptyCart(q: Query, cart: CartRow) {
  await q('delete from cart_items where user_id=$1', [cart.user_id]);
  Object.assign(cart, { restaurant_id: null, max_total: null, max_eta: null, extra_allergens: [], extra_diet: null });
  await saveCart(q, cart);
}

export async function viewCart(userId: string) {
  return db.tx(async (q) => {
    const cart = await lockCart(q, userId);
    const profile = await getProfile(userId, q);
    const rows = await loadItems(q, userId);
    let warning: string | null = null;
    try {
      assertCartValid(profile, cart, rows);
    } catch (error) {
      warning = (error as Error).message;
    }
    return { ...summarize(profile, cart, rows), warning };
  });
}

export async function addToCart(userId: string, raw: unknown) {
  const input = addInput.parse(raw);
  return db.tx(async (q) => {
    const cart = await lockCart(q, userId);
    const profile = await getProfile(userId, q);
    const [dish] = await q<DishRow>(`${DISH_SELECT} where d.id=$1`, [input.dish_id]);
    if (!dish) throw new AppError('DISH_NOT_FOUND', `No dish with id ${input.dish_id}.`, 404);

    if (cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id) {
      if (!input.replace_cart) {
        throw new AppError('CART_RESTAURANT_CONFLICT',
          'Your cart has items from another restaurant. Ask the user before replacing it (replace_cart=true).', 409);
      }
      await emptyCart(q, cart);
    }
    applyConstraints(cart, input);
    cart.restaurant_id = dish.restaurant_id;

    const [existing] = await q('select quantity from cart_items where user_id=$1 and dish_id=$2', [userId, dish.id]);
    const next = input.mode === 'set' ? input.quantity : (existing?.quantity ?? 0) + input.quantity;
    if (next > 50) throw new AppError('VALIDATION_ERROR', 'At most 50 of one dish per order.');
    await saveCart(q, cart);
    await q(
      `insert into cart_items (user_id, dish_id, quantity) values ($1,$2,$3)
       on conflict (user_id, dish_id) do update set quantity=excluded.quantity`,
      [userId, dish.id, next],
    );
    // A violation here throws and rolls the whole transaction back.
    return { ...assertCartValid(profile, cart, await loadItems(q, userId)), warning: null };
  });
}

/** quantity 0 removes the dish. Reducing is always allowed; increasing is re-validated. */
export async function updateCartItem(userId: string, raw: unknown) {
  const { dish_id, quantity: next } = updateInput.parse(raw);
  return db.tx(async (q) => {
    const cart = await lockCart(q, userId);
    const profile = await getProfile(userId, q);
    const [existing] = await q('select quantity from cart_items where user_id=$1 and dish_id=$2', [userId, dish_id]);
    if (!existing) throw new AppError('DISH_NOT_FOUND', `${dish_id} is not in your cart.`, 404);
    if (next === 0) await q('delete from cart_items where user_id=$1 and dish_id=$2', [userId, dish_id]);
    else await q('update cart_items set quantity=$3 where user_id=$1 and dish_id=$2', [userId, dish_id, next]);

    const rows = await loadItems(q, userId);
    if (!rows.length) await emptyCart(q, cart);
    else await saveCart(q, cart);
    if (next > existing.quantity) assertCartValid(profile, cart, rows);
    return { ...summarize(profile, cart, rows), warning: null };
  });
}

export async function clearCart(userId: string) {
  await db.tx(async (q) => emptyCart(q, await lockCart(q, userId)));
  return viewCart(userId);
}
