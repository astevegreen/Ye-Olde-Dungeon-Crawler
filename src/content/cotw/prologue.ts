import type {
  Action,
  ActionHook,
  ActionResult,
  Actor,
  AIStrategy,
  GameEngine,
  ChoiceDefinition,
  EngineContext,
  ObjectiveDefinition,
  PrologueDefinition,
  PrologueNpc,
  TimedEventDefinition,
} from '../../engine';
import {
  BASE_ACTION_COST,
  ExecuteChoiceAction,
  MeleeAttackAction,
  Monster,
  MovementAction,
  NPC,
  concludePrologue,
  effectiveManaCost,
  getCounter,
  getFlag,
  incrementCounter,
  isPrologueRunning,
  modifyFaction,
  prologueMonsterId,
  setFlag,
} from '../../engine';
import { makeLootItem } from './items/makeItem';
import { COTW_SPELLS } from './spells';

/**
 * The night the hearth went cold (`manifest.prologue`, docs/architecture/content-extensibility.md):
 * a new hero comes home from the hunt to find the troll-wife coven in Bjarnarhaven, prying
 * the Hearth-Tear out of the plaza fountain while their thralls hold three villagers. The
 * hero frees whom they can before the countdown runs out and the coven sinks down the
 * cellar stairs with the shard, which is where the run proper goes next. Then the dying
 * gate-ward, Hallvard, tells them what was taken and where.
 *
 * It teaches without a word of tutorial: walking and bump-fighting thralls, drinking when
 * hurt (the hero cannot die here, but is struck down at 1 HP and loses whoever is still
 * held), shooting a fleeing rime-wolf or a channelling warlock with Magic Arrow, picking
 * up the gift a freed villager drops (Sigrun's is a Seiðr draught, the hero's first look at
 * Seiðr). Each villager freed raises the townsfolk's standing, so saving all three lowers
 * Bjarnarhaven's prices for the run (`merchantPricing`), and each one's kin remembers it.
 * Freeing none costs nothing.
 *
 * Staged on the real town map (owner's choice, 2026-10-02), so it teaches the town too.
 */

export const PROLOGUE_STARTED_FLAG = 'cotw_prologue_started';
export const PROLOGUE_ENDED_FLAG = 'cotw_prologue_ended';
const FLAG_COVEN_FLED = 'cotw_prologue_coven_fled';
/** Stops the countdown: set by its own expiry, or when the raid ends early (the hero struck down). */
const FLAG_COUNTDOWN_STOPPED = 'cotw_prologue_countdown_stopped';
const FLAG_STRUCK_DOWN = 'cotw_prologue_struck_down';
const FLAG_SAW_COVEN = 'cotw_prologue_saw_coven';
/** The hero has been told, once, how Seiðr comes back while the rite bars rest. */
const FLAG_TOLD_LOW_SEIDR = 'cotw_prologue_told_low_seidr';
/** Both warlocks fell with villagers still held: no clock runs on the rest of the rescue. */
const FLAG_RITE_BROKEN = 'cotw_prologue_rite_broken';
const FLAG_ALL_SAVED = 'cotw_prologue_all_saved';
export const GATEWARD_HEARD_FLAG = 'cotw_prologue_gateward_heard';
const COUNTER_SAVED = 'cotw_prologue_villagers_saved';
const GATEWARD_CHOICE_ID = 'cotw_prologue_last_words';
const GATEWARD_ID = 'prologue-hallvard';
const WARLOCK_ID = 'prologue_coven_warlock';

/** Townsfolk standing for each villager freed: all three take it from 10 to the 20 discount tier. */
const STANDING_PER_VILLAGER = 4;
/** Turns the coven needs to pry the Hearth-Tear loose: enough to free all three with no wasted step. */
const RAID_TURNS = 72;
const FOUNTAIN = { x: 28, y: 18 };
const FOUNTAIN_NOTICE_RADIUS = 7;
/** A town door during the raid, bumped, opened or bashed. */
const BARRED_DOOR_LINE = 'The door is barred from within until this night is over.';

