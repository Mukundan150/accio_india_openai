import { describe, expect, it } from 'vitest';
import { suggestedDishes } from '../frontend/src/suggestions.js';

const dish = (dish_id: string, name: string) => ({ dish_id, name, price: 100 });
const trace = [{
  ok: true, name: 'search_restaurants',
  result: { restaurants: [
    { name: 'Sweet Corner', matching_dishes: [dish('D1', 'Mysore Masala Dosa'), dish('D2', 'Masala Dosa')] },
    { name: 'Tadka Cafe', matching_dishes: [dish('D3', 'Kadai Paneer'), dish('D4', 'Masala Dosa')] },
  ] },
}];
const ids = (reply: string) => suggestedDishes(reply, trace).map((s) => s.dish_id);

describe('clickable suggestions', () => {
  it('offers only the dishes the reply names, in reply order', () => {
    expect(ids('Try **Kadai Paneer** at Tadka Cafe or **Mysore Masala Dosa** at Sweet Corner.')).toEqual(['D3', 'D1']);
  });
  it('picks the restaurant the reply names for a shared dish name', () => {
    expect(ids('Masala Dosa from Tadka Cafe is good.')).toEqual(['D4']);
  });
  it('offers nothing for failed tool calls or unrelated replies', () => {
    expect(ids('Where should I deliver?')).toEqual([]);
    expect(suggestedDishes('Kadai Paneer', [{ ok: false, name: 'search_restaurants', result: {} }])).toEqual([]);
  });
});
