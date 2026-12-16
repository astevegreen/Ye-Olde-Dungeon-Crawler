import { describe, expect, it } from 'vitest';
import { Item, Player } from '../../engine';
import { formatKg, formatLoad, formatPlayerLoad, formatWeight } from '../units';

describe('weight units', () => {
  it('shows kilograms, with two decimals only under a kilogram', () => {
    expect(formatWeight(120)).toBe('0.12 kg');
    expect(formatWeight(620)).toBe('0.62 kg');
    expect(formatWeight(8700)).toBe('8.7 kg');
    expect(formatWeight(1600)).toBe('1.6 kg');
  });

  it('drops trailing zeros', () => {
    expect(formatKg(100)).toBe('0.1');
    expect(formatKg(2000)).toBe('2');
    expect(formatKg(0)).toBe('0');
  });

  it('formats a load against its limit with one unit', () => {
    expect(formatLoad(8700, 27500)).toBe('8.7 / 27.5 kg');
  });

  it("reads the hero's Load as worn plus packed over the carry limit, the figure the character menu shows", () => {
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 0, y: 0 } });
    const before = formatPlayerLoad(hero);
    hero.inventory.paperdoll.equip(new Item({ id: 'helm', name: 'Iron Helm', category: 'helmet', slot: 'head', weight: 1500, bulk: 400 }), 'head');
    expect(formatPlayerLoad(hero)).not.toBe(before);
    expect(formatPlayerLoad(hero)).toMatch(/^[\d.]+ \/ [\d.]+ kg$/);
  });
});
