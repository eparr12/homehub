import { describe, expect, it } from 'vitest';
import { createBirthdayRules } from './birthdays.ts';

describe('createBirthdayRules', () => {
  // Only the rules themselves show it: the engine leaves two rules with one
  // key in the order they came, so its answer would be the same.
  it('gives each of two birthdays on one day a key of its own, by its place in the list', () => {
    const rules = createBirthdayRules([
      { name: 'Sam', month: 8, day: 1 },
      { name: 'Alex', month: 8, day: 1 },
    ]);

    expect(rules.map(({ key }) => key)).toEqual(['birthday-1', 'birthday-2']);
  });
});
