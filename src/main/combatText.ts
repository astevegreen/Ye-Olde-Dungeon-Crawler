import { Monster, type GameEngine } from '../engine';
import type { FloatingTextRunner } from '../rendering/floatingTextRunner';

type CombatTextSink = Pick<FloatingTextRunner, 'spawnDamage' | 'spawnHeal'>;

/**
 * The combat numbers over the map: the hero's damage and healing, each monster's damage and
 * its killing blow. It remembers the last HP and tile it saw for the hero and each monster,
 * so a monster already off the map when the HUD looks can still show its number where it fell.
 */
export class CombatTextTracker {
  private lastPlayerHp: number | null = null;
  private readonly knownMonsters = new Map<string, { hp: number; x: number; y: number }>();
  /** Entities that took a critical blow since the last pass (`damage_dealt`). */
  private readonly criticalTargets = new Set<string>();

  /** Starts over on a new run: what is on the map now draws no numbers. */
  reset(engine: GameEngine): void {
    this.lastPlayerHp = engine.player.hp;
    this.knownMonsters.clear();
    this.criticalTargets.clear();
    for (const entity of engine.map.getAllEntities()) {
      if (entity instanceof Monster) this.knownMonsters.set(entity.id, { hp: entity.hp, x: entity.x, y: entity.y });
    }
  }

  markCritical(targetId: string): void {
    this.criticalTargets.add(targetId);
  }

  /**
   * A blow or spell hit on a monster the tracker has not seen yet (it came into view, or was
   * spawned, and was hit before the next `update()`; `damage_dealt` or `spell_hit`): its number
   * from the event's own amount and the tile it stands on. A known monster is left to `update()` and
   * `showKill`, so no blow is shown twice.
   */
  showUnseenBlow(
    target: { id: string; x: number; y: number },
    amount: number,
    killed: boolean,
    sink: CombatTextSink | undefined
  ): void {
    if (this.knownMonsters.has(target.id)) return;
    sink?.spawnDamage(target.x, target.y, amount, { isPlayer: false, killed, isCrit: this.criticalTargets.has(target.id) });
  }

  /** A killing blow: the fallen monster's last HP at the tile it was last seen on. */
  showKill(targetId: string, sink: CombatTextSink | undefined): void {
    const fallen = this.knownMonsters.get(targetId);
    if (!fallen) return;
    sink?.spawnDamage(fallen.x, fallen.y, fallen.hp, { killed: true, isCrit: this.criticalTargets.has(targetId) });
    this.knownMonsters.delete(targetId);
  }

  /** Draws what changed since the last pass, then forgets the critical marks. */
  update(engine: GameEngine, sink: CombatTextSink): void {
    const player = engine.player;
    if (this.lastPlayerHp !== null) {
      if (player.hp > this.lastPlayerHp) {
        sink.spawnHeal(player.x, player.y, player.hp - this.lastPlayerHp);
      } else if (player.hp < this.lastPlayerHp) {
        sink.spawnDamage(player.x, player.y, this.lastPlayerHp - player.hp, {
          isPlayer: true,
          isCrit: this.criticalTargets.has(player.id),
        });
      }
    }
    this.lastPlayerHp = player.hp;

    // Killing blows are shown from `entity_killed` (showKill).
    const living = new Set<string>();
    for (const entity of engine.map.getAllEntities()) {
      if (!(entity instanceof Monster)) continue;
      living.add(entity.id);
      const prev = this.knownMonsters.get(entity.id);
      if (prev && entity.hp < prev.hp) {
        sink.spawnDamage(entity.x, entity.y, prev.hp - entity.hp, {
          isPlayer: false,
          isCrit: this.criticalTargets.has(entity.id),
        });
      }
      this.knownMonsters.set(entity.id, { hp: entity.hp, x: entity.x, y: entity.y });
    }
    for (const id of this.knownMonsters.keys()) {
      if (!living.has(id)) this.knownMonsters.delete(id);
    }
    this.criticalTargets.clear();
  }
}
