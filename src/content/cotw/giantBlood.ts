import {
  AttributeCalculator,
  type AttributeModifier,
  type StatusHandler,
  type StatusTickOutput,
  type ActionHook,
  type Entity,
  type GameEngine,
  getFlag,
  isPrologueRunning,
  setFlag,
} from '../../engine';
import { COTW_PROLOGUE } from './prologue';

/**
 * The Hearth-Tear of Járnviðr, felt as a bonus instead of a debuff (ARCHITECTURE.md
 * §3 — replaces the old `hazards.ts` permafrost/obsidian damage tick, 2026-09-18):
 * the protagonist's frost-giant heritage grants extra attack and defense in the
 * dungeon's colder early zones, fading in steps as the dungeon warms toward the
 * stolen sun-chariot at floor 25 and gone entirely once Act 2 begins at floor 26 —
 * Act 2's difficulty comes from monster power alone (`monsterScaling.ts`), with no
 * thematic tie-in of its own.
 */
export const GIANT_BLOOD_STATUS = 'cotw:giant_blood';

interface GiantBloodTier {
  floor: number;
  attackBonus: number;
  defenseBonus: number;
  /** Logged once, the first tick this tier becomes active (not on every tick). */
  onEnterMessage?: string;
}

const APPLY_MESSAGE =
  'The blood of Thrym stirs in your veins — the permafrost cannot touch you as it does lesser folk.';

/** Ascending floor order. The last entry whose floor <= current floor applies (a
 * step curve, not interpolated). */
const GIANT_BLOOD_TIERS: GiantBloodTier[] = [
  { floor: 1, attackBonus: 3, defenseBonus: 3 },
  {
    floor: 10,
    attackBonus: 2,
    defenseBonus: 2,
    onEnterMessage: "Your blood's frost-born strength begins to fade as the tunnels grow warmer.",
  },
  {
    floor: 18,
    attackBonus: 1,
    defenseBonus: 1,
    onEnterMessage: 'Only a faint ember of your ancestor’s chill still stirs in your veins.',
  },
];

/** Act 2 begins here (`quest.ts`'s `COTW_QUEST`) — the buff has no presence past this point. */
const FADE_FLOOR = 26;
const REMOVAL_MESSAGE =
  'The last warmth of your giant forebear’s blood gutters out as the depths turn to root and rot.';

/** What the blood gives, or nothing while there is none to give: in town, or held back by something worn. */
function bonusText(attack: number, defense: number): string | undefined {
  return attack + defense > 0 ? `+${attack} attack, +${defense} defense` : undefined;
}

/** A line with what the blood gives now. */
function withBonus(line: string | undefined, attack: number, defense: number): string | undefined {
  const bonus = bonusText(attack, defense);
  return line && bonus ? `${line} (${bonus})` : line;
}

/** Each line is told once a run: a trip home and back must not tell the fading again. */
function tellOnce(engine: GameEngine, key: string, message: string | undefined): string | undefined {
  const flag = `giant_blood_told:${key}`;
  if (!message || getFlag(engine.worldState, flag)) return undefined;
  setFlag(engine.worldState, flag, true);
  return message;
}

function resolveTier(floor: number): GiantBloodTier | undefined {
  let result: GiantBloodTier | undefined;
  for (const tier of GIANT_BLOOD_TIERS) {
    if (floor >= tier.floor) result = tier;
    else break;
  }
  return result;
}

function isItemEquipped(entity: Entity, itemId: string): boolean {
  const actor = entity as {
    inventory?: {
      paperdoll?: {
        getEquippedItems?: () => Array<{ id?: string; definitionId?: string }>;
      };
    };
  };
  const items = actor.inventory?.paperdoll?.getEquippedItems?.();
  if (!items) return false;
  return items.some((item) => item.id === itemId || item.definitionId === itemId);
}

/** The floor where the buff ends for this wearer: later with the Brim-Wolf Pelt Hood. */
function fadeFloorFor(entity: Entity): number {
  return isItemEquipped(entity, 'brim_wolf_pelt_hood') ? 34 : FADE_FLOOR;
}

