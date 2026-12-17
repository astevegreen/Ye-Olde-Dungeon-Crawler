import type { ActionResult, Position } from '../types';
import { BASE_ACTION_COST } from '../types';
import type { Entity } from '../entities/entity';
import { Monster } from '../entities/monster';
import type { GameEngine } from '../engine';
import type { Action } from './action';
import { harm, settleWound } from '../combat/deathResolver';
import { flightRecorder } from '../debug/flightRecorder';
import { productAgainst, sumAgainst } from '../compendium/familyPerks';
import { applyImpulse } from '../combat/impulse';
import { setDown } from '../dungeon/landing';
import { burnOnSacredGround } from '../combat/sacredGround';
import {
  addTagBonuses,
  dispatchBlowHooks,
  isAnatomistBlow,
  leaveBehind,
  mitigate,
  reflectKills,
  rollDamage,
  rollEvasion,
  rollsMiss,
  scaleByModifiers,
  strikeWithAffix,
  type LandedBlow,
  type Strike,
} from '../combat/meleeBlow';
import { dispatchDamageHooks } from '../hooks/damageHooks';
import type { ItemModifier } from '../items/modifiers';
import { sumWorn, wearsFlag, wornModifiers } from '../items/wornModifiers';

export class MeleeAttackAction implements Action {
  public readonly attacker: Entity;
  public readonly defender: Entity;
  /** A Twinstrike's second blow: part of the first action, so it costs no energy and strikes no further. */
  private readonly followUp: boolean;
  /** The share of a blow a follow-up deals (Twin Fangs: half); 1 for a whole blow. */
  private readonly damageShare: number;

  constructor(attacker: Entity, defender: Entity, options?: { followUp?: boolean; damageShare?: number }) {
    this.attacker = attacker;
    this.defender = defender;
    this.followUp = options?.followUp ?? false;
    this.damageShare = options?.damageShare ?? 1;
  }

  /** Spends what the blow costs the attacker: nothing for a follow-up. */
  private spendBlow(): number {
    const cost = this.followUp ? 0 : this.attacker.getActionCost(BASE_ACTION_COST);
    this.attacker.consumeEnergy(cost);
    return cost;
  }

  /** A blow that did not land: the turn is spent, logged, and a Twinstrike bearer bleeds for it. */
  private missed(engine: GameEngine, message: string): ActionResult {
    const cost = this.spendBlow();
    engine.log(message);
    engine.emitGameEvent({ type: 'attack_missed', turn: engine.turnCount, actorId: this.attacker.id, targetId: this.defender.id });
    const missCost = sumWorn(this.attacker, 'missSelfDamage');
    if (missCost > 0) {
      harm(engine, this.attacker, missCost, 'an overreaching blow', {
        line: (n) => `${this.attacker.name} overreaches and takes ${n} for the miss!`,
      });
    }
    return { success: true, cost, message };
  }

  /**
   * What the defender does with a blow it evaded, by what it wears and holds: strikes back
   * (Riposte, never in answer to a follow-up, so two riposters do not trade forever), then
   * slips aside (Shadow-Step).
   */
  private afterEvade(engine: GameEngine): void {
    const defender = this.defender;
    if (!this.followUp && wearsFlag(defender, 'ripostesOnEvade') && defender.isAlive() && this.attacker.isAlive()) {
      engine.log(`${defender.name} turns the blow and strikes back!`);
      new MeleeAttackAction(defender, this.attacker, { followUp: true }).perform(engine);
    }
    const range = sumWorn(defender, 'evadeBlinkRange');
    if (range > 0 && defender.isAlive()) {
      const spots: Position[] = [];
      for (let dy = -range; dy <= range; dy++) {
        for (let dx = -range; dx <= range; dx++) {
          const x = defender.x + dx;
          const y = defender.y + dy;
          if ((dx || dy) && engine.map.inBounds(x, y) && engine.map.isPassable(x, y) && !engine.map.getEntityAt(x, y)) spots.push({ x, y });
        }
      }
      if (spots.length > 0) {
        const dest = spots[Math.floor(engine.rng() * spots.length)];
        engine.map.moveEntity(defender, dest.x, dest.y);
        if (defender === engine.player) engine.updateFov();
        engine.log(`${defender.name} slips aside into the shadows.`);
        setDown(engine, defender);
      }
    }
  }

