import { describe, expect, it } from 'vitest';
import { offersChoices, recommendations } from '../frontend/src/suggestions.js';

const dish = (dish_id: string, name: string, price = 100) => ({ dish_id, name, price });
const trace = [{
  ok: true, name: 'search_restaurants',
  result: { restaurants: [
    { name: 'Sweet Corner', matching_dishes: [dish('D1', 'Mysore Masala Dosa'), dish('D2', 'Masala Dosa', 272), dish('D5', 'Masala Dosa', 409)] },
    { name: 'Tadka Cafe', matching_dishes: [dish('D3', 'Kadai Paneer'), dish('D4', 'Masala Dosa', 272)] },
  ] },
}];
const ids = (reply: string) => recommendations(reply, trace).dishes.map((d) => d.dish_id);

describe('recommendation cards', () => {
  it('offers only the dishes the reply names, in reply order', () => {
    expect(ids('Try Kadai Paneer at Tadka Cafe or Mysore Masala Dosa at Sweet Corner.')).toEqual(['D3', 'D1']);
  });
  it('tells identically named dishes apart by restaurant and price', () => {
    expect(ids('Masala Dosa from Tadka Cafe ₹272')).toEqual(['D4']);
    expect(ids('Masala Dosa from Sweet Corner ₹409')).toEqual(['D5']);
    expect(ids('- Masala Dosa, Sweet Corner, ₹272\n- Masala Dosa, Sweet Corner, ₹409')).toEqual(['D2', 'D5']);
  });
  it('replaces list lines with cards and keeps the sentences', () => {
    expect(recommendations('Here you go:\n1. **Kadai Paneer** ₹100\n\nWhich one?', trace).text).toBe('Here you go:\n\nWhich one?');
  });
  it('shows cards only while offering choices', () => {
    expect(offersChoices({ trace })).toBe(true);
    expect(offersChoices({ trace: [{ name: 'add_to_cart' }] })).toBe(false);
  });
  it('offers nothing for failed tool calls or unrelated replies', () => {
    expect(ids('Where should I deliver?')).toEqual([]);
    expect(recommendations('Kadai Paneer', [{ ok: false, name: 'search_restaurants', result: {} }]).dishes).toEqual([]);
  });
});
