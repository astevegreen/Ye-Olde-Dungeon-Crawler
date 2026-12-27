import type { ActionHook, ObjectiveDefinition } from '../../engine';
import { MovementAction, NPC, isPrologueRunning, setFlag } from '../../engine';
import { COTW_TOWN } from './town';
import { COTW_DEEPEST_FLOOR_COUNTER } from './spellTablets';
import { HEARTH_TEAR_AWAY_FLAG, HEARTH_TEAR_FALLEN_FLAG, HEARTH_TEAR_LEFT_FLAG, HEARTH_TEAR_RETURNED_FLAG, RELIC_RECOVERED_FLAG } from './relic';
import { COTW_PROLOGUE, PROLOGUE_ENDED_FLAG, PROLOGUE_OBJECTIVES } from './prologue';
import { FIRST_STONE_READ_FLAG } from './firstSpell';
import { GUDRUN_FOUND_FLAG, GUDRUN_ID, KNOCKING_HEARD_FLAG } from './trailOfTheTaken';

const SHOP_VISITED_FLAG = 'cotw_shop_visited';
const SHOPKEEPER_IDS = COTW_TOWN.npcs.filter((npc) => npc.role === 'merchant').map((npc) => npc.id);
const DESCEND_TEXT = "Gear up in Bjarnarhaven's shops, then take the stairs down.";

/** Walking up to a shopkeeper turns the first errand's bearing from the shops to the stairs. */
export const SHOP_VISIT_HOOK: ActionHook = {
  id: 'cotw-shop-visit',
  phase: 'pre',
  actionType: 'MovementAction',
  execute: ({ action, actor, engine }) => {
    if (actor !== engine.player || !(action instanceof MovementAction)) return;
    // The raid's folk have no time for trade.
    if (isPrologueRunning(engine.worldState, COTW_PROLOGUE)) return;
    const target = engine.map.getEntityAt(actor.x + action.dx, actor.y + action.dy, actor.planeId);
    if (target instanceof NPC && SHOPKEEPER_IDS.includes(target.id)) setFlag(engine.worldState, SHOP_VISITED_FLAG, true);
  },
};

/**
 * The running objective the HUD shows under the spell belt (`manifest.objectives`),
 * one line per stage of Blood of Thrym (see quest.ts). Worded so no line gives away
 * a beat before the game reveals it: the Níðhögg choice appears only after Víðnir
 * has spoken.
 */
