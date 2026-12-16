import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProfileManager, MemoryStorage } from '../profile-manager';
import { serializeGame, deserializeGame } from '../serializer';
import { GameEngine } from '../../engine';
import type { Monster } from '../../entities/monster';
import { Companion } from '../../entities/companion';
import { NPC } from '../../entities/npc';
import type { WandItem } from '../../items/consumables';
import type { Item } from '../../items/item';
import type { ItemLocation } from '../../items/itemIndex';
import { Container } from '../../items/container';
import { createDungeonChest, createScaledItem } from '../../dungeon/lootSpawner';
import { createScaledMonster } from '../../dungeon/spawner';
import { addCurrencyToPlayer } from '../../economy/currency';
import { addExtraSlot } from '../../magic/grimoires';
import { SpellPipeline } from '../../magic/spellPipeline';
import { DeathResolver } from '../../combat/deathResolver';
import { WaitAction } from '../../actions/wait';
import { TrapInstance } from '../../dungeon/traps';
import { activateRegistries } from '../../registries';
import { cotwManifest } from '../../../content/cotw';

/**
 * A whole played game against its saved and loaded copy, field by field. The walk lists no
 * fields, so one added next month is compared the day it is added: if the save drops it, this
 * fails with its path. It can only see a field the game below moves off its default, so a new
 * mechanic that keeps state gets a line in `liveInTown` or `liveBelow`.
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

const itemDef = (id: string) => cotwManifest.items.find((d) => d.id === id)!;
const monsterDef = (id: string) => cotwManifest.monsters.find((d) => d.id === id)!;
const must = <T>(value: T, what: string): NonNullable<T> => {
  if (!value) throw new Error(`The scenario no longer works: ${what}.`);
  return value;
};

function order(engine: GameEngine, type: string, payload: Record<string, unknown> = {}): void {
  const { success, message } = engine.commandBus.dispatch({ type, payload });
  must(success, `${type} ${JSON.stringify(payload)}: ${message}`);
}

const make = (engine: GameEngine, id: string, floor: number, rng = engine.rng): Item =>
  createScaledItem(itemDef(id), `whole-${id}-${floor}`, floor, rng, cotwManifest.itemFamilies);

function wait(engine: GameEngine, turns: number): void {
  for (let i = 0; i < turns; i++) engine.handlePlayerAction(new WaitAction(engine.player));
}

/** Town: trade, the bank, the pacts, the companion, the hero's training. */
function liveInTown(engine: GameEngine): void {
  const { player } = engine;
  addCurrencyToPlayer(player, 3000);
  for (const [merchantId, itemIndex] of [
    ['merchant-olaf', 'olaf-broth-1'],
    ['merchant-olaf', 'olaf-torch-2'],
    ['merchant-olaf', 'olaf-purse-1'],
    ['merchant-astrid', 'astrid-wand-1'],
    ['merchant-gunther', 'gunther-boots-1'],
  ]) {
    order(engine, 'buy_item', { merchantId, itemIndex });
  }
  order(engine, 'sell_item', { merchantId: 'merchant-gunther', itemId: 'gunther-boots-1' });
  order(engine, 'mark_junk', { itemId: 'olaf-purse-1' });
  order(engine, 'bank_stash', { itemId: 'olaf-torch-2' });
  for (const pactId of ['pact_blood', 'pact_swarm', 'pact_swarm']) order(engine, 'pact_toggle', { pactId });
  engine.setWorldFlag(GameEngine.COMPANION_BONDED_FLAG, true);
  order(engine, 'summon_companion', { companionId: 'ember_fang_wolf' });
  order(engine, 'transfer_to_companion', { itemId: 'astrid-wand-1' });
  const companion = must(engine.companion, 'the wolf is at heel');
  companion.setArchetype('bodyguard');
  companion.unlockSkill('rally_howl');
  companion.statusManager.applyStatus({ type: 'haste', duration: 90, potency: 1 });
  companion.restoreHealCarry(0.25);
  engine.deadCompanionRecord = Companion.fromDefinition('hearth_frost_hound', 'companion-fallen', { x: 1, y: 1 }, engine.registries);
  engine.worldState.factions.townsfolk = 12;
  engine.modifyWorldCounter('renown:exploration', 30);

  const undead = must(cotwManifest.monsterCategories?.find((c) => c.id === 'cotw_undead'), 'a monster family');
  for (let kill = 0; kill < undead.masteryKills; kill++) engine.compendium.recordKill('skeleton', 'Skeleton');
  must(engine.compendium.selectCategoryPerk(undead, 'plunderer', true).success, 'a family perk is chosen');

  player.gainXp(player.xpToNextLevel + 5);
  player.unspentStatPoints = 4;
  player.allocateAttribute('constitution');
  for (const id of ['milestone_stalwart', 'milestone_giants_grip']) player.grantPerk(must(cotwManifest.perks?.find((perk) => perk.id === id), id));
  const spell = cotwManifest.spells![3].id;
  player.learnSpell(spell);
  player.setQuickSpell(6, spell);
  player.learningStones.shown.push(spell);
  player.learningStones.costShares[spell] = 0.5;
  player.learningStones.stones.push({ floor: 2, faces: [spell], found: true });
  const magic = must(player.grimoireState, 'the hero keeps grimoires');
  magic.forged.push({ spellId: spell, element: 'fire' });
  const layout = must(cotwManifest.magic?.grimoires, 'the pack declares grimoires');
  const beside = [0, 1, 2, 3, 4, 5].map((x) => ({ grimoireId: magic.opened[0], x, y: 0 }));
  must(beside.some((slot) => addExtraSlot(layout, magic, slot)), 'a slot is added');
  player.setQuickPotion(1, 'hearth_broth_flask');
  player.hasDiscoveredRune = true;
  player.runeMaxCharges = 4;
  player.runeCharges = 2;
  player.runeMastery = { celerityPoints: 1, weavePoints: 2, mobilityPoints: 1 };
  player.runeChannelBankedTurns = 2;
  player.deepestRecallFloor = 3;
  player.recallPosition = { x: 4, y: 5 };
  player.markTutorialSeen('whole_game');
  player.voidDebt = 3;
  // Sturdy enough to live through the floors below.
  player.maxHpPercentBonus = 5;
  player.heal(player.maxHp);
}

