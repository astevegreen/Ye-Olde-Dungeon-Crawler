import type { StatusType, StatusEffect } from './types';
import type { Entity } from '../entities/entity';
import type { GameEngine } from '../engine';
import type { EffectPrimitive } from '../magic/types';

export interface StatusTickOutput {
  damageTaken: number;
  killed: boolean;
  message?: string;
}

export interface StatusHandler {
  /** Called each turn while the status is active. Return damage and messages. */
  onTick?(entity: Entity, effect: StatusEffect, engine: GameEngine): StatusTickOutput;
  /** What the status does to its bearer now, in a few words ("+3 attack"), for the lists of conditions. */
  detail?(effect: StatusEffect): string | undefined;
  /** Called when the status is first applied. Return a message to log. */
  onApply?(entity: Entity, effect: StatusEffect, engine: GameEngine): string | undefined;
  /** Called when the status expires naturally. Return a message to log. */
  onExpire?(entity: Entity, engine: GameEngine): string | undefined;
  /**
   * What must happen when the status ends, however a pack words its expiry (a summon leaving
   * the world): a pack's `expireMessage` replaces `onExpire`, never this (`engine.ts`).
   */
  onEnd?(entity: Entity, effect: StatusEffect, engine: GameEngine): void;
  /** A burst its bearer gives off when the status ends or the bearer is struck (`StatusEnding`). */
  ending?: StatusEnding;
  /**
   * When set, this status forces the player's FOV radius to this value while active
   * (see `GameEngine.updateFov()`, docs/architecture/simulation-and-input.md). If several active statuses
   * declare one, the most restrictive (smallest) applies. Generalizes what was
   * previously a `blindness`-only hardcoded case in `engine.ts`.
   */
  perceptionRadius?: number;
  /**
   * A harm the sufferer wants gone (poison, slow, burning): what a cure of every affliction,
   * a potion's `cure_status: 'all'`, purges. Unmarked statuses (haste, a channel, a floor's
   * darkness) are left alone.
   */
  affliction?: boolean;
  /** Each blow its bearer takes, whatever dealt it, passes through here and comes out as the amount taken. */
  onDamageTaken?(entity: Entity, effect: StatusEffect, amount: number): number;
  /** The hero senses its bearer through walls (`sensesThroughWalls`). */
  sensedThroughWalls?: boolean;
  /**
   * Each application is its own instance, with its own duration and data, where otherwise a
   * second one only lengthens the first: two delayed blasts cast in one turn both land.
   */
  stacks?: boolean;
}

/** What sets off a status's ending: it running out, a wound its bearer survives, its bearer's death. */
export type EndingTrigger = 'expire' | 'struck' | 'slain';

/**
 * A burst a status leaves when it ends (P-31): a summon shattering, a decoy bursting, a delayed
 * blast. It goes off once, on the first of its triggers, and the status ends with it; the
 * status manager and the blow and death paths run it (`endings.ts`), so no pack message drops it.
 */
export interface StatusEnding {
  on: readonly EndingTrigger[];
  /** The log line; `{name}` is the bearer's name. */
  message?: string;
  /** Tiles out from the centre, its bearer or the status's `data.x`/`data.y`; 0 is the centre alone. */
  radius: number;
  /** Cast by the bearer on each of its foes in the area, as a spell's effects are. */
  effects: EffectPrimitive[];
  /** The burst's colour, for presentation. */
  color?: string;
  /** Its bearer leaves the world as it goes off, as a summon whose lease ran out does. */
  consumesBearer?: boolean;
}

import {
  activeStatusHandlerStore,
  addDefaultStatusHandlerRegistrar,
  defaultStatusHandlerRegistrars,
} from '../registries/statusHandlerRegistryStore';

/**
 * Process-wide facade over whichever status handler store is active (ARCHITECTURE.md §3).
 * It holds no map of its own: an engine's registrations live in that engine's store, and
 * this forwards there, so there is one copy of the data rather than two.
 */
export class StatusHandlerRegistry {
  public static register(statusType: StatusType, handler: StatusHandler): void {
    activeStatusHandlerStore().register(statusType, handler);
  }

  public static registerAll(handlers: Record<StatusType, StatusHandler> | Map<StatusType, StatusHandler>): void {
    activeStatusHandlerStore().registerAll(handlers);
  }

  public static get(statusType: StatusType): StatusHandler | undefined {
    return activeStatusHandlerStore().get(statusType);
  }

  public static has(statusType: StatusType): boolean {
    return activeStatusHandlerStore().has(statusType);
  }

  public static getAll(): ReadonlyMap<StatusType, StatusHandler> {
    return activeStatusHandlerStore().getMap();
  }

  public static clear(): void {
    activeStatusHandlerStore().clear();
  }

  public static registerBuiltins(): void {
    for (const [type, handler] of Object.entries(BUILTIN_STATUS_HANDLERS)) {
      activeStatusHandlerStore().register(type, handler);
    }
  }

