import { describe, it, expect } from 'vitest';
import { cotwManifest } from '../index';
import { makeShopItem } from '../items/makeItem';
import { Monster, WaitAction, createScaledMonster, type GameEngine } from '../../../engine';
import { MeleeAttackAction } from '../../../engine/actions/combat';
import { isEligibleDungeonMonster, scaleMonsterStats } from '../../../engine/dungeon/spawner';
import { MemoryStorage, ProfileManager } from '../../../engine/storage/profile-manager';

/**
 * The first four floors teach the game with hits that register (owner, 21 Dec 2026): about 2-4 a
 * blow on Medium. A new hero's defense there is 10, not the 7 it shows in town: giant blood adds 3.
 * A starter kit that rolls a +1 piece or two makes it 11 or 12; the seed below rolls a plain one.
 */

const PLAIN_KIT_SEED = 1;
const TEACHING_FLOORS = [1, 2, 3, 4];
const DEFAULT_HERO = { strength: 12, intelligence: 12, constitution: 12, dexterity: 12 };
const WEAKEST_HERO = { strength: 8, intelligence: 8, constitution: 8, dexterity: 8 };

/** A hero on the floor by the real game path, wearing what it bought, giant blood stirring. */
function heroOn(floor: number, attributes = DEFAULT_HERO, bought: string[] = []): GameEngine {
  const { engine } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Hero', { seed: PLAIN_KIT_SEED, difficulty: 'medium', attributes });
  const { player } = engine;
  for (const id of bought) {
    const item = makeShopItem(id, `bought-${id}`);
    player.inventory.primaryPack.addItem(item);
    player.inventory.equipFromPack(item.id);
    expect(player.inventory.paperdoll.getEquippedItems().map((i) => i.id)).toContain(item.id);
  }
  engine.changeFloor(floor);
  for (const e of engine.map.getAllEntities()) if (e instanceof Monster) engine.removeEntity(e);
  for (let i = 0; i < 2; i++) engine.handlePlayerAction(new WaitAction(player));
  return engine;
}

/** What each monster that can be met on the floor deals with a blow that lands. */
function hitsOn(floor: number, engine: GameEngine): Record<string, number> {
  const { player } = engine;
  const hits: Record<string, number> = {};
  for (const def of cotwManifest.monsters.filter((m) => isEligibleDungeonMonster(m, floor))) {
    const foe = createScaledMonster(def, `foe-${def.id}`, { x: player.x + 1, y: player.y }, floor, undefined, undefined, cotwManifest.monsterScaling, 'medium');
    for (let swing = 0; swing < 50 && !(def.id in hits); swing++) {
      player.hp = player.maxHp;
      new MeleeAttackAction(foe, player).perform(engine);
      if (player.hp < player.maxHp) hits[def.id] = player.maxHp - player.hp;
    }
  }
  return hits;
}

describe('early hits count (floors 1-4, Medium)', () => {
  it.each(TEACHING_FLOORS)('floor %i: every monster deals a new hero 2 to 4', (floor) => {
    const engine = heroOn(floor);
    expect(engine.player.defense).toBe(10);
    const hits = hitsOn(floor, engine);
    expect(Object.keys(hits).length).toBeGreaterThanOrEqual(2);
    for (const [id, damage] of Object.entries(hits)) {
      expect(damage, id).toBeGreaterThanOrEqual(2);
      expect(damage, id).toBeLessThanOrEqual(4);
    }
  });

  it('the pack hunters stay at 2, and the lone bruisers hit harder', () => {
    expect(hitsOn(4, heroOn(4))).toEqual({ giant_rat: 3, kobold: 2, goblin: 3, orc: 4, hoarfrost_skraeling: 2, brim_howler: 2, skratti: 2, warded_thrall: 2 });
  });

  it('the weakest hero that can be rolled takes 5 at most', () => {
    expect(Math.max(...Object.values(hitsOn(4, heroOn(4, WEAKEST_HERO))))).toBe(5);
  });

  it.each([[['lashed_driftwood_buckler']], [['mammut_hide_brigandine']], [['cinder_quenched_hauberk', 'soot_visored_helm', 'lashed_driftwood_buckler']]])(
    'a hero who bought %j still feels each hit, at 2',
    (bought) => {
      const hits = Object.values(hitsOn(4, heroOn(4, DEFAULT_HERO, bought)));
      expect(new Set(hits)).toEqual(new Set([2]));
    }
  );
});

describe('what the harder early hits leave alone (owner, 22 Dec 2026)', () => {
  it('an orc hits hard on floors 3-9 and as it used to from floor 10', () => {
    const orc = cotwManifest.monsters.find((m) => m.id === 'orc')!;
    const attackOn = (floor: number) => scaleMonsterStats(orc, floor, undefined, undefined, cotwManifest.monsterScaling, 'medium').attack;
    expect([3, 9, 10, 17, 18, 19].map(attackOn)).toEqual([14, 14, 12, 12, 17, 17]);
  });

  it('monsters on floors 1-4 do not grow while the hero is away', () => {
    expect(cotwManifest.progressionConfig?.catchUpGrowthFromFloor).toBe(TEACHING_FLOORS.length + 1);
  });
});
