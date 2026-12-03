import { afterEach, describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { PotionItem } from '../../items/consumables';
import { StatusHandlerRegistry } from '../../status/statusHandlers';
import { applyConsequences } from '../choiceAction';
import { DrinkPotionAction } from '../spell-actions';

const setup = (statusImmunities: string[] = []) => {
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 4, y: 4 } });
  player.statusImmunities.push(...statusImmunities);
  return { player, engine: new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player }) };
};

describe('a status a choice gives', () => {
  afterEach(() => StatusHandlerRegistry.resetToDefaults());

  it.each(['applyStatus', 'applyBuff'] as const)('runs the handler’s onApply (%s)', (type) => {
    StatusHandlerRegistry.register('test_blessed', { onApply: (entity) => `${entity.name} glows.` });
    const { player, engine } = setup();
    applyConsequences([{ type, statusType: 'test_blessed', duration: 5 }], engine, player);
    expect(player.statusManager.hasStatus('test_blessed')).toBe(true);
    expect(engine.messages).toContain('Hero glows.');
  });

  it('is refused by the hero’s immunity', () => {
    const { player, engine } = setup(['slow']);
    applyConsequences([{ type: 'applyStatus', statusType: 'slow', duration: 5 }], engine, player);
    expect(player.statusManager.hasStatus('slow')).toBe(false);
  });
});

describe('a cure', () => {
  const drink = (poisoned: boolean) => {
    const { player, engine } = setup();
    if (poisoned) player.statusManager.applyStatus('poison', 5, 1);
    const potion = new PotionItem({ id: 'p', name: 'Antidote', potionType: 'antidote', identified: true });
    player.inventory.primaryPack.addItem(potion);
    return new DrinkPotionAction(player, potion).perform(engine).message;
  };

  it('says it purged only what the drinker had', () => {
    expect(drink(true)).toContain(': purging poison.');
    expect(drink(false)).toContain(': finding no poison to purge.');
  });
});