  /** A module that registers a handler when it loads adds that registration to the defaults. */
  public static addDefaultRegistrar(registrar: () => void): void {
    addDefaultStatusHandlerRegistrar(registrar);
  }

  public static resetToDefaults(): void {
    activeStatusHandlerStore().clear();
    this.registerBuiltins();
    for (const registrar of defaultStatusHandlerRegistrars()) {
      registrar();
    }
  }
}

// ── Built-in Handlers ────────────────────────────────────────────────────────

export const BUILTIN_STATUS_HANDLERS: Record<string, StatusHandler> = {
  poison: {
    affliction: true,
    onTick(entity, effect, engine) {
      const dmg = effect.potency ?? 2;
      // Poison damage through the entity's affinity: what resists poison takes less of each
      // tick, what is immune takes none. Periodic damage must not wake a sleeping monster.
      const res = entity.takeElementalDamage(dmg, 'poison', engine?.affinityMatrix, undefined, { wakeUp: false });
      return {
        damageTaken: res.damageDealt,
        killed: res.killed,
        message: res.isHeal
          ? `${entity.name} is healed by the poison for ${res.healed}.`
          : res.damageDealt > 0 || res.killed
            ? `${entity.name} suffers ${res.damageDealt} periodic poison damage!`
            : undefined,
      };
    },
    onExpire(entity) {
      return `The poison has run its course in ${entity.name}.`;
    },
  },
  paralysis: {
    affliction: true,
    onExpire(entity) {
      return `${entity.name} is no longer paralyzed.`;
    },
  },
  slow: {
    affliction: true,
    onExpire(entity) {
      return `${entity.name}'s sluggishness fades and speed normalizes.`;
    },
  },
  haste: {
    onExpire(entity) {
      return `${entity.name}'s supernatural haste subsides.`;
    },
  },
  blindness: {
    affliction: true,
    perceptionRadius: 1,
    onExpire(entity) {
      return `${entity.name}'s vision returns!`;
    },
  },
  stunned: {
    affliction: true,
    onExpire(entity) {
      return `${entity.name} recovers from the stunning blow and regains composure.`;
    },
  },
  // A summoned creature's lease (`SummonEffect.duration`): when it runs out, the creature
  // leaves the world, out of the map and the turn order, as a slain one does.
  summoned: {
    onExpire(entity) {
      return `${entity.name} fades back into the aether.`;
    },
    onEnd(entity, _effect, engine) {
      engine.removeEntity(entity);
    },
  },
  // A curse on a foe: if it dies bearing it, it rises on the hero's side for `potency` turns
  // (magic/raise.ts, run by the death resolver).
  rises_when_slain: {
    onExpire(entity) {
      return `The death-curse on ${entity.name} lifts.`;
    },
  },
  // A raised foe's borrowed time: when it runs out, the risen one crumbles and leaves the world.
  risen: {
    onExpire(entity) {
      return `${entity.name} crumbles to dust.`;
    },
    onEnd(entity, _effect, engine) {
      engine.removeEntity(entity);
    },
  },
  // A decoy: every monster that perceives it goes for it before the hero (ai/targetSelection.ts).
  decoy: {
    onExpire(entity) {
      return `${entity.name} no longer draws the foe.`;
    },
  },
  // Pacified: it lays down its arms, fights no one and is no one's target (MonsterAI.decideAction,
  // ai/targetSelection.ts) until it runs out or something wounds it. A pack lists it among a
  // boss's `statusImmunities` for the boss to resist.
  pacified: {
    ending: { on: ['struck'], message: '{name} takes up arms again!', radius: 0, effects: [] },
    onExpire(entity) {
      return `${entity.name} takes up arms again.`;
    },
  },
  // Marked by a spell: seen through walls, and each blow lands `potency` percent harder (10 unset).
  marked: {
    affliction: true,
    sensedThroughWalls: true,
    onDamageTaken(_entity, effect, amount) {
      return Math.round(amount * (1 + (effect.potency ?? 10) / 100));
    },
    onExpire(entity) {
      return `The mark on ${entity.name} fades.`;
    },
  },
  // Seen through walls by a seer's reveal (`magic/reveal.ts`), with no other effect.
  sensed: {
    sensedThroughWalls: true,
    onExpire: () => undefined,
  },
  // On the hero: the ground items within a seer's reach are seen through walls (`objectSensedAt`).
  sensing_objects: {
    onExpire: () => undefined,
  },
  sensory_masked: {
    // Vision is crippled like blindness; ECHOLOCATION_HEARING_RADIUS (fov/echolocation.ts)
    // separately lets rendering detect audible actors/terrain beyond this radius.
    perceptionRadius: 1,
    onExpire(entity) {
      return `${entity.name}'s heightened hearing fades as ordinary senses return.`;
    },
  },
};

StatusHandlerRegistry.registerBuiltins();

