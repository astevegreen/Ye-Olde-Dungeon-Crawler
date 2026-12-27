import { describe, it, expect } from 'vitest';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { Player } from '../../../engine/entities/player';
import { CastSpellAction } from '../../../engine/actions/spell-actions';
import { MeleeAttackAction } from '../../../engine/actions/combat';
import { createScaledMonster } from '../../../engine';
import { COTW_FIRST_TIME_HINTS } from '../hints';
import { WARDED_THRALL_ID, WARD_DRANK_EVENT } from '../wardedThrall';
import { cotwManifest } from '../index';

/** A hero with a thrall (or `kind`) standing `away` steps east of them. */
function meet(kind: string, away: number) {
  const map = new GameMap(15, 7, TILES.FLOOR);
  const hero = new Player({
    id: 'hero', name: 'Hero', position: { x: 2, y: 3 }, stats: { hp: 40, maxHp: 40, attack: 12, defense: 10 },
    mana: 30, maxMana: 30, spellsKnown: ['magic_arrow'],
  });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, seed: 7, manifest: cotwManifest, floor: 2 });
  const def = cotwManifest.monsters.find((m) => m.id === kind)!;
  const foe = createScaledMonster(def, 'foe', { x: 2 + away, y: 3 }, 2, undefined, undefined, cotwManifest.monsterScaling, 'medium');
  engine.addEntity(foe);
  const events: string[] = [];
  engine.onGameEvent = (e) => events.push(e.type);
  const shoot = () => {
    hero.energy = 100;
    return engine.handlePlayerAction(new CastSpellAction(hero, 'magic_arrow', foe.x, foe.y));
  };
  return { engine, hero, foe, events, shoot };
}

describe('the Warded Thrall (owner, 23 Dec 2026)', () => {
  it('takes nothing from Magic Arrow, and says so once in a hint', () => {
    const { engine, foe, events, shoot } = meet(WARDED_THRALL_ID, 5);
    expect(shoot().success).toBe(true);
    expect(foe.hp).toBe(foe.maxHp);
    expect(engine.messages.some((m) => m.includes('Warded Thrall is completely unharmed'))).toBe(true);
    expect(events).toContain(WARD_DRANK_EVENT);
    expect(Object.values(COTW_FIRST_TIME_HINTS).filter((h) => h.showOn?.some((on) => on.type === WARD_DRANK_EVENT))).toHaveLength(1);
  });

  it('falls to a weapon', () => {
    const { engine, hero, foe } = meet(WARDED_THRALL_ID, 1);
    for (let i = 0; i < 40 && foe.hp > 0; i++) new MeleeAttackAction(hero, foe).perform(engine);
    expect(foe.hp).toBeLessThanOrEqual(0);
  });

  it('is met from floor 2, and no other foe shows its hint', () => {
    expect(cotwManifest.monsters.find((m) => m.id === WARDED_THRALL_ID)?.minFloor).toBe(2);
    const { events, foe, shoot } = meet('goblin', 5);
    shoot();
    expect(foe.hp).toBeLessThan(foe.maxHp);
    expect(events).not.toContain(WARD_DRANK_EVENT);
  });
});
