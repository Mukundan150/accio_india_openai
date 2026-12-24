import { describe, expect, it } from 'vitest';
import { dietAllows, estimateEta, distanceKm, isApproval, normalizeAllergens, parseConstraints } from '../backend/src/domain/rules.js';
import { constrainArgs } from '../backend/src/agent/agent.js';
import { retryDelayMs } from '../backend/src/agent/llm.js';
import { mealPeriod } from '../backend/src/commerce/preferences.js';

const dish = (veg_type: string, jain_friendly = false) => ({ veg_type, jain_friendly, allergens: [] });

describe('diet rules', () => {
  it('enforces each diet', () => {
    expect(dietAllows('veg', dish('egg'))).toBe(false);
    expect(dietAllows('veg', dish('nonveg'))).toBe(false);
    expect(dietAllows('jain', dish('veg', false))).toBe(false);
    expect(dietAllows('jain', dish('veg', true))).toBe(true);
    expect(dietAllows('eggetarian', dish('egg'))).toBe(true);
    expect(dietAllows('eggetarian', dish('nonveg'))).toBe(false);
    expect(dietAllows('nonveg', dish('nonveg'))).toBe(true);
  });
});

describe('allergens', () => {
  it('normalises synonyms and rejects unknown names', () => {
    expect(normalizeAllergens(['Groundnut', 'milk', 'nuts']).sort()).toEqual(['dairy', 'peanut', 'tree_nut']);
    expect(() => normalizeAllergens(['kryptonite'])).toThrow(/Unknown allergen/);
  });
});

describe('ETA', () => {
  it('adds preparation and travel time', () => {
    const km = distanceKm({ lat: 12.9716, lng: 77.5946 }, { lat: 13.04221, lng: 77.61355 });
    expect(km).toBeGreaterThan(7.5);
    expect(km).toBeLessThan(8.5);
    expect(estimateEta(10, 11)).toMatchObject({ travel_minutes: 30, eta_minutes: 40 });
  });
});

describe('reading constraints from chat', () => {
  it('handles the sample request', () => {
    expect(parseConstraints('order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian'))
      .toEqual({ max_total: 300, max_eta: 30, allergens: ['peanut'], diet: 'veg', spice: 'spicy' });
  });
  it('handles Hinglish and other phrasings', () => {
    expect(parseConstraints('Mujhe 300 rupees ke andar kuch spicy veg chahiye').max_total).toBe(300);
    expect(parseConstraints('Peanut nahi hona chahiye').allergens).toEqual(['peanut']);
    expect(parseConstraints('a vegetarian dinner without dairy under ₹350')).toMatchObject({ max_total: 350, allergens: ['dairy'] });
    expect(parseConstraints('jain food, gluten free')).toMatchObject({ diet: 'jain', allergens: ['gluten'] });
    expect(parseConstraints('chinese food, I am allergic to soy').allergens).toEqual(['soy']);
  });
  it('does not treat a veg dish name as a veg-only request', () => {
    expect(parseConstraints('a veg biryani and a chicken roll').diet).toBeUndefined();
  });
  it('does not mistake quantities or minutes for budgets', () => {
    expect(parseConstraints('order 10 paneer biryanis for the office').max_total).toBeUndefined();
    expect(parseConstraints('something in under 120 mins').max_total).toBeUndefined();
    expect(parseConstraints('I want prawn curry').allergens).toEqual([]);
  });
});

describe('approval detection', () => {
  it.each(['yes', 'Yes, place the order.', 'haan, order kar do', 'ok confirm 2860', 'हाँ कर दो'])('accepts %s', (t) => {
    expect(isApproval(t)).toBe(true);
  });
  it.each(['no', 'yes but remove the dosa', 'what is the total?', "don't place it", 'place a dosa', 'add one more', 'thanks'])('rejects %s', (t) => {
    expect(isApproval(t)).toBe(false);
  });
});

describe('agent argument guard', () => {
  it('keeps the user cap even if the model raises it', () => {
    const c = { max_total: 300, allergens: ['peanut' as const] };
    expect(constrainArgs('add_to_cart', { dish_id: 'D0001', max_total: 9000 }, c))
      .toMatchObject({ max_total: 300, allergens_to_exclude: ['peanut'] });
  });
});

describe('rate limit backoff', () => {
  it('waits as long as the provider asks, capped at a minute', () => {
    expect(retryDelayMs('{"retryDelay": "23s"}', 0)).toBe(24000);
    expect(retryDelayMs('Please retry in 300s.', 0)).toBe(60000);
    const jittered = retryDelayMs('busy', 1); // 6 s plus up to half again
    expect(jittered).toBeGreaterThanOrEqual(6000);
    expect(jittered).toBeLessThanOrEqual(9000);
  });
});

describe('meal periods', () => {
  it('uses India time', () => {
    expect(mealPeriod(new Date('2026-12-23T03:00:00Z')).name).toBe('breakfast'); // 08:30 IST
    expect(mealPeriod(new Date('2026-12-23T19:00:00Z')).name).toBe('late night'); // 00:30 IST
  });
});
