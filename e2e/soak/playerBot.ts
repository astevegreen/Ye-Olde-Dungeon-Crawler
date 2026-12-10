import type { Page } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SoakPrng } from './prng';
import type { BoundKeys } from './oracles';
import type { DispatchedAction } from './policies';
import { lineOfFire } from './lineOfFire';
import { healReserve, shouldHeal } from './healPlan';
import { olafStop, shouldDrink, shouldTrip } from './flaskPlan';
import { escapeLanding, shouldEscape } from './escapePlan';
import { telegraphChoice, telegraphExit } from './telegraphExit';
import { quickBarMove } from './quickBarPlan';
import { controlTarget, shouldReveal } from './oddSpellPlan';
import { shedOutcome, shedPick, type ShedPending } from './shedPlan';
import { isNpcBump, npcChoiceKey, npcToMeet, recordNpcDecision, type NpcMet } from './npcMeet';

/** `lineOfFire` as source text: the page can't import it, so each decision rebuilds it there. */
const LINE_OF_FIRE_SRC = lineOfFire.toString();
/** The heal decision and the damage-spell reserve (healPlan.ts), as source text like `lineOfFire`. */
const SHOULD_HEAL_SRC = shouldHeal.toString();
const HEAL_RESERVE_SRC = healReserve.toString();
/** When to drink a flask, go back to town for more, and stop at Olaf (flaskPlan.ts). */
const SHOULD_DRINK_SRC = shouldDrink.toString();
const SHOULD_TRIP_SRC = shouldTrip.toString();
const OLAF_STOP_SRC = olafStop.toString();
/** When to cast the escape spell (escapePlan.ts). */
const SHOULD_ESCAPE_SRC = shouldEscape.toString();
/** Where an aimed escape lands (escapePlan.ts). */
const ESCAPE_LANDING_SRC = escapeLanding.toString();
/** The way out of a telegraph one step can't clear, and the choice under one (telegraphExit.ts). */
const TELEGRAPH_EXIT_SRC = telegraphExit.toString();
const TELEGRAPH_CHOICE_SRC = telegraphChoice.toString();
/** The next spell to put on the quick bar (quickBarPlan.ts). */
const QUICK_BAR_MOVE_SRC = quickBarMove.toString();
/** Control spells' targets, a swap's included, and when to cast an untyped self spell (oddSpellPlan.ts). */
const CONTROL_TARGET_SRC = controlTarget.toString();
const SHOULD_REVEAL_SRC = shouldReveal.toString();
/** The dungeon NPC with a choice to go and bump, the bump step, and its answer (npcMeet.ts). */
const NPC_TO_MEET_SRC = npcToMeet.toString();
const IS_NPC_BUMP_SRC = isNpcBump.toString();
const NPC_CHOICE_KEY_SRC = npcChoiceKey.toString();

/**
 * The player bot's builds (P-36), so a soak compares play styles instead of one: the level-up
 * rotation on the Character tab, and the points moved at creation (from Strength to
 * Intelligence for a caster). Seed n plays BUILDS[n % 3] unless SOAK_BUILD names one.
 */
export const BUILDS = {
  warrior: { rotation: ['KeyS', 'KeyC', 'KeyD'], strToInt: 0 },
  caster: { rotation: ['KeyI', 'KeyI', 'KeyC'], strToInt: 4 },
  hybrid: { rotation: ['KeyS', 'KeyI', 'KeyC', 'KeyD'], strToInt: 2 },
} as const;
export type BuildName = keyof typeof BUILDS;

export function buildFor(seed: number): BuildName {
  const named = process.env.SOAK_BUILD as BuildName | undefined;
  if (named && named in BUILDS) return named;
  const names = Object.keys(BUILDS) as BuildName[];
  return names[seed % names.length];
}

/**
 * What the bot does at a Skaldic Runestone (P-37's question: do the free gifts matter?): take
 * its first gift (mostly a stat), its second (mostly an item), or leave it untouched. Seed n
 * plays RUNESTONE_POLICIES[floor(n / 3) % 3], so nine seeds in a row cover every build with
 * every policy, unless SOAK_RUNESTONES names one.
 */
export const RUNESTONE_POLICIES = ['first', 'second', 'leave'] as const;
export type RunestonePolicy = (typeof RUNESTONE_POLICIES)[number];

export function runestonePolicyFor(seed: number): RunestonePolicy {
  const named = process.env.SOAK_RUNESTONES as RunestonePolicy | undefined;
  if (named && RUNESTONE_POLICIES.includes(named)) return named;
  return RUNESTONE_POLICIES[Math.floor(seed / 3) % RUNESTONE_POLICIES.length];
}

/** A Skaldic Runestone's choice (`src/content/cotw/runestones.ts`). */
export const isRunestoneChoice = (id: string | undefined): boolean => Boolean(id?.startsWith('skaldic_runestone_'));

/**
 * State of the player bot across action decisions.
 * Maintained hermetically on page.__playerBotState.
 */
export interface PlayerBotState {
  lastPos: string;
  lastTurn: number;
  lastFloor: number;
  stuckDecisions: number;
  unstickStepsRemaining: number;
  stuckEpisodes: number;
  floorEnteredTurn: number;
  /** Steps out of a caster's sight on this floor (the tactic stops at 40). */
  losBreaksHere: number;
  lastFloorSeen: number;
  lastRestAttemptTurn: number;
  lastPickupTurn: number;
  lastPickupPos: string;
  droppedTiles: Record<string, boolean>;
  /** A D sent in overburden recovery, waiting for its effect (shedPlan.ts). */
  shedPending: (ShedPending & { pos: string; floor: number }) | null;
  /** Items whose drop did not happen this episode. */
  shedSkip: string[];
  droppedItemsCount: number;
  overburdenedEpisodes: number;
  wasOverburdened: boolean;
  /** Pack items the bot has tried to put on or drop (each once: a failed try isn't repeated). */
  equipTried: string[];
  /** Revealed traps ("floor:x,y") the bot has tried to disarm, each once. */
  trapsTried: string[];
  /** A pack item to use through the inventory (C2: an antidote, Phase Door), and why. */
  useWant: string | null;
  useKind: 'antidote' | 'phase' | null;
  /** Town merchants (NPC ids) visited this time in town. */
  shopDone: string[];
  /** Decisions spent inside the open shop this visit (a cap against loops). */
  shopDecisions: number;
  /** A trip back to town to spend dungeon gold, when `shouldTrip` (flaskPlan.ts) says so. Back below the floor it
   *  left from it reads 'none' again; `trips` counts them. */
  trip: 'none' | 'up' | 'down';
  /** The floor the current trip left from; the way back down stops past it. */
  tripFloor: number;
  /** Trips started so far. */
  trips: number;
  equips: number;
  purchases: number;
  sales: number;
  /** Town services ("npcId:act") done or found to change nothing this time in town. */
  serviceTried: string[];
  /** The last service key pressed, and what the panel showed before it (to see if it did anything). */
  lastService: { key: string; fp: string } | null;
  /** Decisions spent in the character menu since it opened (a cap against loops). */
  charMenuDecisions: number;
  /** Attribute keys pressed so far: picks the next one in the build's rotation (BUILDS). */
  statPresses: number;
  /** Unspent points when the bot last pressed an attribute key, and how many presses changed nothing. */
  lastUnspent: number;
  statFailures: number;
  /** The cast whose aim the open targeting reticle is being moved to (P-36). */
  castPlan: CastPlan | null;
  /** A spell being put on the quick bar through the Spellbook (quickBarPlan.ts); `pressed` once its digit was. */
  quickWant: { spellId: string; slot: number; pressed: boolean } | null;
  /** The last quick-bar move begun, as "spellId:slot:turn": the same one again that turn is not retried. */
  quickLast: string;
  /** The turn each spell was last chosen, for the summon, terrain and control cooldowns. */
  lastCast: Record<string, number>;
  /** Spell altars ("floor:x:y") the bot has answered or found waiting, each once (P-36). */
  altarsTried: string[];
  /** The altar the last step went onto: no rite card on the next decision means it waits. */
  altarPending: { key: string; altarId: string } | null;
  /** Dungeon NPCs with a choice bumped this run, by NPC id (npcMeet.ts): each once a run. */
  npcsMet: Record<string, NpcMet>;
  /** The NPC whose choice the last bump opened, until that choice closes. */
  npcChoice: { id: string } | null;
  telemetry: BotTelemetry;
}

/** Why the bot chose a spell (P-36): what the cast was for, by spell type. */
type CastKind = 'heal' | 'escape' | 'summon' | 'terrain' | 'control' | 'damage' | 'snipe' | 'reveal';

/** A spell the bot chose: its quick key was pressed, and a reticle goes to (x, y) or `targetId`. */
interface CastPlan {
  spellId: string;
  kind: CastKind;
  x: number;
  y: number;
  targetId?: string;
}

/** What the bot did and saw over a run, for summary.json (step 1 of the soak-bot plan). */
export interface BotTelemetry {
  potionsDrunk: number;
  /** Decisions taken standing on a tile a monster's telegraphed attack will hit. */
  telegraphTurns: number;
  dodges: number;
  /** In a telegraph with no safe tile to step to. */
  cornered: number;
  /** Steps off a hazard tile (fire, acid, a firestorm, a poison cloud) the hero stood on. */
  hazardSteps: number;
  /** Steps through a found trap: the only way on from where the hero was walled in. */
  trapCrossings: number;
  /** Shift+D pressed beside or on a revealed trap (each trap once). */
  disarmAttempts: number;
  /** Steps back into a corridor or doorway with two or more foes closing in. */
  corridorRetreats: number;
  /** Steps out of a caster's line of sight while hurt. */
  losBreaks: number;
  /** Poison cures drunk from the pack. */
  antidotes: number;
  /** Phase Door scrolls read from the pack, cornered and hurt. */
  phaseDoors: number;
  statPointsSpent: number;
  perksTaken: number;
  chestsLooted: number;
  /** Town services that changed something, by "npcId:act". */
  services: Record<string, number>;
  /** Most loose coins seen in the pack at once (the purse overflowing). */
  maxLooseCoins: number;
  /** Biggest worn purse over the run, in coins (300 is the starting pouch). */
  maxPurseCap: number;
  /** Quick keys pressed to cast, by what the cast was for (what the casts did is `magic`). */
  castsChosen: Partial<Record<CastKind, number>>;
  /** Learning-stone cards answered with a face. */
  stoneFacesRead: number;
  /** Spells put on the quick bar through the Spellbook, so every castable spell gets cast. */
  quickBarMoves: number;
  /** Spell altars reached, by "altarId:outcome": `performed`, `waits` (the altar refused to
   *  open), `no-offering` (nothing the bot can spare), `skipped` (a restat: the bot has no
   *  stat preference), `refused` (no choice the altar takes), `stuck` (the card never readied). */
  altars: Record<string, number>;
  /** Spell-offer cards answered: `learned` into a free slot, `swapped` for a forgotten spell,
   *  `declined` (not now: the offer waits in the Spellbook). */
  spellOffers: Record<string, number>;
  /** Free-forge cards answered: `forged`, or `declined` (no spell the forge takes). */
  forgeOffers: Record<string, number>;
  /** Skaldic Runestones answered, by choice id: the option taken, or `left` (P-37). */
  runestones: Record<string, string>;
  /** Mastery perks are `perksTaken`; these are the Saga and milestone perks held at the end. */
  heldPerks: Record<string, number>;
  /** The hero's state at the last decision: what the death cause is read from. */
  last: BotSnapshot | null;
  deathCause?: DeathCause;
}

interface BotSnapshot {
  floor: number;
  hp: number;
  maxHp: number;
  adjacentHostiles: number;
  onTelegraph: boolean;
  /** On fire, acid, a firestorm or a poison cloud (the engine's surface layer). */
  onHazard: boolean;
  healingCarried: number;
  poisoned: boolean;
  unspent: number;
}

/** The surface layer's damage lines (src/engine/surfaces/surfaceGrid.ts). */
const HAZARD_LINE = /searing fire|lingering fire|oil inferno|firestorm|caustic|acid burn|electrocution|poison fumes/;
/** What the death screen names for those (`KillContext.cause` in surfaceGrid.ts `harm`). */
const HAZARD_CAUSES = new Set(['searing fire', 'lingering fire', 'a firestorm', 'burning oil', 'acid', 'lightning']);

export type DeathCause =
  | 'hazard'
  | 'trap'
  | 'telegraph'
  | 'surrounded'
  | 'out_of_potions'
  | 'overflow_backlash'
  | 'poison'
  | 'twinstrike'
  | 'holy_ground'
  | 'other';

/**
 * Why the hero died, from the death line and the bot's last look at the board. The first
 * match wins: a named self-inflicted cause, then a hazard tile, then poison, then where the
 * hero stood. Every overflow that hurts says "backlash" (the pack's tier table); "surge"
 * would also match the Kobold Shaman's Hellfire Surge. The death screen names a cause with
 * no creature behind it ("Slain by searing fire", "a pit trap", "poison"); older builds
 * said "Mortal Wounds", read from the lines before it.
 */
export function classifyDeath(causeOfDeath: string | null, last: BotSnapshot | null): DeathCause {
  const text = (causeOfDeath ?? '').toLowerCase();
  const killer = /slain by (.+?) on floor/.exec(text)?.[1] ?? 'mortal wounds';
  if (text.includes('backlash')) return 'overflow_backlash';
  // A missed swing that costs its bearer ("an overreaching blow"): Twinstrike's.
  if (text.includes('twinstrike') || killer === 'an overreaching blow') return 'twinstrike';
  if (/holy ground|sacred|hallowed/.test(text)) return 'holy_ground';
  if (HAZARD_CAUSES.has(killer)) return 'hazard';
  if (killer.endsWith(' trap')) return 'trap';
  if (killer === 'poison') return 'poison';
  // Only when no monster is named: the last lines can also be a monster burning nearby.
  if (killer === 'mortal wounds' && (HAZARD_LINE.test(text) || last?.onHazard)) return 'hazard';
  if (last?.poisoned && text.includes('poison')) return 'poison';
  if (last?.onTelegraph) return 'telegraph';
  if ((last?.adjacentHostiles ?? 0) >= 3) return 'surrounded';
  if (last && last.healingCarried === 0) return 'out_of_potions';
  return 'other';
}

function saveOverburdenStats(seed: string | undefined, episodes: number, dropped: number, tiles: string[]) {
  if (!seed) return;
  const outDir = process.env.SOAK_OUT ?? '.prompts/soak-review-player';
  const dir = join(outDir, seed);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'overburden.json'),
      JSON.stringify(
        {
          overburdenedEpisodes: episodes,
          droppedItemsCount: dropped,
          droppedTiles: tiles,
        },
        null,
        2
      )
    );
  } catch {
    // Ignore fs errors in soak
  }
}

export function getBotState(page: Page, actionIndex: number): PlayerBotState {
  const p = page as any;
  if (actionIndex === 0 || !p.__playerBotState) {
    p.__playerBotState = {
      lastPos: '',
      lastTurn: -1,
      lastFloor: -1,
      stuckDecisions: 0,
      unstickStepsRemaining: 0,
      stuckEpisodes: 0,
      floorEnteredTurn: 0,
      losBreaksHere: 0,
      lastFloorSeen: -1,
      lastRestAttemptTurn: -1,
      lastPickupTurn: -1,
      lastPickupPos: '',
      droppedTiles: {},
      shedPending: null,
      shedSkip: [],
      droppedItemsCount: 0,
      overburdenedEpisodes: 0,
      wasOverburdened: false,
      equipTried: [],
      trapsTried: [],
      useWant: null,
      useKind: null,
      shopDone: [],
      shopDecisions: 0,
      trip: 'none',
      tripFloor: 0,
      trips: 0,
      equips: 0,
      purchases: 0,
      sales: 0,
      serviceTried: [],
      lastService: null,
      charMenuDecisions: 0,
      statPresses: 0,
      lastUnspent: -1,
      statFailures: 0,
      castPlan: null,
      quickWant: null,
      quickLast: '',
      lastCast: {},
      altarsTried: [],
      altarPending: null,
      npcsMet: {},
      npcChoice: null,
      telemetry: {
        potionsDrunk: 0,
        telegraphTurns: 0,
        dodges: 0,
        cornered: 0,
        hazardSteps: 0,
        trapCrossings: 0,
        disarmAttempts: 0,
        corridorRetreats: 0,
        losBreaks: 0,
        antidotes: 0,
        phaseDoors: 0,
        statPointsSpent: 0,
        perksTaken: 0,
        chestsLooted: 0,
        services: {},
        maxLooseCoins: 0,
        maxPurseCap: 0,
        heldPerks: {},
        castsChosen: {},
        stoneFacesRead: 0,
        quickBarMoves: 0,
        altars: {},
        spellOffers: {},
        forgeOffers: {},
        runestones: {},
        last: null,
      },
    };
    saveOverburdenStats(process.env.SOAK_SEED, 0, 0, []);
  }
  return p.__playerBotState;
}

