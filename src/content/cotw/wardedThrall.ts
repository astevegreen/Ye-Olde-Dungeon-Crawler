import type { ActionHook } from '../../engine';
import { CastSpellAction, Monster } from '../../engine';

/**
 * The Warded Thrall (`monsters/legacy.ts`): from floor 2, one foe that Magic Arrow does nothing to,
 * so floors 1-4 are not won by arrows alone (owner, 23 Dec 2026). A blade is its answer. The first
 * arrow it drinks shows the hint that says so (hints.ts).
 */
export const WARDED_THRALL_ID = 'warded_thrall';
export const WARD_DRANK_EVENT = 'cotw:ward_drank_arrow';

export const WARDED_THRALL_HOOK: ActionHook = {
  id: 'cotw-warded-thrall',
  phase: 'post',
  actionType: 'CastSpellAction',
  execute: ({ action, actor, engine, result }) => {
    if (actor !== engine.player || !result?.success || !(action instanceof CastSpellAction) || action.spellId !== 'magic_arrow') return;
    const target = engine.map.getEntityAt(action.targetX, action.targetY, actor.planeId);
    if (!(target instanceof Monster) || target.definitionId !== WARDED_THRALL_ID) return;
    engine.emitGameEvent({ type: WARD_DRANK_EVENT, turn: engine.turnCount, actorId: actor.id, targetId: target.id });
  },
};
