import { describe, it, expect, vi } from 'vitest';
import { GameEngine } from '../../engine';
import { Monster } from '../../entities/monster';
import { Player } from '../../entities/player';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Item } from '../../items/item';
import type { ItemModifier } from '../../items/modifiers';
import type { GameContentManifest } from '../../types/manifest';
import { MovementAction } from '../movement';

/** The exits of a move that no other suite walks: a swap undone, and a step cut short. */

const EMBERS = { enter: { harm: { amount: 50, element: 'fire', cause: 'embers', line: '{name} lands in embers for {n}.' } } };
const HOLY_STAIRS = { ...TILES.STAIRS_DOWN, sacred: true };

function scene(hp = 20) {
  const map = new GameMap(12, 12, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 }, stats: { hp, maxHp: 20, attack: 5, defense: 0 } });
  const manifest = { id: 'test', name: 'Test', surfaceBehaviours: { surfaces: { embers: EMBERS } } } as unknown as GameContentManifest;
  const engine = new GameEngine({ map, player: hero, floor: 1, seed: 5, manifest });
  return { map, hero, engine };
}

function wear(hero: Player, effects: Partial<ItemModifier>): void {
  const ring = new Item({ id: 'ring', name: 'Ring', category: 'ring', slot: 'fingerLeft', weight: 1, bulk: 1, identified: true });
  ring.addModifier({ id: 'mod', name: 'Mod', alignment: 'chaotic', category: 'chaotic', ...effects });
  hero.inventory.paperdoll.equip(ring, 'fingerLeft');
}

const eastward = (engine: GameEngine) => new MovementAction(engine.player, 1, 0).perform(engine);
const saysStairs = (engine: GameEngine) => engine.messages.some((m) => m.includes('You stand upon stairs'));

describe('a move that never starts costs nothing', () => {
  it.each([
    ['a defeated mover', 0, 1, 'Hero cannot move while defeated.'],
    ['no direction', 20, 0, 'Hero stays in place.'],
  ])('%s', (_case, hp, dx, message) => {
    const { engine, hero } = scene();
    hero.hp = hp;

    expect(new MovementAction(hero, dx, 0).perform(engine)).toEqual({ success: false, cost: 0, message });
    expect({ x: hero.x, y: hero.y }).toEqual({ x: 5, y: 5 });
  });
});

describe('a friend the hero cannot trade places with stays where it stood', () => {
  function withHound() {
    const s = scene();
    const hound = new Monster({ id: 'hound', name: 'Hound', position: { x: 6, y: 5 }, stats: { hp: 9, maxHp: 9, attack: 1, defense: 0 }, faction: 'player' });
    s.engine.addEntity(hound);
    return { ...s, hound };
  }

  it('in a closed doorway: the bump opens the door', () => {
    const { engine, map, hero, hound } = withHound();
    map.setTile(6, 5, TILES.DOOR_CLOSED);

    expect(eastward(engine).message).toBe('Hero opens the door.');

    expect(map.getEntityAt(6, 5)).toBe(hound);
    expect(map.getEntityAt(5, 5)).toBe(hero);
  });

  it('when the map refuses the step', () => {
    const { engine, map, hero, hound } = withHound();
    vi.spyOn(map, 'moveEntity').mockReturnValue(false);

    expect(eastward(engine)).toEqual({ success: false, cost: 0, message: 'Failed to move Hero.' });

    expect(map.getEntityAt(6, 5)).toBe(hound);
    expect(map.getEntityAt(5, 5)).toBe(hero);
  });
});

describe('a step cut short sets off nothing after it', () => {
  it('holy ground that kills its bearer: the stairs are not announced', () => {
    const { engine, map, hero } = scene(3);
    map.setTile(6, 5, HOLY_STAIRS);
    wear(hero, { sacredGroundBurn: 5 });

    expect(eastward(engine).message).toBe('Hero was consumed by holy ground!');

    expect(hero.isAlive()).toBe(false);
    expect(saysStairs(engine)).toBe(false);
  });

  it('a fling onto a surface that kills: the landing tile is not met', () => {
    const { engine, map, hero } = scene();
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 12; x++) {
        if (Math.max(Math.abs(x - 6), Math.abs(y - 5)) !== 2) continue;
        map.setTile(x, y, TILES.STAIRS_DOWN);
        engine.surfaces.setSurface(x, y, 'embers', 50);
      }
    }
    wear(hero, { blinkEverySteps: 1, blinkRange: [2, 2] });

    expect(eastward(engine)).toMatchObject({ success: true });

    expect(hero.isAlive()).toBe(false);
    expect(saysStairs(engine)).toBe(false);
  });

  it('a fling with nowhere to land: the hero stays on the step, and the count starts over', () => {
    const { engine, map, hero } = scene();
    map.setTile(6, 5, TILES.STAIRS_DOWN);
    wear(hero, { blinkEverySteps: 1, blinkRange: [30, 30] });

    eastward(engine);

    expect({ x: hero.x, y: hero.y }).toEqual({ x: 6, y: 5 });
    expect(engine.getWorldCounter('steps:mod')).toBe(0);
    expect(saysStairs(engine)).toBe(true);
  });
});