/** One decision from the page: the action, where the hero stood, and what the bot noted. */
interface DecisionResult {
  action: DispatchedAction;
  curPos: string;
  curTurn: number;
  curFloor: number;
  restAttempted?: boolean;
  pickupAttempted?: boolean;
  isOverburdened?: boolean;
  itemDropped?: boolean;
  /** A D sent for overburden recovery: judged next decision, not counted as a drop yet. */
  shedSent?: { id: string; weight: number; pos: string; floor: number };
  droppedPos?: string;
  droppedFloor?: number;
  equipTried?: string;
  shedTried?: string;
  inShop?: boolean;
  shopFinished?: string;
  bought?: boolean;
  sold?: boolean;
  tripUp?: boolean;
  /** A town service key pressed ("npcId:act"); `once` marks it done for this stay at once. */
  service?: { key: string; once: boolean };
  /** What the open service panel shows now: compared with the last press to see if it worked. */
  serviceFp?: string;
  /** No service left worth pressing at this townsperson. */
  serviceDone?: string;
  inCharMenu?: boolean;
  statPress?: boolean;
  perk?: boolean;
  chest?: boolean;
  potion?: boolean;
  telegraph?: 'dodge' | 'cornered' | 'stay';
  /** Stepped off a hazard tile. */
  hazardStep?: boolean;
  trapCrossing?: boolean;
  /** A revealed trap ("floor:x,y") Shift+D was pressed for. */
  trapTried?: string;
  /** A C2 move: back into a corridor, or out of a caster's sight. */
  tactic?: 'corridor' | 'los';
  /** Open the inventory to use this pack item. */
  useItem?: string;
  useKind?: 'antidote' | 'phase';
  /** The item use is over: `used` says what was used, if anything. */
  useDone?: boolean;
  used?: 'antidote' | 'phase';
  looseCoins?: number;
  snapshot?: BotSnapshot;
  /** The worn purse's capacity in coins: rises when an Olaf purse is bought and worn. */
  purseCap?: number;
  /** Saga and milestone perks the hero holds, by source (family perks live in the compendium). */
  heldPerks?: Record<string, number>;
  /** A spell's quick key was pressed (P-36). */
  cast?: CastPlan;
  /** The decision answered the open targeting reticle. */
  targeting?: boolean;
  /** Z pressed to put this spell on this quick slot (quickBarPlan.ts). */
  quickMove?: { spellId: string; slot: number };
  /** The quick slot's digit was pressed in the Spellbook; `quickDone` once the menu is left. */
  quickPressed?: boolean;
  quickDone?: boolean;
  /** A learning stone's face was read. */
  stoneFace?: boolean;
  /** A spell altar's rite card was answered; `outcome` once the bot confirms or leaves. */
  altar?: { key: string; altarId: string; outcome?: string };
  /** A spell-offer card answered: learned, swapped or declined. */
  spellOffer?: string;
  /** A free-forge card answered: forged or declined. */
  forgeOffer?: string;
  /** A step onto a spell altar ("floor:x:y"). */
  altarStep?: { key: string; altarId: string };
  /** A Runestone answered: its choice id and the option, or `left`. */
  runestone?: { id: string; option: string };
  /** A step that bumps a dungeon NPC with a choice (npcMeet.ts). */
  npcBump?: { id: string };
  /** A key pressed on that NPC's choice: with the option taken, or `left`, when it answers. */
  npcKey?: { id: string; option?: string };
}

export interface PlayerDecisionContext {
  page: Page;
  prng: SoakPrng;
  actionIndex: number;
  boundKeys: BoundKeys;
  canvas: { x: number; y: number; width: number; height: number } | null;
  inDialog: boolean;
}

/**
 * Decides the next action for the goal-seeking player bot.
 * Performs exactly one page.evaluate call per decision to inspect state and plan paths.
 *
 * Gear (Q40): it wears the best piece it carries for each slot (by attack for the weapon
 * hand, defense for the rest), picks up a heavy piece only when it is an upgrade, and
 * drops spare gear once over half its carry limit. In town after Hallvard it sells spare
 * gear and buys upgrades it can afford and carry at the smith, then healing at the
 * alchemist. Once, on finishing floor SOAK_SHOP_FLOOR (default 4) with 800 CP or
 * more, it climbs back to town to spend its dungeon gold, then goes straight back down.
 * It reads true item stats, unidentified or not: a stand-in for a player who tries
 * things on, so it never puts on a piece of a negative family. Every move is a real key press.
 *
 * The soak-bot plan (Notion, "Soak bot · the measuring instrument"), steps 1-3: it spends
 * each level's point (U, then the build's rotation, BUILDS),
 * takes a family's mastery perk, loots chests, and steps out of a telegraphed attack onto
 * open floor. In town it stops only where there's something to do: the Sage to identify,
 * the temple to cleanse, offer, take a blessing and heal, Olaf for a bigger purse once
 * coins spill, the Banker to exchange coins. A service key is pressed again only if the
 * last press changed the panel. What it did, and why the hero died, goes to summary.json.
 *
 * Magic (P-36): it casts every spell on its quick bar by type: a heal when hurt, an escape
 * when badly hurt in melee or ringed, summons, terrain and control to open a real fight,
 * a blast or cone on two foes beside it, and the hardest-hitting damage spell from range.
 * With no awake foe in sight it puts each spell it can cast but has off the bar onto it, in the
 * Spellbook (quickBarPlan.ts), so every spell gets cast.
 * It hunts each floor's learning-stone carrier, takes the shard to the stone and reads the
 * face of the type it has fewest of. It walks onto each spell altar it sees and performs the
 * rite with an offering it can spare (no restat: it has no stat preference), forges a free
 * forge onto its hardest-hitting spell, and answers a spell offer by learning it where it fits
 * or swapping out a spell of a crowded type. Tablets wait: it never reaches town past floor
 * 10, where Astrid sells them. What the casts did is the summary's `magic` (magicTap.ts).
 * At a Skaldic Runestone it takes the gift its run's policy names, or leaves it (P-37).
 */