export const giantBloodHandler: StatusHandler = {
  detail: ({ data }) => bonusText(Number(data?.attackBonus ?? 0), Number(data?.defenseBonus ?? 0)),
  // No onApply: action hooks (`ActionHook.execute`) receive the narrower
  // `EngineContext`, not a full `GameEngine` (ARCHITECTURE.md §3), so the
  // bootstrap hook below applies this status without an entity/engine pair —
  // `StatusManager.applyStatus` only fires `onApply` when both are supplied. The
  // "buff granted" flavor line is delivered from `onTick` instead, which does get the
  // full `GameEngine`: on the first tick below ground, where there is a bonus to name.
  onTick(entity: Entity, effect, engine): StatusTickOutput {
    // Ambient while active, like the hazard it replaced — it never counts down on
    // its own; onTick below removes it explicitly once Act 2 begins (or floor 34 if
    // Brim-Wolf Pelt Hood is equipped).
    effect.duration = 9999;

    const floor = engine.currentFloor;
    const hasHood = isItemEquipped(entity, 'brim_wolf_pelt_hood');
    const hasFocus = isItemEquipped(entity, 'sol_shard_focus');

    if (floor >= fadeFloorFor(entity)) {
      // Self-removal from inside onTick, the same documented pattern the Rune of
      // Return's interrupt-fizzle uses (statusManager.ts) — no engine change needed
      // for a status to end itself mid-tick instead of expiring naturally.
      entity.statusManager.removeStatus(GIANT_BLOOD_STATUS);
      return { damageTaken: 0, killed: false, message: tellOnce(engine, 'faded', REMOVAL_MESSAGE) };
    }

    const effectiveFloor = hasHood ? Math.max(1, floor - 8) : floor;
    const tier = resolveTier(effectiveFloor);
    const previousTierFloor = effect.data?.tierFloor as number | undefined;
    let attackBonus = tier?.attackBonus ?? 0;
    let defenseBonus = tier?.defenseBonus ?? 0;

    if (hasFocus) {
      attackBonus = 0;
      defenseBonus = 0;
    }

    effect.data = { attackBonus, defenseBonus, tierFloor: tier?.floor };

    let message: string | undefined;
    if (tier !== undefined && tier.floor !== previousTierFloor) {
      message =
        tellOnce(engine, 'stirs', withBonus(APPLY_MESSAGE, attackBonus, defenseBonus)) ??
        tellOnce(engine, `tier_${tier.floor}`, withBonus(tier.onEnterMessage, attackBonus, defenseBonus));
    }

    return { damageTaken: 0, killed: false, message };
  },
};

/**
 * Applies the buff to the player on their first action above the fade floor
 * (guarded by `hasStatus`) — content's own bootstrap, same shape as the hazard it
 * replaced. Never at or below the fade floor: `onTick` removes it there, and
 * re-applying it would log the removal line again on every turn.
 */
export const GIANT_BLOOD_BOOTSTRAP_HOOK: ActionHook = {
  id: 'giant-blood-bootstrap',
  phase: 'post',
  actionType: '*',
  execute: ({ actor, engine }) => {
    const player = engine.player;
    if (
      actor === player &&
      engine.currentFloor < fadeFloorFor(player) &&
      !player.statusManager.hasStatus(GIANT_BLOOD_STATUS) &&
      // Not during the night raid: the permafrost its line speaks of comes with the theft.
      !isPrologueRunning(engine.worldState, COTW_PROLOGUE)
    ) {
      player.statusManager.applyStatus({ type: GIANT_BLOOD_STATUS, duration: 9999 });
    }
  },
};

function giantBloodBonus(actor: Entity, key: 'attackBonus' | 'defenseBonus'): number {
  if (isItemEquipped(actor, 'sol_shard_focus')) {
    return 0;
  }
  const status = actor.statusManager?.getStatus(GIANT_BLOOD_STATUS);
  const value = status?.data?.[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * Two flat `AttributeModifier`s (`stats/attributeCalculator.ts`) read the bonus
 * `giantBloodHandler.onTick` refreshes into `effect.data` each turn.
 * `calculateAttribute(actor, 'attack'/'defense')` is called with no context
 * (`entities/player.ts`, `entities/monster.ts`), so a modifier alone can't see the
 * current floor — onTick is what has engine access and does that work, the
 * modifier just adds whatever it already computed, the same generic flat-additions
 * phase equipment and pact bonuses already run through. Registered at module load,
 * the same process-wide-registry-at-import-time idiom `MonsterRegistry.registerAll`
 * already uses in `monsters/index.ts`.
 */
const GIANT_BLOOD_ATTACK_MODIFIER: AttributeModifier = {
  id: 'cotw-giant-blood-attack',
  attributeKey: 'attack',
  phase: 'flat',
  apply: (currentValue, actor) => currentValue + giantBloodBonus(actor, 'attackBonus'),
};

const GIANT_BLOOD_DEFENSE_MODIFIER: AttributeModifier = {
  id: 'cotw-giant-blood-defense',
  attributeKey: 'defense',
  phase: 'flat',
  apply: (currentValue, actor) => currentValue + giantBloodBonus(actor, 'defenseBonus'),
};

AttributeCalculator.registerModifier(GIANT_BLOOD_ATTACK_MODIFIER);
AttributeCalculator.registerModifier(GIANT_BLOOD_DEFENSE_MODIFIER);
