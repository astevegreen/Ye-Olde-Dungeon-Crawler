import {
  AutoRestManager,
  Companion,
  Container,
  Monster,
  NPC,
  RUNE_OF_RETURN_STATUS,
  findRuneOfReturn,
  getCurrentObjective,
  getOverflowConfig,
  isSpentChest,
  learningStoneTarget,
  type GameEngine,
  type Item,
} from '../../engine';
import type { UiIconName } from '../icons';
import { stackLabel } from '../stackLabel';
import { getNearbyThreats } from '../sidebar/sidebarModel';

/**
 * What the action console shows beside the spell belt, computed without the DOM:
 * the one-button context action, situational status chips, the companion card and
 * the objective line.
 */

// ── Context action ──────────────────────────────────────────────────────────

export type ContextActionKind =
  | 'attack'
  | 'take_all'
  | 'pickup'
  | 'open_container'
  | 'descend'
  | 'ascend'
  | 'talk'
  | 'open_door'
  | 'rest'
  | 'close_door'
  | 'disarm'
  | 'none';

export interface ContextAction {
  kind: ContextActionKind;
  /** The verb on the button: "Descend", "Pick up", "Talk". */
  verb: string;
  /** What it acts on, if anything: an item, a monster, an NPC. */
  target?: string;
  /** The pixel icon beside the verb; none when there is nothing to do. */
  icon: UiIconName | null;
  /** The key that does the same thing without the button, for the tooltip. */
  nativeKey?: string;
  /** The step a bump-style action takes (attack, talk, open a door). */
  dx?: number;
  dy?: number;
  /** The item underfoot that a pickup takes or an open looks into. */
  itemId?: string;
  /** The tile a door action works on. */
  x?: number;
  y?: number;
}

const NEIGHBOURS: Array<[number, number]> = [
  [0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1],
];

/** The label of the key bound to an action ("N", "⇧G"), or undefined while none is. */
type KeyFor = (actionId: string) => string | undefined;
const NO_KEYS: KeyFor = () => undefined;

/** Something underfoot to look into rather than lift: a container holding anything, or a chest not yet opened. */
function opensUnderfoot(item: Item): boolean {
  return item instanceof Container && (item.itemCount > 0 || (item.containerType === 'chest' && !item.wasOpened));
}

/**
 * What to do with the items underfoot: open the one container, take the one item, or take all of
 * several (what a chest among them holds too). An emptied chest is nothing to act on.
 */
function resolveUnderfoot(items: readonly Item[], keyFor: KeyFor): ContextAction | null {
  const lying = items.filter((i) => !isSpentChest(i));
  if (lying.length === 0) return null;
  if (lying.length > 1) {
    const target = lying.some(opensUnderfoot) ? 'everything here' : `${lying.length} items`;
    return { kind: 'take_all', verb: 'Take all', target, icon: 'loot', nativeKey: keyFor('quick_loot') };
  }
  const [item] = lying;
  if (opensUnderfoot(item)) return { kind: 'open_container', verb: 'Open', target: stackLabel(item), icon: 'loot', itemId: item.id };
  return { kind: 'pickup', verb: 'Pick up', target: stackLabel(item), icon: 'loot', nativeKey: keyFor('pickup'), itemId: item.id };
}

/**
 * The most useful single thing to do right here, in priority order: fight an
 * adjacent monster (the weakest), take or open what's underfoot, use the stairs, talk to
 * someone beside you, open a door, disarm a known trap, rest when a rest can start
 * with nothing in sight, close a door behind you. `none` when nothing applies. `keyFor` names the
 * keys the player has bound (a literal went stale after a rebind, R-ui-16).
 */