interface Villager extends PrologueNpc {
  /** Who they are, for the line logged when they are taken ("Eir, the temple’s acolyte"). */
  shortName: string;
  kin: string;
  /** Where they are held, for the cries that steer the hero to them ("by the temple steps"). */
  where: string;
  /** Logged as they run free; they drop `gift` where they stood. */
  freedMessage: string;
  gift: { itemId: string };
}

export const PROLOGUE_VILLAGERS: Villager[] = [
  {
    id: 'prologue-eir',
    name: 'Eir the Acolyte',
    shortName: 'Eir',
    kin: 'the temple’s acolyte',
    where: 'by the temple steps',
    position: { x: 27, y: 24 },
    greeting: 'The thrall has me by the hair! Get it off me!',
    freedMessage: 'Eir scrambles up and runs for the longhouse. "Take it, it is all I have!" Her broth-flask lies in the snow.',
    gift: { itemId: 'hearth_broth_flask' },
  },
  {
    id: 'prologue-sigrun',
    name: 'Sigrun, Olaf’s Daughter',
    shortName: 'Sigrun',
    kin: 'Olaf’s daughter',
    where: 'by Olaf’s store',
    position: { x: 12, y: 13 },
    greeting: 'Father barred the door with me still outside! Help me!',
    // Sprint M4: her gift is the hero's first look at Seiðr, the well Magic Arrow draws on.
    freedMessage: 'Sigrun bolts for the longhouse, leaving a Seiðr draught in the snow. “Your well runs dry fast. Drink, and aim true.”',
    gift: { itemId: 'mana_potion' },
  },
  {
    id: 'prologue-brandr',
    name: 'Brandr the Apprentice',
    shortName: 'Brandr',
    kin: 'Gunther’s apprentice',
    where: 'by the armory',
    position: { x: 42, y: 12 },
    greeting: 'I only came out for the forge chisel. Now look at me.',
    freedMessage: 'Brandr runs for the longhouse and drops his forge chisel in the snow. "Keep it. Gunther will forge me another."',
    gift: { itemId: 'rime_bit_chisel' },
  },
];

/** The townsfolk out in the lanes that night, who have no time for trade or talk. */
const RAID_LINES: Record<string, string> = {
  'npc-guard': 'Bjorn leans on his spear, bleeding through his mail. “I can’t hold them alone. Get the folk clear!”',
  'npc-trainer': 'Ranvild has her hounds by the scruff. “They’d run straight at the witches. Go, I’ll keep them back!”',
};
const RAID_LINE_DEFAULT = 'There is no time to talk. The coven is at the fountain.';
const RAID_LINE_RITE_BROKEN = 'There is no time to talk. The thralls still hold our folk.';

const villagerFor = (id: string) => PROLOGUE_VILLAGERS.find((v) => v.id === id);
const savedFlag = (id: string) => `${id}_saved`;
const takenFlag = (id: string) => `${id}_taken`;
const isAccountedFor = (ctx: EngineContext, id: string) =>
  getFlag(ctx.worldState, savedFlag(id)) || getFlag(ctx.worldState, takenFlag(id));
export const chebyshev = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Counts the hero's turns of the raid, for the held villagers' cries. Saved with the world. */
const COUNTER_RAID_TURNS = 'cotw_prologue_raid_turns';
/** Every this many turns the nearest held villager cries out again, so the hero can steer by it. */
const CRY_EVERY = 12;

export type RaidVillagerId = 'prologue-eir' | 'prologue-sigrun' | 'prologue-brandr';

/** Whether the villager was freed in this run's prologue. */
export function prologueVillagerSaved(ctx: EngineContext, id: RaidVillagerId): boolean {
  return getFlag(ctx.worldState, savedFlag(id));
}

/** Whether the coven dragged the villager down when the raid ended (they wait on floor 22). */
export function prologueVillagerTaken(ctx: EngineContext, id: RaidVillagerId): boolean {
  return getFlag(ctx.worldState, takenFlag(id));
}

