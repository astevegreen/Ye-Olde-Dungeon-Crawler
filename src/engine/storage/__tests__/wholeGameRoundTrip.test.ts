import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { serializeGame, deserializeGame } from '../serializer';
import type { GameEngine } from '../../engine';
import type { Item } from '../../items/item';
import type { ItemLocation } from '../../items/itemIndex';
import { Container } from '../../items/container';
import { activateRegistries } from '../../registries';
import { cotwManifest } from '../../../content/cotw';
import { createWholeHero, liveBelow, liveInTown, order, wait } from './wholeGame';

/**
 * A whole played game against its saved and loaded copy, field by field. The walk lists no
 * fields, so one added next month is compared the day it is added: if the save drops it, this
 * fails with its path. It can only see a field the game below moves off its default, so a new
 * mechanic that keeps state gets a line in `liveInTown` or `liveBelow` (wholeGame.ts).
 *
 * A difference is a bug in the save, unless the code shows the field is rebuilt or forgotten on
 * purpose: then it goes in TRANSIENT with that reason.
 */

interface Difference {
  path: string;
  /** The nearest class and the field below it (`GameMap.terrainVersion`); `[]` is an element. */
  key: string;
  live: unknown;
  loaded: unknown;
}

interface Transient {
  /** A `Difference.key`; it covers the plain data below it too. */
  key: string;
  /** Narrows the entry to the difference it explains: any other one at this key still fails. */
  when?: (difference: Difference, live: GameEngine) => boolean;
  reason: string;
}

const onStoredFloor = ({ path }: Difference) => path.startsWith('engine.storedFov<');
const onlyLive = ({ live, loaded }: Difference) => live !== undefined && loaded === undefined;
/** A monster's or townsman's pack, by the id `InventoryManager` gives it; the hero's and the companion's are compared. */
const isForeignPack = (id: string) => /^(?!hero_|companion-).+-pack$/.test(id);

const TRANSIENT: readonly Transient[] = [
  { key: 'GameMap.terrainVersion', reason: 'Counts terrain changes to invalidate caches keyed by the map object, and a loaded map is a new object.' },
  { key: 'FovManager.visibility', when: (d) => onStoredFloor(d) && d.live === 2 && d.loaded === 1, reason: 'A floor the hero left is drawn and read by what was explored; the first updateFov on return demotes the rest.' },
  { key: 'FovManager.visibleTiles', when: onStoredFloor, reason: 'The list of tiles that next updateFov demotes; a load has demoted them already.' },
  { key: 'FovManager.lastDemotedTiles', reason: 'A count of work done, for the FOV tests.' },
  { key: 'StatusManager.tickDamageTotal', reason: 'Only the difference across one tick is read (autoRest.ts).' },
  {
    key: 'FloorManager.floors',
    when: (d, { currentFloor }) => onlyLive(d) && d.path === `engine.floorManager.floors<${currentFloor}>`,
    reason: "The current floor's record from its last departure; leaving writes it anew before anything reads it.",
  },
  {
    key: 'ContainerRegistryStore.entries',
    when: (d) => onlyLive(d) && isForeignPack((d.live as Container).id),
    reason: "rebuildItemRegistries indexes what the hero can reach; nobody looks up a foe's pack by id.",
  },
  {
    key: 'ContainerRegistryStore.entries',
    when: ({ live, loaded }) => live === undefined && loaded instanceof Container && loaded.containerType === 'purse',
    reason: "A shop's purse registers where it was built, before the game it is sold in. Only a container holding containers is looked up by id, and a purse holds coins.",
  },
  {
    key: 'ItemIndex.byId',
    when: (d) => {
      if (!onlyLive(d)) return false;
      const { item, location } = d.live as { item: Item; location: ItemLocation };
      return isForeignPack(location.kind === 'container' ? location.containerId : item.id);
    },
    reason: "As a foe's pack above; what it holds is indexed when it drops.",
  },
  { key: 'Container.ownerId', when: (d) => d.live === null, reason: "The purse and belt a new hero starts in are worn without an owner; a load names the hero. It only fills the item index's location, whose owner nothing reads." },
  { key: 'PotionItem.ownerId', when: (d) => d.live === null, reason: 'As Container.ownerId: the potions in that belt.' },
  { key: 'Container.definitionId', when: (d) => d.live === undefined && d.loaded === 'chest', reason: 'createDungeonChest names no definition; a load finds it by name. Its capacity and sprite are the same either way.' },
  {
    key: 'Item.predicate',
    when: (d) => onlyLive(d) && !d.path.startsWith('engine.merchants<'),
    reason: "When a shop offers the item; a load restores it to the shop's stock, and it says nothing of an item the hero owns.",
  },
  { key: 'CompendiumManager.entries[].name', reason: 'Nothing shows it (the Bestiary names a monster from its definition), and the next encounter or kill writes it back.' },
  { key: 'GameEngine._lastCloseCallTurn', reason: 'Spaces the "close call" log entries ten turns apart: a load while near death may log one more. Saving it needs engine.ts (§8.1).' },
  { key: 'GameEngine.recentGameEvents', reason: 'The last events, for the diagnostics menu.' },
  { key: 'GameEngine.lastActionName', reason: 'The last action, for the diagnostics menu.' },
  { key: 'GameEngine.lastActionResult', reason: 'What the last key press did, for the UI and the "overburdened" hint, which a reload may say again.' },
];

