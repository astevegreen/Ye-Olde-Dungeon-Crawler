import { describe, expect, it } from 'vitest';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { GameEngine } from '../../engine';
import { ItemFactory } from '../../items/factory';
import { WandItem } from '../../items/consumables';
import { Item } from '../../items/item';
import { Monster } from '../../entities/monster';
import { ZapWandAction } from '../spell-actions';
import { useTestSpells } from '../../__fixtures__/testHelpers';

describe('a wand zap whose cast is refused', () => {
  useTestSpells([
    { id: 'lightning_bolt', name: 'Lightning Bolt', school: 'Combat', manaCost: 10, element: 'lightning', range: 12, basePower: 16, areaOfEffect: 0, reflects: true, targetType: 'ray', targetingMode: 'bounce_ray', description: '', effects: [{ type: 'damage', amount: 16, element: 'lightning' }] },
    { id: 'reap', name: 'Reap', school: 'Combat', manaCost: 10, element: 'physical', range: 12, basePower: 16, areaOfEffect: 0, reflects: false, targetType: 'ray', targetingMode: 'ray', maxTargetHpPercent: 0.2, description: '', effects: [{ type: 'damage', amount: 16, element: 'physical' }] },
    { id: 'identify', name: 'Identify', school: 'Divination', manaCost: 5, element: 'physical', range: 0, basePower: 0, areaOfEffect: 0, reflects: false, targetType: 'inventory_item', targetingMode: 'inventory_item', description: '', effects: [{ type: 'identify' }] },
  ]);

  it('keeps its charge when the bolt is aimed at the zapper (no direction, no turn spent)', () => {
    const map = new GameMap(12, 12, TILES.FLOOR);
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 4, y: 4 } });
    const engine = new GameEngine({ map, player });
    const wand = ItemFactory.createWandOfLightning('wand-1', 3);
    wand.identified = false;
    player.inventory.primaryPack.addItem(wand);

    const result = new ZapWandAction(player, wand, player.x, player.y).perform(engine);

    expect(result).toMatchObject({ success: false, cost: 0 });
    expect(wand.charges).toBe(3);
    // Nor does a refused zap identify the wand or name its spell (a free identification).
    expect(wand.identified).toBe(false);
    expect(result.message).not.toMatch(/lightning/i);
  });

  it('still spends a charge on a cast that goes off', () => {
    const map = new GameMap(12, 12, TILES.FLOOR);
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 4, y: 4 } });
    const engine = new GameEngine({ map, player });
    const wand = ItemFactory.createWandOfLightning('wand-1', 3);
    player.inventory.primaryPack.addItem(wand);

    const result = new ZapWandAction(player, wand, 8, 4).perform(engine);

    expect(result.success).toBe(true);
    expect(wand.charges).toBe(2);
  });

  const setup = (spellId = 'lightning_bolt', charges = 3) => {
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 4, y: 4 } });
    const engine = new GameEngine({ map: new GameMap(12, 12, TILES.FLOOR), player });
    const wand = new WandItem({ id: 'w', name: 'Wand of Lightning', unidentifiedName: 'Gnarled Wand', spellId, charges, identified: false });
    player.inventory.primaryPack.addItem(wand);
    return { player, engine, wand };
  };

  it('names an empty unknown wand only by its look', () => {
    const { player, engine, wand } = setup('lightning_bolt', 0);
    const result = new ZapWandAction(player, wand, 8, 4).perform(engine);
    expect(result.message).toContain('Gnarled Wand is depleted');
    expect(engine.messages.join()).not.toContain('Wand of Lightning');
  });

  it('leaves the wand unknown and charged when the cast is refused after the zap', () => {
    const { player, engine, wand } = setup('reap');
    const result = new ZapWandAction(player, wand, 8, 4).perform(engine);
    expect(result).toMatchObject({ success: false, cost: 0 });
    expect(wand).toMatchObject({ charges: 3, identified: false });
    expect(engine.messages.join()).not.toContain('Wand of Lightning');
  });

  it('identifies and names the wand once its cast goes off', () => {
    const { player, engine, wand } = setup();
    expect(new ZapWandAction(player, wand, 8, 4).perform(engine).success).toBe(true);
    expect(wand.identified).toBe(true);
    expect(engine.messages).toContain('You zap the Gnarled Wand!');
    expect(engine.messages).toContain('It proves to be the Wand of Lightning (2/3 charges).');
  });

  it('of an unknown inventory spell never works on the wand itself: refused with nothing else unknown', () => {
    const { player, engine, wand } = setup('identify');
    const result = new ZapWandAction(player, wand, 4, 4).perform(engine);
    expect(result).toMatchObject({ success: false, cost: 0 });
    expect(wand).toMatchObject({ charges: 3, identified: false });
    expect(engine.messages.join()).not.toContain('Wand of Lightning');
  });

  it('of an unknown inventory spell works on the other unknown item behind it in the pack', () => {
    const { player, engine, wand } = setup('identify');
    const ring = new Item({ id: 'r', name: 'Ring', category: 'ring', weight: 1, bulk: 1, identified: false });
    player.inventory.primaryPack.addItem(ring);
    expect(new ZapWandAction(player, wand, 4, 4).perform(engine).success).toBe(true);
    expect(ring.identified).toBe(true);
    expect(wand).toMatchObject({ charges: 2, identified: true });
  });

  it('a monster’s zap names an unknown wand once its cast goes off', () => {
    const { player, engine, wand } = setup();
    const kobold = new Monster({ id: 'k', name: 'Kobold', position: { x: 8, y: 4 }, stats: { hp: 9, maxHp: 9, attack: 1, defense: 0 } });
    engine.addEntity(kobold);
    player.inventory.primaryPack.removeItem(wand.id);
    kobold.addItem(wand);
    new ZapWandAction(kobold, wand, player.x, player.y).perform(engine);
    expect(engine.messages).toContain('Kobold zaps the Gnarled Wand!');
    expect(engine.messages).toContain('It proves to be the Wand of Lightning (2/3 charges).');
  });
});
