/** Preference memory and time-of-day suggestions, derived from the user's own delivered orders. */
import { db } from '../database/db.js';
import { getProfile, type Profile } from '../auth/auth.js';
import { DISH_SELECT, dishFilter, publicDish, type DishRow } from './catalog.js';
import { advanceOrders } from './orders.js';

export async function getPreferences(userId: string) {
  const profile = await getProfile(userId);
  if (!profile.preferences_enabled) return { enabled: false as const };
  await advanceOrders({ userId });
  const rows = await db.query(
    `select o.id as order_id, o.total, o.restaurant_name, i.dish_id, i.name, i.quantity, d.spice_level, r.cuisine
     from orders o join order_items i on i.order_id=o.id join dishes d on d.id=i.dish_id join restaurants r on r.id=o.restaurant_id
     where o.user_id=$1 and o.status='DELIVERED' and o.created_at > $2 order by o.created_at desc`,
    [userId, profile.preferences_reset_at],
  );
  const top = <T>(key: (r: any) => T) => {
    const counts = new Map<T, number>();
    rows.forEach((r) => counts.set(key(r), (counts.get(key(r)) ?? 0) + 1));
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([value, count]) => ({ value, count }));
  };
  const totals = [...new Map(rows.map((r) => [r.order_id, r.total as number])).values()];
  return {
    enabled: true as const,
    delivered_orders: totals.length,
    last_order: rows.length ? {
      restaurant_name: rows[0].restaurant_name as string,
      items: rows.filter((r) => r.order_id === rows[0].order_id)
        .map((r) => ({ dish_id: r.dish_id as string, name: r.name as string, quantity: r.quantity as number })),
    } : null,
    frequent_dishes: top((r) => r.name as string).map((t) => ({ ...t, dish_id: rows.find((r) => r.name === t.value)!.dish_id as string })),
    favourite_restaurants: top((r) => r.restaurant_name as string),
    preferred_cuisines: top((r) => r.cuisine as string),
    typical_spice_level: rows.length ? Math.round(rows.reduce((s, r) => s + r.spice_level, 0) / rows.length) : null,
    typical_spend: totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : null,
  };
}

export const resetPreferences = (userId: string) =>
  db.query('update profiles set preferences_reset_at=now() where user_id=$1', [userId]);

// Edit these to change meal periods. Hours are in Asia/Kolkata, end exclusive.
const PERIODS = [
  { name: 'breakfast', from: 6, to: 12, salutation: 'Good morning', words: ['dosa', 'idli', 'upma', 'paratha', 'vada'], greeting: 'How about a dosa or idli?' },
  { name: 'lunch', from: 12, to: 15, salutation: 'Good afternoon', words: ['biryani', 'thali', 'rice', 'khichdi', 'bowl'], greeting: 'Looking for a quick lunch?' },
  { name: 'snacks', from: 15, to: 18, salutation: 'Good afternoon', words: ['chaat', 'pav', 'puri', 'dabeli', 'roll'], greeting: 'Craving something spicy for an evening snack?' },
  { name: 'dinner', from: 18, to: 23, salutation: 'Good evening', words: ['paneer', 'dal', 'biryani', 'chicken', 'noodles'], greeting: 'What sounds good for dinner?' },
  { name: 'late night', from: 23, to: 6, salutation: 'Hello', words: ['brownie', 'jamun', 'rasmalai', 'custard', 'rice'], greeting: 'Up late? Here is something comforting.' },
];

export function mealPeriod(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
  return PERIODS.find((p) => (p.from < p.to ? hour >= p.from && hour < p.to : hour >= p.from || hour < p.to))!;
}

/** Real catalogue matches that pass the user's diet, allergies, budget and availability. */
export async function getSuggestions(userId: string) {
  const profile: Profile = await getProfile(userId);
  const period = mealPeriod();
  const preferences = await getPreferences(userId);
  const usualNames = preferences.enabled ? preferences.frequent_dishes.map((d) => d.value) : [];
  const rows = await db.query<DishRow>(`${DISH_SELECT} where r.city=$1 and r.is_open order by d.rating desc, d.price, d.id`, [profile.city]);
  const allowed = rows.filter(dishFilter(profile, { max_price: profile.default_budget ?? undefined }));

  const picks = new Map<string, DishRow & { reason: string }>();
  for (const name of usualNames) {
    const dish = allowed.find((d) => d.name === name);
    if (dish) picks.set(name, { ...dish, reason: 'You have ordered this before' });
  }
  for (const word of period.words) {
    const dish = allowed.find((d) => d.name.toLowerCase().includes(word) && !picks.has(d.name));
    if (dish) picks.set(dish.name, { ...dish, reason: `Popular for ${period.name}` });
  }
  return {
    period: period.name,
    salutation: period.salutation,
    greeting: period.greeting,
    dishes: [...picks.values()].slice(0, 4).map((d) => ({ ...publicDish(profile, d), restaurant_name: d.restaurant_name, reason: d.reason })),
  };
}