export const COTW_PROLOGUE: PrologueDefinition = {
  playerSpawn: { x: 22, y: 33 },
  startFlag: PROLOGUE_STARTED_FLAG,
  endFlag: PROLOGUE_ENDED_FLAG,
  dark: true,
  heroHpFloor: 1,
  // Its hooks bar every door (`barredDoorHook`), so no blink lands the hero behind one.
  barsDoors: true,
  openingMessage:
    'Night, and the wind off the pines carries smoke. You are home from the hunt at last, but Bjarnarhaven is screaming: cries from the temple steps, from Olaf’s store, from the armory. In the plaza something cold is chanting.',
  closingMessage:
    'Grey dawn comes up over a village gone silent. The fountain is ice, and every hearth burns low and blue. Hallvard the gate-ward lies by the cellar stairs.',
  monsters: [
    { definitionId: 'prologue_rime_wolf', position: { x: 22, y: 29 } },
    // Each villager's captor, a step away from them.
    { definitionId: 'prologue_coven_thrall', position: { x: 28, y: 23 } },
    { definitionId: 'prologue_coven_thrall', position: { x: 13, y: 14 } },
    { definitionId: 'prologue_coven_thrall', position: { x: 43, y: 13 } },
    { definitionId: 'prologue_rime_wolf', position: { x: 41, y: 14 } },
    // The coven at the fountain, and one thrall keeping the plaza.
    { definitionId: WARLOCK_ID, position: { x: 27, y: 18 }, awake: true },
    { definitionId: WARLOCK_ID, position: { x: 30, y: 19 }, awake: true },
    { definitionId: 'prologue_coven_thrall', position: { x: 25, y: 20 } },
  ],
  npcs: PROLOGUE_VILLAGERS.map(({ id, name, position, greeting }) => ({ id, name, position, greeting })),
  aftermathNpcs: [
    { id: GATEWARD_ID, name: 'Hallvard the Gate-Ward', role: 'guard', position: { x: 31, y: 9 }, choiceId: GATEWARD_CHOICE_ID },
  ],
  aftermathFlag: GATEWARD_HEARD_FLAG,
};

/**
 * Each villager's captor: the thrall placed a step from them. Its death frees them, so
 * striking the thralls down is the whole rescue (GitHub #11: a hero who had killed every
 * thrall in sight still lost all three, not knowing they had to be walked into as well).
 */
const CAPTOR_IDS: ReadonlyMap<string, string | undefined> = new Map(
  PROLOGUE_VILLAGERS.map((v) => {
    const index = (COTW_PROLOGUE.monsters ?? []).findIndex(
      (m) => m.definitionId === 'prologue_coven_thrall' && chebyshev(m.position, v.position) <= 1
    );
    return [v.id, index >= 0 ? prologueMonsterId(index) : undefined];
  })
);

/**
 * The coven's rite: when it runs out they flee with the shard, taking whoever is still held.
 * Killing both warlocks stops it (`breakRite`).
 */
export const PROLOGUE_TIMED_EVENT: TimedEventDefinition = {
  id: 'cotw_prologue_raid',
  startFlag: PROLOGUE_STARTED_FLAG,
  turnLimit: RAID_TURNS,
  resolvedFlag: FLAG_COUNTDOWN_STOPPED,
  label: 'Coven’s rite',
  expireConsequences: [{ type: 'setFlag', flag: FLAG_COVEN_FLED, value: true }],
  // With no monster left to act, the night ends a turn after the countdown goes: say why it went.
  expireMessage: 'At the fountain the rite is done.',
};

