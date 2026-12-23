export interface Suggestion { dish_id: string; name: string; price: number; restaurant: string }

/**
 * The dishes a reply suggests: those returned by this turn's tools whose name appears in the reply text.
 * Longer names are matched first, so "Mysore Masala Dosa" does not also count as "Masala Dosa".
 */
export function suggestedDishes(reply: string, trace: any[]): Suggestion[] {
  const found: Suggestion[] = [];
  for (const { ok, name, result } of trace) {
    if (!ok) continue;
    const add = (dish: any, restaurant: string) => found.push({ dish_id: dish.dish_id, name: dish.name, price: dish.price, restaurant });
    if (name === 'search_restaurants') {
      for (const r of result.restaurants ?? []) for (const d of r.matching_dishes ?? []) add(d, r.name);
      for (const d of result.closest_over_limits ?? []) add(d, d.restaurant_name);
    }
    if (name === 'get_menu') for (const d of result.dishes ?? []) add(d, result.restaurant.name);
  }

  let remaining = reply.toLowerCase();
  const picked: Suggestion[] = [];
  for (const dishName of [...new Set(found.map((s) => s.name))].sort((a, b) => b.length - a.length)) {
    if (!remaining.includes(dishName.toLowerCase())) continue;
    remaining = remaining.replaceAll(dishName.toLowerCase(), '\n');
    const sameName = found.filter((s) => s.name === dishName);
    const named = sameName.filter((s) => reply.toLowerCase().includes(s.restaurant.toLowerCase()));
    for (const s of named.length ? named : sameName.slice(0, 1)) {
      if (!picked.some((p) => p.name === s.name && p.restaurant === s.restaurant)) picked.push(s);
    }
  }
  const position = (s: Suggestion) => reply.toLowerCase().indexOf(s.name.toLowerCase());
  return picked.sort((a, b) => position(a) - position(b)).slice(0, 10);
}

/** The offered dishes named on one line of a reply. A restaurant named on the line settles shared dish names. */
export function dishesInLine(line: string, dishes: Suggestion[]): Suggestion[] {
  const text = line.toLowerCase();
  let remaining = text;
  const picked: Suggestion[] = [];
  for (const name of [...new Set(dishes.map((d) => d.name))].sort((a, b) => b.length - a.length)) {
    if (!remaining.includes(name.toLowerCase())) continue;
    remaining = remaining.replaceAll(name.toLowerCase(), '\n');
    const sameName = dishes.filter((d) => d.name === name);
    picked.push(sameName.find((d) => text.includes(d.restaurant.toLowerCase())) ?? sameName[0]);
  }
  return picked;
}

// Only a reply that is offering choices is clickable, not one reporting on the cart or an order.
export const offersChoices = (meta?: { trace?: any[]; preview?: unknown; order?: unknown }) =>
  !meta?.preview && !meta?.order && (meta?.trace ?? []).every((t) => t.name === 'search_restaurants' || t.name === 'get_menu');
