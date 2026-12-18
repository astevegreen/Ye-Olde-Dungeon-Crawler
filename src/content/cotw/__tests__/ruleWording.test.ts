import { describe, expect, it } from 'vitest';
import { COTW_CHOICES } from '../index';
import { HREFNA_REACTION_CHOICES, HREFNA_VOID_DEBT_CHOICE_ID } from '../hrefna';

/** Words that once promised less, or more, than the rule does (16 Dec). */
describe('a choice says what its rule does', () => {
  const all = JSON.stringify(COTW_CHOICES);

  it('says a barrow plunder wakes the hostiles, and Ratatoskr takes nothing', () => {
    expect(all).toContain('every hostile nearby wakes.');
    expect(all).not.toContain('the dead stir');
    expect(all).toContain('Take from His Hoard');
    expect(all).not.toMatch(/snatches your offering|shiny tribute\./);
  });

  it('has Hrefna speak of a debt in words that hold once it is paid', () => {
    const debt = HREFNA_REACTION_CHOICES.find((c) => c.id === HREFNA_VOID_DEBT_CHOICE_ID)!;
    expect(debt.description).toContain('You have taken more than you held');
    expect(debt.description).not.toContain('I feel the tally on you');
  });
});
