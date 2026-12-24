export interface Suggestion {
  dish_id: string; name: string; price: number; restaurant_name: string; veg_type: string; jain_friendly: boolean;
  spice_level: number; allergens: string[]; rating: number; eta_minutes: number;
}

/** Every dish returned by the tools, one entry per dish_id. A later result replaces an earlier one. */
function catalogue(trace: any[]): Suggestion[] {
  const byId = new Map<string, Suggestion>();
  const add = (dish: any, restaurant_name: string) => byId.set(dish.dish_id, { ...dish, restaurant_name });
  for (const { ok, name, result } of trace) {
    if (!ok) continue;
    if (name === 'search_restaurants') {
      for (const r of result.restaurants ?? []) for (const d of r.matching_dishes ?? []) add(d, r.name);
      for (const d of result.closest_over_limits ?? []) add(d, d.restaurant_name);
    }
    if (name === 'get_menu') for (const d of result.dishes ?? []) add(d, result.restaurant.name);
  }
  return [...byId.values()];
}

const has = (text: string, part: string) => text.toLowerCase().includes(part.toLowerCase());
const hasPrice = (text: string, price: number) => new RegExp(`₹\\s?${price}(?!\\d)`).test(text.replace(/(\d),(\d)/g, '$1$2'));

/**
 * The dishes named on one line. Menus repeat names at different prices, so the line's restaurant and
 * ₹ price decide which dish_id is meant. Longer names are taken first.
 */
function onLine(line: string, reply: string, dishes: Suggestion[]): Suggestion[] {
  let remaining = line.toLowerCase();
  const picked: Suggestion[] = [];
  for (const name of [...new Set(dishes.map((d) => d.name))].sort((a, b) => b.length - a.length)) {
    if (!remaining.includes(name.toLowerCase())) continue;
    remaining = remaining.replaceAll(name.toLowerCase(), '\n');
    let options = dishes.filter((d) => d.name === name);
    const narrow = (test: (d: Suggestion) => boolean) => { const left = options.filter(test); if (left.length) options = left; };
    narrow((d) => has(line, d.restaurant_name));
    narrow((d) => has(reply, d.restaurant_name));
    narrow((d) => hasPrice(line, d.price));
    picked.push(options[0]);
  }
  return picked.sort((a, b) => line.toLowerCase().indexOf(a.name.toLowerCase()) - line.toLowerCase().indexOf(b.name.toLowerCase()));
}

/**
 * Splits a reply into the cards it offers and the text left over. List lines that a card now shows
 * are dropped from the text; sentences are kept.
 */
export function recommendations(reply: string, trace: any[]): { text: string; dishes: Suggestion[] } {
  const known = catalogue(trace);
  const dishes = new Map<string, Suggestion>();
  const kept = reply.split('\n').filter((line) => {
    const found = onLine(line, reply, known);
    found.forEach((d) => dishes.set(d.dish_id, d));
    return !(found.length && /^\s*(?:[-*•]|\d+[.)])\s/.test(line));
  });
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dishes: [...dishes.values()].slice(0, 8) };
}

// Only a reply that is offering choices gets cards, not one reporting on the cart or an order.
export const offersChoices = (meta?: { trace?: any[]; preview?: unknown; order?: unknown }) =>
  !meta?.preview && !meta?.order && (meta?.trace ?? []).every((t) => t.name === 'search_restaurants' || t.name === 'get_menu');