/** Hallvard's last words: what was taken, where it went, and where to go first. */
export const GATEWARD_CHOICE: ChoiceDefinition = {
  id: GATEWARD_CHOICE_ID,
  title: 'Hallvard the Gate-Ward',
  description:
    'Hallvard sits against the cellar wall, frost creeping across his mail. He finds your hand.\n\n' +
    '“You came back. Late, but you came. Listen. Those were troll-wives, witches out of the Ironwood, and they came for the Hearth-Tear. A shard of Sól’s own sun-chariot. It has kept this valley warm through every winter since before my grandfather’s grandfather. Without it the cold will not stop. Not at the fountain. Not at any hearth.\n\n' +
    'They took it down the cellar. That is the old way into the duergar halls under the mountain, and nobody has gone down there in a hundred years.\n\n' +
    'Go to Olaf, to Gunther, to Astrid. Spend what you have on what will keep you breathing. Torvald’s temple mends what the dark does to a body. Then go down after it. Bring it…”\n\n' +
    'His hand falls from yours.',
  options: [
    {
      id: 'close_his_eyes',
      label: 'Close his eyes',
      consequences: [
        { type: 'setFlag', flag: GATEWARD_HEARD_FLAG, value: true },
        { type: 'logMessage', message: 'You close Hallvard’s eyes. Below the cellar stairs, the dark breathes cold.' },
      ],
    },
  ],
  cancelable: true,
  cancelLabel: 'Step back',
};

/** The prologue's lines in the HUD objective, ahead of the run's own (objectives.ts). */
export const PROLOGUE_OBJECTIVES: ObjectiveDefinition[] = [
  {
    // Time left once all are free: the coven itself, for a hero who wants a parting blow.
    id: 'cotw_objective_prologue_coven',
    text: 'The villagers are safe. The coven still works at the fountain: strike before it finishes.',
    availableWhenFlag: FLAG_ALL_SAVED,
    doneWhenAnyFlag: [PROLOGUE_ENDED_FLAG],
    pointTo: {
      entityIds: (COTW_PROLOGUE.monsters ?? []).flatMap((m, i) => (m.definitionId === WARLOCK_ID ? [prologueMonsterId(i)] : [])),
      label: 'troll-wife',
    },
  },
  {
    id: 'cotw_objective_prologue_rite_broken',
    text: 'The rite is broken. Strike down the thralls that still hold villagers: take the time you need.',
    pointTo: { entityIds: PROLOGUE_VILLAGERS.map((v) => v.id), label: 'held villager', all: true },
    availableWhenFlag: FLAG_RITE_BROKEN,
    doneWhenAnyFlag: [PROLOGUE_ENDED_FLAG],
  },
  {
    // What is at stake, said (AI playtests, rounds 2-4): the held go down with the coven (floor 22's captives).
    id: 'cotw_objective_prologue_raid',
    text: 'Thralls hold villagers. Strike each thrall down to free its captive: any still held when the rite ends are dragged below. Killing both troll-wives at the fountain stops the rite.',
    pointTo: { entityIds: PROLOGUE_VILLAGERS.map((v) => v.id), label: 'held villager', all: true },
    availableWhenFlag: PROLOGUE_STARTED_FLAG,
    doneWhenAnyFlag: [PROLOGUE_ENDED_FLAG],
  },
  {
    id: 'cotw_objective_prologue_gateward',
    text: 'Hallvard the gate-ward lies by the cellar stairs. Go to him.',
    availableWhenFlag: PROLOGUE_ENDED_FLAG,
    doneWhenAnyFlag: [GATEWARD_HEARD_FLAG],
    pointTo: { entityIds: [GATEWARD_ID], label: 'Hallvard' },
  },
];

function dropGift(ctx: EngineContext, villager: Villager, x: number, y: number): void {
  ctx.map.addItemAt(x, y, makeLootItem(villager.gift.itemId, `${villager.id}-gift`, ctx.rng));
}

function freeVillager(ctx: EngineContext, npc: NPC): void {
  const villager = villagerFor(npc.id);
  if (!villager || isAccountedFor(ctx, villager.id)) return;
  setFlag(ctx.worldState, savedFlag(villager.id), true);
  incrementCounter(ctx.worldState, COUNTER_SAVED, 1);
  modifyFaction(ctx.worldState, 'townsfolk', STANDING_PER_VILLAGER);
  const { x, y } = npc;
  ctx.removeEntity(npc);
  dropGift(ctx, villager, x, y);
  ctx.log(villager.freedMessage);
  if (getCounter(ctx.worldState, COUNTER_SAVED) === PROLOGUE_VILLAGERS.length) {
    setFlag(ctx.worldState, FLAG_ALL_SAVED, true);
    // A rescue short-circuits the move, so the raid hook won't see this turn: end it here.
    if (covenSlain(ctx)) endRaid(ctx);
    else ctx.log(`Every villager the thralls held is free. At the fountain, to the ${bearing(ctx.player, FOUNTAIN)}, the coven works on.`);
  }
}

