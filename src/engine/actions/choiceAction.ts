import type { Action } from './action';
import type { ActionResult } from '../types';
import type { GameEngine } from '../engine';
import type { Player } from '../entities/player';
import type { Monster } from '../entities/monster';
import type { ChoiceDefinition, ChoiceConsequence } from '../types/choice';
import type { LearnOutcome } from '../magic/grimoires';
import { evaluatePredicate } from '../predicates/predicateEvaluator';
import { setFlag, incrementCounter, modifyFaction } from '../state/worldState';
import { createScaledItem } from '../dungeon/lootSpawner';
import { Item } from '../items/item';
import { recordMilestone } from '../renown/renownLedger';
import { DeathResolver, harm, settleWound } from '../combat/deathResolver';
import { growCompanion } from '../combat/lastStand';

/** What the log says of a `learnSpell` consequence, by what came of it. */
const LEARN_LINES: Record<LearnOutcome, string> = {
  learned: 'You have learned {spell}!',
  known: 'You already know {spell}.',
  forgotten: 'You have forgotten {spell}, and cannot learn it again this run.',
  full: 'Every slot in your grimoires is full. {spell} waits in your spellbook until you make room.',
};

/**
 * Applies a list of `ChoiceConsequence`s to `player`/`engine`. Factored out of
 * `ExecuteChoiceAction` (ARCHITECTURE.md §3) so any other content-driven trigger with
 * the same "a list of scalar effects fires" shape — e.g. a timed world event's expiry
 * — can reuse the exact same, tested consequence semantics instead of a second
 * bespoke interpreter.
 */