export async function decidePlayerAction(ctx: PlayerDecisionContext): Promise<DispatchedAction> {
  const { page, prng, actionIndex, inDialog } = ctx;
  const state = getBotState(page, actionIndex);

  // If in unstick mode, take a seeded random step
  if (state.unstickStepsRemaining > 0) {
    state.unstickStepsRemaining--;
    const key = prng.pick(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    return { type: 'key', key };
  }

  // The pack as the overburden recovery sees it: its weight, an open quantity dialog, its groups.
  const peek =
    state.shedPending || state.wasOverburdened || inDialog
      ? await page.evaluate(() => {
          const w = window as any;
          const ctl = w.__cotwInputHandler?.characterMenuModal?.tabs?.find?.((t: any) => t.id === 'inventory')?.controller;
          const groups: any[] = ctl?.groups?.('backpack') ?? [];
          return {
            weight: (w.__cotwEngine?.player?.inventory?.totalWeight?.() ?? 0) as number,
            dialogOpen: Boolean(ctl?.splitDialog),
            groups: groups.map((g: any) => ({
              id: String(g.leadItem?.id ?? g.displayName),
              name: String(g.displayName),
              weight: (g.totalWeight ?? (typeof g.leadItem?.totalWeight === 'function' ? g.leadItem.totalWeight() : g.leadItem?.weight) ?? 0) as number,
            })),
          };
        })
      : null;
  // A D sent to shed weight: confirm its quantity dialog, then count the drop only if the pack got lighter.
  if (state.shedPending && peek) {
    const verdict = shedOutcome(state.shedPending, peek);
    if (verdict === 'confirm') {
      state.shedPending.confirms++;
      return { type: 'key', key: 'Enter' };
    }
    const { id, pos, floor } = state.shedPending;
    state.shedPending = null;
    if (verdict === 'refused') {
      state.shedSkip.push(id);
    } else {
      const tileKey = `${floor}:${pos}`;
      state.droppedTiles[tileKey] = true;
      state.droppedItemsCount++;
      console.log(`[soak:player] Dropped item #${state.droppedItemsCount} at ${tileKey}`);
      saveOverburdenStats(process.env.SOAK_SEED, state.overburdenedEpisodes, state.droppedItemsCount, Object.keys(state.droppedTiles));
    }
  }
  const shedAt = peek ? shedPick(peek.groups, state.shedSkip) : -1;
  const shedTarget = shedAt >= 0 && peek ? peek.groups[shedAt].id : null;

  const evalResult: DecisionResult = await page.evaluate(
    (args: {
      inDialog: boolean;
      floorEnteredTurn: number;
      losBreaksHere: number;
      lastRestAttemptTurn: number;
      lastPickupPos: string;
      lastPickupTurn: number;
      droppedTiles: Record<string, boolean>;
      shedSkip: string[];
      shedTarget: string | null;
      equipTried: string[];
      trapsTried: string[];
      useWant: string | null;
      useKind: 'antidote' | 'phase' | null;
      shopDone: string[];
      shopDecisions: number;
      trip: 'none' | 'up' | 'down';
      tripFloor: number;
      trips: number;
      shopFloor: number;
      serviceTried: string[];
      statPresses: number;
      rotation: readonly string[];
      runestonePolicy: string;
      runestonesAnswered: string[];
      statGiveUp: boolean;
      charMenuDecisions: number;
      castPlan: CastPlan | null;
      lastCast: Record<string, number>;
      altarsTried: string[];
      lineOfFireSrc: string;
      shouldHealSrc: string;
      healReserveSrc: string;
      shouldDrinkSrc: string;
      shouldTripSrc: string;
      olafStopSrc: string;
      shouldEscapeSrc: string;
      escapeLandingSrc: string;
      telegraphExitSrc: string;
      telegraphChoiceSrc: string;
      quickWant: { spellId: string; slot: number; pressed: boolean } | null;
      quickLast: string;
      quickBarMoveSrc: string;
      controlTargetSrc: string;
      shouldRevealSrc: string;
      npcsMet: string[];
      npcChoice: { id: string } | null;
      npcToMeetSrc: string;
      isNpcBumpSrc: string;
      npcChoiceKeySrc: string;
    }) => {
      const w = window as any;
      const e = w.__cotwEngine;
      const h = w.__cotwInputHandler;
      const r = w.__cotwRenderer;

      if (!e || !e.player) {
        return {
          action: { type: 'key' as const, key: 'Space' },
          curPos: '0,0',
          curTurn: -1,
          curFloor: -1,
        };
      }

      const p = e.player;
      const curPos = `${p.x},${p.y}`;
      const curTurn = e.turnCount as number;
      const curFloor = (e.currentFloor ?? 0) as number;
      const stack: string[] = h?.modalStack?.getStackIds?.() ?? [];
      const openModes = [
        h?.inspectOverlay?.isOpen && 'inspect',
        h?.mapOverlay?.isOpen && 'map',
        h?.shopOverlay?.isOpen && 'shop',
        h?.contextHelp?.isOpen && 'help',
      ].filter(Boolean) as string[];

      const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) =>
        Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

      const stepToKey = (dx: number, dy: number): string => {
        if (dx === 0 && dy === -1) return 'ArrowUp';
        if (dx === 0 && dy === 1) return 'ArrowDown';
        if (dx === -1 && dy === 0) return 'ArrowLeft';
        if (dx === 1 && dy === 0) return 'ArrowRight';
        if (dx === -1 && dy === -1) return 'Numpad7';
        if (dx === 1 && dy === -1) return 'Numpad9';
        if (dx === -1 && dy === 1) return 'Numpad1';
        if (dx === 1 && dy === 1) return 'Numpad3';
        return 'Space';
      };

      const hostiles = e.map
        .getAllEntities()
        .filter(
          (m: any) =>
            m &&
            m !== p &&
            m.isAlive?.() &&
            p.isHostileTo?.(m)
        );

      // --- Gear: what a decent player would wear, buy and sell ------------------
      // Wearable pieces judged by the one number that matters for their slot: attack for
      // the weapon hand, defense (plus any attack) for the rest. Two-handers and jewelry
      // are left alone.
      const GEAR = ['weapon', 'armor', 'shield', 'helmet', 'boots', 'gauntlets', 'cloak'];
      const isGear = (it: any): boolean => Boolean(it && GEAR.includes(it.category) && it.slot && !it.twoHanded);
      const scoreOf = (it: any): number => {
        const st = it?.effectiveStats ?? it?.stats ?? {};
        return it?.slot === 'mainHand' ? (st.attackBonus ?? 0) : (st.defenseBonus ?? 0) + (st.attackBonus ?? 0);
      };
      const wornIn = (slot: string): any => p.inventory?.paperdoll?.getItem?.(slot) ?? null;
      // A careful player doesn't put on what would bind or hurt: Cursed, Hexed and Hel-touched
      // pieces (and anything else of a negative family) are never upgrades.
      const isNegative = (it: any): boolean =>
        Boolean(it?.isBound?.() || it?.modifiers?.some?.((m: any) => m.alignment === 'negative' || m.binds));
      const gainOf = (it: any): number => {
        if (!isGear(it)) return 0;
        if (isNegative(it)) return -999;
        // A bound piece can't come off, so nothing in its slot is an upgrade.
        if (wornIn(it.slot)?.isBound?.()) return -999;
        return scoreOf(it) - (wornIn(it.slot) ? scoreOf(wornIn(it.slot)) : 0);
      };
      const packItems: any[] = p.inventory?.primaryPack?.getItems?.() ?? [];
      // A purse that holds more coins than the one worn is worth putting on.
      const capOf = (it: any): number => it?.maxBulkCapacity ?? 0;
      const isPurse = (it: any): boolean => it?.slot === 'purse' && typeof it?.getItems === 'function';
      const wornPurseCap = capOf(p.inventory?.purse);
      const purseCandidate = packItems
        .filter((it) => isPurse(it) && capOf(it) > wornPurseCap && !args.equipTried.includes(it.id))
        .sort((a, b) => capOf(b) - capOf(a) || String(a.id).localeCompare(String(b.id)))[0];
      const equipCandidate =
        packItems
          .filter((it) => isGear(it) && gainOf(it) > 0 && !args.equipTried.includes(it.id))
          .sort((a, b) => gainOf(b) - gainOf(a) || String(a.id).localeCompare(String(b.id)))[0] ?? purseCandidate;
      // Load: a player keeps under half the carry limit (unencumbered), and goes up to
      // three quarters (burdened, 25% slower) only for a real upgrade.
      const maxCarry = Math.max(1, p.carryStrength ?? p.strength ?? 10) * 2500;
      const carried: number = p.inventory?.totalWeight?.() ?? 0;
      const weightOf = (it: any): number => (typeof it?.totalWeight === 'function' ? it.totalWeight() : (it?.weight ?? 0));
      const fitsLoad = (addGrams: number, gain: number): boolean =>
        carried + addGrams <= maxCarry * 0.5 || (gain >= 3 && carried + addGrams <= maxCarry * 0.75);
      const shedCandidate =
        carried > maxCarry * 0.5
          ? packItems
              .filter((it) => isGear(it) && gainOf(it) <= 0 && !args.equipTried.includes(it.id))
              .sort((a, b) => weightOf(b) - weightOf(a) || String(a.id).localeCompare(String(b.id)))[0]
          : undefined;
      const isHealing = (it: any): boolean =>
        Boolean(it && (it.potionType === 'health' || it.effects?.some?.((f: any) => f.type === 'restore_hp')));
      const COIN: Record<string, number> = { copper: 1, silver: 10, gold: 100 };
      const funds = (): number => {
        let cp = 0;
        for (const c of [p.inventory?.purse, p.inventory?.primaryPack]) {
          for (const it of c?.getItems?.() ?? []) {
            if (it.category !== 'currency') continue;
            const name = String(it.name).toLowerCase();
            const denom = it.denomination ?? (['silver', 'copper'].find((d) => name.includes(d)) ?? 'gold');
            const count = it.count ?? Number(name.match(/(\d+)/)?.[1] ?? 1);
            cp += (COIN[denom] ?? 1) * count;
          }
        }
        return cp;
      };
      const looseCoins: number = packItems
        .filter((it) => it.category === 'currency')
        .reduce((n: number, it: any) => n + (it.count ?? it.quantity ?? 1), 0);
      const holdsSmallCoins = [p.inventory?.purse, p.inventory?.primaryPack].some((c) =>
        (c?.getItems?.() ?? []).some((it: any) => {
          if (it.category !== 'currency') return false;
          const name = String(it.name).toLowerCase();
          const denom = it.denomination ?? (['silver', 'copper'].find((d) => name.includes(d)) ?? 'gold');
          return denom !== 'gold';
        })
      );
      const healingCarriedCount = (p.inventory?.getAllCarriedItems?.() ?? [])
        .filter(isHealing)
        .reduce((n: number, it: any) => n + (it.quantity ?? 1), 0);
      const unspent: number = p.unspentStatPoints ?? 0;
      // Telegraphed attacks: the tiles a winding-up monster has declared it will hit.
      const dangerTiles: Array<{ x: number; y: number }> = [];
      for (const m of hostiles) {
        if (m.intent?.type !== 'windup' || !e.fov.isVisible(m.x, m.y)) continue;
        const raw = m.intent.targetTiles?.length ? m.intent.targetTiles : m.intent.targetTile ? [m.intent.targetTile] : [];
        for (const t of raw) if (t && typeof t.x === 'number' && typeof t.y === 'number') dangerTiles.push(t);
      }
      const inDanger = (x: number, y: number): boolean => dangerTiles.some((t) => t.x === x && t.y === y);
      // Tiles that hurt to stand on: a wind-up leaves fire on every tile it targeted.
      const onHazard = (x: number, y: number): boolean => {
        const s = e.surfaces?.getSurface?.(x, y);
        const g = e.surfaces?.getGas?.(x, y);
        return s === 'fire' || s === 'acid_pool' || g === 'fire_storm' || g === 'poison_cloud';
      };
      // A trap the hero has found and not disarmed: a careful player walks round it.
      const revealedTrapAt = (x: number, y: number): any => {
        const t = e.map.getTrapAt?.(x, y);
        return t && t.revealed && !t.disarmed ? t : null;
      };
      // Tiles a path or a dodge never crosses unless it ends there (soak-fix plan C1).
      const avoid = (x: number, y: number): boolean => onHazard(x, y) || Boolean(revealedTrapAt(x, y));
      // How open a tile is: a corridor or doorway has two open neighbours, a room eight.
      const openTile = (x: number, y: number): boolean => {
        const t = e.map.inBounds(x, y) ? e.map.getTile(x, y) : null;
        return Boolean(t && (t.passable || t.isOpenDoor));
      };
      const openNeighbours = (x: number, y: number): number => {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && openTile(x + dx, y + dy)) n++;
        return n;
      };
      // Whether a caster at `a` sees `b`: no opaque tile on the line between them (Bresenham).
      const lineOfSight = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => {
        let x = a.x;
        let y = a.y;
        const ddx = Math.abs(b.x - x);
        const ddy = -Math.abs(b.y - y);
        const sx = x < b.x ? 1 : -1;
        const sy = y < b.y ? 1 : -1;
        let err = ddx + ddy;
        for (;;) {
          const e2 = 2 * err;
          if (e2 >= ddy) { err += ddy; x += sx; }
          if (e2 <= ddx) { err += ddx; y += sy; }
          if (x === b.x && y === b.y) return true;
          const t = e.map.getTile(x, y);
          if (!t || !t.transparent) return false;
        }
      };
      // Whether a bolt from the hero reaches `b` within `range` steps: the engine's flight, which
      // a corner can clip where the sight line above is clear (lineOfFire.ts, rebuilt from source).
      const lineOfFireFn = new Function(`return (${args.lineOfFireSrc})`)() as typeof lineOfFire;
      const fireTile = (x: number, y: number) => (e.map.inBounds(x, y) ? e.map.getTile(x, y) : null);
      const fires = (b: { x: number; y: number }, range: number): boolean => lineOfFireFn(fireTile, p, b, range);
      // Whether a spell flies to its target, as `castGeometry` gives it a ray: a bolt, an
      // out-and-back throw or a thrown burst. Shapes, self casts and summons don't fly.
      const flies = (sp: any): boolean => {
        if (sp.shape) return sp.shape === 'outAndBack';
        const mode = sp.targetingMode ?? sp.targetType;
        if (mode === 'ray' || mode === 'bounce_ray') return true;
        const arch = sp.visual?.archetype;
        const bursts = mode === 'area_burst' || (mode === 'tile' && (sp.areaOfEffect ?? 0) > 0) || arch === 'direct_burst';
        return bursts && (arch === 'projectile_burst' || ((sp.range ?? 0) > 0 && arch !== 'direct_burst'));
      };
      const curesPoison = (it: any): boolean =>
        (it?.effects ?? []).some((f: any) => f.type === 'cure_status' && (f.status === 'poison' || f.status === 'all'));
      const isPhaseDoor = (it: any): boolean => it?.spellId === 'phase_door' || it?.scrollConfig?.spellId === 'phase_door';
      const snapshot = {
        floor: curFloor,
        hp: p.hp,
        maxHp: p.maxHp,
        adjacentHostiles: hostiles.filter((m: any) => cheb(m, p) === 1).length,
        onTelegraph: inDanger(p.x, p.y),
        onHazard: onHazard(p.x, p.y),
        healingCarried: healingCarriedCount,
        poisoned: Boolean(p.statusManager?.hasStatus?.('poison')),
        unspent,
      };
      const findStairs = (dir: 'up' | 'down'): { x: number; y: number } | null => {
        for (let y = 0; y < e.map.height; y++) {
          for (let x = 0; x < e.map.width; x++) {
            const t = e.map.getTile(x, y);
            const hit = dir === 'up' ? t && (t.isStairsUp || t.type === 'stairs_up') : t && (t.isStairsDown || t.type === 'stairs_down');
            if (hit && e.fov.isExplored(x, y)) return { x, y };
          }
        }
        return null;
      };

      // Every decision also reports the snapshot and the loose coins, for the run's telemetry.
      const decision = ((): DecisionResult => {
      // --- 1. Dialogs and modes first -----------------------------------------
      const picker = document.querySelector('.potion-picker');
      if (picker && (stack.includes('potion-picker') || h?.modalStack?.has?.('potion-picker'))) {
        const row = picker.querySelector('.potion-picker-row:not(.potion-picker-clear)') as HTMLElement;
        if (row) {
          const rect = row.getBoundingClientRect();
          return {
            action: {
              type: 'click' as const,
              x: Math.round(rect.left + rect.width / 2),
              y: Math.round(rect.top + rect.height / 2),
            },
            curPos,
            curTurn,
            curFloor,
          };
        }
        return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor };
      }

      const targetingOpen = stack.includes('targeting') || Boolean(r?.targetingOverlay?.isOpen);
      if (targetingOpen) {
        const t = r?.targetingOverlay;
        const aimX = t?.reticleX ?? p.x + 1;
        const aimY = t?.reticleY ?? p.y;
        const aimed = (x: number, y: number) => ({ ...(aimX === x && aimY === y ? { action: { type: 'key' as const, key: 'Enter' } } : { action: { type: 'key' as const, key: stepToKey(Math.sign(x - aimX), Math.sign(y - aimY)) } }), curPos, curTurn, curFloor, targeting: true });

        // The spell the bot chose (P-36): its target where it stands now, else the planned tile.
        const plan = args.castPlan;
        if (plan) {
          const mark = plan.targetId ? hostiles.find((m: any) => m.id === plan.targetId) : undefined;
          return aimed(mark?.x ?? plan.x, mark?.y ?? plan.y);
        }

        const snipeCandidates = hostiles
          .filter(
            (m: any) =>
              e.fov.isVisible(m.x, m.y) &&
              cheb(m, p) >= 2 &&
              cheb(m, p) <= 6 &&
              (m.aiState === 'fleeing' || m.hp <= m.maxHp / 2) &&
              fires(m, 6)
          )
          .sort((a: any, b: any) => a.hp - b.hp || a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)));

        const target = snipeCandidates[0];
        if (target) return aimed(target.x, target.y);

        const hostileAtAim = hostiles.find((m: any) => m.x === aimX && m.y === aimY && e.fov.isVisible(m.x, m.y) && fires(m, 6));
        if (hostileAtAim) {
          return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor, targeting: true };
        }
        return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, targeting: true };
      }

      const controlsPrimer = document.getElementById('controls-primer');
      if ((controlsPrimer && window.getComputedStyle(controlsPrimer).display !== 'none') || stack.includes('controls-primer')) {
        return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
      }

      if (stack.includes('choice')) {
        const choiceOverlay = document.getElementById('choice-modal-overlay');
        const focused = choiceOverlay?.querySelector('.ui-option.is-focused');
        // A dungeon NPC's choice, opened by the last bump: the first open option, or Escape when
        // it offers none, since it never resolves (npcMeet.ts npcChoiceKey).
        if (args.npcChoice) {
          const npcChoiceKeyFn = new Function(`return (${args.npcChoiceKeySrc})`)() as typeof npcChoiceKey;
          const focusedOption = focused ? (focused as HTMLElement).id.replace(/^choice-opt-/, '') : null;
          const pick = npcChoiceKeyFn(focusedOption, Boolean(choiceOverlay?.querySelector('.ui-option:not(.is-disabled)')));
          return { action: { type: 'key' as const, key: pick.key }, curPos, curTurn, curFloor, npcKey: { id: args.npcChoice.id, ...(pick.option ? { option: pick.option } : {}) } };
        }
        // A Runestone (opened from the tile the hero stands on): the run's policy says which gift.
        const tileChoice: string | undefined = e.map.getTile(p.x, p.y)?.interactionHandlerId;
        if (tileChoice?.startsWith('skaldic_runestone_')) {
          if (args.runestonePolicy === 'leave') {
            return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, runestone: { id: tileChoice, option: 'left' } };
          }
          const want = args.runestonePolicy === 'second' ? 1 : 0;
          const at = focused ? Number((focused as HTMLElement).dataset.index ?? -1) : -1;
          if (at !== want) return { action: { type: 'key' as const, key: at < want ? 'ArrowDown' : 'ArrowUp' }, curPos, curTurn, curFloor };
          const option = (focused as HTMLElement).id.replace(/^choice-opt-/, '');
          return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor, runestone: { id: tileChoice, option } };
        }
        if (!focused) {
          return { action: { type: 'key' as const, key: 'ArrowDown', secondaryKey: 'Enter' }, curPos, curTurn, curFloor };
        }
        return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
      }

      // A monster family's mastery perk: take the first one now rather than putting it off
      // (Escape defers it to the Bestiary). The arrows only highlight; Enter locks it in.
      if (stack.includes('mastery-choice')) {
        const focused = document.querySelector('.mastery-perk-row.is-focused');
        if (!focused) return { action: { type: 'key' as const, key: 'ArrowDown' }, curPos, curTurn, curFloor };
        return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor, perk: true };
      }

      // Character menu handling (for overburden recovery and general dismissal)
      // A spell offered with every grimoire slot full, or with room (P-36): learn it where it
      // fits; else forget a slotted spell of the type the hero has most of, when the offer's type
      // is rarer there, or a weaker spell of the same type; else not now (it waits in the book).
      if (stack[stack.length - 1] === 'spell-offer-card') {
        const learnBtn = document.getElementById('spell-offer-learn');
        const forgetBtn = document.getElementById('spell-offer-forget');
        const later = { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, spellOffer: 'declined' };
        const press = (el: Element, outcome?: string) => {
          const rect = el.getBoundingClientRect();
          const action = { type: 'click' as const, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
          return { action, curPos, curTurn, curFloor, ...(outcome ? { spellOffer: outcome } : {}) };
        };
        if (learnBtn) return press(learnBtn, 'learned');
        if (forgetBtn) return press(forgetBtn, 'swapped');
        const spellDefs: any[] = e.manifest?.spells ?? [];
        const title = document.querySelector('#spell-offer-card .ui-dialog-title')?.textContent ?? '';
        const offered =
          spellDefs.find((d: any) => title === `Learn ${d.name}?` && p.pendingSpellOffers?.includes(d.id)) ??
          spellDefs.find((d: any) => d.id === p.pendingSpellOffers?.[0]);
        const slottedIds: string[] = (e.diagnostics?.resolvedCasts?.() ?? []).map((c: any) => c.spellId);
        const slotted = slottedIds.map((id) => spellDefs.find((d: any) => d.id === id)).filter(Boolean);
        if (!offered || slotted.length === 0) return later;
        const count = (type: string) => slotted.filter((d: any) => d.spellType === type).length;
        const power = (d: any) => (d.effects ?? []).find((f: any) => f.type === 'damage')?.amount ?? d.manaCost ?? 0;
        const keep = (d: any) => d.id === 'magic_arrow' || (d.spellType === 'heal' && count('heal') === 1);
        const spread = slotted
          .filter((d: any) => !keep(d) && count(d.spellType) >= 2 && count(d.spellType) > count(offered.spellType) + 1)
          .sort((a: any, b: any) => count(b.spellType) - count(a.spellType) || power(a) - power(b))[0];
        const weaker = slotted
          .filter((d: any) => !keep(d) && d.spellType === offered.spellType && power(d) < power(offered))
          .sort((a: any, b: any) => power(a) - power(b))[0];
        const forget = spread ?? weaker;
        const pick = forget ? document.querySelector(`[data-forget-pick="${CSS.escape(forget.id)}"]`) : null;
        return pick ? press(pick) : later;
      }

      // A free forge a choice gave (P-36): the hardest-hitting spell the hero casts, then each
      // element in turn until the forge takes one; one click a decision.
      if (stack[stack.length - 1] === 'forge-offer-card') {
        const card = document.getElementById('forge-offer-card');
        const forgeBtn = document.getElementById('forge-offer-forge') as HTMLButtonElement | null;
        const later = { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, forgeOffer: 'declined' };
        const press = (el: Element, outcome?: string) => {
          const rect = el.getBoundingClientRect();
          const action = { type: 'click' as const, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
          return { action, curPos, curTurn, curFloor, ...(outcome ? { forgeOffer: outcome } : {}) };
        };
        const memo = (w.__soakForgeUi ??= { turn: -1, clicks: 0, tried: [] as string[] });
        if (memo.turn !== curTurn) Object.assign(memo, { turn: curTurn, clicks: 0, tried: [] });
        if (!card || ++memo.clicks > 20) return later;
        if (forgeBtn && !forgeBtn.disabled) return press(forgeBtn, 'forged');
        const spellDefs: any[] = e.manifest?.spells ?? [];
        const damageOf = (id: string) => (spellDefs.find((d: any) => d.id === id)?.effects ?? []).find((f: any) => f.type === 'damage')?.amount ?? 0;
        const casts = new Set<string>((e.diagnostics?.resolvedCasts?.() ?? []).map((c: any) => c.spellId));
        const attrOf = (el: Element, a: string) => el.getAttribute(a) ?? '';
        const spellBtns = [...card.querySelectorAll('[data-forge-spell]')];
        const elementBtns = [...card.querySelectorAll('[data-forge-element]')];
        const spells = spellBtns
          .map((el) => attrOf(el, 'data-forge-spell'))
          .sort((a, b) => Number(casts.has(b)) - Number(casts.has(a)) || damageOf(b) - damageOf(a));
        const elements = elementBtns.length ? elementBtns.map((el) => attrOf(el, 'data-forge-element')) : [''];
        const chosen = (btns: Element[], a: string) => attrOf(btns.find((el) => el.classList.contains('ui-btn--primary')) ?? card, a);
        const nowSpell = chosen(spellBtns, 'data-forge-spell');
        const nowElement = elementBtns.length ? chosen(elementBtns, 'data-forge-element') : '';
        if (nowSpell && (nowElement || !elementBtns.length)) memo.tried.push(`${nowSpell}|${nowElement}`);
        for (const s of spells) {
          for (const el of elements) {
            if (memo.tried.includes(`${s}|${el}`)) continue;
            if (s !== nowSpell) return press(spellBtns.find((b) => attrOf(b, 'data-forge-spell') === s)!);
            if (el !== nowElement) return press(elementBtns.find((b) => attrOf(b, 'data-forge-element') === el)!);
          }
        }
        return later;
      }

      // A spell altar's rite card (P-36), one click a decision: an offering the hero can spare
      // (an Essence-Rune, a spell it can't cast, its weakest of a type it casts two of, one it
      // has not cast), then the slot or spell, then confirm.
      // The card's choices live in the DOM: a picked row reads `.is-selected`.
      if (stack[stack.length - 1] === 'altar') {
        const tileHere = e.map.getTile(p.x, p.y);
        const base = (e.manifest?.magic?.altars ?? []).find((a: any) => a.id === tileHere?.interactionHandlerId);
        const deeper = base?.deeperRites?.filter((d: any) => curFloor >= d.fromFloor).at(-1);
        const rite: string | undefined = deeper?.rite ?? base?.rite;
        const key = `${curFloor}:${p.x}:${p.y}`;
        const altarId: string = base?.id ?? 'unknown';
        const ui = ((w.__soakAltarUi ??= {})[key] ??= { clicks: 0, tried: [] as string[] });
        const clickOn = (el: Element, outcome?: string) => {
          el.scrollIntoView({ block: 'nearest' });
          const rect = el.getBoundingClientRect();
          return {
            action: { type: 'click' as const, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) },
            curPos,
            curTurn,
            curFloor,
            altar: { key, altarId, outcome },
          };
        };
        const leave = (outcome: string) => ({ action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, altar: { key, altarId, outcome } });
        if (++ui.clicks > 12) return leave('stuck');
        const confirm = document.getElementById('btn-altar-confirm') as HTMLButtonElement | null;
        if (confirm && !confirm.disabled) return clickOn(confirm, 'performed');
        if (!base || rite === 'restat') return leave('skipped');

        const spellDefs: any[] = e.manifest?.spells ?? [];
        const castIds = new Set<string>(
          p.grimoireSystem
            ? (e.diagnostics?.resolvedCasts?.() ?? []).map((c: any) => c.spellId)
            : ((p.quickSpells ?? []) as Array<string | null>).filter(Boolean)
        );
        const spare = (id: string) => !castIds.has(id) && id !== 'magic_arrow';
        const idOfName = (name: string) => spellDefs.find((d: any) => d.name === name)?.id as string | undefined;
        const rowText = (el: Element, sel: string) => el.querySelector(sel)?.textContent?.trim() ?? '';
        let burning: string | undefined;
        if (!base.free) {
          const rows = [...document.querySelectorAll('[data-offering]')];
          const picked = rows.find((el) => el.classList.contains('is-selected'));
          if (!picked) {
            const essence = rows.find((el) => rowText(el, '.ui-faint').startsWith('essence'));
            const spellRows = rows
              .map((el) => ({ el, d: rowText(el, '.ui-faint').startsWith('spell') ? spellDefs.find((s: any) => s.id === idOfName(rowText(el, '.bs-name'))) : undefined }))
              .filter((r) => r.d && r.d.id !== 'magic_arrow');
            // Nothing spare: the weakest spell of a type the hero casts two of, never its only heal.
            const castDefs = spellDefs.filter((s: any) => castIds.has(s.id));
            const typeCount = (type: string) => castDefs.filter((s: any) => s.spellType === type).length;
            const weakness = (d: any) => (d.effects ?? []).find((f: any) => f.type === 'damage')?.amount ?? d.manaCost ?? 0;
            const doubled = spellRows
              .filter((r) => typeCount(r.d.spellType) >= 2)
              .sort((a, b) => weakness(a.d) - weakness(b.d))[0];
            // Or one it has not cast this run (magicTap's tally), save its only heal.
            const castTally: Record<string, number> = {};
            for (const f of Object.values<any>(w.__soakMagic?.floors ?? {})) {
              for (const [id, n] of Object.entries<number>(f.casts ?? {})) castTally[id] = (castTally[id] ?? 0) + n;
            }
            const unused = spellRows.find((r) => !castTally[r.d.id] && !(r.d.spellType === 'heal' && typeCount('heal') < 2));
            const offer = essence ?? spellRows.find((r) => spare(r.d.id))?.el ?? doubled?.el ?? unused?.el;
            return offer ? clickOn(offer) : leave('no-offering');
          }
          burning = idOfName(rowText(picked, '.bs-name'));
        }

        // The slot or spell the rite works on, best first; each is tried once.
        const placements: any[] = p.grimoireState?.placements ?? [];
        const neighbours = (s: any) =>
          placements.filter((o: any) => o.grimoireId === s.grimoireId && Math.abs(o.x - s.x) + Math.abs(o.y - s.y) === 1).length;
        const damageOf = (id: string) =>
          (spellDefs.find((d: any) => d.id === id)?.effects ?? []).find((f: any) => f.type === 'damage')?.amount ?? 0;
        let attr = '';
        let wanted: string[] = [];
        if (rite === 'double') {
          attr = 'data-slot';
          wanted = [...placements].sort((a, b) => neighbours(b) - neighbours(a)).map((s) => `${s.grimoireId}|${s.x}|${s.y}`);
        } else if (rite === 'addSlot') {
          attr = 'data-slot';
          wanted = [...document.querySelectorAll('[data-slot]')].map((el) => (el as HTMLElement).dataset.slot ?? '');
        } else if (rite === 'forge') {
          attr = 'data-spell';
          wanted = [...castIds].filter((id) => id !== burning).sort((a, b) => damageOf(b) - damageOf(a));
        }
        for (const v of wanted) {
          if (!v || ui.tried.includes(v)) continue;
          ui.tried.push(v);
          const row = document.querySelector(`[${attr}="${CSS.escape(v)}"]:not([disabled])`);
          if (row) return clickOn(row);
        }
        return leave('refused');
      }

      const characterMenuOpen = stack.includes('character-menu') || Boolean(h?.characterMenuModal?.isOpen);
      if (characterMenuOpen) {
        const modal = h?.characterMenuModal;
        const isOverburdened = p.inventory?.getEncumbrance?.(p.carryStrength ?? p.strength) === 'Immobilized';

        // However the menu got stuck, leave it after 40 decisions.
        if (args.charMenuDecisions >= 40) {
          return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, useDone: true };
        }

        // A spell to put on the quick bar (quickBarPlan.ts), as a player does it: the Spellbook,
        // the spell, the slot's digit, then out of the menu.
        if (args.quickWant) {
          const want = args.quickWant;
          const done = { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, quickDone: true };
          if (want.pressed || p.quickSpells?.[want.slot] === want.spellId) return done;
          if (modal && modal.activeTabId !== 'spellbook') {
            return { action: { type: 'key' as const, key: 'KeyZ' }, curPos, curTurn, curFloor };
          }
          const book = modal?.tabs?.find?.((t: any) => t.id === 'spellbook');
          if (book?.view === 'all') return { action: { type: 'key' as const, key: 'KeyV' }, curPos, curTurn, curFloor };
          const list: any[] = book?.spells ?? [];
          const target = list.findIndex((s: any) => s?.id === want.spellId);
          const at = list.findIndex((s: any) => s?.id === book?.selectedSpell?.id);
          if (target < 0 || at < 0) return done;
          if (at !== target) {
            const down = (target - at + list.length) % list.length;
            return { action: { type: 'key' as const, key: down <= list.length - down ? 'ArrowDown' : 'ArrowUp' }, curPos, curTurn, curFloor };
          }
          return { action: { type: 'key' as const, key: want.slot === 9 ? 'Digit0' : `Digit${want.slot + 1}` }, curPos, curTurn, curFloor, quickPressed: true };
        }

        // A pack item to use (C2): the backpack panel, its cell, then Enter (drink or read).
        if (args.useWant) {
          if (modal && modal.activeTabId !== 'inventory') {
            return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor };
          }
          const cu = modal?.tabs?.find?.((t: any) => t.id === 'inventory')?.controller;
          const groupsU: any[] = cu?.groups?.('backpack') ?? [];
          const want = args.useWant;
          const idxU = groupsU.findIndex((g: any) => g.leadItem?.id === want || (g.items ?? []).some((it: any) => it?.id === want));
          if (idxU < 0) return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, useDone: true };
          if (cu.inspector?.focusedPanel !== 'backpack') {
            return { action: { type: 'key' as const, key: 'Tab' }, curPos, curTurn, curFloor };
          }
          const atU = cu.inspector.focusedIndex ?? 0;
          if (atU !== idxU) {
            return { action: { type: 'key' as const, key: atU < idxU ? 'ArrowRight' : 'ArrowLeft' }, curPos, curTurn, curFloor };
          }
          return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor, useDone: true, used: args.useKind ?? undefined };
        }

        // Spend level points on the Character tab, one a decision, in the build's rotation
        // (BUILDS: the warrior's Strength, Constitution, Dexterity; the caster's Intelligence).
        if (modal?.activeTabId === 'character' && unspent > 0 && !args.statGiveUp) {
          const key = args.rotation[args.statPresses % args.rotation.length];
          return { action: { type: 'key' as const, key, secondaryKey: 'Enter' }, curPos, curTurn, curFloor, statPress: true };
        }

        if (!isOverburdened) {
          // Put on the better piece: the backpack panel, its cell, then E.
          const invTabE = modal?.tabs?.find?.((t: any) => t.id === 'inventory');
          const ce = invTabE?.controller;
          const groupsE: any[] = ce?.groups?.('backpack') ?? [];
          // In the dungeon a spare piece is dropped when the load is heavy; in town it is sold.
          const shed = curFloor > 0 ? shedCandidate : undefined;
          const want = equipCandidate ?? shed;
          const targetIdx = want ? groupsE.findIndex((g: any) => g.leadItem?.id === want.id) : -1;
          // Coins spilled into the pack go back into the purse (C), once a floor.
          if (looseCoins > 0 && p.inventory?.purse && !args.serviceTried.includes('inventory:consolidate')) {
            if (modal && modal.activeTabId !== 'inventory') {
              return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor };
            }
            return { action: { type: 'key' as const, key: 'KeyC' }, curPos, curTurn, curFloor, service: { key: 'inventory:consolidate', once: true } };
          }
          if (targetIdx < 0) {
            return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor };
          }
          if (modal && modal.activeTabId !== 'inventory') {
            return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor };
          }
          if (ce.inspector?.focusedPanel !== 'backpack') {
            return { action: { type: 'key' as const, key: 'Tab' }, curPos, curTurn, curFloor };
          }
          const at = ce.inspector.focusedIndex ?? 0;
          if (at !== targetIdx) {
            return { action: { type: 'key' as const, key: at < targetIdx ? 'ArrowRight' : 'ArrowLeft' }, curPos, curTurn, curFloor };
          }
          if (equipCandidate) {
            return { action: { type: 'key' as const, key: 'KeyE' }, curPos, curTurn, curFloor, equipTried: equipCandidate.id as string };
          }
          // Each piece is tried once, so a refused drop can't hold the bot in the menu.
          return { action: { type: 'key' as const, key: 'KeyD' }, curPos, curTurn, curFloor, itemDropped: true, droppedPos: curPos, droppedFloor: curFloor, shedTried: want.id as string };
        }

        if (modal && modal.activeTabId !== 'inventory') {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        const invTab = modal?.getActiveTab?.()?.id === 'inventory'
          ? modal.getActiveTab()
          : modal?.tabs?.find((t: any) => t.id === 'inventory');
        const c = invTab?.controller;

        if (!c) {
          return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        const groups = c.groups?.('backpack') ?? [];
        if (groups.length === 0) {
          return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        // The group to drop next was picked outside the page (shedPick, shedPlan.ts) by its lead item id.
        const heaviestIdx = groups.findIndex((g: any) => String(g.leadItem?.id ?? g.displayName) === args.shedTarget);
        // Every item tried: leave the menu.
        if (heaviestIdx < 0) {
          return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        if (c.inspector?.focusedPanel !== 'backpack') {
          return { action: { type: 'key' as const, key: 'Tab' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        const curIdx = c.inspector.focusedIndex ?? 0;
        if (curIdx < heaviestIdx) {
          return { action: { type: 'key' as const, key: 'ArrowRight' }, curPos, curTurn, curFloor, isOverburdened: true };
        }
        if (curIdx > heaviestIdx) {
          return { action: { type: 'key' as const, key: 'ArrowLeft' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        return {
          action: { type: 'key' as const, key: 'KeyD' },
          curPos,
          curTurn,
          curFloor,
          isOverburdened: true,
          // Judged on the next decision: a stack opens a quantity dialog, and a refused drop moves nothing.
          shedSent: {
            id: String(groups[heaviestIdx].leadItem?.id ?? groups[heaviestIdx].displayName),
            weight: p.inventory?.totalWeight?.() ?? 0,
            pos: curPos,
            floor: curFloor,
          },
        };
      }

      if (stack.includes('shop') || openModes.includes('shop') || h?.shopOverlay?.isOpen) {
        // A merchant: sell the spare gear, then buy the best upgrade per slot that the purse
        // covers, and healing potions. Everything by keys: B/S for the tab, arrows, Enter.
        const so = h?.shopOverlay;
        const npcId: string = so?.activeNpc?.id ?? 'npc';
        const leave = { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor, shopFinished: npcId };
        if (args.shopDecisions >= 150) return leave;

        // A townsperson's services (Sage, temple, Banker): each key pressed only while its
        // offer is enabled and the last press of it changed what the panel shows.
        if (!so?.merchant) {
          const panel = so?.panel?.(e);
          if (!panel) return leave;
          const serviceFp = JSON.stringify([panel.facts ?? '', panel.choices ?? [], panel.offers.map((o: any) => [o.act, o.disabled]), funds(), p.hp]);
          const enabled = (act: string) => panel.offers.find((o: any) => o.act === act && !o.disabled);
          const tried = (act: string) => args.serviceTried.includes(`${npcId}:${act}`);
          const press = (act: string, once: boolean) => {
            const offer = enabled(act);
            return {
              action: { type: 'key' as const, key: `Key${String(offer.key).toUpperCase()}` },
              curPos, curTurn, curFloor, inShop: true, serviceFp,
              service: { key: `${npcId}:${act}`, once },
            };
          };
          const role = so?.activeNpc?.role;
          const wornBound = (p.inventory?.paperdoll?.getAllEquipped?.() ?? []).some((en: any) => en.item?.isBound?.());
          const hurt = p.hp < p.maxHp || (p.statusManager?.getAll?.()?.length ?? 0) > 0;
          const plan: Array<[string, boolean, boolean]> =
            role === 'priest'
              ? [['cleanse', wornBound, true], ['offer', true, false], ['bless', true, false], ['heal', hurt, true]]
              : role === 'sage'
                ? [['identify', true, false]]
                : role === 'banker'
                  ? [['compact', holdsSmallCoins || looseCoins > 0, true]]
                  : [];
          for (const [act, wanted, once] of plan) {
            if (wanted && enabled(act) && !tried(act)) return press(act, once);
          }
          return { ...leave, serviceFp, serviceDone: npcId };
        }
        const toRow = (tab: 'buy' | 'sell', index: number, extra: Record<string, unknown>) => {
          if (so.activeTab !== tab) return { action: { type: 'key' as const, key: tab === 'buy' ? 'KeyB' : 'KeyS' }, curPos, curTurn, curFloor, inShop: true };
          const at = tab === 'buy' ? so.selectedBuyIndex : so.selectedSellIndex;
          if (at !== index) return { action: { type: 'key' as const, key: at < index ? 'ArrowDown' : 'ArrowUp' }, curPos, curTurn, curFloor, inShop: true };
          return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor, inShop: true, ...extra };
        };
        const buyRows: any[][] = so.rowsFor(e, 'buy');
        const sellRows: any[][] = so.rowsFor(e, 'sell');
        const dealsInGear = buyRows.some((row) => isGear(row[0]));

        if (dealsInGear) {
          const spare = sellRows.findIndex((row) => isGear(row[0]) && gainOf(row[0]) <= 0);
          if (spare >= 0) return toRow('sell', spare, { sold: true });
        }

        // Buy prices, read the way the dialog reads them on its Buy tab.
        const tabNow = so.activeTab;
        so.activeTab = 'buy';
        const prices = new Map<any, number>(buyRows.map((row) => [row[0], so.priceOf(row[0], e) as number]));
        so.activeTab = tabNow;
        const cash = funds();
        const bestHeld = (slot: string): number =>
          Math.max(wornIn(slot) ? scoreOf(wornIn(slot)) : 0, ...packItems.filter((it) => isGear(it) && it.slot === slot).map(scoreOf));
        let pick = -1;
        let pickGain = 0;
        buyRows.forEach((row, i) => {
          const it = row[0];
          if (!isGear(it) || (prices.get(it) ?? Infinity) > cash) return;
          const g = scoreOf(it) - bestHeld(it.slot);
          // Worn in place of the old piece, which is then sold: count only the difference.
          const old = wornIn(it.slot);
          if (!fitsLoad(weightOf(it) - (old ? weightOf(old) : 0), g)) return;
          if (g > pickGain) {
            pick = i;
            pickGain = g;
          }
        });
        if (pick >= 0) return toRow('buy', pick, { bought: true });

        // Olaf's purses: the biggest one that holds more than the worn purse, once coins spill
        // into the pack (or there's money to spare). Kept beside 300 CP for potions.
        const heldPurseCap = Math.max(wornPurseCap, ...packItems.filter(isPurse).map(capOf));
        if (looseCoins > 0 || cash >= 1500) {
          let best = -1;
          buyRows.forEach((row, i) => {
            const it = row[0];
            if (!isPurse(it) || capOf(it) <= heldPurseCap || (prices.get(it) ?? Infinity) > cash - 300) return;
            if (best < 0 || capOf(it) > capOf(buyRows[best][0])) best = i;
          });
          if (best >= 0) return toRow('buy', best, { bought: true });
        }

        const healingCarried = (p.inventory?.getAllCarriedItems?.() ?? [])
          .filter(isHealing)
          .reduce((n: number, it: any) => n + (it.quantity ?? 1), 0);
        const potion = buyRows.findIndex((row) => isHealing(row[0]) && (prices.get(row[0]) ?? Infinity) <= cash);
        if (potion >= 0 && healingCarried < 8) return toRow('buy', potion, { bought: true });

        return leave;
      }

      // A learning stone's card (P-36): read the face of the spell type the hero has fewest of,
      // so the run comes to cast every type; the first face on a tie. No face: take the rune.
      if (stack[stack.length - 1] === 'learning-stone-card') {
        const record = (p.learningStones?.stones ?? []).find((st: any) => st.floor === curFloor);
        const faces: string[] = (record?.faces ?? []).filter(
          (id: string) =>
            !p.spellsKnown?.includes(id) &&
            !p.grimoireState?.forgotten?.includes(id) &&
            !p.pendingSpellOffers?.includes(id) &&
            (e.manifest?.spells ?? []).some((sp: any) => sp.id === id)
        );
        const typeOf = (id: string) => (e.manifest?.spells ?? []).find((sp: any) => sp.id === id)?.spellType ?? 'none';
        const held = (type: string) => (p.spellsKnown ?? []).filter((id: string) => typeOf(id) === type).length;
        if (faces.length > 0) {
          let pick = 0;
          faces.forEach((id, i) => {
            if (held(typeOf(id)) < held(typeOf(faces[pick]))) pick = i;
          });
          return { action: { type: 'key' as const, key: `Digit${pick + 1}` }, curPos, curTurn, curFloor, stoneFace: true };
        }
        const rune = document.getElementById('stone-rune');
        if (rune) {
          const rect = rune.getBoundingClientRect();
          return { action: { type: 'click' as const, x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }, curPos, curTurn, curFloor };
        }
      }

      if (stack.length > 0 || (args.inDialog && openModes.length > 0)) {
        return { action: { type: 'key' as const, key: 'Escape' }, curPos, curTurn, curFloor };
      }

      // Stunned or paralysed: a key passes the turn the hero can't use. (Read as overburdened,
      // it opened the inventory, which takes no turn, and the stun never wore off.)
      if (p.statusManager?.hasStatus?.('stunned') || p.statusManager?.hasStatus?.('paralysis')) {
        return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor };
      }

      // --- Helpers for map action choices --------------------------------------
      const findHealingPotionKey = (): string | null => {
        const cue = document.querySelector('.potion-slot.hud-cue');
        if (cue && cue.parentElement) {
          const slotIdx = [...cue.parentElement.children].indexOf(cue) + 1;
          if (slotIdx >= 1 && slotIdx <= 4) return `Shift+Digit${slotIdx}`;
        }

        const slots = document.querySelectorAll('.potion-slot');
        for (let i = 0; i < Math.min(slots.length, 4); i++) {
          const slotEl = slots[i];
          if (slotEl.classList.contains('potion-slot-empty') || slotEl.classList.contains('potion-slot-out')) continue;
          return `Shift+Digit${i + 1}`;
        }

        // If slots are out/dimmed (e.g. serialize bug dropped definitionId),
        // pressing Shift+Digit2 opens potion-picker to re-pin it if potions are carried:
        const carriedPotions = p.inventory.getAllCarriedItems().filter(
          (it: any) => it && (it.potionType === 'health' || it.effects?.some((f: any) => f.type === 'restore_hp'))
        );
        if (carriedPotions.length > 0) {
          return 'Shift+Digit2';
        }
        return null;
      };

      const adjHostiles = hostiles
        .filter((m: any) => cheb(m, p) === 1)
        .sort((a: any, b: any) => a.hp - b.hp || a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)));

      const canCast = p.mana >= 3 && (p.spellsKnown?.includes('magic_arrow') || p.quickSpells?.[0] === 'magic_arrow');
      const snipeCandidates = canCast
        ? hostiles
            .filter(
              (m: any) =>
                e.fov.isVisible(m.x, m.y) &&
                cheb(m, p) >= 2 &&
                cheb(m, p) <= 6 &&
                (m.aiState === 'fleeing' || m.hp <= m.maxHp / 2) &&
                fires(m, 6)
            )
            .sort((a: any, b: any) => a.hp - b.hp || cheb(a, p) - cheb(b, p) || String(a.id).localeCompare(String(b.id)))
        : [];
      const snipeTarget = snipeCandidates[0];

      let snipeAction: { type: 'key'; key: string; secondaryKey?: string } | null = null;
      if (snipeTarget) {
        const visibleEnemies = e.map
          .getAllEntities()
          .filter((ent: any) => ent && ent.isAlive?.() && ent.isHostileTo?.(p) && e.fov.isVisible(ent.x, ent.y));
        const autoTargetsDirectly = visibleEnemies[0]?.id === snipeTarget.id;
        snipeAction = { type: 'key', key: 'Digit1', secondaryKey: autoTargetsDirectly ? 'Enter' : undefined };
      }

      // --- Magic (P-36): every spell on the quick bar, chosen by its type -------------
      // A spell is castable when it sits in a grimoire slot (the three-grimoire packs), the hero
      // has its mana (the listed price, or less after a shortcut), and, for blood magic, HP to
      // spare. Never into overflow: the bot measures spells, not Void Debt.
      const spellDefs: any[] = e.manifest?.spells ?? [];
      const slotted: Set<string> | null = p.grimoireSystem
        ? new Set((e.diagnostics?.resolvedCasts?.() ?? []).map((c: any) => c.spellId))
        : null;
      const castables = ((p.quickSpells ?? []) as Array<string | null>)
        .map((id, i) => {
          const sp = id ? spellDefs.find((d: any) => d.id === id) : undefined;
          if (!id || !sp || (slotted && !slotted.has(id))) return null;
          const cost = Math.ceil((sp.manaCost ?? 0) * (p.learningStones?.costShares?.[id] ?? 1));
          if (p.mana < cost) return null;
          if (sp.school === 'BloodMagic' && p.hp < p.maxHp * 0.6) return null;
          return { id, sp, cost, key: i === 9 ? 'Digit0' : `Digit${i + 1}`, type: sp.spellType as string | undefined };
        })
        .filter(Boolean) as Array<{ id: string; sp: any; cost: number; key: string; type?: string }>;
      // Summons last a while and terrain lingers; a control spell a foe shrugged off waits a little.
      const COOLDOWN: Record<string, number> = { summon: 30, terrain: 12, control: 4 };
      const ready = (c: { id: string; type?: string }) => curTurn - (args.lastCast[c.id] ?? -1e9) >= (COOLDOWN[c.type ?? ''] ?? 0);
      const firstDamage = (sp: any): number => (sp.effects ?? []).find((f: any) => f.type === 'damage')?.amount ?? 0;
      const statusOf = (sp: any): string | undefined =>
        sp.statusAffliction ?? (sp.effects ?? []).find((f: any) => f.type === 'applyStatus')?.statusId;
      const awakeFoes = hostiles
        .filter((m: any) => e.fov.isVisible(m.x, m.y) && m.aiState !== 'sleeping' && cheb(m, p) <= 8)
        .sort((a: any, b: any) => cheb(a, p) - cheb(b, p) || String(a.id).localeCompare(String(b.id)));
      // A real fight: two or more awake foes, or one worth half the hero's own life.
      const bigFight = awakeFoes.length >= 2 || awakeFoes.some((m: any) => m.maxHp >= p.maxHp * 0.5);
      // A spell that flies must arrive (its flight, not the sight line); one that doesn't keeps
      // the range-and-sight check.
      const reaches = (sp: any, t: { x: number; y: number }) =>
        cheb(p, t) <= (sp.range ?? 0) && (flies(sp) ? fires(t, sp.range ?? 0) : lineOfSight(p, t));
      const near = (t: { x: number; y: number }, radius: number) => awakeFoes.filter((m: any) => cheb(m, t) <= radius).length;
      // The reticle starts on the first visible foe (targeting-overlay.ts): Enter at once when that is the target.
      const firstSeen = e.map
        .getAllEntities()
        .find((ent: any) => ent && ent.isAlive?.() && ent.isHostileTo?.(p) && e.fov.isVisible(ent.x, ent.y));
      const castAt = (c: { id: string; key: string; sp: any }, kind: CastKind, t?: { x: number; y: number; id?: string }) => {
        const self = c.sp.targetType === 'self' || c.sp.targetingMode === 'self';
        const at = self || !t ? { x: p.x, y: p.y } : t;
        const direct = !self && firstSeen && firstSeen.x === at.x && firstSeen.y === at.y;
        return {
          action: { type: 'key' as const, key: c.key, ...(direct ? { secondaryKey: 'Enter' } : {}) },
          curPos,
          curTurn,
          curFloor,
          cast: { spellId: c.id, kind, x: at.x, y: at.y, ...(t?.id ? { targetId: String(t.id) } : {}) },
        };
      };
      const healCast = () => castables.find((c) => c.type === 'heal');
      // When to heal, and what a damage spell leaves for one (healPlan.ts, rebuilt from source).
      const shouldHealFn = new Function(`return (${args.shouldHealSrc})`)() as typeof shouldHeal;
      const healReserveFn = new Function(`return (${args.healReserveSrc})`)() as typeof healReserve;
      // Flasks: when to drink, when to restock, whether Olaf is a stop (flaskPlan.ts, rebuilt from source).
      const shouldDrinkFn = new Function(`return (${args.shouldDrinkSrc})`)() as typeof shouldDrink;
      const shouldTripFn = new Function(`return (${args.shouldTripSrc})`)() as typeof shouldTrip;
      const olafStopFn = new Function(`return (${args.olafStopSrc})`)() as typeof olafStop;
      const escapeCast = () => castables.find((c) => c.type === 'movement' && (c.sp.targetType === 'self' || c.sp.targetingMode === 'self'));
      const shouldEscapeFn = new Function(`return (${args.shouldEscapeSrc})`)() as typeof shouldEscape;
      const escapeLandingFn = new Function(`return (${args.escapeLandingSrc})`)() as typeof escapeLanding;
      // Beside Hliðskjálf, Phase Door lands where it is aimed (its slot's `spellPatch`): aim at the
      // open tile in reach and sight farthest from every foe, two tiles at least; none, no escape.
      const escapeAt = (c: { id: string; key: string; sp: any }) => {
        const patch = (e.diagnostics?.resolvedCasts?.() ?? []).find((r: any) => r.spellId === c.id)?.spellPatch;
        if (!patch?.targetType || patch.targetType === 'self') return castAt(c, 'escape');
        const sp = { ...c.sp, ...patch };
        const best = escapeLandingFn({
          hero: { x: p.x, y: p.y },
          reach: sp.range ?? 0,
          foes: hostiles,
          open: (x: number, y: number) => {
            const t = { x, y };
            if (!e.map.inBounds(x, y) || !e.map.getTile(x, y)?.passable || e.map.getEntityAt(x, y)) return false;
            return !avoid(x, y) && !inDanger(x, y) && lineOfSight(p, t);
          },
        });
        return best ? castAt({ ...c, sp }, 'escape', best) : null;
      };
      // Whether the hero wants a Heal now; with none castable, only the life threshold counts.
      const wantsHeal = () =>
        shouldHealFn({
          hp: p.hp,
          maxHp: p.maxHp,
          mana: p.mana,
          healCost: healCast()?.cost ?? Infinity,
          healPower: healCast()?.sp.basePower ?? p.maxHp,
          bigFight,
        });
      const controlTargetFn = new Function(`return (${args.controlTargetSrc})`)() as typeof controlTarget;
      // Summons and terrain open a real fight; control holds its biggest foe, and a swap (Loki's
      // Switch) goes on the farthest (oddSpellPlan.ts, rebuilt from source).
      const openingCast = () => {
        if (!bigFight) return null;
        const summon = castables.find((c) => c.type === 'summon' && ready(c));
        if (summon) return castAt(summon, 'summon');
        for (const c of castables.filter((k) => k.type === 'terrain' && ready(k))) {
          const area = c.sp.areaOfEffect ?? 0;
          const t = awakeFoes.find((m: any) => cheb(m, p) > area && reaches(c.sp, m));
          if (t) return castAt(c, 'terrain', { x: t.x, y: t.y });
        }
        for (const c of castables.filter((k) => k.type === 'control')) {
          const status = statusOf(c.sp) ?? null;
          const id = controlTargetFn({
            bigFight,
            ready: ready(c),
            status,
            wantsHeal: status === null && wantsHeal(),
            foes: awakeFoes.map((m: any) => ({
              id: String(m.id),
              dist: cheb(m, p),
              hp: m.hp,
              maxHp: m.maxHp,
              reached: reaches(c.sp, m),
              hasStatus: status !== null && Boolean(m.statusManager?.hasStatus?.(status)),
            })),
          });
          const t = id === null ? undefined : awakeFoes.find((m: any) => String(m.id) === id);
          if (t) return castAt(c, 'control', t);
        }
        return null;
      };
      // A self spell with no type (Hliðskjálf): a look over a fresh floor (oddSpellPlan.ts).
      const shouldRevealFn = new Function(`return (${args.shouldRevealSrc})`)() as typeof shouldReveal;
      const revealCast = () => {
        const floorTally = w.__soakMagic?.floors?.[String(curFloor)];
        const awakeInSight = hostiles.some((m: any) => e.fov.isVisible(m.x, m.y) && m.aiState !== 'sleeping');
        const stairsSeen = findStairs('down') !== null;
        return castables.find(
          (c) =>
            !c.type &&
            (c.sp.targetType === 'self' || c.sp.targetingMode === 'self') &&
            shouldRevealFn({
              awakeFoeInSight: awakeInSight,
              downStairsSeen: stairsSeen,
              triedThisFloor: (floorTally?.casts?.[c.id] ?? 0) + (floorTally?.failed?.[c.id] ?? 0),
            })
        );
      };
      // The hardest-hitting damage spell that reaches a foe, leaving the mana for a heal in a big
      // fight or while hurt; area spells only where the hero stands outside the blast, and score
      // per foe caught.
      const damageCast = (adjacentOnly: boolean) => {
        const heal = (p.quickSpells ?? []).map((id: string | null) => spellDefs.find((d: any) => d.id === id)).find((d: any) => d?.spellType === 'heal');
        const reserve = healReserveFn({
          hp: p.hp,
          maxHp: p.maxHp,
          bigFight,
          healCost: healCast()?.cost ?? null,
          listedHealCost: heal ? heal.manaCost ?? 0 : null,
        });
        const targets = [...awakeFoes].sort(
          (a: any, b: any) => Number(b.aiState === 'fleeing') - Number(a.aiState === 'fleeing') || a.hp - b.hp || cheb(a, p) - cheb(b, p)
        );
        let best: { score: number; cost: number; c: any; t?: any } | null = null;
        for (const c of castables.filter((k) => k.type === 'damage' && p.mana - k.cost >= reserve)) {
          const area = c.sp.areaOfEffect ?? 0;
          const mode = c.sp.targetingMode;
          let t: any;
          let caught = 1;
          if (c.sp.targetType === 'self') {
            caught = adjHostiles.length;
            if (caught < 2) continue;
          } else if (mode === 'cone') {
            t = targets.find((m: any) => cheb(m, p) <= (c.sp.range ?? 0));
            caught = t ? near(t, 1) : 0;
            if (!t || (adjacentOnly && caught < 2)) continue;
          } else {
            if (adjacentOnly) continue;
            t = targets.find((m: any) => cheb(m, p) >= 2 && cheb(m, p) > area && reaches(c.sp, m));
            if (!t) continue;
            caught = area > 0 ? near(t, area) : 1;
          }
          const score = firstDamage(c.sp) * caught;
          if (!best || score > best.score || (score === best.score && c.cost < best.cost)) best = { score, cost: c.cost, c, t };
        }
        return best ? castAt(best.c, 'damage', best.t) : null;
      };

      // `trapsOk`: the last resort, when only a found trap stands between the hero and the rest
      // of the floor (a trap in the one doorway): cross it rather than search forever.
      const bfsStepToGoal = (
        start: { x: number; y: number },
        goal: { x: number; y: number },
        isDungeonFloor: boolean,
        trapsOk = false
      ): { x: number; y: number } | null => {
        const blocked = trapsOk ? onHazard : avoid;
        if (cheb(start, goal) === 1) return goal;
        const width = e.map.width;
        const height = e.map.height;
        const key = (x: number, y: number) => y * width + x;
        const startKey = key(start.x, start.y);
        const goalKey = key(goal.x, goal.y);
        const cameFrom = new Int32Array(width * height).fill(-2);
        const queue: number[] = [startKey];
        cameFrom[startKey] = -1;
        let qHead = 0;

        const DIRS8 = [
          [0, -1], [1, 0], [0, 1], [-1, 0],
          [1, -1], [1, 1], [-1, 1], [-1, -1],
        ];

        while (qHead < queue.length) {
          const curKey = queue[qHead++];
          if (curKey === goalKey) {
            let k = curKey;
            let last = k;
            while (cameFrom[k] !== startKey && cameFrom[k] !== -1) {
              last = k;
              k = cameFrom[k];
            }
            const stepKey = cameFrom[k] === -1 ? last : k;
            return { x: stepKey % width, y: Math.floor(stepKey / width) };
          }

          const cx = curKey % width;
          const cy = Math.floor(curKey / width);

          for (let i = 0; i < 8; i++) {
            const nx = cx + DIRS8[i][0];
            const ny = cy + DIRS8[i][1];
            if (!e.map.inBounds(nx, ny)) continue;
            const nKey = ny * width + nx;
            if (cameFrom[nKey] !== -2) continue;

            const tile = e.map.getTile(nx, ny);
            const isDest = nKey === goalKey;

            if (!isDest) {
              if (blocked(nx, ny)) continue;
              if (isDungeonFloor) {
                const passable =
                  tile &&
                  (tile.passable ||
                    tile.isClosedDoor ||
                    tile.isOpenDoor ||
                    tile.type === 'door_closed' ||
                    tile.type === 'door_open');
                if (!passable) continue;
                // Walking into a townsperson talks to them: path around.
                const npcHere = e.map.getEntityAt(nx, ny);
                if (npcHere && npcHere.type === 'npc') continue;
              } else {
                if (!tile || !tile.passable || tile.isClosedDoor || tile.isOpenDoor) continue;
                const ent = e.map.getEntityAt(nx, ny);
                if (ent && ent.type === 'npc') continue;
              }
            }

            cameFrom[nKey] = curKey;
            queue.push(nKey);
          }
        }
        return null;
      };

      const bfsStepToFrontier = (start: { x: number; y: number }, trapsOk = false): { x: number; y: number } | null => {
        const blocked = trapsOk ? onHazard : avoid;
        const width = e.map.width;
        const height = e.map.height;
        const key = (x: number, y: number) => y * width + x;
        const startKey = key(start.x, start.y);
        const cameFrom = new Int32Array(width * height).fill(-2);
        const queue: number[] = [startKey];
        cameFrom[startKey] = -1;
        let qHead = 0;

        const DIRS8 = [
          [0, -1], [1, 0], [0, 1], [-1, 0],
          [1, -1], [1, 1], [-1, 1], [-1, -1],
        ];

        const isFrontier = (x: number, y: number): boolean => {
          if (e.fov.getVisibility(x, y) === 0) return false;
          if (blocked(x, y)) return false;
          const t = e.map.getTile(x, y);
          if (
            !t ||
            (!t.passable && !t.isClosedDoor && !t.isOpenDoor && t.type !== 'door_closed' && t.type !== 'door_open')
          ) {
            return false;
          }

          for (let i = 0; i < 8; i++) {
            const nx = x + DIRS8[i][0];
            const ny = y + DIRS8[i][1];
            if (!e.map.inBounds(nx, ny)) continue;
            if (e.fov.getVisibility(nx, ny) === 0) {
              const nt = e.map.getTile(nx, ny);
              if (
                nt &&
                (nt.passable || nt.isClosedDoor || nt.isOpenDoor || nt.type === 'door_closed' || nt.type === 'door_open')
              ) {
                return true;
              }
            }
          }
          return false;
        };

        while (qHead < queue.length) {
          const curKey = queue[qHead++];
          const cx = curKey % width;
          const cy = Math.floor(curKey / width);

          if (curKey !== startKey && isFrontier(cx, cy)) {
            let k = curKey;
            let last = k;
            while (cameFrom[k] !== startKey && cameFrom[k] !== -1) {
              last = k;
              k = cameFrom[k];
            }
            const stepKey = cameFrom[k] === -1 ? last : k;
            return { x: stepKey % width, y: Math.floor(stepKey / width) };
          }

          for (let i = 0; i < 8; i++) {
            const nx = cx + DIRS8[i][0];
            const ny = cy + DIRS8[i][1];
            if (!e.map.inBounds(nx, ny)) continue;
            const nKey = ny * width + nx;
            if (cameFrom[nKey] !== -2) continue;

            const tile = e.map.getTile(nx, ny);
            const passable =
              tile &&
              (tile.passable ||
                tile.isClosedDoor ||
                tile.isOpenDoor ||
                tile.type === 'door_closed' ||
                tile.type === 'door_open');
            if (!passable) continue;
            if (blocked(nx, ny)) continue;

            cameFrom[nKey] = curKey;
            queue.push(nKey);
          }
        }
        return null;
      };

      // --- Quick bar: every spell the hero can cast goes on it (quickBarPlan.ts) ----
      // Only with no awake foe in sight: the Spellbook takes no turn, but a fight comes first.
      // The same move twice on one turn means the last one did not take: leave it.
      if (!hostiles.some((m: any) => e.fov.isVisible(m.x, m.y) && m.aiState !== 'sleeping')) {
        const quickBarMoveFn = new Function(`return (${args.quickBarMoveSrc})`)() as typeof quickBarMove;
        const castable = (slotted ? [...slotted] : ((p.spellsKnown ?? []) as string[])).filter((id) => spellDefs.some((d: any) => d.id === id));
        const castTally: Record<string, number> = {};
        for (const f of Object.values<any>(w.__soakMagic?.floors ?? {})) {
          for (const [id, n] of Object.entries<number>(f.casts ?? {})) castTally[id] = (castTally[id] ?? 0) + n;
        }
        const move = quickBarMoveFn({
          castable,
          quickBar: (p.quickSpells ?? []) as Array<string | null>,
          casts: castTally,
          heals: castable.filter((id) => spellDefs.find((d: any) => d.id === id)?.spellType === 'heal'),
        });
        if (move && `${move.spellId}:${move.slot}:${curTurn}` !== args.quickLast) {
          return { action: { type: 'key' as const, key: 'KeyZ' }, curPos, curTurn, curFloor, quickMove: move };
        }
      }

      // --- 2. The Raid Phase ---------------------------------------------------
      const isRaid = Boolean(e.getWorldFlag('cotw_prologue_started')) && !e.getWorldFlag('cotw_prologue_ended');
      if (isRaid) {
        if (p.hp <= Math.max(p.maxHp * 0.45, 12)) {
          const potKey = findHealingPotionKey();
          if (potKey) return { action: { type: 'key' as const, key: potKey }, curPos, curTurn, curFloor, potion: true };
        }

        const isOverburdened = p.inventory?.getEncumbrance?.(p.carryStrength ?? p.strength) === 'Immobilized';
        if (isOverburdened) {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        if (adjHostiles.length > 0) {
          const m = adjHostiles[0];
          return { action: { type: 'key' as const, key: stepToKey(m.x - p.x, m.y - p.y) }, curPos, curTurn, curFloor };
        }

        if (snipeAction) {
          const cast = { spellId: 'magic_arrow', kind: 'snipe' as const, x: snipeTarget.x, y: snipeTarget.y, targetId: String(snipeTarget.id) };
          return { action: snipeAction, curPos, curTurn, curFloor, cast };
        }

        const VILLAGER_IDS = ['prologue-eir', 'prologue-sigrun', 'prologue-brandr'];
        const remainingVillagers = VILLAGER_IDS.filter((id) => !e.getWorldFlag(`${id}_saved`))
          .map((id) => e.map.getEntityById(id))
          .filter(Boolean);

        let goal: any = null;
        if (remainingVillagers.length > 0) {
          const ordered = remainingVillagers.sort(
            (a: any, b: any) => cheb(a, p) - cheb(b, p) || String(a.id).localeCompare(String(b.id))
          );
          const v = ordered[0];
          const captor = hostiles
            .filter((m: any) => cheb(m, v) <= 1)
            .sort((a: any, b: any) => a.hp - b.hp || String(a.id).localeCompare(String(b.id)))[0];
          goal = captor ?? v;
        } else {
          const warlocks = hostiles
            .filter((m: any) => m.definitionId === 'prologue_coven_warlock')
            .sort((a: any, b: any) => cheb(a, p) - cheb(b, p) || String(a.id).localeCompare(String(b.id)));
          goal =
            warlocks[0] ??
            hostiles.sort((a: any, b: any) => cheb(a, p) - cheb(b, p) || String(a.id).localeCompare(String(b.id)))[0];
        }

        if (goal) {
          if (cheb(p, goal) === 1) {
            return { action: { type: 'key' as const, key: stepToKey(goal.x - p.x, goal.y - p.y) }, curPos, curTurn, curFloor };
          }
          const step = bfsStepToGoal(p, goal, false);
          if (step) {
            return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }

        return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor };
      }

      // --- 3. The town after the raid ------------------------------------------
      const isTown = curFloor === 0 && Boolean(e.getWorldFlag('cotw_prologue_ended'));
      if (isTown) {
        const isOverburdened = p.inventory?.getEncumbrance?.(p.carryStrength ?? p.strength) === 'Immobilized';
        if (isOverburdened) {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        const hallvardHeard = Boolean(e.getWorldFlag('cotw_prologue_gateward_heard'));
        if (!hallvardHeard) {
          const hallvard = e.map.getEntityById('prologue-hallvard') ?? { x: 31, y: 9 };
          if (cheb(p, hallvard) === 1) {
            return { action: { type: 'key' as const, key: stepToKey(hallvard.x - p.x, hallvard.y - p.y) }, curPos, curTurn, curFloor };
          }
          const step = bfsStepToGoal(p, hallvard, false);
          if (step) {
            return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }
        const carriedAll: any[] = [
          ...packItems,
          ...(p.inventory?.belt?.getItems?.() ?? []),
          ...(p.inventory?.paperdoll?.getAllEquipped?.() ?? []).map((en: any) => en.item),
        ].filter(Boolean);
        // Each stop only when it has something to do: the Sage first, so cursed loot is known
        // and can be offered; Olaf before the Banker, so coins a new purse spills get exchanged.
        const townStops: Array<[string, boolean]> = [
          ['npc-sage', carriedAll.some((it) => !it.identified && it.canBeIdentified?.())],
          [
            'npc-priest',
            carriedAll.some((it) => it.isBound?.() && p.inventory?.paperdoll?.getAllEquipped?.().some((en: any) => en.item === it)) ||
              packItems.some((it) => it.identified && it.modifiers?.some?.((m: any) => m.alignment === 'negative')) ||
              p.hp < p.maxHp * 0.75 ||
              snapshot.poisoned,
          ],
          // Olaf also sells flasks (Y37, flaskPlan.ts).
          ['npc-olaf', olafStopFn({ looseCoins, funds: funds(), flasks: healingCarriedCount })],
          ['npc-banker', holdsSmallCoins || looseCoins > 0],
          ['npc-gunther', true],
          ['npc-astrid', true],
        ];
        const nextStop = hallvardHeard
          ? townStops.find(([id, wanted]) => wanted && !args.shopDone.includes(id) && e.map.getEntityById(id))?.[0]
          : undefined;
        if (!hallvardHeard) {
          // Talking to Hallvard comes first (above).
        } else if (equipCandidate || (looseCoins > 0 && p.inventory?.purse && !args.serviceTried.includes('inventory:consolidate'))) {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor };
        } else if (unspent > 0 && !args.statGiveUp) {
          return { action: { type: 'key' as const, key: 'KeyU' }, curPos, curTurn, curFloor };
        } else if (nextStop) {
          // Walk up and bump to trade.
          const id = nextStop;
          const npc = e.map.getEntityById(id);
          if (cheb(p, npc) === 1) {
            return { action: { type: 'key' as const, key: stepToKey(npc.x - p.x, npc.y - p.y) }, curPos, curTurn, curFloor };
          }
          const step = bfsStepToGoal(p, npc, true);
          if (step) {
            return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
          return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor, shopFinished: id };
        } else {
          // Walk to cellar stairs at (31, 7) or tile with isStairsDown
          let stairs = { x: 31, y: 7 };
          scan: for (let y = 0; y < e.map.height; y++) {
            for (let x = 0; x < e.map.width; x++) {
              const t = e.map.getTile(x, y);
              if (t && (t.isStairsDown || t.type === 'stairs_down')) {
                stairs = { x, y };
                break scan;
              }
            }
          }

          if (p.x === stairs.x && p.y === stairs.y) {
            return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
          }
          if (cheb(p, stairs) === 1) {
            return { action: { type: 'key' as const, key: stepToKey(stairs.x - p.x, stairs.y - p.y) }, curPos, curTurn, curFloor };
          }
          const step = bfsStepToGoal(p, stairs, true);
          if (step) {
            return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }
        return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor };
      }

      // --- 4. A dungeon floor --------------------------------------------------
      if (curFloor > 0) {
        // Hurt: a heal spell first, while the mana lasts; a potion below that (P-36). In a big
        // fight, an early top-up while the Seiðr runs to two Heals (healPlan.ts).
        const healable = healCast();
        const heal =
          healable &&
          shouldHealFn({
            hp: p.hp,
            maxHp: p.maxHp,
            mana: p.mana,
            healCost: healable.cost,
            // A Heal of unknown strength never tops up early.
            healPower: healable.sp.basePower ?? p.maxHp,
            bigFight,
          })
            ? healable
            : undefined;
        // Badly hurt in melee, or ringed by three: an escape spell before any potion or scroll, and
        // before that Heal once a Heal has failed to lift the hero, or the Seiðr can't pay for both
        // (escapePlan.ts).
        const escape = escapeCast();
        const escapeNow =
          escape &&
          shouldEscapeFn({
            hp: p.hp,
            maxHp: p.maxHp,
            adjacentFoes: adjHostiles.length,
            mana: p.mana,
            escapeCost: escape.cost,
            healCost: heal ? heal.cost : null,
            justHealed: heal ? curTurn - (args.lastCast[heal.id] ?? -1e9) <= 2 : false,
          })
            ? escapeAt(escape)
            : null;
        if (escapeNow) return escapeNow;
        if (heal) return castAt(heal, 'heal');
        // Y37: a flask heals 20, a burst can take more than that, so with two foes beside the hero or a
        // telegraphed blow on its tile the drink comes earlier, before the killing blow rather than after.
        const underBurst = adjHostiles.length >= 2 || snapshot.onTelegraph;
        if (shouldDrinkFn({ hp: p.hp, maxHp: p.maxHp, underBurst })) {
          const potKey = findHealingPotionKey();
          if (potKey) return { action: { type: 'key' as const, key: potKey }, curPos, curTurn, curFloor, potion: true };
        }

        // Cornered and badly hurt, with no healing potion: read Phase Door from the pack (C2).
        if (adjHostiles.length > 0 && p.hp <= p.maxHp * 0.3) {
          const scroll = packItems.find(isPhaseDoor);
          if (scroll) return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor, useItem: scroll.id as string, useKind: 'phase' as const };
        }
        // Poisoned and hurt: drink a cure from the pack (C2; the potion row holds healing).
        if (snapshot.poisoned && p.hp < p.maxHp * 0.8) {
          const cure = packItems.find(curesPoison);
          if (cure) return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor, useItem: cure.id as string, useKind: 'antidote' as const };
        }

        const isOverburdened = p.inventory?.getEncumbrance?.(p.carryStrength ?? p.strength) === 'Immobilized';
        if (isOverburdened) {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor, isOverburdened: true };
        }

        // Neighbouring open floor tiles a telegraph won't hit and no hazard or found trap covers,
        // fewest foes beside first. Not a closed door: bumping one opens it and leaves the hero.
        const safeSteps = (): Array<{ dx: number; dy: number; adj: number }> => {
          const safe: Array<{ dx: number; dy: number; adj: number }> = [];
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = p.x + dx;
              const ny = p.y + dy;
              if (!e.map.inBounds(nx, ny) || inDanger(nx, ny) || avoid(nx, ny)) continue;
              const t = e.map.getTile(nx, ny);
              if (!t || !t.passable || t.isClosedDoor || t.type === 'door_closed') continue;
              if (e.map.getEntityAt(nx, ny)) continue;
              safe.push({ dx, dy, adj: hostiles.filter((m: any) => cheb(m, { x: nx, y: ny }) === 1).length });
            }
          }
          return safe.sort((a, b) => a.adj - b.adj || a.dy - b.dy || a.dx - b.dx);
        };

        // Standing where a telegraphed attack will land: step to a tile it won't hit. When no
        // step clears it (a radius-2 blast round the hero), heal if hurt, else start the way out,
        // so the warning turn isn't spent standing still (telegraphExit.ts, rebuilt from source).
        if (snapshot.onTelegraph) {
          const best = safeSteps()[0];
          const telegraphHeal = best ? undefined : healCast();
          const telegraphExitFn = new Function(`return (${args.telegraphExitSrc})`)() as typeof telegraphExit;
          const telegraphChoiceFn = new Function(`return (${args.telegraphChoiceSrc})`)() as typeof telegraphChoice;
          // A tile the way out may cross: open floor or an open door, with no creature on it.
          const walkable = (x: number, y: number): boolean => {
            const t = e.map.inBounds(x, y) ? e.map.getTile(x, y) : null;
            return Boolean(t && t.passable && !t.isClosedDoor && t.type !== 'door_closed' && !e.map.getEntityAt(x, y));
          };
          const out = best ? null : telegraphExitFn(walkable, inDanger, avoid, p, 400);
          const choice = telegraphChoiceFn({
            safeStep: Boolean(best),
            hurt: p.hp < p.maxHp,
            healCastable: Boolean(telegraphHeal),
            exit: Boolean(out),
            adjacentFoe: adjHostiles.length > 0,
          });
          if (choice === 'dodge' && best) {
            return { action: { type: 'key' as const, key: stepToKey(best.dx, best.dy) }, curPos, curTurn, curFloor, telegraph: 'dodge' as const };
          }
          if (choice === 'heal' && telegraphHeal) return { ...castAt(telegraphHeal, 'heal'), telegraph: 'cornered' as const };
          if (choice === 'exit' && out) {
            return { action: { type: 'key' as const, key: stepToKey(out.dx, out.dy) }, curPos, curTurn, curFloor, telegraph: 'dodge' as const };
          }
          // Cornered: no way out. Fight on (counted, so a report can see it).
          if (choice === 'melee') {
            const m = adjHostiles[0];
            return { action: { type: 'key' as const, key: stepToKey(m.x - p.x, m.y - p.y) }, curPos, curTurn, curFloor, telegraph: 'cornered' as const };
          }
          return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor, telegraph: 'cornered' as const };
        }

        // The first step out of a patch of hazard every neighbour shares: the shortest way over
        // passable tiles to the nearest one that nothing avoided covers (a Hellfire Surge, or a
        // Phase Door into fire, can leave no safe tile beside the hero).
        const escapeStep = (): { dx: number; dy: number } | null => {
          const width = e.map.width;
          const startKey = p.y * width + p.x;
          const cameFrom = new Map<number, number>([[startKey, -1]]);
          const queue: number[] = [startKey];
          for (let head = 0; head < queue.length && head < 400; head++) {
            const cur = queue[head];
            const cx = cur % width;
            const cy = Math.floor(cur / width);
            if (cur !== startKey && !avoid(cx, cy) && !inDanger(cx, cy) && !e.map.getEntityAt(cx, cy)) {
              let k = cur;
              while (cameFrom.get(k) !== startKey) k = cameFrom.get(k)!;
              return { dx: (k % width) - p.x, dy: Math.floor(k / width) - p.y };
            }
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const nx = cx + dx;
                const ny = cy + dy;
                const nKey = ny * width + nx;
                if ((!dx && !dy) || !e.map.inBounds(nx, ny) || cameFrom.has(nKey)) continue;
                const t = e.map.getTile(nx, ny);
                if (!t || !t.passable || t.isClosedDoor || t.type === 'door_closed') continue;
                if (cur === startKey && e.map.getEntityAt(nx, ny)) continue;
                cameFrom.set(nKey, cur);
                queue.push(nKey);
              }
            }
          }
          return null;
        };

        // Standing in fire, acid or a poison cloud: step off it before anything else (C1), over
        // the hazard if every neighbour burns too.
        if (snapshot.onHazard) {
          const off = safeSteps()[0] ?? escapeStep();
          if (off) {
            return { action: { type: 'key' as const, key: stepToKey(off.dx, off.dy) }, curPos, curTurn, curFloor, hazardStep: true };
          }
        }

        // Channelling a spell (Hliðskjálf takes two turns): wait, since any other action breaks it.
        if (p.statusManager?.hasStatus?.('spell_channel')) {
          return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor };
        }

        // Two or more foes closing in on open ground: back into a corridor or doorway, so they
        // come one at a time (C2). A nook is a tile with two open neighbours at most.
        const closing = hostiles.filter((m: any) => m.aiState !== 'sleeping' && e.fov.isVisible(m.x, m.y) && cheb(m, p) <= 3);
        if (closing.length >= 2 && adjHostiles.length <= 1 && openNeighbours(p.x, p.y) >= 4) {
          const nook = safeSteps().find((s) => openNeighbours(p.x + s.dx, p.y + s.dy) <= 2 && s.adj <= adjHostiles.length);
          if (nook) return { action: { type: 'key' as const, key: stepToKey(nook.dx, nook.dy) }, curPos, curTurn, curFloor, tactic: 'corridor' as const };
        }

        // A fight: open it with a summon, terrain or control, catch two beside the hero with a
        // blast or cone, strike back in melee, and from range cast the best damage spell (P-36).
        const opening = openingCast();
        if (opening) return opening;
        if (adjHostiles.length >= 2) {
          const blast = damageCast(true);
          if (blast) return blast;
        }

        if (adjHostiles.length > 0) {
          const m = adjHostiles[0];
          return { action: { type: 'key' as const, key: stepToKey(m.x - p.x, m.y - p.y) }, curPos, curTurn, curFloor };
        }

        const ranged = damageCast(false);
        if (ranged) return ranged;

        const visibleHostiles = hostiles.filter((m: any) => e.fov.isVisible(m.x, m.y));

        // Hurt, with a caster working on the hero from range: step out of its sight (C2; the
        // Kobold Shaman is the second killer on floors 6-9).
        const casters = visibleHostiles.filter(
          (m: any) => m.aiState !== 'sleeping' && cheb(m, p) >= 2 && (m.aiType === 'caster' || (m.spells?.length ?? 0) > 0)
        );
        // A caster that never comes in leaves the hero hiding and peeking forever: after 40
        // hiding steps on one floor, the hero fights instead.
        if (casters.length > 0 && p.hp < p.maxHp * 0.7 && args.losBreaksHere < 40) {
          const cover = safeSteps().find((s) => casters.every((c: any) => !lineOfSight(c, { x: p.x + s.dx, y: p.y + s.dy })));
          if (cover) return { action: { type: 'key' as const, key: stepToKey(cover.dx, cover.dy) }, curPos, curTurn, curFloor, tactic: 'los' as const };
        }

        // Level points, and coins spilled into the pack, once nothing is in sight.
        if (visibleHostiles.length === 0 && unspent > 0 && !args.statGiveUp) {
          return { action: { type: 'key' as const, key: 'KeyU' }, curPos, curTurn, curFloor };
        }
        if (visibleHostiles.length === 0 && looseCoins > 0 && p.inventory?.purse && !args.serviceTried.includes('inventory:consolidate')) {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor };
        }
        // Rest when hurt as far as the caster rule above takes cover (else the hero hides and
        // returns into sight forever), or low on mana: a rest refills both (P-36).
        const lowMana = (p.maxMana ?? 0) > 0 && (p.mana ?? 0) < p.maxMana * 0.4;
        if ((p.hp < p.maxHp * 0.7 || lowMana) && visibleHostiles.length === 0 && !snapshot.onHazard) {
          if (args.lastRestAttemptTurn !== curTurn) {
            return { action: { type: 'key' as const, key: 'KeyR' }, curPos, curTurn, curFloor, restAttempted: true };
          }
        }

        const reveal = revealCast();
        if (reveal) return castAt(reveal, 'reveal');

        // A trap found underfoot or beside the hero: try to disarm it, once, with nothing in sight.
        if (visibleHostiles.length === 0) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const trapKey = `${curFloor}:${p.x + dx},${p.y + dy}`;
              if (revealedTrapAt(p.x + dx, p.y + dy) && !args.trapsTried.includes(trapKey)) {
                return { action: { type: 'key' as const, key: 'Shift+KeyD' }, curPos, curTurn, curFloor, trapTried: trapKey };
              }
            }
          }
        }

        // Put on a better piece found on the way, once nothing is in sight.
        if (visibleHostiles.length === 0 && (equipCandidate || shedCandidate)) {
          return { action: { type: 'key' as const, key: 'KeyI' }, curPos, curTurn, curFloor };
        }

        // The trip back to town: up every floor's stairs, then straight back down.
        if (args.trip === 'up') {
          const up = findStairs('up');
          if (up) {
            if (p.x === up.x && p.y === up.y) return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
            const step = bfsStepToGoal(p, up, true);
            if (step) return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }
        if (args.trip === 'down' && curFloor <= args.tripFloor) {
          const down = findStairs('down');
          if (down) {
            if (p.x === down.x && p.y === down.y) return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
            const step = bfsStepToGoal(p, down, true);
            if (step) return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }

        const itemsHere = e.map.getItemsAt(p.x, p.y);
        if (itemsHere.length > 0) {
          const tileKey = `${curFloor}:${curPos}`;
          const droppedHere = Boolean(args.droppedTiles && args.droppedTiles[tileKey]);
          const topItem = itemsHere[itemsHere.length - 1];
          const isContainer = Boolean(
            topItem && (
              topItem.category === 'container' ||
              topItem.containerType !== undefined ||
              typeof topItem.getItems === 'function'
            )
          );

          const currentWeight = p.inventory?.totalWeight?.() ?? 0;
          const itemWeight = topItem ? (typeof topItem.totalWeight === 'function' ? topItem.totalWeight() : (topItem.weight ?? 0)) : 0;
          const maxCarryWeight = Math.max(1, p.carryStrength ?? p.strength ?? 10) * 2500;

          const isHealthPotion = Boolean(
            topItem && (
              topItem.potionType === 'health' ||
              topItem.effects?.some((f: any) => f.type === 'restore_hp') ||
              topItem.name?.toLowerCase().includes('health potion')
            )
          );
          const isPotion = Boolean(
            topItem && (
              topItem.category === 'consumable' ||
              topItem.potionType !== undefined ||
              topItem.name?.toLowerCase().includes('potion')
            )
          );
          const isScroll = Boolean(
            topItem && (
              topItem.category === 'scroll' ||
              topItem.name?.toLowerCase().includes('scroll')
            )
          );
          const isCoin = Boolean(topItem && topItem.category === 'currency');
          const isGemOrJewel = Boolean(
            topItem && (
              topItem.category === 'gem' ||
              topItem.category === 'ring' ||
              topItem.category === 'amulet'
            )
          );
          const isWandOrBook = Boolean(
            topItem && (
              topItem.category === 'wand' ||
              topItem.category === 'book'
            )
          );
          const isLight = itemWeight <= 1000;

          const isPreferred = isPotion || isScroll || isCoin || isGemOrJewel || isWandOrBook || isLight;

          const wouldOverburden = isHealthPotion || isCoin
            ? (currentWeight + itemWeight > maxCarryWeight)
            : (currentWeight + itemWeight > maxCarryWeight * 0.85);

          const isUpgrade = isGear(topItem) && gainOf(topItem) > 0 && fitsLoad(itemWeight, gainOf(topItem));
          // A chest (a secret cache holds one): G takes what's inside, one item a press.
          const isFullChest = isContainer && typeof topItem.getItems === 'function' && topItem.getItems().length > 0;
          // A learning stone's shard under other loot: G takes the top item until the shard's turn comes.
          const shardHere = itemsHere.some((it: any) => it?.definitionId === e.manifest?.magic?.learningStones?.shardItemId);
          // On a tile where the bot shed weight, the shard is wanted only when it is the top item G takes.
          const topIsShard = topItem?.definitionId === e.manifest?.magic?.learningStones?.shardItemId;
          const canPick = (shardHere && (!droppedHere || topIsShard)) || (!droppedHere && (isFullChest || (!isContainer && ((isPreferred && !wouldOverburden) || isUpgrade))));

          if (canPick) {
            if (args.lastPickupPos !== curPos || args.lastPickupTurn !== curTurn) {
              return { action: { type: 'key' as const, key: 'KeyG' }, curPos, curTurn, curFloor, pickupAttempted: true, chest: isFullChest };
            }
          }
        }

        // A learning stone on this floor (P-36): with its shard, walk to the stone (the card opens
        // there); without, fetch the shard from the ground, or go for its carrier once seen.
        const stones = e.manifest?.magic?.learningStones;
        const stoneDef = stones?.stones?.find((st: any) => st.floor === curFloor);
        const stoneRecord = (p.learningStones?.stones ?? []).find((st: any) => st.floor === curFloor);
        // Not past the floor's time limit: a stone out of reach mustn't keep the hero on the floor.
        if (stones && stoneDef && !stoneRecord?.spent && curTurn - args.floorEnteredTurn < 1000) {
          const isShard = (it: any) => it?.definitionId === stones.shardItemId;
          const stepTo = (goal: { x: number; y: number }) => {
            const step = bfsStepToGoal(p, goal, true);
            return step ? { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor } : null;
          };
          const explored: Array<{ x: number; y: number }> = [];
          for (let y = 0; y < e.map.height; y++) {
            for (let x = 0; x < e.map.width; x++) if (e.fov.isExplored(x, y)) explored.push({ x, y });
          }
          if (p.inventory.getAllCarriedItems().some(isShard)) {
            const tileId = stoneDef.tileId ?? stones.tileId;
            const stone = explored.find((at) => e.map.getTile(at.x, at.y)?.type === tileId);
            if (stone && (stone.x !== p.x || stone.y !== p.y)) {
              const go = stepTo(stone);
              if (go) return go;
            }
          } else {
            const shard = explored.find((at) => (e.map.getItemsAt(at.x, at.y) ?? []).some(isShard));
            if (shard && (shard.x !== p.x || shard.y !== p.y)) {
              const go = stepTo(shard);
              if (go) return go;
            }
            // Once seen, the carrier stays the goal: its route can lead out of sight of it, and
            // forgetting it there sends the hero back to explore, into sight again, and so on.
            const holds = (m: any) => (m.getItems?.() ?? []).some(isShard);
            const seen = (window as any).__soakCarrierSeen;
            const remembered =
              seen?.floor === curFloor ? hostiles.find((m: any) => m.id === seen.id && holds(m)) : undefined;
            const carrier = remembered ?? hostiles.find((m: any) => e.fov.isVisible(m.x, m.y) && holds(m));
            if (carrier) (window as any).__soakCarrierSeen = { floor: curFloor, id: carrier.id };
            if (!shard && carrier) {
              const go = stepTo(carrier);
              if (go) return go;
            }
          }
        }

        // A Skaldic Runestone seen on this floor (P-37): walk onto it without the shard (with it,
        // the stone's learning card opens instead), and its choice opens there.
        const shardHeld = p.inventory.getAllCarriedItems().some((it: any) => it?.definitionId === stones?.shardItemId);
        if (!shardHeld && curTurn - args.floorEnteredTurn < 1000) {
          for (let y = 0; y < e.map.height; y++) {
            for (let x = 0; x < e.map.width; x++) {
              const id: string | undefined = e.map.getTile(x, y)?.interactionHandlerId;
              if (!id?.startsWith('skaldic_runestone_') || !e.fov.isExplored(x, y)) continue;
              if (args.runestonesAnswered.includes(id) || e.getWorldFlag(`${id}_resolved`)) continue;
              if (x === p.x && y === p.y) continue;
              const step = bfsStepToGoal(p, { x, y }, true);
              if (step) return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
            }
          }
        }

        // A dungeon NPC with a choice, once seen (npcMeet.ts; Act II's hubs, Ivalda on floor 13):
        // walk to it and bump it, once a run. Every other NPC stays pathed around.
        if (curTurn - args.floorEnteredTurn < 1000) {
          const npcToMeetFn = new Function(`return (${args.npcToMeetSrc})`)() as typeof npcToMeet;
          const npcs = e.map
            .getAllEntities()
            .filter((m: any) => m.type === 'npc')
            .map((m: any) => ({ id: String(m.id), x: m.x as number, y: m.y as number, choiceId: m.choiceId as string | undefined }));
          const meet = npcToMeetFn(curFloor, npcs, (x, y) => Boolean(e.fov.isExplored(x, y)), args.npcsMet);
          const step = meet ? bfsStepToGoal(p, meet, true) : null;
          if (meet && step) {
            const isNpcBumpFn = new Function(`return (${args.isNpcBumpSrc})`)() as typeof isNpcBump;
            const bump = isNpcBumpFn(step, meet);
            return {
              action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) },
              curPos,
              curTurn,
              curFloor,
              ...(bump ? { npcBump: { id: meet.id } } : {}),
            };
          }
        }

        // A spell altar seen on this floor (P-36): walk onto it, and its rite card opens there.
        const altarIds = new Set((e.manifest?.magic?.altars ?? []).map((a: any) => a.id));
        if (altarIds.size > 0 && curTurn - args.floorEnteredTurn < 1000) {
          for (let y = 0; y < e.map.height; y++) {
            for (let x = 0; x < e.map.width; x++) {
              const altarId = e.map.getTile(x, y)?.interactionHandlerId;
              const key = `${curFloor}:${x}:${y}`;
              if (!altarIds.has(altarId) || !e.fov.isExplored(x, y) || args.altarsTried.includes(key)) continue;
              if (x === p.x && y === p.y) continue;
              const step = bfsStepToGoal(p, { x, y }, true);
              if (!step) continue;
              const onto = step.x === x && step.y === y;
              return {
                action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) },
                curPos,
                curTurn,
                curFloor,
                ...(onto ? { altarStep: { key, altarId } } : {}),
              };
            }
          }
        }

        const seenStairsDown = findStairs('down');

        const turnsOnFloor = curTurn - args.floorEnteredTurn;
        // A Runestone not yet answered keeps the bot exploring longer: a stone read through its
        // kill rite never brings the hero near it.
        let runestoneUnanswered = false;
        for (let y = 0; y < e.map.height && !runestoneUnanswered; y++) {
          for (let x = 0; x < e.map.width; x++) {
            const id: string | undefined = e.map.getTile(x, y)?.interactionHandlerId;
            if (id?.startsWith('skaldic_runestone_') && !args.runestonesAnswered.includes(id) && !e.getWorldFlag(`${id}_resolved`)) {
              runestoneUnanswered = true;
              break;
            }
          }
        }
        const timeout = turnsOnFloor >= (runestoneUnanswered ? 1000 : 400);
        const frontierStep = bfsStepToFrontier(p);

        if ((!frontierStep || timeout) && seenStairsDown) {
          // Done with this floor: at the shopping floor, with money to spend, go home first.
          // Or when the flasks run low (flaskPlan.ts).
          if (shouldTripFn({ floor: curFloor, trip: args.trip, tripsMade: args.trips, flasks: healingCarriedCount, funds: funds(), shopFloor: args.shopFloor })) {
            return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor, tripUp: true };
          }
          if (p.x === seenStairsDown.x && p.y === seenStairsDown.y) {
            return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
          }
          const step = bfsStepToGoal(p, seenStairsDown, true);
          if (step) {
            return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }

        if (frontierStep) {
          return { action: { type: 'key' as const, key: stepToKey(frontierStep.x - p.x, frontierStep.y - p.y) }, curPos, curTurn, curFloor };
        }

        if (seenStairsDown) {
          if (p.x === seenStairsDown.x && p.y === seenStairsDown.y) {
            return { action: { type: 'key' as const, key: 'Enter' }, curPos, curTurn, curFloor };
          }
          const step = bfsStepToGoal(p, seenStairsDown, true);
          if (step) {
            return { action: { type: 'key' as const, key: stepToKey(step.x - p.x, step.y - p.y) }, curPos, curTurn, curFloor };
          }
        }

        // Walled in by found traps: cross one (the disarm rule above tries it first, once).
        const past = seenStairsDown ? bfsStepToGoal(p, seenStairsDown, true, true) : bfsStepToFrontier(p, true);
        if (past) {
          return { action: { type: 'key' as const, key: stepToKey(past.x - p.x, past.y - p.y) }, curPos, curTurn, curFloor, trapCrossing: true };
        }

        return { action: { type: 'key' as const, key: 'KeyS' }, curPos, curTurn, curFloor };
      }

      return { action: { type: 'key' as const, key: 'Space' }, curPos, curTurn, curFloor };
      })();
      const inCharMenu = stack.includes('character-menu') || Boolean(h?.characterMenuModal?.isOpen);
      const heldPerks: Record<string, number> = {};
      for (const perk of p.heldPerks ?? []) heldPerks[perk.source] = (heldPerks[perk.source] ?? 0) + 1;
      const purseCap = Math.round(wornPurseCap / 10); // COIN_BULK_CM3 (economy/types.ts): bulk per coin
      return { ...decision, snapshot, looseCoins, inCharMenu, heldPerks, purseCap };
    },
    {
      inDialog,
      floorEnteredTurn: state.floorEnteredTurn,
      losBreaksHere: state.losBreaksHere,
      lastRestAttemptTurn: state.lastRestAttemptTurn,
      lastPickupPos: state.lastPickupPos,
      lastPickupTurn: state.lastPickupTurn,
      droppedTiles: state.droppedTiles,
      shedSkip: state.shedSkip,
      shedTarget,
      equipTried: state.equipTried,
      trapsTried: state.trapsTried,
      useWant: state.useWant,
      useKind: state.useKind,
      shopDone: state.shopDone,
      shopDecisions: state.shopDecisions,
      trip: state.trip,
      tripFloor: state.tripFloor,
      trips: state.trips,
      shopFloor: Number(process.env.SOAK_SHOP_FLOOR ?? 4),
      serviceTried: state.serviceTried,
      statPresses: state.statPresses,
      rotation: BUILDS[buildFor(Number(process.env.SOAK_SEED ?? 42))].rotation,
      runestonePolicy: runestonePolicyFor(Number(process.env.SOAK_SEED ?? 42)),
      runestonesAnswered: Object.keys(state.telemetry.runestones),
      statGiveUp: state.statFailures >= 6,
      charMenuDecisions: state.charMenuDecisions,
      castPlan: state.castPlan,
      lastCast: state.lastCast,
      altarsTried: state.altarsTried,
      lineOfFireSrc: LINE_OF_FIRE_SRC,
      shouldHealSrc: SHOULD_HEAL_SRC,
      healReserveSrc: HEAL_RESERVE_SRC,
      shouldDrinkSrc: SHOULD_DRINK_SRC,
      shouldTripSrc: SHOULD_TRIP_SRC,
      olafStopSrc: OLAF_STOP_SRC,
      shouldEscapeSrc: SHOULD_ESCAPE_SRC,
      escapeLandingSrc: ESCAPE_LANDING_SRC,
      telegraphExitSrc: TELEGRAPH_EXIT_SRC,
      telegraphChoiceSrc: TELEGRAPH_CHOICE_SRC,
      quickWant: state.quickWant,
      quickLast: state.quickLast,
      quickBarMoveSrc: QUICK_BAR_MOVE_SRC,
      controlTargetSrc: CONTROL_TARGET_SRC,
      shouldRevealSrc: SHOULD_REVEAL_SRC,
      npcsMet: Object.keys(state.npcsMet),
      npcChoice: state.npcChoice,
      npcToMeetSrc: NPC_TO_MEET_SRC,
      isNpcBumpSrc: IS_NPC_BUMP_SRC,
      npcChoiceKeySrc: NPC_CHOICE_KEY_SRC,
    }
  );

  // Update bot state tracking in Node
  const { action, curPos, curTurn, curFloor, restAttempted, pickupAttempted } = evalResult;

  const tel = state.telemetry;
  if (evalResult.snapshot) tel.last = evalResult.snapshot;
  tel.maxLooseCoins = Math.max(tel.maxLooseCoins, evalResult.looseCoins ?? 0);
  tel.maxPurseCap = Math.max(tel.maxPurseCap, evalResult.purseCap ?? 0);
  if (evalResult.heldPerks) tel.heldPerks = evalResult.heldPerks;

  // A service press counts when the panel changed after it; one that changed nothing is
  // not pressed again this stay.
  if (evalResult.serviceFp !== undefined && state.lastService) {
    if (evalResult.serviceFp === state.lastService.fp) {
      if (!state.serviceTried.includes(state.lastService.key)) state.serviceTried.push(state.lastService.key);
    } else {
      tel.services[state.lastService.key] = (tel.services[state.lastService.key] ?? 0) + 1;
    }
  }
  if (state.lastService?.key === 'inventory:consolidate') {
    tel.services['inventory:consolidate'] = (tel.services['inventory:consolidate'] ?? 0) + 1;
  }
  state.lastService = null;
  if (evalResult.service) {
    if (evalResult.service.once && !state.serviceTried.includes(evalResult.service.key)) state.serviceTried.push(evalResult.service.key);
    state.lastService = { key: evalResult.service.key, fp: evalResult.serviceFp ?? '' };
  }
  if (evalResult.serviceDone && !state.shopDone.includes(evalResult.serviceDone)) state.shopDone.push(evalResult.serviceDone);

  state.charMenuDecisions = evalResult.inCharMenu ? state.charMenuDecisions + 1 : 0;
  // Attribute keys: give up for the run after 6 presses that spent nothing (a capped build).
  const unspentNow = evalResult.snapshot?.unspent;
  if (state.lastUnspent >= 0 && unspentNow !== undefined) {
    if (unspentNow < state.lastUnspent) {
      tel.statPointsSpent += state.lastUnspent - unspentNow;
      state.statFailures = 0;
    } else {
      state.statFailures++;
    }
    state.lastUnspent = -1;
  }
  if (evalResult.statPress) {
    state.lastUnspent = unspentNow ?? 0;
    state.statPresses++;
  }
  if (evalResult.cast) {
    state.castPlan = evalResult.cast;
    state.lastCast[evalResult.cast.spellId] = curTurn;
    tel.castsChosen[evalResult.cast.kind] = (tel.castsChosen[evalResult.cast.kind] ?? 0) + 1;
  } else if (!evalResult.targeting) {
    state.castPlan = null;
  }
  if (evalResult.stoneFace) tel.stoneFacesRead++;
  if (evalResult.runestone) tel.runestones[evalResult.runestone.id] = evalResult.runestone.option;
  // An NPC counts as met on the bump, so it is never bumped again; its answer comes on a later
  // decision, while its choice is open.
  recordNpcDecision(state, curFloor, evalResult);
  if (evalResult.spellOffer) tel.spellOffers[evalResult.spellOffer] = (tel.spellOffers[evalResult.spellOffer] ?? 0) + 1;
  if (evalResult.forgeOffer) tel.forgeOffers[evalResult.forgeOffer] = (tel.forgeOffers[evalResult.forgeOffer] ?? 0) + 1;
  // An altar answered on its card, or stood on with no card: it waits (altarWaitReason).
  const altarDone = (key: string, outcome: string, altarId: string) => {
    if (state.altarsTried.includes(key)) return;
    state.altarsTried.push(key);
    tel.altars[`${altarId}:${outcome}`] = (tel.altars[`${altarId}:${outcome}`] ?? 0) + 1;
  };
  if (evalResult.altar) {
    if (evalResult.altar.outcome) altarDone(evalResult.altar.key, evalResult.altar.outcome, evalResult.altar.altarId);
    state.altarPending = null;
  } else if (state.altarPending) {
    const [, x, y] = state.altarPending.key.split(':');
    if (curPos === `${x},${y}`) altarDone(state.altarPending.key, 'waits', state.altarPending.altarId);
    state.altarPending = null;
  }
  if (evalResult.altarStep) state.altarPending = evalResult.altarStep;
  if (evalResult.perk) tel.perksTaken++;
  if (evalResult.chest) tel.chestsLooted++;
  if (evalResult.potion) tel.potionsDrunk++;
  if (evalResult.snapshot?.onTelegraph) tel.telegraphTurns++;
  if (evalResult.telegraph === 'dodge') tel.dodges++;
  if (evalResult.telegraph === 'cornered') tel.cornered++;
  if (evalResult.hazardStep) tel.hazardSteps++;
  if (evalResult.trapCrossing) tel.trapCrossings++;
  if (evalResult.tactic === 'corridor') tel.corridorRetreats++;
  if (evalResult.tactic === 'los') {
    tel.losBreaks++;
    state.losBreaksHere++;
  }
  // A pack item to use: remembered from the decision that opens the inventory until the use
  // is over, or the menu closed without it.
  if (evalResult.useItem) {
    state.useWant = evalResult.useItem;
    state.useKind = evalResult.useKind ?? null;
  } else if (state.useWant && (evalResult.useDone || !evalResult.inCharMenu)) {
    if (evalResult.used === 'antidote') tel.antidotes++;
    if (evalResult.used === 'phase') tel.phaseDoors++;
    state.useWant = null;
    state.useKind = null;
  }
  // A spell for the quick bar: remembered from the Z press until the menu is left.
  if (evalResult.quickMove) {
    state.quickWant = { ...evalResult.quickMove, pressed: false };
    state.quickLast = `${evalResult.quickMove.spellId}:${evalResult.quickMove.slot}:${curTurn}`;
  } else if (state.quickWant) {
    if (evalResult.quickPressed) {
      state.quickWant.pressed = true;
      tel.quickBarMoves++;
    } else if (evalResult.quickDone || !evalResult.inCharMenu) {
      state.quickWant = null;
    }
  }
  if (evalResult.trapTried) {
    tel.disarmAttempts++;
    state.trapsTried.push(evalResult.trapTried);
  }

  if (curFloor !== state.lastFloorSeen) {
    state.lastFloorSeen = curFloor;
    state.floorEnteredTurn = curTurn;
    state.losBreaksHere = 0;
    state.serviceTried = state.serviceTried.filter((k) => k !== 'inventory:consolidate');
    if (curFloor === 0) {
      // A new stay in town: every merchant and service again.
      state.shopDone = [];
      state.shopDecisions = 0;
      state.serviceTried = [];
      if (state.trip === 'up') {
        state.trip = 'down';
        console.log(`[soak:player] Back in town to shop, turn ${curTurn}`);
      }
    }
    // Back below the floor the trip left from: the trip is over, and a later one may start.
    if (state.trip === 'down' && curFloor > state.tripFloor) state.trip = 'none';
  }
  if (evalResult.tripUp && state.trip === 'none') {
    state.trip = 'up';
    state.tripFloor = curFloor;
    state.trips++;
    console.log(`[soak:player] Heading back to town to shop from floor ${curFloor}, turn ${curTurn}`);
  }
  if (evalResult.equipTried) {
    state.equipTried.push(evalResult.equipTried);
    state.equips++;
  }
  if (evalResult.shedTried) state.equipTried.push(evalResult.shedTried);
  if (evalResult.shedSent) state.shedPending = { ...evalResult.shedSent, confirms: 0 };
  if (evalResult.inShop) state.shopDecisions++;
  if (evalResult.shopFinished && !state.shopDone.includes(evalResult.shopFinished)) state.shopDone.push(evalResult.shopFinished);
  if (evalResult.bought) state.purchases++;
  if (evalResult.sold) state.sales++;

  if (restAttempted) {
    state.lastRestAttemptTurn = curTurn;
  }
  if (pickupAttempted) {
    state.lastPickupPos = curPos;
    state.lastPickupTurn = curTurn;
  }

  if (evalResult.itemDropped) {
    const tileKey = `${evalResult.droppedFloor ?? curFloor}:${evalResult.droppedPos ?? curPos}`;
    state.droppedTiles[tileKey] = true;
    state.droppedItemsCount++;
    console.log(`[soak:player] Dropped item #${state.droppedItemsCount} at ${tileKey}`);
    saveOverburdenStats(
      process.env.SOAK_SEED,
      state.overburdenedEpisodes,
      state.droppedItemsCount,
      Object.keys(state.droppedTiles)
    );
  }

  if (evalResult.isOverburdened) {
    if (!state.wasOverburdened) {
      state.wasOverburdened = true;
      state.overburdenedEpisodes++;
      console.log(
        `[soak:player] Overburdened episode #${state.overburdenedEpisodes} at ${curPos}, floor ${curFloor}, turn ${curTurn}`
      );
      saveOverburdenStats(
        process.env.SOAK_SEED,
        state.overburdenedEpisodes,
        state.droppedItemsCount,
        Object.keys(state.droppedTiles)
      );
    }
    state.stuckDecisions = 0;
    state.unstickStepsRemaining = 0;
  } else {
    state.wasOverburdened = false;
    state.shedSkip = [];
  }

  // --- 5. Stuck handling ----------------------------------------------------
  const sameState = curPos === state.lastPos && curTurn === state.lastTurn && curFloor === state.lastFloor;
  state.lastPos = curPos;
  state.lastTurn = curTurn;
  state.lastFloor = curFloor;

  // Trading and the inventory take no turns: only a stall on the map counts as stuck.
  if (sameState && !evalResult.isOverburdened && !inDialog) {
    state.stuckDecisions++;
    if (state.stuckDecisions >= 15) {
      state.stuckEpisodes++;
      state.unstickStepsRemaining = 5;
      state.stuckDecisions = 0;
      console.log(
        `[soak:player] Stuck episode #${state.stuckEpisodes} at ${curPos}, floor ${curFloor}, turn ${curTurn} (15 unchanged decisions). Taking 5 seeded random steps.`
      );
    }
  } else {
    state.stuckDecisions = 0;
  }

  (page as any).__playerStuckEpisodes = state.stuckEpisodes;
  (page as any).__playerOverburdenedCount = state.overburdenedEpisodes;
  (page as any).__playerItemsDropped = state.droppedItemsCount;
  (page as any).__playerGear = { equips: state.equips, purchases: state.purchases, sales: state.sales, townTrip: state.trip, townTrips: state.trips };
  (page as any).__playerTelemetry = tel;
  (page as any).__playerNpcsMet = state.npcsMet;

  return action;
}
