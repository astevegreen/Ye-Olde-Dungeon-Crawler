import { describe, it, expect } from 'vitest';
import { GameEngine, Monster, MemoryStorage, ProfileManager } from '../../../engine';
import { DeathResolver } from '../../../engine/combat/deathResolver';
import { cotwManifest } from '../index';

/** The XP the log names for a foe worth 20, killed beside the hero on `floor`. */
function xpOn(engine: GameEngine, floor: number): number {
  engine.changeFloor(floor);
  const { x, y } = engine.player;
  const at = [-1, 0, 1]
    .flatMap((dy) => [-1, 0, 1].map((dx) => ({ x: x + dx, y: y + dy })))
    .find((p) => engine.map.isPassable(p.x, p.y) && !engine.map.getEntityAt(p.x, p.y))!;
  const foe = new Monster({
    id: `foe-${floor}`,
    name: 'Foe',
    position: at,
    stats: { hp: 1, maxHp: 1, attack: 1, defense: 0 },
    xpValue: 20,
  });
  engine.addEntity(foe);
  DeathResolver.resolveDeath(engine, engine.player, foe);
  return Number(engine.messages.filter((m) => m.startsWith('Foe is slain!')).at(-1)!.match(/\+(\d+)/)![1]);
}

describe('Pact of the Swarm', () => {
  it('sealed in town, pays on the floors it fills and not on one made before it', () => {
    const { engine } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Swarmed', { seed: 5 });
    engine.changeFloor(1);
    engine.changeFloor(0);
    engine.commandBus.dispatch({ type: 'pact_toggle', payload: { pactId: 'pact_swarm' } });

    expect(xpOn(engine, 1)).toBe(20);
    expect(xpOn(engine, 2)).toBe(30);
  });
});
