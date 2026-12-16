import type { ActionHook, EngineContext } from '../../engine';
import { Container, awardMilestone, type Companion, type Item } from '../../engine';
import { cotwMilestone } from './renown';

/** Act 1's plot device: the stolen shard of Sól's sun-chariot (quest.ts). */
export const HEARTH_TEAR_ID = 'hearth_tear_fragment';
/** Set once the hero first holds the Hearth-Tear: the "Hearth-Tear Reclaimed" milestone. */
export const RELIC_RECOVERED_FLAG = 'relic_recovered';
/**
 * Where the shard is while it is neither carried nor home, one flag at a time: left somewhere,
 * or in the pack of a companion sent away or fallen. Each has its objective (objectives.ts).
 */
export const HEARTH_TEAR_LEFT_FLAG = 'hearth_tear_left';
export const HEARTH_TEAR_AWAY_FLAG = 'hearth_tear_away';
export const HEARTH_TEAR_FALLEN_FLAG = 'hearth_tear_fallen';
/** Set when the hero first reaches Bjarnarhaven with it: the Great Thaw (narrative.ts). */
export const HEARTH_TEAR_RETURNED_FLAG = 'hearth_tear_returned';

const OUT_OF_HAND_FLAGS = [HEARTH_TEAR_LEFT_FLAG, HEARTH_TEAR_AWAY_FLAG, HEARTH_TEAR_FALLEN_FLAG];

const isHearthTear = (item: Item): boolean => item.definitionId === HEARTH_TEAR_ID;
const holdsHearthTear = (who: Pick<Companion, 'inventory'> | null): boolean => !!who?.inventory.getAllCarriedItems().some(isHearthTear);
/** The shard itself, or a chest or bag with it inside, at any depth. */
const containsHearthTear = (item: Item): boolean => isHearthTear(item) || (item instanceof Container && item.getItems().some(containsHearthTear));

/** In the hero's pack, or in that of the companion at their side. */
function carriesHearthTear(engine: EngineContext): boolean {
  return holdsHearthTear(engine.player) || holdsHearthTear(engine.companion);
}

/** Which of the three flags holds for a shard that is not carried. */
function whereHearthTearIs(engine: EngineContext): string {
  if (holdsHearthTear(engine.dismissedCompanion)) return HEARTH_TEAR_AWAY_FLAG;
  return holdsHearthTear(engine.deadCompanionRecord) ? HEARTH_TEAR_FALLEN_FLAG : HEARTH_TEAR_LEFT_FLAG;
}

/** What the log says as one of the three flags starts to hold. */
function hearthTearLine(engine: EngineContext, flag: string): string {
  if (flag === HEARTH_TEAR_AWAY_FLAG) {
    return `${engine.dismissedCompanion?.name} went off with the Hearth-Tear in its pack. Call it back to your side to bring the shard home.`;
  }
  if (flag === HEARTH_TEAR_FALLEN_FLAG) {
    return `${engine.deadCompanionRecord?.name} fell with the Hearth-Tear in its pack. The shard is safe there: have Ranvild revive your companion in Bjarnarhaven.`;
  }
  const here = engine.currentFloor > 0 && engine.map.getAllGroundItems().some(({ items }) => items.some(containsHearthTear));
  const where = here ? `, on floor ${engine.currentFloor}` : '';
  return `Bjarnarhaven stays cold without the Hearth-Tear. It lies where you left it${where}.`;
}

/** Whether the Hearth-Tear has come home, this very turn included: the town's thaw waits on it. */
export function hearthTearHome(engine: EngineContext): boolean {
  return engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG) || (engine.currentFloor === 0 && carriesHearthTear(engine));
}

/**
 * Marks the Hearth-Tear recovered once the hero carries it, and until it is home keeps track of
 * where it is when they don't (a floor and a companion's pack both keep it, saves included). It
 * runs after every action rather than on the pickup itself, since loot can also arrive through
 * the inventory's own transfers; the next turn after picking it up is soon enough.
 */
export const COTW_RELIC_HOOK: ActionHook = {
  id: 'cotw-hearth-tear-recovered',
  phase: 'post',
  actionType: '*',
  execute: ({ actor, engine }) => {
    if (actor !== engine.player || engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG)) return;
    const carried = carriesHearthTear(engine);
    if (engine.getWorldFlag(RELIC_RECOVERED_FLAG)) {
      const noted = OUT_OF_HAND_FLAGS.find((flag) => engine.getWorldFlag(flag));
      const now = carried ? undefined : whereHearthTearIs(engine);
      if (noted === now) return;
      if (noted) engine.setWorldFlag(noted, false);
      if (!now) return;
      engine.setWorldFlag(now, true);
      engine.log(hearthTearLine(engine, now));
    } else if (carried) {
      engine.setWorldFlag(RELIC_RECOVERED_FLAG, true);
      engine.log('The Hearth-Tear is yours. Carry it home, and Bjarnarhaven will be warm again.');
      awardMilestone(engine, cotwMilestone('hearth_tear_reclaimed'));
    }
  },
};
