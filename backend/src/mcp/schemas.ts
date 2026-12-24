/**
 * What each tool returns, as typed output schemas. Objects stay open (loose), so adding a field later
 * does not break a client that validates against these.
 */
import { z } from 'zod';
import { ALLERGENS, DIETS } from '../domain/rules.js';

const shape = z.looseObject;
const text = z.string();
const num = z.number();
const rupees = z.number().int();
const allergens = z.array(z.enum(ALLERGENS));

const dish = shape({
  dish_id: text, name: text, price: rupees, veg_type: z.enum(['veg', 'egg', 'nonveg']), jain_friendly: z.boolean(),
  spice_level: num, allergens, rating: num, prep_minutes: num, eta_minutes: num,
});
const restaurant = shape({
  restaurant_id: text, name: text, city: text, cuisine: text, summary: text, rating: num, is_open: z.boolean(),
  open_hours: text, price_band: num, distance_km: num,
});
const money = { subtotal: rupees, delivery_fee: rupees, taxes: rupees, total: rupees, currency: z.literal('INR') };
const eta = shape({ eta_minutes: num, distance_km: num }).nullable();
const cartRestaurant = shape({ restaurant_id: text, name: text, city: text, is_open: z.boolean() });
const cartItem = shape({
  dish_id: text, name: text, unit_price: rupees, quantity: rupees, line_total: rupees,
  veg_type: z.enum(['veg', 'egg', 'nonveg']), jain_friendly: z.boolean(), spice_level: num, allergens, prep_minutes: num,
});
const orderItem = shape({ dish_id: text, name: text, unit_price: rupees, quantity: rupees });
const status = z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']);

export const searchOutput = {
  city: text, total_matches: num,
  restaurants: z.array(restaurant.extend({ match_count: num, matching_dishes: z.array(dish) })),
  note: text.optional(), closest_over_limits: z.array(dish.extend({ restaurant_name: text })).optional(),
};

export const menuOutput = { restaurant, dishes: z.array(dish), hidden_count: num };

export const cartOutput = {
  version: num, restaurant: cartRestaurant.nullable(), items: z.array(cartItem), ...money, eta,
  constraints: shape({
    max_total: rupees.nullable(), max_eta_minutes: num.nullable(), diet: z.enum(DIETS), allergens,
    unverifiable_allergens: z.array(text),
  }),
  warning: text.nullable(),
};

export const previewOutput = {
  confirmation_id: text, cart_version: num, expires_at: text, restaurant: cartRestaurant, items: z.array(cartItem),
  ...money, eta: shape({ eta_minutes: num, distance_km: num }), address: text,
  requires_high_value_ack: z.boolean(), requires_over_budget_ack: z.boolean(), saved_budget: rupees.nullable(),
  dietary_check: shape({ diet: z.enum(DIETS), passed: z.boolean() }),
  allergen_check: shape({ excluded: allergens, passed: z.boolean() }),
};

export const orderOutput = {
  order_id: text, restaurant_name: text, status, total: rupees, address: text, distance_km: num, eta_minutes: num,
  estimated_delivery_at: text, created_at: text, cancellable: z.boolean(), cancel_reason: text.nullable(),
  items: z.array(orderItem), history: z.array(shape({ status, at: text })),
};
