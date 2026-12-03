import { describe, it, expect, beforeEach } from 'vitest';
import { GameEngine } from '../engine';
import { GameMap } from '../grid/map';
import { Player } from '../entities/player';
import { Monster } from '../entities/monster';
import { applyImpulse } from '../combat/impulse';
import { TILES } from '../grid/tile';
import { TrapInstance } from '../dungeon/traps';

describe('Positional Impulse Physics & Wall Splats', () => {
  let engine: GameEngine;
  let map: GameMap;
  let player: Player;
  let target: Monster;

  beforeEach(() => {
    map = new GameMap(10, 10);
    map.fill(TILES.FLOOR);
    // Fill perimeter with walls
    for (let x = 0; x < 10; x++) {
      map.setTile(x, 0, TILES.WALL);
      map.setTile(x, 9, TILES.WALL);
    }
    for (let y = 0; y < 10; y++) {
      map.setTile(0, y, TILES.WALL);
      map.setTile(9, y, TILES.WALL);
    }

    player = new Player({
      position: { x: 5, y: 5 },
      stats: { hp: 50, maxHp: 50, attack: 10, defense: 2 },
      strength: 16,
    });

    target = new Monster({
      id: 'target-orc',
      name: 'Orc Warrior',
      position: { x: 6, y: 5 },
      stats: { hp: 50, maxHp: 50, attack: 6, defense: 2 },
      speed: 100,
      definitionId: 'orc',
      aiType: 'melee',
    });

    map.addEntity(player);
    map.addEntity(target);
    engine = new GameEngine({ map, player });
  });

  it('pushes entity across clear floor tiles without collision', () => {
    // Shove from (5,5) towards (6,5) with distance 2: should end at (8,5)
    const result = applyImpulse(engine, player, target, 1, 0, 2);

    expect(result.pushed).toBe(true);
    expect(result.distanceTraveled).toBe(2);
    expect(result.wallSplat).toBe(false);
    expect(target.x).toBe(8);
    expect(target.y).toBe(5);
  });

  it('triggers Wall Splat with kinetic damage and 1-turn stunned when colliding into wall', () => {
    // Target is at (6,5). Wall is at (9,5).
    // Shove distance 4: moves 6->7->8 (2 tiles), then collides with wall at 9!
    // Remaining distance = 2. Strength = 16 (halfStr = 8).
    // Kinetic damage = 2 * 4 + 8 = 16!
    const hpBefore = target.hp;
    const result = applyImpulse(engine, player, target, 1, 0, 4);

    expect(result.pushed).toBe(true);
    expect(result.wallSplat).toBe(true);
    expect(result.distanceTraveled).toBe(2);
    expect(target.x).toBe(8); // Stopped right in front of wall
    expect(result.impactDamageDealt).toBe(16);
    expect(target.hp).toBe(hpBefore - 16);
    expect(target.statusManager.hasStatus('stunned')).toBe(true);
    expect(target.canMove()).toBe(false);
    expect(engine.messages.some((m) => m.includes('slams violently into'))).toBe(true);
  });

  it('eliminates victim instantly upon falling into a chasm', () => {
    // Place chasm at (7,5)
    map.setTile(7, 5, TILES.CHASM);

    const result = applyImpulse(engine, player, target, 1, 0, 2);

    expect(result.fellInChasm).toBe(true);
    expect(target.isAlive()).toBe(false);
    expect(engine.messages.some((m) => m.includes('plunges into the bottomless abyss'))).toBe(true);
    expect(map.getEntityAt(7, 5)).toBeNull();
  });

  // Reproduction: a Grim Glacier-Borer's charge threw a 178-max-HP hero with ~120 HP into a
  // chasm, an instant death; a 200+ HP target would only have taken fall damage.
  it('gives the hero fall damage on the ledge instead of a plunge, whatever their max HP', () => {
    map.removeEntity(target);
    map.setTile(6, 5, TILES.CHASM);
    player.maxHp = 178;
    player.hp = 120;

    const result = applyImpulse(engine, target, player, 1, 0, 2);

    expect(result.killed).toBe(false);
    expect(player.isAlive()).toBe(true);
    expect(player.hp).toBe(120 - 89);
    expect(map.getEntityAt(5, 5)).toBe(player);
    expect(engine.messages.some((m) => m.includes('crushing fall damage'))).toBe(true);
  });

  // Reproduction: a Battering Charge threw a god-mode hero into the Heartwood's pit, and
  // the plunge removed and killed them though takeDamage dealt nothing.
  it('leaves an invulnerable victim alive on the brink instead of plunging it', () => {
    map.setTile(7, 5, TILES.CHASM);
    target.isInvulnerable = true;

    const result = applyImpulse(engine, player, target, 1, 0, 2);

    expect(result.fellInChasm).toBe(false);
    expect(result.killed).toBe(false);
    expect(target.isAlive()).toBe(true);
    expect(map.getEntityAt(6, 5)).toBe(target);
    expect(engine.messages.some((m) => m.includes('on the brink'))).toBe(true);
  });

  it('triggers trap when shoved onto a trap tile', () => {
    // Place trap at (7,5)
    map.setTile(7, 5, TILES.TRAP);

    const hpBefore = target.hp;
    const result = applyImpulse(engine, player, target, 1, 0, 1);

    expect(result.triggeredTrap).toBeDefined();
    expect(target.x).toBe(7);
    expect(target.y).toBe(5);
    expect(target.hp).toBeLessThan(hpBefore);
    expect(engine.messages.some((m) => m.includes('triggers a hidden trap'))).toBe(true);
  });

  it('ends the push where a teleport rune sends the victim, without dragging it back', () => {
    const rune = new TrapInstance({ id: 'tp', type: 'teleport', x: 7, y: 5 });
    map.addTrap(rune);
    let sentTo: { x: number; y: number } | undefined;
    const trigger = rune.trigger.bind(rune);
    rune.trigger = (entity, eng) => {
      const message = trigger(entity, eng);
      sentTo = { x: entity.x, y: entity.y };
      return message;
    };

    const result = applyImpulse(engine, player, target, 1, 0, 3);

    expect(sentTo).toBeDefined();
    expect(sentTo).not.toEqual({ x: 7, y: 5 });
    expect({ x: target.x, y: target.y }).toEqual(sentTo);
    expect(result).toMatchObject({ triggeredTrap: 'teleport', wallSplat: false, newPosition: sentTo });
  });

  it('stops early and damages victim when colliding into another entity', () => {
    const obstacleMonster = new Monster({
      id: 'blocker',
      name: 'Giant Rat',
      position: { x: 7, y: 5 },
      stats: { hp: 20, maxHp: 20, attack: 2, defense: 0 },
      speed: 100,
      definitionId: 'giant_rat',
      aiType: 'melee',
    });
    map.addEntity(obstacleMonster);

    const result = applyImpulse(engine, player, target, 1, 0, 3);

    expect(result.wallSplat).toBe(true);
    expect(target.x).toBe(6); // Blocked from entering 7
    expect(result.distanceTraveled).toBe(0);
    expect(result.impactDamageDealt).toBeGreaterThan(0);
    expect(target.statusManager.hasStatus('stunned')).toBe(true);
  });

  it('leaves a target that clings to the ledge on the brink, not in the chasm (landing on its tile)', () => {
    target.maxHp = 400;
    target.hp = 400;
    map.setTile(8, 5, TILES.CHASM);
    engine.surfaces.setSurface(7, 5, 'fire', 8, 5);

    const result = applyImpulse(engine, player, target, 1, 0, 3);

    expect(result).toMatchObject({ pushed: true, distanceTraveled: 1, fellInChasm: false, killed: false, newPosition: { x: 7, y: 5 } });
    expect(map.getEntityAt(7, 5)).toBe(target);
    // 200 for the fall, and the fire it was left in.
    expect(result.impactDamageDealt).toBe(200);
    expect(target.hp).toBeLessThan(200);
  });

  it('does not count a target that clings where it stood as pushed', () => {
    target.maxHp = 400;
    target.hp = 400;
    map.setTile(7, 5, TILES.CHASM);

    const result = applyImpulse(engine, player, target, 1, 0, 3);

    expect(result).toMatchObject({ pushed: false, distanceTraveled: 0, fellInChasm: false });
    expect(target.hp).toBe(200);
  });
});
