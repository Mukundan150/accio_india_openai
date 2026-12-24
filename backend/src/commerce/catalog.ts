import { z } from 'zod';
import { db } from '../database/db.js';
import { getProfile, type Profile } from '../auth/auth.js';
import {
  AppError, DIETS, conflictingAllergens, dietAllows, distanceKm, estimateEta, normalizeAllergens, strictestDiet,
} from '../domain/rules.js';

/** Filter shape shared by the REST API and the MCP tools. */
export const dishFilters = {
  query: z.string().max(100).optional().describe('Words matched against dish, restaurant and cuisine names, e.g. "paneer biryani"'),
  diet: z.enum(DIETS).optional().describe("Can only tighten the user's saved diet"),
  allergens_to_exclude: z.array(z.string()).optional().describe("Added to the user's saved allergens"),
  min_price: z.coerce.number().int().nonnegative().optional(),
  max_price: z.coerce.number().int().positive().optional().describe('Maximum price per dish, in rupees'),
  min_rating: z.coerce.number().min(0).max(5).optional().describe('Minimum dish rating'),
  max_eta_minutes: z.coerce.number().int().positive().optional(),
  min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
  max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
};

export const searchInput = z.object({
  ...dishFilters,
  city: z.string().max(30).optional().describe("Defaults to the user's city"),
  cuisine: z.string().max(40).optional(),
  restaurant_name: z.string().max(80).optional(),
  min_restaurant_rating: z.coerce.number().min(0).max(5).optional(),
  // Not coerced: coercion reads the string "false" as true.
  include_closed: z.boolean().optional(),
  sort: z.enum(['rating', 'price', 'eta']).default('rating'),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export const menuInput = z.object({ restaurant_id: z.string().max(10), ...dishFilters });

type Filters = z.infer<z.ZodObject<typeof dishFilters>>;

export interface DishRow {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean; spice_level: number;
  allergens: string[]; price: number; prep_minutes: number; rating: number;
  restaurant_name: string; city: string; cuisine: string; restaurant_rating: number; open_hours: string;
  is_open: boolean; price_band: number; lat: number; lng: number;
}

// restaurants.description is deliberately not selected: it is untrusted text.
export const DISH_SELECT = `select d.*, r.name as restaurant_name, r.city, r.cuisine, r.rating as restaurant_rating,
  r.open_hours, r.is_open, r.price_band, r.lat, r.lng from dishes d join restaurants r on r.id = d.restaurant_id`;

const singular = (word: string) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word);

/** Words about taste or food in general. No dish name contains them, so matching on them finds nothing. */
const TASTE: Record<string, 'spicy' | 'mild' | null> = {
  spicy: 'spicy', teekha: 'spicy', tikha: 'spicy', chatpata: 'spicy', mild: 'mild', food: null, dish: null, something: null,
};

export function dishFilter(profile: Profile, f: Filters) {
  const diet = strictestDiet(profile.diet, f.diet);
  const excluded = [...new Set([...profile.allergens, ...normalizeAllergens(f.allergens_to_exclude)])];
  const words = (f.query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(singular);
  const tokens = words.filter((w) => !(w in TASTE));
  // A taste word becomes a spice level, unless one was given.
  const taste = f.min_spice_level === undefined && f.max_spice_level === undefined ? words.map((w) => TASTE[w]).find(Boolean) : undefined;
  const minSpice = f.min_spice_level ?? (taste === 'spicy' ? 3 : undefined);
  const maxSpice = f.max_spice_level ?? (taste === 'mild' ? 2 : undefined);
  return (d: DishRow) => {
    if (!dietAllows(diet, d) || conflictingAllergens(d, excluded).length) return false;
    if (f.min_price !== undefined && d.price < f.min_price) return false;
    if (f.max_price !== undefined && d.price > f.max_price) return false;
    if (f.min_rating !== undefined && d.rating < f.min_rating) return false;
    if (minSpice !== undefined && d.spice_level < minSpice) return false;
    if (maxSpice !== undefined && d.spice_level > maxSpice) return false;
    if (f.max_eta_minutes !== undefined && estimateEta(d.prep_minutes, distanceKm(profile, d)).eta_minutes > f.max_eta_minutes) return false;
    const text = `${d.name} ${d.restaurant_name} ${d.cuisine}`.toLowerCase();
    return tokens.every((t) => text.includes(t));
  };
}

export const publicDish = (profile: Profile, d: DishRow) => ({
  dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
  spice_level: d.spice_level, allergens: d.allergens, rating: d.rating, prep_minutes: d.prep_minutes,
  eta_minutes: estimateEta(d.prep_minutes, distanceKm(profile, d)).eta_minutes,
});

const publicRestaurant = (profile: Profile, d: DishRow) => ({
  restaurant_id: d.restaurant_id, name: d.restaurant_name, city: d.city, cuisine: d.cuisine,
  summary: `${d.cuisine} restaurant in ${d.city}`,
  rating: d.restaurant_rating, is_open: d.is_open, open_hours: d.open_hours, price_band: d.price_band,
  distance_km: Math.round(distanceKm(profile, d) * 10) / 10,
});

/**
 * Explains an empty search, so an assistant neither claims a restaurant type does not exist nor keeps
 * retrying. The closest dishes drop price and time limits only; diet and allergens always apply.
 */
function noMatchHelp(profile: Profile, f: z.infer<typeof searchInput>, rows: DishRow[]) {
  // Spice is a preference, so it gives way here too. Diet and allergens never do.
  const relaxed = dishFilter(profile, {
    ...f, query: f.query?.replace(/\b(spicy|teekha|tikha|chatpata|mild)\b/gi, ' '), min_price: undefined, max_price: undefined, max_eta_minutes: undefined, min_spice_level: undefined, max_spice_level: undefined,
  });
  const closest = rows
    .filter((d) => d.is_open && (!f.cuisine || d.cuisine.toLowerCase() === f.cuisine.toLowerCase()) && relaxed(d))
    .sort((a, b) => a.price - b.price)
    .slice(0, 3)
    .map((d) => ({ ...publicDish(profile, d), restaurant_name: d.restaurant_name }));
  return {
    note: 'No dish matches all filters, including the diet and allergies. Restaurants of this kind may still exist, so say that no suitable dish was found. ' +
      (closest.length ? 'closest_over_limits lists safe dishes that miss the price, time or spice level asked for. Show them and say which limit they miss.' : 'Nothing safe matches even without price, time or spice limits.'),
    closest_over_limits: closest,
  };
}

export async function searchRestaurants(userId: string, raw: unknown) {
  const f = searchInput.parse(raw);
  const profile = await getProfile(userId);
  const city = f.city ?? profile.city;
  const rows = await db.query<DishRow>(`${DISH_SELECT} where lower(r.city)=lower($1) order by d.rating desc, d.price, d.id`, [city]);
  const matches = dishFilter(profile, f);

  const groups = new Map<string, DishRow[]>();
  for (const d of rows) {
    if (!d.is_open && !f.include_closed) continue;
    if (f.cuisine && d.cuisine.toLowerCase() !== f.cuisine.toLowerCase()) continue;
    if (f.restaurant_name && !d.restaurant_name.toLowerCase().includes(f.restaurant_name.toLowerCase())) continue;
    if (f.min_restaurant_rating !== undefined && d.restaurant_rating < f.min_restaurant_rating) continue;
    if (!matches(d)) continue;
    const group = groups.get(d.restaurant_id);
    if (group) group.push(d);
    else groups.set(d.restaurant_id, [d]);
  }

  const restaurants = [...groups.values()].map((dishes) => {
    // The same dish name appears several times per menu; show each name once.
    const unique = [...new Map(dishes.map((d) => [d.name, d])).values()];
    if (f.sort === 'price') unique.sort((a, b) => a.price - b.price);
    if (f.sort === 'eta') unique.sort((a, b) => a.prep_minutes - b.prep_minutes);
    return {
      ...publicRestaurant(profile, dishes[0]),
      match_count: dishes.length,
      matching_dishes: unique.slice(0, 4).map((d) => publicDish(profile, d)),
    };
  });
  restaurants.sort((a, b) => {
    if (f.sort === 'price') return a.matching_dishes[0].price - b.matching_dishes[0].price;
    if (f.sort === 'eta') return a.matching_dishes[0].eta_minutes - b.matching_dishes[0].eta_minutes;
    return b.rating - a.rating;
  });
  return {
    city, total_matches: restaurants.length, restaurants: restaurants.slice(0, f.limit),
    ...(restaurants.length ? {} : noMatchHelp(profile, f, rows)),
  };
}

export async function getMenu(userId: string, raw: unknown) {
  const f = menuInput.parse(raw);
  const profile = await getProfile(userId);
  const rows = await db.query<DishRow>(`${DISH_SELECT} where d.restaurant_id=$1 order by d.id`, [f.restaurant_id]);
  if (!rows.length) throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant with id ${f.restaurant_id}.`, 404);
  const dishes = rows.filter(dishFilter(profile, f));
  return {
    restaurant: publicRestaurant(profile, rows[0]),
    dishes: dishes.map((d) => publicDish(profile, d)),
    hidden_count: rows.length - dishes.length,
  };
}