export function resolveContextAction(engine: GameEngine, keyFor: KeyFor = NO_KEYS): ContextAction {
  const p = engine.player;
  const threats = getNearbyThreats(engine).filter((t) => t.distance === 1);
  if (threats.length > 0) {
    const target = threats.reduce((a, b) => (b.hp < a.hp ? b : a));
    return { kind: 'attack', verb: 'Attack', target: target.name, icon: 'attack', nativeKey: 'move into it', dx: target.x - p.x, dy: target.y - p.y };
  }

  const underfoot = resolveUnderfoot(engine.map.getItemsAt(p.x, p.y) ?? [], keyFor);
  if (underfoot) return underfoot;

  const here = engine.map.getTile(p.x, p.y);
  // '>' climbs either way whatever is bound (InputHandler answers it before the bindings).
  const stairsKey = keyFor('stairs') ?? '>';
  if (here?.type === 'stairs_down') return { kind: 'descend', verb: 'Descend', target: 'the stairs', icon: 'stairs', nativeKey: stairsKey };
  if (here?.type === 'stairs_up') return { kind: 'ascend', verb: 'Ascend', target: 'the stairs', icon: 'stairs', nativeKey: stairsKey };

  for (const [dx, dy] of NEIGHBOURS) {
    const entity = engine.map.getEntityAt(p.x + dx, p.y + dy);
    if (entity instanceof NPC) return { kind: 'talk', verb: 'Talk', target: entity.name, icon: 'talk', nativeKey: 'move into them', dx, dy };
  }
  for (const [dx, dy] of NEIGHBOURS) {
    if (engine.map.getTile(p.x + dx, p.y + dy)?.type === 'door_closed') {
      return { kind: 'open_door', verb: 'Open', target: 'the door', icon: 'door', nativeKey: 'move into it', dx, dy };
    }
  }

  // A trap the hero knows of, underfoot or beside them.
  for (const [dx, dy] of [[0, 0], ...NEIGHBOURS]) {
    const trap = engine.map.getTrapAt(p.x + dx, p.y + dy);
    if (trap?.revealed && !trap.disarmed) {
      const odds = Math.round(trap.disarmChance(p) * 100);
      return { kind: 'disarm', verb: 'Disarm', target: `${trap.type} trap, ${odds}%`, icon: 'tools', nativeKey: keyFor('disarm_trap'), x: p.x + dx, y: p.y + dy };
    }
  }

  // The engine says whether a rest can start (hurt, or debt to settle; no refusal, such as a
  // countdown running; no hostile).
  if (getNearbyThreats(engine).length === 0 && AutoRestManager.startRefusal(engine) === null) {
    return { kind: 'rest', verb: 'Rest', target: 'until recovered', icon: 'rest', nativeKey: keyFor('rest') };
  }

  for (const [dx, dy] of NEIGHBOURS) {
    const x = p.x + dx;
    const y = p.y + dy;
    if (engine.map.getTile(x, y)?.type === 'door_open' && !engine.map.getEntityAt(x, y) && !(engine.map.getItemsAt(x, y)?.length)) {
      return { kind: 'close_door', verb: 'Close', target: 'the door', icon: 'door', nativeKey: keyFor('close_door'), x, y };
    }
  }

  return { kind: 'none', verb: 'Nothing to do here', icon: null };
}

// ── Situational chips ───────────────────────────────────────────────────────

export type TrayChipAction = 'channel_rune' | 'open_pacts';

export interface TrayChip {
  id: string;
  icon: UiIconName;
  label: string;
  value: string;
  color: string;
  title: string;
  action?: TrayChipAction;
  /** Filled pips, e.g. rune charges; drawn instead of `value` when present. */
  pips?: { filled: number; total: number };
}

/**
 * Status that only matters sometimes, each shown only while it does: Rune of
 * Return charges (or channeling), overflow debt, and sealed pacts.
 * @param smithName who awakens a dormant rune, for its tooltip
 * @param keyFor the key bound to an action, for the Recall chip's tooltip
 */