/** A held villager whose thrall has died runs free at once (`CAPTOR_IDS`). */
function freeVillagersWhoseCaptorFell(ctx: EngineContext): void {
  for (const villager of PROLOGUE_VILLAGERS) {
    if (isAccountedFor(ctx, villager.id)) continue;
    const npc = ctx.map.getEntityById(villager.id);
    if (!(npc instanceof NPC)) continue;
    const captorId = CAPTOR_IDS.get(villager.id);
    const captor = captorId ? ctx.map.getEntityById(captorId) : undefined;
    if (captor?.isAlive()) continue;
    ctx.log(`The thrall that held ${villager.shortName} is down.`);
    freeVillager(ctx, npc);
  }
}

/** The compass point from `from` to `to` (y grows southward), in integer arithmetic. */
export function bearing(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  // Within 22.5° of an axis (tan ≈ 12/29) the bearing is that axis.
  if (29 * Math.abs(dy) <= 12 * Math.abs(dx)) return dx >= 0 ? 'east' : 'west';
  if (29 * Math.abs(dx) <= 12 * Math.abs(dy)) return dy >= 0 ? 'south' : 'north';
  return `${dy < 0 ? 'north' : 'south'}-${dx < 0 ? 'west' : 'east'}`;
}

/**
 * The held villagers cry out, so a hero in the dark can find them (GitHub #11): every one,
 * with its bearing, on the raid's first turn; after that the nearest, every `CRY_EVERY` turns,
 * unless the hero is already at their side.
 */
function callOut(ctx: EngineContext): void {
  const held = PROLOGUE_VILLAGERS.flatMap((villager) => {
    const npc = isAccountedFor(ctx, villager.id) ? undefined : ctx.map.getEntityById(villager.id);
    return npc ? [{ villager, npc }] : [];
  });
  if (held.length === 0) return;
  const turn = incrementCounter(ctx.worldState, COUNTER_RAID_TURNS, 1);
  const p = ctx.player;
  if (turn === 1) {
    const where = held.map(({ villager, npc }) => `${villager.shortName} ${villager.where}, to the ${bearing(p, npc)}`);
    ctx.log(`Screams carry through the dark: ${where.join('; ')}. The coven chants at the plaza fountain, to the ${bearing(p, FOUNTAIN)}: two troll-wives, and while either lives the rite goes on.`);
    return;
  }
  if (turn % CRY_EVERY !== 0) return;
  const { villager, npc } = held.reduce((a, b) => (chebyshev(p, b.npc) < chebyshev(p, a.npc) ? b : a));
  if (chebyshev(p, npc) <= 2) return;
  ctx.log(`To the ${bearing(p, npc)}, ${villager.where}, ${villager.shortName} cries out: “${villager.greeting}”`);
}

/** Whether every warlock the raid placed at the fountain has been killed. */
function covenSlain(ctx: EngineContext): boolean {
  const warlocks = (COTW_PROLOGUE.monsters ?? []).filter((m) => m.definitionId === WARLOCK_ID).length;
  return ctx.compendium.getEntry(WARLOCK_ID).kills >= warlocks;
}

/** Once, when both warlocks fall with villagers still held: the countdown stops, and they can be freed in peace. */
function breakRite(ctx: EngineContext): void {
  if (getFlag(ctx.worldState, FLAG_RITE_BROKEN)) return;
  setFlag(ctx.worldState, FLAG_RITE_BROKEN, true);
  setFlag(ctx.worldState, FLAG_COUNTDOWN_STOPPED, true);
  ctx.log('The chant dies with the second troll-wife, and the rite is broken. The thralls still hold their captives: free them, and take the time you need.');
}