export function applyConsequences(
  consequences: readonly ChoiceConsequence[],
  engine: GameEngine,
  player: Player
): void {
  let fatalCause: string | undefined;
  const grantItem = (itemId: string, toInventory?: boolean): void => {
    const itemDef = engine.manifest?.items?.find((i) => i.id === itemId);
    let item: Item;
    const itemInstanceId = engine.nextSimulationId(itemId ?? 'choice');
    if (itemDef) {
      item = createScaledItem(itemDef, itemInstanceId, engine.currentFloor, engine.rng);
    } else {
      item = new Item({
        id: itemInstanceId,
        name: itemId.replace(/_/g, ' '),
        unidentifiedName: 'Mysterious Item',
        category: 'weapon',
        weight: 1000,
        bulk: 100,
        quality: 'normal',
        identified: true,
      });
    }

    if (toInventory !== false) {
      const canContain = player.inventory.primaryPack.canContain(item);
      if (canContain.allowed) {
        player.inventory.primaryPack.addItem(item);
        engine.log(`Received ${item.name} (stored in pack).`);
      } else {
        engine.map.addItemAt(player.x, player.y, item);
        engine.log(`Pack full! ${item.name} dropped at your feet.`);
      }
    } else {
      engine.map.addItemAt(player.x, player.y, item);
      engine.log(`${item.name} dropped at your feet.`);
    }
  };
  for (const c of consequences) {
    switch (c.type) {
      case 'setFlag': {
        setFlag(engine.worldState, c.flag, c.value);
        break;
      }
      case 'modifyCounter': {
        incrementCounter(engine.worldState, c.counter, c.delta);
        break;
      }
      case 'modifyFaction': {
        modifyFaction(engine.worldState, c.faction, c.delta);
        break;
      }
      case 'grantItem': {
        grantItem(c.itemId, c.toInventory);
        break;
      }
      case 'applyBuff':
      case 'applyStatus': {
        // Through the hero, as every other path: immunities refuse it, `onApply` runs.
        player.statusManager.applyStatus(
          { type: c.statusType, duration: c.duration, potency: c.potency },
          [],
          player,
          engine
        );
        break;
      }
      case 'recordMilestone': {
        recordMilestone(engine, c.milestoneId);
        break;
      }
      case 'cureStatus': {
        for (const type of c.statusTypes) player.statusManager.removeStatus(type);
        break;
      }
      case 'damagePlayer': {
        const hit = harm(engine, player, c.amount, undefined, { unsettled: true });
        if (hit.killed) fatalCause = c.cause ?? 'a dark bargain';
        else settleWound(engine, player, hit);
        break;
      }
      case 'logMessage': {
        engine.log(c.message);
        break;
      }
      case 'alertMonsters': {
        const radius = c.radius ?? 8;
        const monsters = engine.map
          .getAllEntities()
          .filter((e) => e.type === 'monster') as Monster[];
        for (const m of monsters) {
          const dx = m.x - player.x;
          const dy = m.y - player.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= radius && m.faction === 'hostile') {
            m.alert();
          }
        }
        break;
      }
      case 'modifyPermanentStat': {
        // Reads baseAttackValue/baseDefenseValue (the raw base), not the attack/
        // defense getter — that getter is the *computed* total through
        // calculateAttribute, already including equipment/pact bonuses. Reading it
        // back through the setter would bake the current gear's bonus into the
        // permanent base, double-counting it on every future equip/unequip.
        if (c.stat === 'attack') {
          player.attack = player.baseAttackValue + c.delta;
        } else if (c.stat === 'speed') {
          player.speed += c.delta;
        } else {
          player.defense = player.baseDefenseValue + c.delta;
        }
        break;
      }
      case 'grantCompanion': {
        // The only way a hero gains a companion: it opens the summon gate
        // (GameEngine.summonCompanion). Uses the literal 'companion_bonded' rather than
        // GameEngine.COMPANION_BONDED_FLAG — GameEngine is imported type-only here, so its
        // static value isn't accessible; keep the two in sync if either changes.
        setFlag(engine.worldState, 'companion_bonded', true);
        // The granted companion joins whatever the hero had, rather than the grant failing
        // silently under a log line saying it arrived (R-cotw-2): the one at their side steps
        // back (dismissed, to be called again), and a fallen one stays for a trainer to raise.
        if (engine.companion && engine.companion.companionDefinitionId !== c.companionId) engine.dismissCompanion();
        if (engine.companion) break;
        // `summonCompanion` refuses while a fallen one waits for revival; the grant isn't a
        // call, so it sets the record aside for the summon and puts it back.
        const fallen = engine.deadCompanionRecord;
        engine.deadCompanionRecord = null;
        growCompanion(engine, engine.summonCompanion(c.companionId));
        engine.deadCompanionRecord = fallen;
        break;
      }
      case 'learnSpell': {
        const name = engine.manifest?.spells?.find((s) => s.id === c.spellId)?.name ?? c.spellId;
        const { outcome } = player.learnSpellResult(c.spellId);
        engine.log(LEARN_LINES[outcome].replace('{spell}', name));
        // Neither a known spell nor a forgotten one can be taught: the item stands in for both.
        if (c.orGrantItem && (outcome === 'known' || outcome === 'forgotten')) grantItem(c.orGrantItem);
        break;
      }
      case 'offerForge': {
        player.offerForge({ source: c.source, ...(c.element ? { element: c.element } : {}), ...(c.fated ? { fated: c.fated } : {}) });
        break;
      }
      case 'grantPerk': {
        const perk = engine.manifest?.perks?.find((p) => p.id === c.perkId);
        // A perk that raises max HP raises HP with it, as the temple's blessing does.
        const maxHpBefore = player.maxHp;
        if (perk && player.grantPerk(perk)) player.hp += Math.max(0, player.maxHp - maxHpBefore);
        break;
      }
      case 'modifyAttribute': {
        player.modifyAttribute(c.attribute, c.delta);
        break;
      }
    }
  }
  // A lethal consequence resolves after the whole list, so its own log line precedes the death.
  if (fatalCause) DeathResolver.resolveDeath(engine, undefined, player, { cause: fatalCause });
}

export class ExecuteChoiceAction implements Action {
  constructor(
    public readonly player: Player,
    public readonly choice: ChoiceDefinition,
    public readonly optionId: string
  ) {}

  public perform(engine: GameEngine): ActionResult {
    const option = this.choice.options.find((opt) => opt.id === this.optionId);
    if (!option) {
      return {
        success: false,
        cost: 0,
        message: `Choice option "${this.optionId}" was not found.`,
      };
    }

    // Evaluate precondition if defined
    if (option.predicate && !evaluatePredicate(option.predicate, engine.worldState)) {
      const failMessage = option.disabledReason ?? `Requirements not met for "${option.label}".`;
      engine.log(failMessage);
      return {
        success: false,
        cost: 0,
        message: failMessage,
      };
    }

    applyConsequences(option.consequences, engine, this.player);

    return {
      success: true,
      cost: 0,
      message: `Choice resolved: ${option.label}`,
    };
  }
}