/** Lists whose order means nothing, so they are paired by id: the scheduler picks by energy, then id. */
const UNORDERED: readonly string[] = ['EnergyScheduler.entities'];

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null;

const isPlain = (v: object) => Array.isArray(v) || v.constructor === Object;

const byId = (list: object) => new Map((list as Array<{ id: string }>).map((e) => [e.id, e]));

function isSameValue(live: unknown, loaded: unknown): boolean {
  if (typeof live === 'function' && typeof loaded === 'function') return live.toString() === loaded.toString();
  return live === loaded || (Number.isNaN(live) && Number.isNaN(loaded));
}

/** What to compare below a pair, as [live, loaded, path, key]. */
function below(live: object, loaded: object, path: string, key: string): Array<[unknown, unknown, string, string]> {
  if (UNORDERED.includes(key)) return [[byId(live), byId(loaded), path, `${key}[]`]];
  if (live instanceof Map && loaded instanceof Map) {
    return [...new Set([...live.keys(), ...loaded.keys()])].map((k) => [live.get(k), loaded.get(k), `${path}<${k}>`, `${key}[]`]);
  }
  if (live instanceof Set && loaded instanceof Set) {
    return [...new Set([...live, ...loaded])].map((k) => [live.has(k), loaded.has(k), `${path}<${k}>`, `${key}[]`]);
  }
  const a = live as Record<string, unknown>;
  const b = loaded as Record<string, unknown>;
  const owner = isPlain(live) ? key : live.constructor.name;
  const keyOf = (field: string) => (Array.isArray(live) ? `${key}[]` : `${owner}.${field}`);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].map((field) => [a[field], b[field], `${path}.${field}`, keyOf(field)]);
}

/** Walks two object graphs side by side and records where they part. */
class GraphDiff {
  readonly found: Difference[] = [];
  /** Each live object with the loaded one standing for it: ends cycles, and catches one object loaded as two. */
  private readonly twins = new Map<object, object>();

  constructor(live: object, loaded: object) {
    this.compare(live, loaded, 'engine', 'engine');
  }

  private compare(live: unknown, loaded: unknown, path: string, key: string): void {
    if (isSameValue(live, loaded)) return;
    if (!isObject(live) || !isObject(loaded) || Object.getPrototypeOf(live) !== Object.getPrototypeOf(loaded)) {
      this.found.push({ path, key, live, loaded });
      return;
    }
    const twin = this.twins.get(live);
    if (twin) {
      // Plain data may be shared live and copied on load; a thing with a class has one self.
      if (twin !== loaded && !isPlain(live)) this.found.push({ path, key: `${key}#identity`, live, loaded });
      return;
    }
    this.twins.set(live, loaded);
    for (const pair of below(live, loaded, path, key)) this.compare(...pair);
  }
}

function brief(v: unknown): string {
  if (!isObject(v)) return typeof v === 'function' ? 'a function' : String(JSON.stringify(v));
  if (Array.isArray(v)) return `an array of ${v.length}`;
  return `${v.constructor?.name ?? 'object'} ${(v as { id?: string }).id ?? ''}`.trim();
}

describe('a whole game, saved and loaded', () => {
  const unexplained = new Map<string, string[]>();
  const used = new Set<Transient>();

  const diff = (when: string, live: GameEngine, loaded: GameEngine) => {
    const rest = new GraphDiff(live, loaded).found.filter((d) => {
      const isAtOrBelow = (key: string) => d.key === key || d.key.startsWith(`${key}[`) || d.key.startsWith(`${key}.`);
      const entry = TRANSIENT.find((t) => isAtOrBelow(t.key) && (t.when?.(d, live) ?? true));
      if (entry) used.add(entry);
      return !entry;
    });
    unexplained.set(when, rest.map((d) => `${d.path}: live ${brief(d.live)}, loaded ${brief(d.loaded)} (${d.key})`));
  };

  /** Saves and loads `live` and compares, then plays both on the same way and compares again. */
  const check = (when: string, live: GameEngine, playOn: (engine: GameEngine) => void) => {
    const loaded = deserializeGame(JSON.parse(JSON.stringify(serializeGame(live))), cotwManifest).engine;
    diff(when, live, loaded);
    for (const engine of [loaded, live]) {
      activateRegistries(engine.registries);
      playOn(engine);
    }
    diff(`${when}, then played on`, live, loaded);
  };

  beforeAll(() => {
    // Log entries carry the time.
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    const { engine } = createWholeHero();
    liveInTown(engine);
    for (const floor of [1, 2, 3]) engine.changeFloor(floor);
    liveBelow(engine);
    check('in the dungeon', engine, (e) => wait(e, 3));
    // Home with the companion put away: the town's people have had their say on the hero.
    for (const floor of [2, 0]) engine.changeFloor(floor);
    order(engine, 'dismiss_companion');
    engine.gameState.runStatus = 'victorious';
    engine.map.isCleared = true;
    check('back in town', engine, (e) => {
      e.changeFloor(3);
      wait(e, 3);
    });
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it.each(['in the dungeon', 'in the dungeon, then played on', 'back in town', 'back in town, then played on'])('is the same game %s', (when) => {
    expect(unexplained.get(when)).toEqual([]);
  });

  it('needs every TRANSIENT entry: one that explains no difference is stale', () => {
    expect(TRANSIENT.filter((t) => !used.has(t)).map((t) => t.key)).toEqual([]);
  });
});