/** Below: gear worn and dropped, and one of each thing a floor holds that a save must keep. */
function liveBelow(engine: GameEngine): void {
  const { player, map } = engine;
  player.carriedAtStairs = [player.inventory.primaryPack.getItems()[0].id];
  const pack = player.inventory.primaryPack;
  const wand = make(engine, 'wand_lightning', 3) as WandItem;
  wand.charges -= 1;
  wand.aspectState = 'waning';
  must(pack.addItem(wand), 'room for the wand');
  const scrolls = make(engine, 'scroll_identify', 3);
  scrolls.quantity = 3;
  must(pack.addItem(scrolls), 'room for the scrolls');
  // A low roll enchants and afflicts.
  const ring = make(engine, 'ring_of_the_deep_lode', 30, () => 0.01);
  must(pack.addItem(ring) && player.equipItem(ring), 'the ring is worn');
  for (const id of ['broadsword', 'two_handed_sword']) map.addItemAt(player.x, player.y, make(engine, id, 35, () => 0.01));

  const free: Array<{ x: number; y: number }> = [];
  for (let y = 1; y < map.height - 1; y++) {
    for (let x = 1; x < map.width - 1; x++) {
      const isOpen = map.getTile(x, y)?.type === 'floor' && !map.getEntityAt(x, y);
      if (isOpen && Math.abs(x - player.x) + Math.abs(y - player.y) > 4) free.push({ x, y });
    }
  }
  const spot = () => must(free.splice(7, 1)[0], 'an open tile is left');
  const foe = (id: string, change: (monster: Monster) => void = () => {}) => {
    const monster = createScaledMonster(monsterDef(id), `whole-${id}`, spot(), 3);
    change(monster);
    must(engine.addEntity(monster), `${id} stands on the map`);
    return monster;
  };

  foe('wolf').statusManager.applyStatus({ type: 'pacified', duration: 40, sourceEntityId: player.id, data: { calm: true } });
  const hunter = foe('kobold', (m) => m.addItem(make(engine, 'dagger', 3)));
  hunter.alert();
  hunter.pursuit = { x: 3, y: 3, searchTurns: 5, searching: true };
  hunter.intent = { type: 'windup', targetTile: { x: 4, y: 4 }, targetTiles: [{ x: 4, y: 4 }], pattern: 'line', abilityName: 'Lunge', turnsRemaining: 1 };
  hunter.statusManager.applyStatus({ type: 'slow', duration: 9, potency: 2 });
  hunter.catchUpScale = 1.3;
  hunter.takeDamage(1);
  hunter.restoreHealCarry(0.5);
  const huldra = foe('huldra_hollow_back');
  foe('goblin', (m) => {
    m.deepSleep = true;
    m.planeId = 'shadow';
  });
  foe('skeleton', (m) => m.setFaction('neutral')).lentHits = { spellId: 'x', color: '#fff', effects: [] };

  // Two on the hero's side: one raised where it fell, one summoned.
  const doomed = foe('giant_rat');
  doomed.statusManager.applyStatus({ type: 'rises_when_slain', duration: 10, potency: 60 });
  DeathResolver.resolveDeath(engine, player, doomed);
  must(map.getEntityAt(doomed.x, doomed.y), 'the slain one rises');
  must(SpellPipeline.executeSummonEffect(engine, player, { type: 'summon', monsterId: 'wolf', duration: 60, friendly: true }), 'a wolf is summoned');

  const guide = new NPC({ id: 'whole-guide', name: 'Guide', role: 'villager', position: spot(), isStationary: false, choiceId: 'whole', spriteKey: 'npc-olaf' });
  must(engine.addEntity(guide), 'the guide stands on the map');

  const snare = spot();
  const trap = new TrapInstance({ id: 'whole-trap', type: 'arrow', definitionId: 'whole_snare', ...snare, revealed: true, damage: 5, concealment: 9, customMessage: 'Click.' });
  trap.triggered = true;
  trap.disarmed = true;
  map.addTrap(trap);
  const wet = spot();
  map.surfaces.setSurface(wet.x, wet.y, 'water', 30, 2);
  map.surfaces.setGas(wet.x, wet.y, 'poison_cloud', 30, 3);
  const cairn = spot();
  must(map.tempWalls.raise(map, cairn.x, cairn.y, { hp: 12, turns: 40, name: 'cairn', rubble: { kind: 'mud', turns: 5 } }), 'the cairn rises');
  const den = spot();
  const chest = createDungeonChest('whole-chest', 3, cotwManifest.items, engine.rng, cotwManifest.coinage, cotwManifest.itemFamilies);
  chest.markOpened();
  map.addItemAt(den.x, den.y, chest);

  // One of every item the pack has: between them they set most fields an item can have.
  const hoard = spot();
  for (const { id } of cotwManifest.items) map.addItemAt(hoard.x, hoard.y, make(engine, id, 20));

  player.statusManager.applyStatus({ type: 'haste', duration: 30, potency: 1 });
  player.statusManager.applyStatus({ type: 'poison', duration: 20, potency: 1, sourceEntityId: hunter.id });
  engine.detectMonstersTurns = 30;
  engine.detectObjectsTurns = 31;
  player.hp = Math.ceil(player.maxHp * 0.2);
  wait(engine, 1);
  player.heal(player.maxHp);
  wait(engine, 5);
  player.restoreHealCarry(0.75);
  hunter.struckInSleep = true;
  huldra.spellCooldown = 2;
  must(player.isAlive(), 'the hero lives');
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
    const { engine } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Whole', {
      seed: 4711,
      gender: 'female',
      difficulty: 'hard',
      maxFloor: 36,
      attributes: { strength: 17, intelligence: 13, constitution: 16, dexterity: 12 },
    });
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
