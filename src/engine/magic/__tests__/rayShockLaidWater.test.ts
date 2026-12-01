import { describe, it, expect } from 'vitest';
import { fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { SpellPipeline } from '../spellPipeline';
import type { SpellDefinition } from '../types';

const BOLT: SpellDefinition = {
  id: 'bolt',
  name: 'Bolt',
  school: 'Combat',
  manaCost: 1,
  element: 'lightning',
  range: 10,
  basePower: 16,
  areaOfEffect: 0,
  reflects: false,
  targetType: 'ray',
  targetingMode: 'ray',
  description: 'A bolt of lightning.',
  spellType: 'damage',
  effects: [{ type: 'damage', amount: 16, element: 'lightning' }],
};

/**
 * HP a wader loses when a lightning ray crosses its pool without striking anyone: the pool is
 * two tiles, one on the ray's path, the wader on the other, off it. `laid` lays the pool as a
 * water surface (Drench); otherwise it is shallow-water ground.
 */
function waderLoss(laid: boolean): number {
  const hero = new Player({ position: { x: 2, y: 5 } });
  const engine = new GameEngine({ map: new GameMap(16, 12, TILES.FLOOR), player: hero, floor: 1, manifest: fixtureManifest });
  const wader = new Monster({ id: 'wader', name: 'wader', position: { x: 5, y: 6 }, stats: { hp: 200, maxHp: 200, attack: 1, defense: 0 }, speed: 100 });
  engine.map.addEntity(wader);
  for (const y of [5, 6]) {
    if (laid) engine.surfaces.laySurface(engine, 5, y, 'water', 25);
    else engine.map.setTile(5, y, TILES.SHALLOW_WATER);
  }

  SpellPipeline.executeSpell(engine, BOLT, hero, { x: 12, y: 5 });
  return 200 - wader.hp;
}

/** Laid water counts as water for lightning wherever shallow water does (`SurfaceGrid.terrainAt`). */
describe('a lightning ray crossing a laid-water pool', () => {
  it('shocks the pool as it shocks a shallow-water one', () => {
    const shallow = waderLoss(false);
    expect(shallow).toBeGreaterThan(0);
    expect(waderLoss(true)).toBe(shallow);
  });
});
