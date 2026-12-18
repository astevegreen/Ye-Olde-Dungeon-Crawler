import { arrive } from '../actions/arrival';
import { burnOnSacredGround } from '../combat/sacredGround';
import type { Entity } from '../entities/entity';
import type { GameEngine } from '../engine';
import type { Player } from '../entities/player';

/**
 * The ground where `entity` has come to rest meets it: the surface and gas there, then holy
 * ground's burn on a Hel-touched bearer. A step burns on its own (`MovementAction`).
 */
export function meetGround(engine: GameEngine, entity: Entity): void {
  engine.surfaces.landOn(engine, entity);
  if (entity.isAlive()) burnOnSacredGround(engine, entity);
}

/**
 * Something other than its own step has put `entity` down where it now stands (a blink, a teleport
 * or its rune, a swap, a fling, a wall raised under it). It meets the tile as a step does: the trap
 * there springs, then its ground acts (`meetGround`), unless the trap killed it or carried it off;
 * the hero then hears of stairs and meets the tile's choice (`arrive`). `stepped` marks a landing
 * that ends the hero's own step (a fling), which may enter the victory portal. A shove springs
 * traps tile by tile itself (`combat/impulse.ts`).
 */
export function setDown(engine: GameEngine, entity: Entity, stepped = false): void {
  if (!entity.isAlive()) return;
  const { x, y } = entity;
  const trap = engine.map.getTrapAt(x, y);
  if (trap && !trap.disarmed) {
    trap.trigger(entity, engine);
    if (!entity.isAlive() || entity.x !== x || entity.y !== y) return;
  }
  meetGround(engine, entity);
  if (entity === engine.player && entity.isAlive()) arrive(engine, entity as Player, stepped);
}