  /** Why the blow is never struck, or nothing. */
  private refusal(): string | undefined {
    if (!this.attacker.isAlive()) return `${this.attacker.name} is incapacitated and cannot attack.`;
    if (!this.defender.isAlive()) return `${this.defender.name} is already defeated.`;
    // The hero's side never strikes its own: a friendly summon or the companion against the
    // hero, or the reverse.
    if (this.attacker.faction === 'player' && this.defender.faction === 'player') return `${this.attacker.name} will not strike ${this.defender.name}.`;
    return undefined;
  }

  public perform(engine: GameEngine): ActionResult {
    const refusal = this.refusal();
    if (refusal) return { success: false, cost: 0, message: refusal };

    // The attacker's hit roll, then the defender's evasion. Either way the blow is spent and
    // costs the attacker what it wears (Twinstrike).
    const { attacker, defender } = this;
    const strike: Strike = { engine, attacker, defender };
    if (rollsMiss(strike)) return this.missed(engine, `${attacker.name} misses ${defender.name}.`);
    const evaded = rollEvasion(strike);
    if (evaded) {
      const result = this.missed(engine, evaded);
      this.afterEvade(engine);
      return result;
    }

    const isAnatomist = isAnatomistBlow(strike);
    const { damage: rolled, isCrit } = rollDamage(strike, isAnatomist);
    // What the attacker wears, and a hero's perks (`wornModifiers`).
    const modifiers = wornModifiers(attacker);
    const { damage: rawDamage, lifestealPercent } = addTagBonuses(strike, modifiers, this.shareOf(scaleByModifiers(strike, modifiers, rolled)));

    // Sacred ground burns a bearer who strikes from it (Hel-touched). A death the hero
    // refuses (Einherjar) leaves the hero standing: the swing still lands and spends the turn.
    if (burnOnSacredGround(engine, attacker).killed && !attacker.isAlive()) {
      return { success: true, cost: this.spendBlow(), message: `${attacker.name} was consumed by holy ground!` };
    }

    // Settled below, once everything the blow sets off is done: hooks, knockback, the weapon's element.
    const { damageDealt, killed } = harm(engine, defender, mitigate(strike, rawDamage), undefined, { unsettled: true });
    const blow: LandedBlow = { ...strike, damageDealt, killed };
    const cost = this.spendBlow();
    const message = this.announce(blow, isCrit, isAnatomist);

    // A reflected kill ends the blow: no hooks, affliction, knockback or follow-up strike from a
    // corpse. A blow that also killed the defender still resolves that death.
    if (reflectKills(blow)) return { success: true, cost, message: this.settle(blow, message) };

    if (lifestealPercent > 0 && damageDealt > 0) {
      const drawn = attacker.heal(Math.round(damageDealt * lifestealPercent));
      if (drawn > 0) engine.log(`${attacker.name} draws ${drawn} HP from the wound.`);
    }

    // A defender's hook that killed the attacker (a retaliating hauberk) ends the blow as a
    // reflected kill does.
    dispatchBlowHooks(blow);
    if (!attacker.isAlive()) return { success: true, cost, message: this.settle(blow, message) };

    leaveBehind(blow, modifiers);
    return { success: true, cost, message: this.finish(blow, modifiers, message) };
  }

  /** A follow-up that strikes for a share of a blow (Twin Fangs). */
  private shareOf(damage: number): number {
    return this.damageShare === 1 ? damage : Math.max(1, Math.round(damage * this.damageShare));
  }

  /** Records, logs and emits a blow that landed; returns its line. */
  private announce({ engine, attacker, defender, damageDealt, killed }: LandedBlow, isCrit: boolean, isAnatomist: boolean): string {
    flightRecorder.recordCombat(attacker.name, defender.name, damageDealt, killed);
    const anatomistNote = isCrit ? ' (Anatomist Critical!)' : ' (Anatomist Exploit)';
    const message = `${isCrit ? 'Critical hit! ' : ''}${attacker.name} attacks ${defender.name} for ${damageDealt} damage.${isAnatomist ? anatomistNote : ''}`;
    engine.log(message);
    // Emitted straight after its log line, so presentation can style that line and
    // show the blow's numbers from data rather than by parsing the text.
    engine.emitGameEvent({
      type: 'damage_dealt',
      turn: engine.turnCount,
      actorId: attacker.id,
      targetId: defender.id,
      amount: damageDealt,
      killed,
      critical: isCrit,
    });
    return message;
  }

  /** Settles the blow's wound, the defender's death included; returns the blow's line, a death added. */
  private settle({ engine, attacker, defender, damageDealt, killed }: LandedBlow, message: string, damageElement = 'physical'): string {
    // An ending may take the defender off the map (a decoy that bursts), so this comes last.
    settleWound(engine, defender, { damageDealt, killed }, attacker, { damageElement });
    return killed ? `${message} ${defender.name} is slain!` : message;
  }

