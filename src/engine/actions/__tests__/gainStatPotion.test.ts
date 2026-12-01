import { describe, expect, it } from 'vitest';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { HP_PER_CONSTITUTION, MANA_PER_INTELLIGENCE, Player } from '../../entities/player';
import { GameEngine } from '../../engine';
import { PotionItem } from '../../items/consumables';
import { DrinkPotionAction } from '../spell-actions';

type Snapshot = { constitution: number; intelligence: number; maxHp: number; maxMana: number };
const snapshot = (hero: Player): Snapshot => ({
  constitution: hero.constitution,
  intelligence: hero.intelligence,
  maxHp: hero.maxHp,
  maxMana: hero.maxMana,
});

function drink(stat: 'constitution' | 'intelligence', amount: number): { before: Snapshot; after: Snapshot } {
  const map = new GameMap(8, 8, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 } });
  const engine = new GameEngine({ map, player: hero });
  const potion = new PotionItem({ id: 'draught', name: 'Draught', identified: true, effects: [{ type: 'gain_stat', stat, amount }] });
  hero.inventory.primaryPack.addItem(potion);
  const before = snapshot(hero);
  new DrinkPotionAction(hero, potion).perform(engine);
  return { before, after: snapshot(hero) };
}

describe("a potion's gain_stat", () => {
  it('raises max HP with Constitution, as a point spent or a story gift does', () => {
    const { before, after } = drink('constitution', 2);
    expect(after.constitution).toBe(before.constitution + 2);
    expect(after.maxHp).toBe(before.maxHp + 2 * HP_PER_CONSTITUTION);
  });

  it('raises max mana with Intelligence', () => {
    const { before, after } = drink('intelligence', 1);
    expect(after.intelligence).toBe(before.intelligence + 1);
    expect(after.maxMana).toBe(before.maxMana + MANA_PER_INTELLIGENCE);
  });
});
