import { describe, expect, it } from 'vitest';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { GameEngine } from '../../engine';
import { ItemFactory } from '../../items/factory';
import { ZapWandAction } from '../spell-actions';
import { useTestSpells } from '../../__fixtures__/testHelpers';

describe('a wand zap whose cast is refused', () => {
  useTestSpells([
    { id: 'lightning_bolt', name: 'Lightning Bolt', school: 'Combat', manaCost: 10, element: 'lightning', range: 12, basePower: 16, areaOfEffect: 0, reflects: true, targetType: 'ray', targetingMode: 'bounce_ray', description: '', effects: [{ type: 'damage', amount: 16, element: 'lightning' }] },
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
});