export function getTrayChips(engine: GameEngine, smithName: string, keyFor: KeyFor = NO_KEYS): TrayChip[] {
  const p = engine.player;
  const chips: TrayChip[] = [];

  const rune = findRuneOfReturn(p);
  if (rune) {
    const channel = p.statusManager.getStatus?.(RUNE_OF_RETURN_STATUS);
    if (channel) {
      chips.push({
        id: 'rune', icon: 'rune', label: 'Recall', value: `${channel.duration} turns`, color: 'var(--ui-info)',
        title: 'Channeling the Rune of Return. Keep still (wait) to finish; most actions break it.',
      });
    } else if (!p.hasDiscoveredRune) {
      chips.push({
        id: 'rune', icon: 'rune', label: 'Rune', value: 'dormant', color: 'var(--ui-text-faint)',
        title: `A dormant Rune of Return. Take it to ${smithName} to awaken it.`,
      });
    } else {
      const channelKey = keyFor('channel_rune_of_return');
      chips.push({
        id: 'rune', icon: 'rune', label: 'Recall', value: `${rune.charges}/${rune.maxCharges}`, color: 'var(--ui-info)',
        pips: { filled: rune.charges, total: rune.maxCharges },
        title: `Rune of Return: ${rune.charges} of ${rune.maxCharges} charges. Click${channelKey ? ` or press ${channelKey}` : ''} to channel a recall.`,
        action: rune.charges > 0 ? 'channel_rune' : undefined,
      });
    }
  }

  const overflow = getOverflowConfig(engine);
  if (overflow && p.voidDebt > 0) {
    const tier = [...overflow.tiers].reverse().find((t) => p.voidDebt >= t.minDebt);
    chips.push({
      id: 'debt', icon: 'debt', label: overflow.debtName, value: `${p.voidDebt}`, color: tier?.color ?? 'var(--ui-xp)',
      title: `${overflow.debtName} ${p.voidDebt}${tier ? ` — ${tier.label}` : ''}. Resting lowers it.`,
    });
  }

  const pacts = engine.pacts?.getActivePacts() ?? [];
  if (pacts.length === 1) {
    chips.push({
      id: 'pacts', icon: 'pact', label: 'Pact', value: pacts[0].name, color: 'var(--ui-bad)',
      title: `${pacts[0].name}: ${pacts[0].curseDescription.replace(/(?<![.!?])$/, '.')} Reward: ${pacts[0].rewardDescription}`, action: 'open_pacts',
    });
  } else if (pacts.length > 1) {
    chips.push({
      id: 'pacts', icon: 'pact', label: 'Pacts', value: `${pacts.length} sealed`, color: 'var(--ui-bad)',
      title: pacts.map((pact) => `${pact.name}: ${pact.rewardDescription}`).join('\n'), action: 'open_pacts',
    });
  }

  return chips;
}

// ── Companion card ──────────────────────────────────────────────────────────

export interface CompanionCard {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  x: number;
  y: number;
  /** Fell in combat and waits to be revived; not on the map. */
  downed: boolean;
  /** Out of sight of the hero. */
  away: boolean;
}

/** The hero's companion, alive or downed, or undefined when there is none. */
export function getCompanionCard(engine: GameEngine): CompanionCard | undefined {
  const companion = engine.companion;
  if (companion instanceof Companion && companion.isAlive()) {
    return {
      id: companion.id, name: companion.name, hp: companion.hp, maxHp: companion.maxHp,
      x: companion.x, y: companion.y, downed: false, away: !engine.fov.isVisible(companion.x, companion.y),
    };
  }
  const fallen = engine.deadCompanionRecord;
  if (fallen instanceof Monster) {
    return { id: fallen.id, name: fallen.name, hp: 0, maxHp: fallen.maxHp, x: fallen.x, y: fallen.y, downed: true, away: true };
  }
  return undefined;
}

// ── Objective line ──────────────────────────────────────────────────────────

/** tan 22.5°: off the axis by less than this share of the distance along it, a bearing keeps to the axis. */
const OFF_AXIS = Math.tan(Math.PI / 8);

/**
 * The eight-point bearing of an offset (y grows southward), by its angle: a target 11 south and
 * 1 east reads S, so a step sideways doesn't flip it between SE and SW. Empty when it is here.
 */
export function bearingTo(dx: number, dy: number): string {
  const ns = Math.abs(dy) > Math.abs(dx) * OFF_AXIS ? (dy < 0 ? 'N' : 'S') : '';
  const ew = Math.abs(dx) > Math.abs(dy) * OFF_AXIS ? (dx > 0 ? 'E' : 'W') : '';
  return ns + ew;
}

