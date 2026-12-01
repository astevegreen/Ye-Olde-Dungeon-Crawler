import { describe, expect, it } from 'vitest';
import { fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { SpellPipeline } from '../../magic/spellPipeline';
import { DeathResolver } from '../deathResolver';

describe('the floor is clear when its last hostile falls', () => {
  it('though a friendly summon of the hero\'s still stands', () => {
    const map = new GameMap(16, 12, TILES.FLOOR);
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
    const engine = new GameEngine({ map, player: hero, manifest: fixtureManifest });
    expect(engine.currentFloor).toBeGreaterThanOrEqual(1);
    SpellPipeline.executeSummonEffect(engine, hero, { type: 'summon', monsterId: 'raider', duration: 50, friendly: true });
    const ally = engine.map.getAllEntities().find((e): e is Monster => e instanceof Monster && e.faction === 'player');
    expect(ally?.isAlive()).toBe(true);
    const foe = Monster.createFromDefinition('raider', 'last_raider', { x: 10, y: 5 }, engine.registries);
    engine.addEntity(foe);
    engine.map.isCleared = false;

    foe.takeDamage(9999);
    DeathResolver.resolveDeath(engine, hero, foe);

    expect(engine.map.isCleared).toBe(true);
  });
});
