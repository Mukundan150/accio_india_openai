import { describe, expect, it } from 'vitest';
import { mealPeriod } from '../backend/src/commerce/preferences.js';

// Times are written in India time, which is what the app uses.
const at = (time: string) => mealPeriod(new Date(`2026-12-24T${time}:00+05:30`));

describe('dashboard greeting', () => {
  it('takes the salutation and the meal line from the same period', () => {
    for (const [time, salutation, meal] of [
      ['06:00', 'Good morning', 'breakfast'], ['11:59', 'Good morning', 'breakfast'], ['12:00', 'Good afternoon', 'lunch'],
      ['15:00', 'Good afternoon', 'snacks'], ['18:00', 'Good evening', 'dinner'], ['23:00', 'Hello', 'late night'], ['05:59', 'Hello', 'late night'],
    ]) {
      expect(at(time)).toMatchObject({ salutation, name: meal });
    }
  });
});
