import type { ActionHook, ChoiceDefinition, EngineContext, ScriptedVaultNpc, TileDefinition, VaultBlueprint } from '../../engine';
import { SearchAction, getCounter, getFlag, incrementCounter, setFlag } from '../../engine';
import { PROLOGUE_VILLAGERS, chebyshev, bearing, prologueVillagerTaken, type RaidVillagerId } from './prologue';
import { COTW_DEEPEST_FLOOR_COUNTER } from './spellTablets';

/**
 * The trail of the taken (floor 1, owner, 23 Dec 2026): the first thing under the cellar answers
 * the raid. Drag marks lead from the stairs to a blank wall, past what the villagers the coven
 * took let fall, and someone knocks behind it. Search finds the door, and Gudrun, whom the
 * thralls left to freeze when she could not keep up. She is Young Leif's mother, and tells the
 * hero of the altar he was taken to (floor 22, hostageRitual.ts); she gives one of two small
 * gifts and climbs home to Bjarnarhaven (homecoming.ts).
 *
 * No fight and no timer, and skipping it costs nothing: once the hero is `DUG_OUT_FLOOR` deep,
 * the town watch has dug her out. The marks are laid on the hero's first turn on the floor, once
 * its map stands. A floor saved before she was put there has no Gudrun, and gets no marks.
 */

export const TRAIL_FLOOR = 1;
export const TRAIL_VAULT_ID = 'floor1_walled_cell';
export const GUDRUN_ID = 'npc-gudrun';
export const GUDRUN_NAME = 'Gudrun of the Far Farm';
/** The hero found her: what she tells them, and what Leif says of it at the altar. */
export const GUDRUN_FOUND_FLAG = 'gudrun_found';
/** The hero has heard her: finding her is the goal (objectives.ts) until they do, or floor 4. */
export const KNOCKING_HEARD_FLAG = 'taken_trail_knocking_heard';
/** By this floor the watch has found her, if the hero has not. */
const DUG_OUT_FLOOR = 5;

const TRAIL_LAID_FLAG = 'taken_trail_laid';
const AT_THE_WALL_FLAG = 'taken_trail_at_the_wall';
const KNOCK_COUNTER = 'taken_trail_knock_turns';
/** How near the wall the knocking is heard, and every how many turns there. */
const KNOCK_RADIUS = 8;
const KNOCK_EVERY = 8;
/** The hero can find the door from here: `SearchAction`'s reach. */
const SEARCH_REACH = 2;
/** Shows the Search hint (hints.ts). */
export const KNOCKING_EVENT = 'cotw:knocking_heard';

/** An alcove, a blank wall with a door hidden in it, and the cell behind. */
export const TRAIL_VAULT: VaultBlueprint = {
  id: TRAIL_VAULT_ID,
  name: 'The Walled Cell',
  description: 'A hollow in the rime where the coven shut away one who could not keep up.',
  minFloor: TRAIL_FLOOR,
  maxFloor: TRAIL_FLOOR,
  scriptedOnly: true,
  legend: { S: 'secret_door' },
  layout: [
    '#######',
    '##.N.##',
    '##...##',
    '###S###',
    '##...##',
    '#.....#',
    '##...##',
    '###@###',
  ],
};
/** From Gudrun's spot in the layout to the hidden door, and on to where the marks stop before it. */
const DOOR_BELOW = 2;
const MARKS_END_BELOW = 3;

const GUDRUN_CHOICE_ID = 'gudrun_cell';

export const GUDRUN: ScriptedVaultNpc = {
  id: GUDRUN_ID,
  name: GUDRUN_NAME,
  role: 'villager',
  greeting: 'A voice from Bjarnarhaven? Oh, thank the gods.',
  dialogText: 'They took my boy down with the rest. Leif. He is ten.',
  choiceId: GUDRUN_CHOICE_ID,
};

const parting = (gift: string) =>
  `${gift} Gudrun wraps her shawl tight and sets off along the marks, back toward the stairs. “I will be at the cellar door,” she says. “Until he comes up it.”`;

export const GUDRUN_CHOICE: ChoiceDefinition = {
  id: GUDRUN_CHOICE_ID,
  title: GUDRUN_NAME,
  description:
    'A farm woman leans against the rock, her shawl frozen stiff, her knuckles split from knocking.\n\n“Gudrun, from the far farm. They came to us before your bells ever rang, and put us all on one rope. I could not keep the pace, so they shut me in here and left the cold to finish it.\n\nMy boy is still on that rope. Leif. He is ten. They are taking him down, always down, to an altar of black glass far below, where the fires are. I heard the troll-wives say it. I cannot walk that road. You can.\n\nI can climb home by the marks we left. I have two things here, and I will only need one. Take the other.”',
  options: [
    {
      id: 'broth',
      label: 'Take the broth',
      description: 'A flask of hearth broth, kept from freezing under her apron. It heals.',
      consequences: [
        { type: 'setFlag', flag: GUDRUN_FOUND_FLAG, value: true },
        { type: 'grantItem', itemId: 'hearth_broth_flask', toInventory: true },
        { type: 'logMessage', message: parting('The flask is still warm.') },
      ],
    },
    {
      id: 'draught',
      label: 'Take the troll-wife’s draught',
      description: 'A draught one of the coven let fall. It restores Seiðr.',
      consequences: [
        { type: 'setFlag', flag: GUDRUN_FOUND_FLAG, value: true },
        { type: 'grantItem', itemId: 'mana_potion', toInventory: true },
        { type: 'logMessage', message: parting('The draught hums faintly in your hand.') },
      ],
    },
  ],
  cancelable: true,
  cancelLabel: 'Not yet',
};

