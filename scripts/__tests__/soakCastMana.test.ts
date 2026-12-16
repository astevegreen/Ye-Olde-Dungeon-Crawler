import { describe, expect, it } from 'vitest';
import { castPaidNothing, type CastObservation } from '../../e2e/soak/castMana';
import { deepestFloorOf } from '../../e2e/soak/oracleRules';

/** The soak's cast oracle and deepest-floor rule (SOAK-1, BKL-1), pure and run without a browser. */

const paid: CastObservation = {
  cost: 100, success: true, manaCost: 8, discount: 0,
  manaBefore: 20, manaAfter: 12, debtBefore: 0, debtAfter: 0,
};

describe('castPaidNothing', () => {
  it.each([
    ['mana was spent', {}],
    ['a drain raised mana', { manaAfter: 25 }],
    ['an overcast at 0 mana paid in Void Debt', { manaBefore: 0, manaAfter: 0, debtAfter: 8 }],
    ['an overcast short of mana paid in debt', { manaBefore: 3, manaAfter: 0, debtAfter: 5 }],
    ['an overcast short of mana under Void-Kissed (debt not accrued)', { manaBefore: 0, manaAfter: 0 }],
    ['blood magic pays in HP', { school: 'BloodMagic', manaAfter: 20 }],
    ['the price is 0', { manaCost: 0, manaAfter: 20 }],
    ['worn discounts reach the price', { discount: 8, manaAfter: 20 }],
    ['the cast did not spend the turn', { cost: 0, manaAfter: 20 }],
    ['the cast failed', { success: false, manaAfter: 20 }],
  ])('is silent when %s', (_why, change) => {
    expect(castPaidNothing({ ...paid, ...change })).toBe(false);
  });

  it.each([
    ['a cast with the mana to hand that took none', { manaAfter: 20 }],
    ['one that took none and left debt unchanged above a discounted price', { discount: 3, manaAfter: 20 }],
  ])('reports %s', (_why, change) => {
    expect(castPaidNothing({ ...paid, ...change })).toBe(true);
  });
});

describe('deepestFloorOf', () => {
  it('keeps the deepest floor when the hero walked back to town', () => {
    expect(deepestFloorOf(0, 0, 14)).toBe(14);
    expect(deepestFloorOf(7, 14)).toBe(14);
  });

  it('is the floor itself for a run that only went down, and 0 for one that never left town', () => {
    expect(deepestFloorOf(5, 5, 5)).toBe(5);
    expect(deepestFloorOf(0, 0)).toBe(0);
    expect(deepestFloorOf()).toBe(0);
  });

  it('ignores the -1 and NaN a failed read leaves', () => {
    expect(deepestFloorOf(-1, Number.NaN, 3)).toBe(3);
  });
});
