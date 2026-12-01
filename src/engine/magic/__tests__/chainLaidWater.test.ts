import { describe, it, expect } from 'vitest';
import { fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { SpellPipeline } from '../spellPipeline';
import type { SpellDefinition } from '../types';

const SPARK: SpellDefinition = {
  id: 'spark',
  name: 'Spark',
  school: 'Combat',
  manaCost: 1,
  element: 'lightning',
  range: 8,
  basePower: 20,
  areaOfEffect: 0,
  reflects: false,
  targetType: 'ray',
  targetingMode: 'ray',
  description: 'A spark that leaps on.',
  spellType: 'damage',
  effects: [{ type: 'damage', amount: 20, element: 'lightning' }],
};

type Ground = 'floor' | 'shallow' | 'laid';

/** HP the second foe loses when a chain leaps to it from the first, standing on `ground`. */
function hopDamageOn(ground: Ground): number {
  const hero = new Player({ position: { x: 2, y: 5 } });
  const engine = new GameEngine({ map: new GameMap(16, 12, TILES.FLOOR), player: hero, floor: 1, manifest: fixtureManifest });
  const foe = (id: string, x: number) => new Monster({ id, name: id, position: { x, y: 5 }, stats: { hp: 200, maxHp: 200, attack: 1, defense: 0 }, speed: 100 });
  const first = foe('first', 5);
  const second = foe('second', 7);
  engine.map.addEntity(first);
  engine.map.addEntity(second);
  if (ground === 'shallow') engine.map.setTile(7, 5, TILES.SHALLOW_WATER);
  if (ground === 'laid') engine.surfaces.laySurface(engine, 7, 5, 'water', 25);

  SpellPipeline.executeChainEffect(engine, SPARK, hero, [first], { type: 'chain', maxHops: 1, hopRange: 4, damageDecay: 0.5 }, { type: 'damage', amount: 20, element: 'lightning' });
  return 200 - second.hp;
}

/**
 * Laid water (Drench) counts as shallow water for lightning: "Lightning that finds a creature
 * standing in it strikes twice as hard." A chain's leap obeys that as a direct hit does.
 */
describe('a chain leaping to a foe in laid water', () => {
  it('strikes as hard as one leaping to a foe in shallow water', () => {
    const dry = hopDamageOn('floor');
    const shallow = hopDamageOn('shallow');
    expect(shallow).toBeGreaterThan(dry);
    expect(hopDamageOn('laid')).toBe(shallow);
  });
});
