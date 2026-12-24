/**
 * Requests that code can read reliably, so their outcome does not depend on the model,
 * and checks on what the model says before the user relies on it. English, Hindi and Hinglish.
 */
import { isKnownAllergen } from '../domain/rules.js';

/** "Where is my order?" The model has no way to list orders, so code answers this. */
export const asksTracking = (message: string) =>
  !/\b(cancel|radd)\b|रद्द/i.test(message) &&
  /\b(where(?:'s| is| are)? (?:my |the )?(?:order|food)|track(?:ing)?(?: (?:my|the|this))?(?: (?:order|food))\b|order status|status of (?:my|the) order|(?:mera|meri) (?:order|khana) (?:kahan|kidhar|status)|(?:order|khana) (?:kahan|kidhar|kab))|ऑर्डर कहा|खाना कहा/i.test(message);

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10,
};
const NUMBER = String.raw`(${Object.keys(NUMBERS).join('|')}|\d{1,2})`;
const toNumber = (word: string) => NUMBERS[word] ?? Number(word);
const BARE_ENGLISH = new RegExp(String.raw`^(?:please )?(?:make|change) (?:it|that) (?:to )?${NUMBER}(?: please)?$`);
const BARE_HINDI = new RegExp(String.raw`^(?:isko |usko |ise )?(?:quantity )?${NUMBER}(?: plates?)? (?:kar ?do|kardo|kar dijiye|karo|kar dena)$`);

/**
 * The quantity written next to a dish name: "do masala dosa", "chaar plate idli", "2x paneer biryani",
 * "masala dosa do plate". Null when the message gives none for this dish.
 */
export function statedQuantity(message: string, dishName: string): number | null {
  const t = message.toLowerCase().replace(/[.!,?]/g, ' ').replace(/\s+/g, ' ');
  const name = dishName.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9 ]/g, ' ').trim().replace(/\s+/g, ' ');
  const names = `(?:${name}|${name.split(' ').at(-1)})(?:s|es)?\\b`;
  // In "bhai kar do masala dosa" the "do" belongs to "kar do", not to the dish.
  const before = t.match(new RegExp(String.raw`(?<!\b(?:kar|de|daal|dal|bhej|laga|mangwa) )\b${NUMBER}\s*(?:x\s*|plates? (?:of )?)?${names}`));
  const after = t.match(new RegExp(String.raw`\b${name} ${NUMBER} plates?\b`));
  const n = toNumber((before ?? after)?.[1] ?? '0');
  return n >= 1 && n <= 50 ? n : null;
}

/** The new quantity in a bare "make it two" / "do kar do", or null when the message says anything more. */
export function newQuantity(message: string): number | null {
  const t = message.toLowerCase().replace(/[.!,]/g, ' ').replace(/\s+/g, ' ').trim();
  const match = t.match(BARE_ENGLISH) ?? t.match(BARE_HINDI);
  const n = match ? toNumber(match[1]) : 0;
  return n >= 1 && n <= 50 ? n : null;
}

const ASKS_TO_ORDER = /\b(add|get me|buy|book|mangao|mangwa\w*|manga (?:do|lo)|kar ?do|kardo|kar dijiye|daal\w*|dal ?do|de ?do|bhej\w*|laga ?do|lagao|place|checkout|i'?ll (?:have|take)|make (?:it|that)|replace|remove|swap|switch|change|hata\w*|nikal\w*|badal\w*)\b|(?<!\b(?:my|the|last|usual|previous|mera|meri|did i|i) )\border\b|ऑर्डर कर|मंगा|जोड़|हटा|निकाल|बदल/;
const ASKS_TO_LOOK = /\b(show|find|suggest\w*|recommend\w*|options?|list|browse|search|what|which|do you have|is there|are there|dikha\w*|batao|bata ?do|sujha\w*|chahiye|another|something (?:else|from|less|more)|kuch (?:aur|kam|naya))\b|दिखा|बता|सुझा|चाहिए/;
/** "do masala dosa chahiye" asks for two, so it is an order. "300 ke andar" and "20 minute" are limits. */
const COUNTED = /\b(?:ek|do|teen|char|chaar|paanch|\d{1,2}) (?!(?:ke|se|tak|min|minute|minutes|rupee|rupees|rs)\b)[a-z]{3,}/;

/** Looking or asking for suggestions, with nothing that asks for the cart to change. */
export function isBrowsing(message: string): boolean {
  const t = message.toLowerCase();
  if (!ASKS_TO_LOOK.test(t) || ASKS_TO_ORDER.test(t)) return false;
  return !(/chahiye|चाहिए/.test(t) && COUNTED.test(t));
}

/** Wording that means "take this out and put something else in its place". */
export const asksSwap = (message: string) =>
  /\b(replace|swap|instead|badal\w*|jagah)\b|\b(?:hata|nikal)\w*\b.*\b(?:add|daal\w*|dal do|laga\w*)\b|\bremove\b.+\band add\b|बदल/i.test(message);

const CLAIM = /\b(?:order(?:'s| is| has been| was)?(?: now| successfully)? (?:placed|confirmed|booked)|(?:placed|booked|confirmed) (?:your|the) order|order (?:ho gaya|kar diya|place ho gaya))\b|ऑर्डर (?:हो गया|कर दिया)/i;
const DENIAL = /\b(?:not|never|nothing|yet to|nahi|nahin|once|after|until|when|before|if)\b[^.!?\n]{0,30}\b(?:placed|booked|confirmed|order)|n't [^.!?\n]{0,20}(?:placed|booked|confirmed)|नहीं/i;

/** Does the reply say an order went through, or quote an order number that does not exist? */
export function claimsUnknownOrder(reply: string, knownOrderIds: string[]): boolean {
  const ids = reply.match(/\bORD-[0-9A-Z]{4,}\b/gi) ?? [];
  // Quoting only real orders means the reply is talking about those.
  if (ids.length) return ids.some((id) => !knownOrderIds.includes(id.toUpperCase()));
  return CLAIM.test(reply) && !DENIAL.test(reply);
}

const NOT_A_FOOD = new Set([
  'a', 'an', 'the', 'my', 'any', 'no', 'food', 'severe', 'bad', 'nut', 'this', 'that', 'some', 'have', 'got', 'and', 'or',
  'mujhe', 'mera', 'meri', 'hai', 'koi', 'anything', 'nothing', 'dust', 'pollen', 'penicillin', 'cats', 'dogs',
]);

/**
 * Foods the user calls an allergy that the dataset does not record, such as mushroom. No dish can be
 * checked for these, so the app says so itself instead of leaving it to the model.
 */
export function uncheckableAllergies(message: string): string[] {
  // "I am not allergic to mushroom" and "no mushroom allergy" declare nothing.
  const t = message.toLowerCase()
    .replace(/\b(?:not|never) allergic (?:to|of) [a-z]+/g, ' ')
    .replace(/\b(?:no |don't have (?:a |an )?|do not have (?:a |an )?)[a-z]+ allergy\b/g, ' ');
  const named = [
    ...t.matchAll(/\ballerg(?:ic|y) (?:to|of) ([a-z]+(?:(?:\s*,\s*| and | or )[a-z]+)*)/g),
    ...t.matchAll(/\b([a-z]+) (?:se )?allergy\b(?! (?:to|of))/g),
    ...t.matchAll(/\ballergy (?:hai )?([a-z]+) se\b/g),
  ].flatMap((m) => m[1].split(/\s*,\s*| and | or /));
  return [...new Set(named)].filter((word) => word.length > 2 && !NOT_A_FOOD.has(word) && !isKnownAllergen(word));
}
