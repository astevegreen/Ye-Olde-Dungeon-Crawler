import type { Entity } from '../entities/entity';
import type { GameEngine } from '../engine';

/**
 * Something other than its own step has put `entity` down where it now stands (a blink, a teleport
 * or its rune, a swap, a fling, a wall raised under it). It meets the tile as a step does: the trap
 * there springs, then its surface and gas act, unless the trap killed it or carried it off. A shove
 * springs traps tile by tile itself (`combat/impulse.ts`).
 */
export function setDown(engine: GameEngine, entity: Entity): void {
  if (!entity.isAlive()) return;
  const { x, y } = entity;
  const trap = engine.map.getTrapAt(x, y);
  if (trap && !trap.disarmed) {
    trap.trigger(entity, engine);
    if (!entity.isAlive() || entity.x !== x || entity.y !== y) return;
  }
  engine.surfaces.landOn(engine, entity);
}