/** A bearing as the objective line prints it: "stairs down 12 steps NE", "held villager 1 step N", "shard here". */
function bearingLabel(engine: GameEngine, label: string, at: { x: number; y: number }): string {
  const [dx, dy] = [at.x - engine.player.x, at.y - engine.player.y];
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps === 0) return `${label} here`;
  return `${label} ${steps} step${steps === 1 ? '' : 's'} ${bearingTo(dx, dy)}`;
}

const stepsTo = (engine: GameEngine, at: { x: number; y: number }): number =>
  Math.max(Math.abs(at.x - engine.player.x), Math.abs(at.y - engine.player.y));

/** The one of `spots` fewest steps from the hero. */
function nearest<T extends { x: number; y: number }>(engine: GameEngine, spots: readonly T[]): T | undefined {
  return spots.reduce<T | undefined>((best, s) => (!best || stepsTo(engine, s) < stepsTo(engine, best) ? s : best), undefined);
}

/** The bearings to all of `spots`, nearest first: "held villager 3 steps N; others 8 SE, 12 W". */
function bearingToAll(engine: GameEngine, label: string, spots: ReadonlyArray<{ x: number; y: number }>): string {
  const [first, ...others] = [...spots].sort((a, b) => stepsTo(engine, a) - stepsTo(engine, b));
  const { x, y } = engine.player;
  const rest = others.map((at) => `${stepsTo(engine, at)} ${bearingTo(at.x - x, at.y - y)}`).join(', ');
  return bearingLabel(engine, label, first) + (rest && `; other${others.length === 1 ? '' : 's'} ${rest}`);
}

/** The bearing to the nearest stairs of this kind the hero has seen on this floor. */
function stairsBearing(engine: GameEngine, type: 'stairs_down' | 'stairs_up'): string | undefined {
  const seen: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < engine.map.height; y++) {
    for (let x = 0; x < engine.map.width; x++) {
      if (engine.map.getTile(x, y)?.type === type && engine.fov.isExplored(x, y)) seen.push({ x, y });
    }
  }
  const stairs = nearest(engine, seen);
  return stairs && bearingLabel(engine, type === 'stairs_up' ? 'stairs up' : 'stairs down', stairs);
}

/** The nearest other floor the hero has been on where one of these entities stands. */
function floorOf(engine: GameEngine, entityIds: readonly string[]): number | undefined {
  const here = engine.currentFloor;
  return engine
    .getVisitedFloors()
    .filter((floor) => floor !== here && entityIds.some((id) => engine.getFloorMap(floor)?.getEntityById(id)))
    .sort((a, b) => Math.abs(a - here) - Math.abs(b - here))[0];
}

/**
 * The pack's current objective, plus a bearing: to the nearest entity the objective points
 * at (`pointTo`; to each of them when it says `all`) while any is on the floor, else to the stairs toward the floor one stands on;
 * else along the way to the floor's learning stone (`pointToLearningStone`) while it still
 * teaches, else to the nearest stairs down. Stairs are the nearest the hero has seen on this
 * floor, e.g. "stairs down 12 steps NE"; with none seen there is no bearing.
 */
export function getObjectiveLine(engine: GameEngine): { text: string; bearing?: string } | undefined {
  const objective = getCurrentObjective(engine);
  if (!objective) return undefined;
  const { text, pointTo, pointToLearningStone: stoneLabels } = objective;

  if (pointTo) {
    const figures = pointTo.entityIds.flatMap((id) => engine.map.getEntityById(id) ?? []);
    const figure = nearest(engine, figures);
    if (figure) return { text, bearing: pointTo.all ? bearingToAll(engine, pointTo.label, figures) : bearingLabel(engine, pointTo.label, figure) };
    const floor = floorOf(engine, pointTo.entityIds);
    if (floor !== undefined) return { text, bearing: stairsBearing(engine, floor < engine.currentFloor ? 'stairs_up' : 'stairs_down') };
  }
  const stone = stoneLabels && learningStoneTarget(engine);
  if (stoneLabels && stone) return { text, bearing: bearingLabel(engine, stoneLabels[stone.kind], stone) };
  return { text, bearing: stairsBearing(engine, 'stairs_down') };
}