  /** The weapon's element, on a defender still standing; then the wound settled, then the strikes that follow. */
  private finish(blow: LandedBlow, modifiers: ItemModifier[], said: string): string {
    const { engine, attacker, defender } = blow;
    // A hook or a knockback may have finished the defender already.
    const burst = !blow.killed && defender.isAlive() ? strikeWithAffix(blow) : undefined;
    const slainBy = burst?.killed ? burst.element : undefined;
    let message = burst
      ? this.settle({ ...blow, damageDealt: blow.damageDealt + burst.damageDealt, killed: burst.killed }, `${said} ${burst.line}`, slainBy)
      : this.settle(blow, said);

    // Twinstrike: the blow lands again, as part of this action; Twin Fangs strikes once more
    // for its share of a blow.
    for (const damageShare of this.strikesAfter(modifiers)) {
      if (!attacker.isAlive() || !defender.isAlive() || engine.map.getEntityById(defender.id) !== defender) break;
      const again = new MeleeAttackAction(attacker, defender, { followUp: true, damageShare }).perform(engine);
      if (again.message) message += ` ${again.message}`;
    }
    return message;
  }

  /** The share of a blow each strike after this one deals; a follow-up strikes no further. */
  private strikesAfter(modifiers: ItemModifier[]): number[] {
    if (this.followUp) return [];
    const shares = modifiers.flatMap((mod) => (mod.followUpStrikeShare ? [mod.followUpStrikeShare] : []));
    return [...new Array<number>(sumWorn(this.attacker, 'extraMeleeStrikes')).fill(1), ...shares];
  }
}

export interface WindUpOptions {
  targetTiles?: Position[];
  pattern?: 'single' | 'line' | 'cone' | 'blast' | 'cross';
  turnsRemaining?: number;
  multiplier?: number;
  element?: import('../magic/elements').ElementType;
  spawnSurface?: import('../surfaces/surfaceGrid').SurfaceType;
  pushImpulse?: number;
}

export class WindUpDeclareAction implements Action {
  public readonly monster: Monster;
  public readonly targetTile: Position;
  public readonly abilityName: string;
  public readonly warningMessage: string;
  public readonly options?: WindUpOptions;

  /** The acting entity, as the pipeline resolves it for hooks (§4). */
  get actor(): Monster {
    return this.monster;
  }

  constructor(
    monster: Monster,
    targetTile: Position,
    abilityName: string,
    warningMessage: string,
    options?: WindUpOptions
  ) {
    this.monster = monster;
    this.targetTile = targetTile;
    this.abilityName = abilityName;
    this.warningMessage = warningMessage;
    this.options = options;
  }

  public perform(engine: GameEngine): ActionResult {
    const rawDangerTiles = this.options?.targetTiles ?? (this.targetTile ? [this.targetTile] : []);
    const dangerTiles = rawDangerTiles.filter(
      (p): p is Position => Boolean(p && typeof p.x === 'number' && typeof p.y === 'number')
    );
    this.monster.intent = {
      type: 'windup',
      targetTile: this.targetTile ? { ...this.targetTile } : (dangerTiles[0] ? { ...dangerTiles[0] } : undefined),
      targetTiles: dangerTiles.map((p) => ({ ...p })),
      pattern: this.options?.pattern ?? 'single',
      abilityName: this.abilityName,
      warningMessage: this.warningMessage,
      // A family perk against this monster's family may warn the hero longer (Wyrm-Bane).
      turnsRemaining: (this.options?.turnsRemaining ?? 1) + sumAgainst(engine, engine.player, this.monster, 'windUpWarningBonus'),
      declaredOnTurn: engine.turnCount,
      multiplier: this.options?.multiplier ?? 2.2,
      element: this.options?.element,
      spawnSurface: this.options?.spawnSurface,
      pushImpulse: this.options?.pushImpulse,
    };
    const cost = this.monster.getActionCost(BASE_ACTION_COST);
    this.monster.consumeEnergy(cost);
    engine.log(this.warningMessage);
    return {
      success: true,
      cost,
      message: this.warningMessage,
    };
  }
}

export class WindUpExecuteAction implements Action {
  public readonly monster: Monster;
  public readonly targetTile: Position;
  public readonly abilityName: string;
  public readonly multiplier: number;
  public readonly options?: WindUpOptions;