/** Their thrall still at their side, if any: it has to be dealt with first. */
function captorBeside(ctx: EngineContext, npc: NPC): Monster | undefined {
  return ctx.map
    .getAllEntities()
    .find(
      (e): e is Monster =>
        e instanceof Monster &&
        e.isAlive() &&
        e.faction !== 'player' &&
        Math.max(Math.abs(e.x - npc.x), Math.abs(e.y - npc.y)) <= 1
    );
}

/**
 * Ends the raid, once: whoever is still held is dragged down after the coven, the
 * prologue concludes (dawn, the gate-ward), and the hero wakes mended.
 */
function endRaid(ctx: EngineContext): void {
  if (!isPrologueRunning(ctx.worldState, COTW_PROLOGUE)) return;
  // A blow the HP floor held back strikes the hero down, even on the action the coven flees.
  if (ctx.player.wasHeldAtHpFloor) setFlag(ctx.worldState, FLAG_STRUCK_DOWN, true);
  const struckDown = getFlag(ctx.worldState, FLAG_STRUCK_DOWN);
  setFlag(ctx.worldState, FLAG_COUNTDOWN_STOPPED, true);
  ctx.log(raidEndLine(ctx, struckDown));
  for (const villager of PROLOGUE_VILLAGERS) {
    if (isAccountedFor(ctx, villager.id)) continue;
    setFlag(ctx.worldState, takenFlag(villager.id), true);
    const npc = ctx.map.getEntityById(villager.id);
    if (npc) ctx.removeEntity(npc);
    ctx.log(`They drag ${villager.shortName}, ${villager.kin}, down into the dark.`);
  }
  concludePrologue(ctx, COTW_PROLOGUE, true);
  ctx.player.heal(ctx.player.maxHp);
  ctx.player.restoreMana(ctx.player.maxMana);
  ctx.log(dawnLine(getCounter(ctx.worldState, COUNTER_SAVED), struckDown));
}

/** How the raid ends, as the hero sees it. */
function raidEndLine(ctx: EngineContext, struckDown: boolean): string {
  if (struckDown) return 'A blow takes you off your feet. The snow is very cold, and then there is nothing.';
  return covenSlain(ctx)
    ? // The matriarch the Oath later bargains with (choices.ts), seen once here.
      'Over her sisters’ bodies a third troll-wife, older and taller, steps out of the fountain’s shadow. She tears the Hearth-Tear loose with her bare hands, looks at you once, and sinks down the cellar stairs with it. The thralls melt into the dark after her.'
    : 'The chant breaks off. What is left of the coven sinks down the cellar stairs with the Hearth-Tear blazing, and the thralls melt into the dark after it.';
}

/** The tally at dawn of the villagers brought home. */
function dawnLine(saved: number, struckDown: boolean): string {
  if (saved === PROLOGUE_VILLAGERS.length) {
    return 'Every villager the thralls held is safe in the longhouse. Bjarnarhaven will not forget it.';
  }
  if (saved > 0) return `${saved} of the ${PROLOGUE_VILLAGERS.length} the thralls held are safe in the longhouse.`;
  return struckDown
    ? 'You wake where you fell, someone’s cloak thrown over you, your wounds bound.'
    : 'None of the villagers the thralls held came home.';
}

/**
 * A raid refusal: costs nothing, and its line goes to the log here, as a wall bump's does,
 * since the pipeline returns a short-circuited result unlogged and the key callers drop it.
 */
function refuse(ctx: EngineContext, message: string) {
  ctx.log(message);
  return { proceed: false, result: { success: false, cost: 0, message } } as const;
}

/**
 * Bumping a held villager frees them, unless their thrall still stands beside them. While
 * the raid lasts the houses are barred, the cellar sealed by the coven's rite, and the folk
 * out in the lanes have no time for trade, so the night plays out in the lanes.
 */