const ground = (type: string, name: string, glyph: string, description: string): TileDefinition => ({
  type,
  name,
  passable: true,
  walkable: true,
  transparent: true,
  glyph,
  description,
});

const MARKS = 'Two lines scored in the rime, side by side: the heels of someone dragged.';
/** The marks by the way they run: along a row, a column, or round a corner between two edges. */
const DRAG_MARKS = {
  ew: ground('drag_marks_ew', 'Drag Marks', '=', MARKS),
  ns: ground('drag_marks_ns', 'Drag Marks', '=', MARKS),
  ne: ground('drag_marks_ne', 'Drag Marks', '=', MARKS),
  nw: ground('drag_marks_nw', 'Drag Marks', '=', MARKS),
  se: ground('drag_marks_se', 'Drag Marks', '=', MARKS),
  sw: ground('drag_marks_sw', 'Drag Marks', '=', MARKS),
};

interface Token {
  tile: TileDefinition;
  /** Logged the first time the hero steps on it. */
  found: string;
}

/** What each villager the raid took let fall on the way. */
const TOKENS: Record<RaidVillagerId, Token> = {
  'prologue-eir': {
    tile: ground('trail_candle', 'Temple Candle', '!', 'A white temple candle, snapped in two and trodden into the rime.'),
    found: 'A temple candle lies in the marks, snapped in two. Eir was carrying one like it.',
  },
  'prologue-sigrun': {
    tile: ground('trail_ribbon', 'Red Ribbon', '!', 'A red ribbon, knotted tight round a loose stone.'),
    found: 'A red ribbon is knotted round a stone in the marks. Sigrun tied it here for someone to find.',
  },
  'prologue-brandr': {
    tile: ground('trail_glove', "Smith's Glove", '!', 'A leather forge glove, scorched at the fingertips.'),
    found: 'A scorched forge glove lies in the marks. Brandr fought them this far.',
  },
};

/** On the trail when the raid took no one: the first sign that the coven had been elsewhere too. */
const MITTEN: Token = {
  tile: ground('trail_mitten', "Child's Mitten", '!', "A child's mitten of grey wool, frozen to the ground."),
  found: 'A child’s mitten lies in the marks, frozen to the ground. No child was taken from Bjarnarhaven. The coven has been at the farms.',
};

export const TRAIL_TILES: TileDefinition[] = [
  ...Object.values(DRAG_MARKS),
  ...[...Object.values(TOKENS), MITTEN].map((t) => t.tile),
];

interface Cell {
  x: number;
  y: number;
}

/**
 * The way from `from` to `to`, both included, or [] when there is none: across anything walked on
 * and through doors, whoever stands there (`findPath` goes round them, and a sleeper in a narrow
 * place would cut the trail). It turns square corners, so the marks never cut across rock.
 */
function wayBetween(engine: EngineContext, from: Cell, to: Cell): Cell[] {
  const { map } = engine;
  const index = (c: Cell) => c.y * map.width + c.x;
  const cameFrom = new Map<number, Cell | null>([[index(from), null]]);
  const queue: Cell[] = [from];
  for (const at of queue) {
    if (at.x === to.x && at.y === to.y) {
      const way: Cell[] = [];
      for (let c: Cell | null | undefined = at; c; c = cameFrom.get(index(c))) way.unshift(c);
      return way;
    }
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const next = { x: at.x + dx, y: at.y + dy };
      const tile = map.getTile(next.x, next.y);
      if (cameFrom.has(index(next)) || !(tile?.walkable || tile?.type === 'door_closed')) continue;
      cameFrom.set(index(next), at);
      queue.push(next);
    }
  }
  return [];
}

function stairsUp(engine: EngineContext): Cell | null {
  const { map } = engine;
  for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (map.getTile(x, y)?.type === 'stairs_up') return { x, y };
  return null;
}

/** The marks for `at`, on the way from the cell before it to the one after. */
function marksThrough(before: Cell, at: Cell, after: Cell): TileDefinition {
  if (before.y === after.y) return DRAG_MARKS.ew;
  if (before.x === after.x) return DRAG_MARKS.ns;
  const south = before.y > at.y || after.y > at.y;
  const east = before.x > at.x || after.x > at.x;
  if (south) return east ? DRAG_MARKS.se : DRAG_MARKS.sw;
  return east ? DRAG_MARKS.ne : DRAG_MARKS.nw;
}