  /** The acting entity, as the pipeline resolves it for hooks (§4). */
  get actor(): Monster {
    return this.monster;
  }

  constructor(
    monster: Monster,
    targetTile: Position,
    abilityName: string,
    multiplier = 2.2,
    options?: WindUpOptions
  ) {
    this.monster = monster;
    this.targetTile = targetTile;
    this.abilityName = abilityName;
    this.multiplier = multiplier;
    this.options = options;
  }

  private hitLine(target: Entity, hit: { damageDealt: number; isHeal: boolean; healed: number; killed: boolean }): string {
    const element = this.options?.element;
    const ability = `${this.monster.name}'s ${this.abilityName}`;
    if (hit.isHeal) return `${ability} washes over ${target.name}, healing ${hit.healed}!`;
    if (hit.damageDealt === 0 && !hit.killed && element) return `${ability} engulfs ${target.name}, who is unharmed by the ${element}!`;
    return `${ability} slams into ${target.name} for ${hit.damageDealt} massive damage!`;
  }

  public perform(engine: GameEngine): ActionResult {
    const cost = this.monster.getActionCost(BASE_ACTION_COST);
    this.monster.consumeEnergy(cost);

    const rawDangerTiles =
      this.options?.targetTiles ??
      (this.monster.intent.targetTiles && this.monster.intent.targetTiles.length > 0
        ? this.monster.intent.targetTiles
        : (this.targetTile ? [this.targetTile] : []));

    const dangerTiles = rawDangerTiles.filter(
      (t): t is Position => Boolean(t && typeof t.x === 'number' && typeof t.y === 'number')
    );

    this.monster.intent = {
      type: 'attack',
      targetTile: this.targetTile ? { ...this.targetTile } : (dangerTiles[0] ? { ...dangerTiles[0] } : undefined),
      turnsRemaining: 0,
    };

    const hitEntities: Entity[] = [];

    for (const t of dangerTiles) {
      const ent = engine.map.getEntityAt(t.x, t.y);
      // A blast centred on the target can cover the caster's own tile; it never hits its source.
      if (ent && ent !== this.monster && ent.isAlive() && !hitEntities.includes(ent)) {
        hitEntities.push(ent);
      }
    }
    // What it lays answers what lies there (water douses fire), said once for the blast.
    const spawnSurface = this.options?.spawnSurface;
    if (spawnSurface && engine.surfaces) {
      const surfaces = engine.surfaces;
      surfaces.withReactionScope(() => {
        for (const t of dangerTiles) surfaces.laySurface(engine, t.x, t.y, spawnSurface, 5);
      });
    }

    if (hitEntities.length > 0) {
      let combinedMessage = '';
      for (const targetEntity of hitEntities) {
        const rawDamage = Math.max(
          2,
          Math.round(
            (Math.round(this.monster.attack * this.multiplier) - targetEntity.defense) *
              productAgainst(engine, targetEntity, this.monster, 'damageTakenMultiplier') *
              productAgainst(engine, targetEntity, this.monster, 'windUpDamageTakenMultiplier')
          )
        );
        // A declared element goes through the target's affinity, as a spell of it would:
        // what resists fire takes less of a fire surge, what is immune takes none.
        const element = this.options?.element;
        const { killed } = harm(engine, targetEntity, rawDamage, undefined, {
          by: this.monster,
          element,
          landed: (hit) => {
            const { damageDealt } = hit;
            flightRecorder.recordCombat(this.monster.name, targetEntity.name, damageDealt, hit.killed);

            const hitMsg = this.hitLine(targetEntity, hit);
            engine.log(hitMsg);
            combinedMessage += (combinedMessage ? ' ' : '') + hitMsg;

            if (!hit.isHeal && damageDealt > 0) dispatchDamageHooks(engine, this.monster, targetEntity, damageDealt);
            if (hit.killed) engine.log(`${targetEntity.name} is slain!`);
          },
        });

        // A mortal blow throws no one, a death refused included.
        if (this.options?.pushImpulse && !killed && targetEntity.isAlive()) {
          const dx = targetEntity.x - this.monster.x;
          const dy = targetEntity.y - this.monster.y;
          applyImpulse(engine, this.monster, targetEntity, dx, dy, this.options.pushImpulse);
        }
      }

      return {
        success: true,
        cost,
        message: combinedMessage,
      };
    } else {
      const message = `${this.monster.name}'s ${this.abilityName} strikes the empty ground!`;
      engine.log(message);
      return {
        success: true,
        cost,
        message,
      };
    }
  }
}