export const COTW_OBJECTIVES: ObjectiveDefinition[] = [
  // The run's last step comes first, so it wins over any line still open behind it.
  {
    id: 'cotw_objective_portal_ragnarok',
    text: 'Níðhögg is dead. Step into the split root where it fell.',
    availableWhenFlag: 'nidhogg_slain',
  },
  {
    id: 'cotw_objective_portal_home',
    text: 'Níðhögg is driven off. Step onto the path of light where it fled.',
    availableWhenFlag: 'nidhogg_root_sealed',
  },
  {
    // From the first knock heard until she is found, with a bearing (owner, 23 Dec 2026). It gives
    // way at floor 4, whose learning stone is the errand there; nothing here names her. Ahead of the
    // raid's lines: a hero can come down without hearing Hallvard out.
    id: 'cotw_objective_knocking',
    text: 'Someone is knocking behind the rock on floor 1. Follow the drag marks and find them.',
    availableWhenFlag: KNOCKING_HEARD_FLAG,
    doneWhenAnyFlag: [GUDRUN_FOUND_FLAG],
    doneWhenCounterAtLeast: { counter: COTW_DEEPEST_FLOOR_COUNTER, value: 4 },
    pointTo: { entityIds: [GUDRUN_ID], label: 'knocking' },
  },
  // The night raid and its aftermath, ahead of the run's first errand.
  ...PROLOGUE_OBJECTIVES,
  {
    // Until a shop is visited, the bearing leads to the nearest one.
    id: 'cotw_objective_shops',
    text: DESCEND_TEXT,
    doneWhenAnyFlag: [SHOP_VISITED_FLAG],
    doneWhenCounterAtLeast: { counter: COTW_DEEPEST_FLOOR_COUNTER, value: 1 },
    pointTo: { entityIds: SHOPKEEPER_IDS, label: 'shop' },
  },
  {
    id: 'cotw_objective_descend',
    text: DESCEND_TEXT,
    doneWhenCounterAtLeast: { counter: COTW_DEEPEST_FLOOR_COUNTER, value: 1 },
  },
  {
    // Ahead of Act 1's line, which waits behind it until the first stone (floor 4) is read.
    // Recovering the Hearth-Tear ends it too, so a hero who reads no stone still sees the quest.
    id: 'cotw_objective_first_spell',
    text: 'Find a learning stone on floor 4 and learn a new spell.',
    availableWhenFlag: PROLOGUE_ENDED_FLAG,
    doneWhenAnyFlag: [FIRST_STONE_READ_FLAG, RELIC_RECOVERED_FLAG],
    // Done at floor 5 (the deepest reached, so it never comes back); the next entry takes over.
    doneWhenCounterAtLeast: { counter: COTW_DEEPEST_FLOOR_COUNTER, value: 5 },
    // On floor 4 the bearing leads to the stone's shard, then the stone, not the stairs down.
    pointToLearningStone: { carrier: 'shard-carrier', shard: 'shard', stone: 'broken stone' },
  },
  {
    // The same errand from floor 5 on, without the floor number: any later stone will do.
    id: 'cotw_objective_first_spell_later',
    text: 'Find a learning stone and learn a new spell.',
    availableWhenFlag: PROLOGUE_ENDED_FLAG,
    doneWhenAnyFlag: [FIRST_STONE_READ_FLAG, RELIC_RECOVERED_FLAG],
    pointToLearningStone: { carrier: 'shard-carrier', shard: 'shard', stone: 'broken stone' },
  },
  {
    id: 'cotw_objective_act1',
    text: "Something below is stealing the village's warmth. Descend and find it.",
    // Found when the Hearth-Tear is: the siphon's outcomes on floor 22 come before it.
    doneWhenAnyFlag: [RELIC_RECOVERED_FLAG],
    doneWhenCounterAtLeast: { counter: COTW_DEEPEST_FLOOR_COUNTER, value: 26 },
  },
  {
    id: 'cotw_objective_tear_left',
    text: 'You left the Hearth-Tear behind. Go back for it.',
    availableWhenFlag: HEARTH_TEAR_LEFT_FLAG,
    doneWhenAnyFlag: [HEARTH_TEAR_RETURNED_FLAG],
  },
  {
    id: 'cotw_objective_tear_away',
    text: 'Your companion has the Hearth-Tear. Call it back to your side.',
    availableWhenFlag: HEARTH_TEAR_AWAY_FLAG,
    doneWhenAnyFlag: [HEARTH_TEAR_RETURNED_FLAG],
  },
  {
    id: 'cotw_objective_tear_fallen',
    text: 'Your companion fell with the Hearth-Tear. Have it revived in Bjarnarhaven.',
    availableWhenFlag: HEARTH_TEAR_FALLEN_FLAG,
    doneWhenAnyFlag: [HEARTH_TEAR_RETURNED_FLAG],
  },
  {
    // Ahead of Act 2's line, so the errand shows as soon as the shard is in hand.
    id: 'cotw_objective_return',
    text: 'Carry the Hearth-Tear home to Bjarnarhaven.',
    availableWhenFlag: RELIC_RECOVERED_FLAG,
    doneWhenAnyFlag: [HEARTH_TEAR_RETURNED_FLAG],
  },
  {
    id: 'cotw_objective_act2',
    text: "Rot seeps up from a gnawed root of Yggdrasil. Follow it down.",
    doneWhenAnyFlag: ['vidnir_slain'],
  },
  {
    id: 'cotw_objective_nidhogg',
    text: "Níðhögg waits at the root's end. Slay it, or drive it off.",
    availableWhenFlag: 'vidnir_slain',
    doneWhenAnyFlag: ['nidhogg_slain', 'nidhogg_root_sealed'],
  },
];
