import { getMonsterDefinition, type MonsterSpellPreference } from '../bestiary/monsterDefinitions';
import type { GameEngine } from '../engine';
import type { Entity } from '../entities/entity';
import type { Monster } from '../entities/monster';
import { castWouldReach } from './perception';

/** The gap between casts of a monster whose definition declares no `spellCooldown`. */
const DEFAULT_SPELL_COOLDOWN = 2;

/**
 * Starts a caster's wait after a cast: the `spellCooldown` its definition declares, in its own turns.
 * Read from the definition each time, so the gap holds after a load (a save keeps only the count left).
 */
export function startSpellCooldown(monster: Monster): void {
  monster.spellCooldown = getMonsterDefinition(monster.definitionId)?.spellCooldown ?? DEFAULT_SPELL_COOLDOWN;
}

/** A preference with no condition and no chance: it always applies. */
function alwaysApplies(pref: MonsterSpellPreference): boolean {
  return pref.chance === undefined && !pref.skipIfTargetHasStatus;
}

/**
 * The spell content prefers for `monster` against `target`, among those it knows: the first
 * preference with a condition or a chance that holds and whose flight reaches the target (round a
 * corner a Slow that would hit the wall is passed over, unrolled), else an even pick among those that always
 * apply (taken in order, the first of them would hide every entry after it). Of two or more of
 * those, only the ones whose flight reaches the target are picked from: round a corner a bolt that
 * bounces may, where a straight one is held back and loses the turn. Undefined when none applies.
 * It rolls only for a chance and for a pick between two or more.
 */
export function preferredSpell(engine: GameEngine, monster: Monster, target: Entity): string | undefined {
  const known = (getMonsterDefinition(monster.definitionId)?.spellPreferences ?? []).filter((pref) =>
    monster.spells.includes(pref.spellId)
  );
  for (const pref of known) {
    if (alwaysApplies(pref)) continue;
    if (pref.skipIfTargetHasStatus && target.statusManager.hasStatus(pref.skipIfTargetHasStatus)) continue;
    if (!castWouldReach(engine, monster, pref.spellId, target.position)) continue;
    if (pref.chance !== undefined && engine.rng() >= pref.chance) continue;
    return pref.spellId;
  }
  const always = known.filter(alwaysApplies);
  if (always.length <= 1) return always[0]?.spellId;
  const reaching = always.filter((pref) => castWouldReach(engine, monster, pref.spellId, target.position));
  // With none reaching, the caller finds the first one blocked and holds the cast.
  if (reaching.length <= 1) return (reaching[0] ?? always[0]).spellId;
  return reaching[Math.floor(engine.rng() * reaching.length)].spellId;
}