const PROLOGUE_MOVE_HOOK: ActionHook = {
  id: 'cotw-prologue-move',
  phase: 'pre',
  actionType: 'MovementAction',
  execute: ({ action, actor, engine }) => {
    if (actor !== engine.player || !(action instanceof MovementAction)) return;
    if (!isPrologueRunning(engine.worldState, COTW_PROLOGUE)) return;
    // The rite ran out after the last action, or a blow outside any action struck the hero
    // down: the night ends before this move frees anyone, and the hero wakes where they fell.
    if (getFlag(engine.worldState, FLAG_COVEN_FLED) || engine.player.wasHeldAtHpFloor) {
      endRaid(engine);
      return { proceed: false, result: { success: true, cost: 0 } };
    }
    const x = actor.x + action.dx;
    const y = actor.y + action.dy;

    const target = engine.map.getEntityAt(x, y, actor.planeId);
    if (target instanceof NPC && villagerFor(target.id)) {
      const captor = captorBeside(engine, target);
      if (captor) {
        return refuse(engine, `The ${captor.name} stands over ${target.name}. Strike it down first!`);
      }
      freeVillager(engine, target);
      return { proceed: false, result: { success: true, cost: 0, message: `You free ${target.name}.` } };
    }
    if (target instanceof NPC) {
      return refuse(engine, RAID_LINES[target.id] ?? (getFlag(engine.worldState, FLAG_RITE_BROKEN) ? RAID_LINE_RITE_BROKEN : RAID_LINE_DEFAULT));
    }

    const tile = engine.map.getTile(x, y);
    if (engine.currentFloor === 0 && (tile?.isClosedDoor || tile?.isOpenDoor)) {
      return refuse(engine, BARRED_DOOR_LINE);
    }
  },
};

const PROLOGUE_STAIRS_HOOK: ActionHook = {
  id: 'cotw-prologue-stairs',
  phase: 'pre',
  actionType: 'ClimbStairsAction',
  execute: ({ actor, engine }) => {
    if (actor !== engine.player || !isPrologueRunning(engine.worldState, COTW_PROLOGUE)) return;
    return refuse(engine, 'The coven’s black frost holds the cellar mouth shut.');
  },
};

/**
 * Runs the raid after every action, the monsters' too (a struck-down hero is noticed on
 * the blow that does it): a villager freed when their thrall dies, the held villagers'
 * cries, the coven's first sight, the hero struck down, the countdown run out; then
 * Hallvard's death once his last words are heard.
 */
const PROLOGUE_RAID_HOOK: ActionHook = {
  id: 'cotw-prologue-raid',
  phase: 'post',
  actionType: '*',
  execute: ({ action, actor, engine, result }) => {
    if (action instanceof ExecuteChoiceAction && action.choice.id === GATEWARD_CHOICE_ID && getFlag(engine.worldState, GATEWARD_HEARD_FLAG)) {
      const hallvard = engine.map.getEntityById(GATEWARD_ID);
      if (hallvard) engine.removeEntity(hallvard);
      return;
    }
    if (!isPrologueRunning(engine.worldState, COTW_PROLOGUE)) {
      // Ended some other way (the F2 triage menu): the countdown stops with it.
      if (getFlag(engine.worldState, PROLOGUE_ENDED_FLAG)) setFlag(engine.worldState, FLAG_COUNTDOWN_STOPPED, true);
      return;
    }

    // The countdown ran out after the last action, or a blow struck the hero down: the night
    // ends first, so no villager goes free on a thrall's death once it is over.
    if (getFlag(engine.worldState, FLAG_COVEN_FLED) || engine.player.wasHeldAtHpFloor) {
      endRaid(engine);
      return;
    }
    freeVillagersWhoseCaptorFell(engine);
    if (!isPrologueRunning(engine.worldState, COTW_PROLOGUE)) return;
    // Nothing is left to fight for, every villager free and the coven at the fountain
    // slain, so the night ends now rather than on the clock.
    if (covenSlain(engine)) {
      if (getFlag(engine.worldState, FLAG_ALL_SAVED)) {
        endRaid(engine);
        return;
      }
      breakRite(engine);
    }
    if (actor !== engine.player) return;
    warnLowSeidr(engine);
    if (result && result.cost > 0) callOut(engine);
    if (getFlag(engine.worldState, FLAG_SAW_COVEN)) return;
    const p = engine.player;
    if (Math.max(Math.abs(p.x - FOUNTAIN.x), Math.abs(p.y - FOUNTAIN.y)) <= FOUNTAIN_NOTICE_RADIUS) {
      setFlag(engine.worldState, FLAG_SAW_COVEN, true);
      engine.log('At the fountain two troll-wives pry at the Hearth-Tear with frost-black fingers. Every hearth in the village gutters as it moves.');
    }
  },
};

