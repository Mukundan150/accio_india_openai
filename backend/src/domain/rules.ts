/** Pure business rules: diet, allergens, ETA, and reading constraints out of chat text. */
import { config } from '../config.js';

export class AppError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

// One word may map to several allergens: "nuts" excludes both kinds to stay safe.
const SYNONYMS: Record<string, Allergen[]> = {
  peanut: ['peanut'], peanuts: ['peanut'], groundnut: ['peanut'], groundnuts: ['peanut'], moongphali: ['peanut'], mungfali: ['peanut'],
  tree_nut: ['tree_nut'], 'tree nut': ['tree_nut'], 'tree nuts': ['tree_nut'], cashew: ['tree_nut'], cashews: ['tree_nut'], kaju: ['tree_nut'], almond: ['tree_nut'], almonds: ['tree_nut'], badam: ['tree_nut'], walnut: ['tree_nut'], pistachio: ['tree_nut'],
  nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'],
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], doodh: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'],
  soy: ['soy'], soya: ['soy'],
  egg: ['egg'], eggs: ['egg'], anda: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], prawns: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], jhinga: ['shellfish'],
};

export const isKnownAllergen = (name: string) => name.trim().toLowerCase() in SYNONYMS;

/** Unknown names are rejected rather than ignored: dropping an allergy silently is unsafe. */
export function normalizeAllergens(input: readonly string[] = []): Allergen[] {
  const out = new Set<Allergen>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase();
    if (!key) continue;
    const match = SYNONYMS[key];
    if (!match) {
      throw new AppError('VALIDATION_ERROR',
        `Unknown allergen "${raw}": the menu data does not record it, so no dish can be checked for it. Recorded allergens: ${ALLERGENS.join(', ')}.`);
    }
    match.forEach((a) => out.add(a));
  }
  return [...out];
}

export interface DietDish {
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
}

export function dietAllows(diet: Diet, dish: DietDish): boolean {
  if (diet === 'veg') return dish.veg_type === 'veg';
  if (diet === 'jain') return dish.veg_type === 'veg' && dish.jain_friendly;
  if (diet === 'eggetarian') return dish.veg_type !== 'nonveg';
  return true;
}

export const conflictingAllergens = (dish: DietDish, excluded: readonly string[]) =>
  dish.allergens.filter((a) => excluded.includes(a));

/** Stricter of two diets. veg/eggetarian/nonveg nest inside each other; jain is strictest. */
export function strictestDiet(a: Diet, b?: Diet): Diet {
  const rank: Record<Diet, number> = { jain: 3, veg: 2, eggetarian: 1, nonveg: 0 };
  return b && rank[b] > rank[a] ? b : a;
}

export function assertDishAllowed(dish: DietDish & { name: string }, diet: Diet, excluded: readonly string[]) {
  const hits = conflictingAllergens(dish, excluded);
  if (hits.length) throw new AppError('ALLERGEN_CONFLICT', `${dish.name} contains ${hits.join(', ')}, which you exclude.`, 409);
  if (!dietAllows(diet, dish)) throw new AppError('DIET_CONFLICT', `${dish.name} is not allowed on a ${diet} diet.`, 409);
}

/** Haversine great-circle distance in kilometres. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** ETA = preparation + travel. Dishes in one order cook in parallel, so pass the slowest prep time. */
export function estimateEta(prepMinutes: number, km: number) {
  const travel = Math.ceil((km / config.speedKmph) * 60);
  return { distance_km: Math.round(km * 10) / 10, prep_minutes: prepMinutes, travel_minutes: travel, eta_minutes: prepMinutes + travel };
}

export interface ChatConstraints {
  max_total?: number;
  max_eta?: number;
  allergens: Allergen[];
  diet?: Diet;
  /** A preference, not a hard limit: it steers searches. */
  spice?: 'mild' | 'spicy';
}

/**
 * Reads hard constraints from what the user typed (English, Hindi, Hinglish), so that they are
 * enforced by code even if the model forgets to pass them to a tool. It only ever tightens.
 */