/**
 * Lays the marks on the bare floor from the stairs to the blank wall, and along them what was let
 * fall. A pit on the way is gone: the coven walked its whole rope over this ground.
 */
function layTrail(engine: EngineContext, wallFoot: Cell): void {
  setFlag(engine.worldState, TRAIL_LAID_FLAG, true);
  const from = stairsUp(engine);
  const way = from ? wayBetween(engine, from, wallFoot) : [];
  // The last of them run on into the wall.
  const wallward = { x: wallFoot.x, y: wallFoot.y - 1 };
  const bare: number[] = [];
  for (let i = 1; i < way.length; i++) {
    engine.map.removeTrapAt(way[i].x, way[i].y);
    if (engine.map.getTile(way[i].x, way[i].y)?.type !== 'floor') continue;
    engine.map.setTile(way[i].x, way[i].y, marksThrough(way[i - 1], way[i], way[i + 1] ?? wallward));
    bare.push(i);
  }
  if (bare.length === 0) return;
  const taken = PROLOGUE_VILLAGERS.map((v) => v.id as RaidVillagerId).filter((id) => prologueVillagerTaken(engine, id));
  const dropped = taken.length > 0 ? taken.map((id) => TOKENS[id]) : [MITTEN];
  dropped.forEach((token, i) => {
    const at = way[bare[Math.floor((bare.length * (i + 1)) / (dropped.length + 1))]];
    engine.map.setTile(at.x, at.y, token.tile);
  });
  engine.log('Two lines are scored in the rime, leading away from the stairs: heels, side by side. Someone was dragged this way.');
}

/** What the hero is standing on, the first time. */
function readToken(engine: EngineContext): void {
  const type = engine.map.getTile(engine.player.x, engine.player.y)?.type;
  const token = [...Object.values(TOKENS), MITTEN].find((t) => t.tile.type === type);
  if (!token || getFlag(engine.worldState, `${token.tile.type}_seen`)) return;
  setFlag(engine.worldState, `${token.tile.type}_seen`, true);
  engine.log(token.found);
}

/** The knocking behind the wall, while the door in it is still hidden: not for a hero already in the cell. */
function knock(engine: EngineContext, door: Cell, searched: boolean): void {
  if (engine.map.getTile(door.x, door.y)?.type !== 'secret_door') return;
  const away = chebyshev(engine.player, door);
  const inCell = away <= SEARCH_REACH && engine.player.y < door.y;
  if (away > KNOCK_RADIUS || inCell) return;
  // Within reach and below the door is the alcove the marks end in.
  if (away <= SEARCH_REACH && engine.player.y > door.y) {
    if (!getFlag(engine.worldState, AT_THE_WALL_FLAG)) {
      setFlag(engine.worldState, AT_THE_WALL_FLAG, true);
      setFlag(engine.worldState, KNOCKING_HEARD_FLAG, true);
      engine.log('The marks run up to bare rock and stop. Someone is knocking on the other side. There must be a door here: search for it.');
      engine.emitGameEvent({ type: KNOCKING_EVENT, turn: engine.turnCount, actorId: engine.player.id });
      return;
    }
    if (searched) {
      engine.log('The knocking goes on, close by your hand. Search again.');
      return;
    }
  }
  if (incrementCounter(engine.worldState, KNOCK_COUNTER, 1) % KNOCK_EVERY !== 1) return;
  setFlag(engine.worldState, KNOCKING_HEARD_FLAG, true);
  engine.log(`Knocking, slow and faint, from behind the rock to the ${bearing(engine.player, door)}.`);
}

/** Whether she is home in Bjarnarhaven: sent there by the hero, or dug out by the watch. */
export function gudrunHome(engine: EngineContext): boolean {
  return getFlag(engine.worldState, GUDRUN_FOUND_FLAG) || getCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER) >= DUG_OUT_FLOOR;
}

export const TRAIL_HOOK: ActionHook = {
  id: 'cotw-trail-of-the-taken',
  phase: 'post',
  actionType: '*',
  execute: ({ action, actor, engine, result }) => {
    if (actor !== engine.player || engine.currentFloor !== TRAIL_FLOOR) return;
    const gudrun = engine.map.getEntityById(GUDRUN_ID);
    if (gudrun && gudrunHome(engine)) engine.removeEntity(gudrun);
    else if (gudrun) {
      if (!getFlag(engine.worldState, TRAIL_LAID_FLAG)) layTrail(engine, { x: gudrun.x, y: gudrun.y + MARKS_END_BELOW });
      // A free action (a bump into a wall) is no turn of listening.
      if (result && result.cost > 0) knock(engine, { x: gudrun.x, y: gudrun.y + DOOR_BELOW }, action instanceof SearchAction);
    }
    readToken(engine);
  },
};