/**
 * Once, the first time the hero's Seiðr falls below their cheapest spell: how it comes back while
 * the rite bars rest. Five of six round-1 AI playtesters ran dry after about three Magic Arrows,
 * and 11 of 20 in round 4, not knowing the way back (owner decision, 19 Dec 2026).
 */
function warnLowSeidr(ctx: EngineContext): void {
  if (getFlag(ctx.worldState, FLAG_TOLD_LOW_SEIDR)) return;
  const p = ctx.player;
  const costs = COTW_SPELLS.filter((s) => p.spellsKnown.includes(s.id) && s.manaCost > 0).map((s) => effectiveManaCost(p, s));
  if (costs.length === 0 || p.mana >= Math.min(...costs)) return;
  setFlag(ctx.worldState, FLAG_TOLD_LOW_SEIDR, true);
  ctx.log(`Your Seiðr runs low, and there is no resting on such a night to win it back. Fight on with your weapon${draughtClause(ctx)}.`);
}

/** The raid's one Seiðr draught is Sigrun's gift: where it is now, or nothing once it is drunk. */
function draughtClause(ctx: EngineContext): string {
  if (!prologueVillagerSaved(ctx, 'prologue-sigrun')) return ', and Sigrun, held by Olaf’s store, carries a Seiðr draught';
  const sigrun = villagerFor('prologue-sigrun')!;
  const isDraught = (item: { definitionId?: string }) => item.definitionId === sigrun.gift.itemId;
  if (ctx.player.inventory.getAllCarriedItems().some(isDraught)) return ', or drink the Seiðr draught Sigrun left you';
  const { x, y } = sigrun.position;
  return ctx.map.getItemsAt(x, y).some(isDraught) ? ', or fetch the Seiðr draught Sigrun dropped' : '';
}

/** A door opened or bashed straight (a key, not a bump) is as barred as one walked into. */
const barredDoorHook = (actionType: 'OpenDoorAction' | 'BashDoorAction'): ActionHook => ({
  id: `cotw-prologue-${actionType}`,
  phase: 'pre',
  actionType,
  execute: ({ actor, engine }) => {
    if (actor !== engine.player || engine.currentFloor !== 0 || !isPrologueRunning(engine.worldState, COTW_PROLOGUE)) return;
    return refuse(engine, BARRED_DOOR_LINE);
  },
});

export const PROLOGUE_HOOKS: ActionHook[] = [
  PROLOGUE_MOVE_HOOK,
  PROLOGUE_STAIRS_HOOK,
  barredDoorHook('OpenDoorAction'),
  barredDoorHook('BashDoorAction'),
  PROLOGUE_RAID_HOOK,
];

/** A warlock's turn at the rite: spent, and too quiet to log. */
class ChannelRiteAction implements Action {
  constructor(public readonly entity: Actor) {}

  public perform(_engine: GameEngine): ActionResult {
    this.entity.consumeEnergy(BASE_ACTION_COST);
    return { success: true, cost: BASE_ACTION_COST };
  }
}

/**
 * The warlocks at the fountain (`aiType: 'cotw_coven_channeler'`): lost in the rite, they
 * never move and never cast, and claw only at a hero who stands beside them. The built-in
 * stationary AI waits instead, and a visible monster's wait is logged every turn.
 */
export const COVEN_CHANNELER_STRATEGY: AIStrategy = {
  id: 'cotw_coven_channeler',
  name: 'Coven Channeler',
  // Never leaves the fountain: no hunting a hero it lost sight of, no fleeing.
  holdsGround: true,
  decideAction: (actor, engine) => {
    const p = engine.player;
    if (p.isAlive() && Math.max(Math.abs(actor.x - p.x), Math.abs(actor.y - p.y)) <= 1) return new MeleeAttackAction(actor, p);
    return new ChannelRiteAction(actor);
  },
};
