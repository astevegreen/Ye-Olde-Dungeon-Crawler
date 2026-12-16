import type { ActionHook, EngineContext } from '../../engine';
import { awardMilestone } from '../../engine';
import { cotwMilestone } from './renown';

/** Act 1's plot device: the stolen shard of Sól's sun-chariot (quest.ts). */
export const HEARTH_TEAR_ID = 'hearth_tear_fragment';
/** Set once the hero first holds the Hearth-Tear: the "Hearth-Tear Reclaimed" milestone. */
export const RELIC_RECOVERED_FLAG = 'relic_recovered';
/** Set while the shard, once held and not yet home, is not on the hero: the objective sends them back for it. */
export const HEARTH_TEAR_LEFT_FLAG = 'hearth_tear_left';
/** Set when the hero first reaches Bjarnarhaven with it: the Great Thaw (narrative.ts). */
export const HEARTH_TEAR_RETURNED_FLAG = 'hearth_tear_returned';

function carriesHearthTear(engine: EngineContext): boolean {
  return engine.player.inventory.getAllCarriedItems().some((i) => i.definitionId === HEARTH_TEAR_ID);
}

/** Whether the Hearth-Tear has come home, this very turn included: the town's thaw waits on it. */
export function hearthTearHome(engine: EngineContext): boolean {
  return engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG) || (engine.currentFloor === 0 && carriesHearthTear(engine));
}

/**
 * Marks the Hearth-Tear recovered once the hero carries it, and until it is home notes
 * whether the hero has left it behind (it stays on its floor, saves included). It runs after every action
 * rather than on the pickup itself, since loot can also arrive through the inventory's
 * own transfers; the next turn after picking it up is soon enough.
 */
export const COTW_RELIC_HOOK: ActionHook = {
  id: 'cotw-hearth-tear-recovered',
  phase: 'post',
  actionType: '*',
  execute: ({ actor, engine }) => {
    if (actor !== engine.player || engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG)) return;
    const carried = carriesHearthTear(engine);
    if (engine.getWorldFlag(RELIC_RECOVERED_FLAG)) {
      if (engine.getWorldFlag(HEARTH_TEAR_LEFT_FLAG) === !carried) return;
      engine.setWorldFlag(HEARTH_TEAR_LEFT_FLAG, !carried);
      if (carried) return;
      const here = engine.map.getAllGroundItems().some(({ items }) => items.some((i) => i.definitionId === HEARTH_TEAR_ID));
      const where = here && engine.currentFloor > 0 ? `, on floor ${engine.currentFloor}` : '';
      engine.log(`Bjarnarhaven stays cold without the Hearth-Tear. It lies where you left it${where}.`);
    } else if (carried) {
      engine.setWorldFlag(RELIC_RECOVERED_FLAG, true);
      engine.log('The Hearth-Tear is yours. Carry it home, and Bjarnarhaven will be warm again.');
      awardMilestone(engine, cotwMilestone('hearth_tear_reclaimed'));
    }
  },
};