export function parseConstraints(text: string): ChatConstraints {
  const t = ` ${text.toLowerCase().replace(/(\d),(\d)/g, '$1$2')} `;
  const out: ChatConstraints = { allergens: [] };

  const money =
    t.match(/(?:under|below|within|less than|max(?:imum)?|budget(?: of| is)?|upto|up to|not more than)\s*(?:₹|rs\.?|inr)\s*(\d{2,6})/) ??
    t.match(/(?:under|below|less than|budget(?: of| is)?|upto|up to|not more than)\s*(\d{2,6})(?!\d|\s*(?:min|km))/) ??
    t.match(/(?:₹|rs\.?\s?|inr\s?)?(\d{2,6})\s*(?:rupees|rs|rupaye|रुपये)?\s*(?:ke andar|ke under|se kam|tak|के अंदर|से कम)/);
  const ceiling = money ?? t.match(/(\d{2,6})\s*(?:rupees|rs)?\s*se (?:zyada|jyada) (?:nahi|nahin|mat)/);
  if (ceiling) out.max_total = Number(ceiling[1]);

  const time = t.match(/(\d{1,3})\s*(?:min(?:ute)?s?|मिनट)/);
  if (time) out.max_eta = Number(time[1]);
  else if (/half an hour|aadh[ae] ghant/.test(t)) out.max_eta = 30;

  if (/\b(?:(?:less|not|no)(?: too| so| very)? spicy|mild|kam (?:teekha|tikha|spicy|mirch)|(?:teekha|tikha|spicy) (?:nahi|nahin|kam))\b|कम तीखा/.test(t)) out.spice = 'mild';
  else if (/\b(?:spicy|teekha|tikha|chatpata)\b|तीखा/.test(t)) out.spice = 'spicy';

  const words = Object.keys(SYNONYMS).sort((a, b) => b.length - a.length).join('|');
  const patterns = [
    new RegExp(`(?:no|without|avoid|allergic to|allergy to|exclude|bina)\\s+(?:any\\s+)?((?:(?:${words})(?:\\s*(?:,|and|or|aur)\\s*)?)+)\\b`, 'g'),
    new RegExp(`\\b((?:${words}))[\\s-]*(?:free|allergy|se allergy|nahi|nahin|mat dalo|नहीं)\\b`, 'g'),
  ];
  for (const pattern of patterns) {
    for (const match of t.matchAll(pattern)) {
      for (const word of match[1].match(new RegExp(`\\b(?:${words})\\b`, 'g')) ?? []) {
        SYNONYMS[word].forEach((a) => out.allergens.includes(a) || out.allergens.push(a));
      }
    }
  }

  // "Swap the rice for a vegetarian option" is about one dish, not about the person.
  const about = t.replace(/\bwith (?:a |an |some )?(?:veg|vegetarian) (?:option|dish|one|alternative|item)\b/g, ' ');
  if (/\bjain\b/.test(about)) out.diet = 'jain';
  else if (/\beggetarian\b/.test(about)) out.diet = 'eggetarian';
  // A bare "veg" is not enough: "veg biryani and a chicken roll" must not restrict the whole order.
  // "non veg" and "non-vegetarian" must never read as vegetarian.
  else if (/(?<!non[\s-]?)\b(vegetarian|shakahari|pure veg|veg only|only veg|veg chahiye|(?:i am|i'm|im) veg)\b/.test(about)) out.diet = 'veg';
  return out;
}

/**
 * Is this message a plain "yes, place it"? Deliberately strict: every word must be an
 * acknowledgement word, so "yes but remove the dosa" is NOT approval.
 */
export function isApproval(text: string): boolean {
  const t = text.toLowerCase().replace(/[₹,.!]/g, ' ').replace(/\s+/g, ' ').trim();
  const words = new Set(
    ('yes yeah yep ok okay sure confirm confirmed place order the it my this please go ahead proceed do i high value above budget ' +
      'haan han ha ji haanji theek thik hai kar karo kardo do dijiye kijiye de abhi हाँ हां जी ठीक है कर दो ऑर्डर करो').split(' '),
  );
  const starters = /\b(yes|yeah|yep|ok|okay|sure|confirm|confirmed|place|proceed|go ahead|haan|han|ha|haanji|theek|thik|kardo|kar do)\b|हाँ|हां|ठीक|कर दो/;
  // "do kar do" and "2 kar do" ask for two of something. They are not a yes.
  if (/(?:^| )(?:ek|do|teen|char|chaar|paanch|panch|chhe|che|saat|aath|nau|das|\d+)(?: plates?)? (?:kar ?do|kardo|karo|kar dijiye|kar dena)\b/.test(t)) return false;
  return t.length > 0 && starters.test(t) && t.split(' ').every((w) => words.has(w) || /^\d+$/.test(w));
}
