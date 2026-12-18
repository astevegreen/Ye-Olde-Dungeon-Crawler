import { describe, expect, it } from 'vitest';
import { ProfileManager, MemoryStorage } from '../profile-manager';
import { serializeGame, deserializeGame } from '../serializer';
import type { SaveData, SerializedItemNode } from '../types';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { Companion } from '../../entities/companion';
import { NPC } from '../../entities/npc';
import { Item } from '../../items/item';
import { PotionItem } from '../../items/consumables';
import { createScaledItem } from '../../dungeon/lootSpawner';
import { createScaledMonster } from '../../dungeon/spawner';
import { DeathResolver } from '../../combat/deathResolver';
import { SpellPipeline } from '../../magic/spellPipeline';
import { cotwManifest } from '../../../content/cotw';

/**
 * Every save/load round trip in one table. Each row builds a live engine, saves it, loads it
 * back through JSON, and asserts what survived. The rows were six files, one per bug found:
 *
 * - ground piles are keyed plane-qualified (ARCHITECTURE.md §5); `getAllGroundItems()` once
 *   split that key on ',' alone, so x parsed as NaN and every dropped item was lost on load.
 * - the heal carry (`Actor.healCarry`, Mirror Hide's `healingReceivedMultiplier`) survives, so
 *   a load or a bug-report checkpoint heals as the live run did (§2 Bug-Report Replay).
 * - carried items (found by the soak harness): Save and exit -> Continue brought every item back
 *   without its definitionId and every stack back as a single item.
 * - monster definition fields, catch-up scale and pursuit; an NPC's worn sprite; the cleared-floor
 *   respawn timer.
 */

/** A save, as written to storage and read back. */
const throughJson = (save: SaveData): SaveData => JSON.parse(JSON.stringify(save));

/** Load a save (copied through JSON first) with the shipping pack's manifest, or with none. */
const load = (save: SaveData, withManifest = true): GameEngine =>
  (withManifest ? deserializeGame(throughJson(save), cotwManifest) : deserializeGame(throughJson(save))).engine;

/** Serialize a live engine, send it through JSON and load it back. */
const roundTrip = (engine: GameEngine, profile?: Parameters<typeof serializeGame>[1], withManifest = true): GameEngine =>
  load(serializeGame(engine, profile), withManifest);

function newCharacter(name: string, options: Parameters<ProfileManager['createCharacter']>[1]) {
  const pm = new ProfileManager(new MemoryStorage(), cotwManifest);
  return pm.createCharacter(name, options);
}

function buildBareEngine() {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 1 } });
  return { map, engine: new GameEngine({ map, player, seed: 99 }) };
}

const carried = (engine: GameEngine) =>
  engine.player.inventory
    .getAllCarriedItems()
    .map((i) => ({ id: i.id, name: i.name, definitionId: i.definitionId, quantity: i.quantity, parentId: i.parentId }))
    .sort((a, b) => a.id.localeCompare(b.id));

const def = (id: string) => cotwManifest.items.find((d) => d.id === id)!;

const rows: ReadonlyArray<readonly [string, () => void]> = [
  // Ground items
  [
    'ground items: reports real coordinates for every pile, never NaN',
    () => {
      const { map } = buildBareEngine();
      map.addItemAt(6, 7, new Item({ id: 'rock-1', name: 'Rock', category: 'misc', weight: 10, bulk: 10 }));

      const piles = map.getAllGroundItems();

      expect(piles).toHaveLength(1);
      expect(piles[0].x).toBe(6);
      expect(piles[0].y).toBe(7);
      expect(Number.isNaN(piles[0].x)).toBe(false);
    },
  ],
  [
    'ground items: restores a dropped item at the same tile',
    () => {
      const { map, engine } = buildBareEngine();
      map.addItemAt(6, 7, new Item({ id: 'rock-1', name: 'Rock', category: 'misc', weight: 10, bulk: 10 }));

      // No profile and no manifest, as before: the manifest-less load path stays covered.
      const restored = roundTrip(engine, undefined, false);

      expect(restored.map.getItemsAt(6, 7).map((i) => i.id)).toEqual(['rock-1']);
    },
  ],

  // Heal carry
  [
    'heal carry: a hero in Mirror Hide heals the same after a load as without one',
    () => {
      const { engine, profile } = newCharacter('Mender', { seed: 4 });
      const hide = new Item({ id: 'mirror-hide', name: 'Mirror Hide', category: 'helmet', slot: 'head', weight: 100, bulk: 100, identified: true });
      hide.addModifier({ id: 'c-mirror', name: 'Mirror Hide', alignment: 'chaotic', category: 'chaotic', healingReceivedMultiplier: 0.5 });
      engine.player.inventory.paperdoll.equip(hide, 'head');
      engine.player.hp = 10;
      expect(engine.player.heal(1)).toBe(0); // half a point, carried

      const loaded = roundTrip(engine, profile);

      expect(loaded.player.hp).toBe(engine.player.hp);
      const live = engine.player.heal(1);
      const reloaded = loaded.player.heal(1);
      expect(live).toBe(1);
      expect(reloaded).toBe(live);
      expect(loaded.player.hp).toBe(engine.player.hp);
    },
  ],
  [
    'carried items: a monster whose pack is past its limits keeps every item',
    () => {
      const { engine, profile } = newCharacter('Hauler', { seed: 4 });
      const foe = new Monster({ id: 'heavy-foe', name: 'foe', position: { x: engine.player.x + 3, y: engine.player.y }, stats: { hp: 20, maxHp: 20, attack: 1, defense: 0 } });
      engine.map.addEntity(foe);
      const boulder = (id: string) => new Item({ id, name: 'Boulder', category: 'misc', weight: 1e9, bulk: 1e9 });
      foe.inventory.primaryPack.insertItem(boulder('boulder-1'));
      foe.inventory.primaryPack.insertItem(boulder('boulder-2'));

      const loaded = roundTrip(engine, profile);
      const items = (loaded.map.getEntityById('heavy-foe') as Monster).getItems().map((i) => i.id).sort();
      expect(items).toEqual(['boulder-1', 'boulder-2']);
    },
  ],
  [
    'heal carry: a monster and a companion keep their carry too',
    () => {
      const { engine, profile } = newCharacter('Mender', { seed: 4 });
      const foe = new Monster({ id: 'carry-foe', name: 'foe', position: { x: engine.player.x + 3, y: engine.player.y }, stats: { hp: 20, maxHp: 20, attack: 1, defense: 0 } });
      engine.map.addEntity(foe);
      foe.restoreHealCarry(0.25);
      const hound = new Companion({
        id: 'carry-hound',
        name: 'Hound',
        position: { x: engine.player.x + 1, y: engine.player.y },
        stats: { hp: 20, maxHp: 20, attack: 3, defense: 1 },
        speed: 100,
        companionDefinitionId: 'hound',
        packWeightCapacity: 10_000,
        packBulkCapacity: 10_000,
      } as never);
      engine.addEntity(hound);
      engine.companion = hound;
      hound.restoreHealCarry(0.75);

      const save = throughJson(serializeGame(engine, profile));
      expect(save.map.monsters?.find((m) => m.id === 'carry-foe')?.healCarry).toBe(0.25);
      expect(save.companion?.healCarry).toBe(0.75);

      const loaded = load(save);
      expect((loaded.map.getEntityById('carry-foe') as Monster).healCarryValue).toBe(0.25);
      expect(loaded.companion?.healCarryValue).toBe(0.75);
    },
  ],
  [
    'heal carry: writes no field for a carry of 0, and a save without one loads with 0',
    () => {
      const { engine, profile } = newCharacter('Mender', { seed: 4 });
      const save = throughJson(serializeGame(engine, profile));
      expect(save.player).not.toHaveProperty('healCarry');
      for (const m of save.map.monsters ?? []) expect(m).not.toHaveProperty('healCarry');

      const loaded = load(save);
      expect(loaded.player.healCarryValue).toBe(0);
    },
  ],

  // Carried items
  [
    'carried items: keeps definitionId and stack size, in the pack and on the belt',
    () => {
      const { engine, profile } = newCharacter('Stacker', { manifest: cotwManifest });
      const flasks = engine.player.inventory.getAllCarriedItems().filter((i) => i.definitionId === 'hearth_broth_flask');
      // The kit puts one flask in the pack and one on the belt: two stacks of one kind.
      expect(flasks).toHaveLength(2);
      flasks[0].quantity = 4;
      flasks[1].quantity = 2;

      const before = carried(engine);
      const after = carried(roundTrip(engine, profile));

      expect(after).toEqual(before);
      expect(after.filter((i) => i.definitionId === 'hearth_broth_flask').map((i) => i.quantity).sort()).toEqual([2, 4]);
    },
  ],
  [
    'carried items: keeps a stack the player split as two stacks in the same container',
    () => {
      const { engine, profile } = newCharacter('Stacker', { manifest: cotwManifest });
      const pack = engine.player.inventory.primaryPack;
      const flask = pack.getItems().find((i) => i.definitionId === 'hearth_broth_flask')!;
      flask.quantity = 4;
      const split = engine.commandBus.dispatch({ type: 'split_stack', payload: { itemId: flask.id, amount: 1 } });
      expect(split.success).toBe(true);

      const flasksIn = (e: GameEngine) =>
        e.player.inventory.primaryPack
          .getItems()
          .filter((i) => i.name === flask.name)
          .map((i) => i.quantity)
          .sort();
      expect(flasksIn(engine)).toEqual([1, 3]);
      expect(flasksIn(roundTrip(engine, profile))).toEqual([1, 3]);
    },
  ],
  [
    'carried items: gives back the definition fields a save leaves out, as a new item has them',
    () => {
      const { engine, profile } = newCharacter('Stacker', { manifest: cotwManifest });
      // Two-handed, with reach: lying underfoot, so the pack's capacity doesn't matter.
      const spear = createScaledItem(def('skraeling_ice_spear'), 'spear-1', 1, () => 0.5);
      engine.map.addItemAt(engine.player.x, engine.player.y, spear);
      const signet = createScaledItem(def('rime_signet_of_the_hollows'), 'signet-1', 1, () => 0.5);
      engine.map.addItemAt(engine.player.x, engine.player.y, signet);

      const loaded = roundTrip(engine, profile);

      // The kit's poultice has no potionType: rebuilt from that alone, it cured nothing.
      const poultice = loaded.player.inventory.getAllCarriedItems().find((i) => i.definitionId === 'birch_tar_poultice');
      expect(poultice).toBeInstanceOf(PotionItem);
      expect((poultice as PotionItem).effects).toEqual(def('birch_tar_poultice').potionConfig!.effects);

      const loadedSpear = loaded.map.getItemsAt(engine.player.x, engine.player.y).find((i) => i.id === 'spear-1')!;
      expect(loadedSpear.twoHanded).toBe(true);

      const loadedSignet = loaded.map.getItemsAt(engine.player.x, engine.player.y).find((i) => i.id === 'signet-1')!;
      expect(loadedSignet.hooks).toEqual(def('rime_signet_of_the_hollows').hooks);
    },
  ],
  [
    'carried items: gives an item from an older save, written without definitionId, its definition by name',
    () => {
      const { engine, profile } = newCharacter('Stacker', { manifest: cotwManifest });
      const before = carried(engine);
      const save = serializeGame(engine, profile);
      const strip = (node: SerializedItemNode | null) => {
        if (!node) return;
        delete node.definitionId;
        if (node.isContainer) node.items.forEach(strip);
      };
      strip(save.player.inventory.primaryPack);
      Object.values(save.player.inventory.paperdoll).forEach(strip);

      const after = carried(load(save));

      expect(after.map((i) => i.definitionId)).toEqual(before.map((i) => i.definitionId));
      expect(after.some((i) => i.definitionId === 'hearth_broth_flask')).toBe(true);
    },
  ],
  [
    "carried items: loads an older save's quality labels as normal, and a cursed relic bound by its family",
    () => {
      const { engine, profile } = newCharacter('Stacker', { manifest: cotwManifest });
      // Underfoot: the cleaver is too heavy for the pack, and the ground is saved the same way.
      const cleaver = createScaledItem(def('rot_porous_cleaver'), 'cleaver-1', 36, () => 0.5);
      cleaver.modifiers = [];
      const spear = createScaledItem(def('skraeling_ice_spear'), 'spear-legacy', 1, () => 0.5);
      engine.map.addItemAt(engine.player.x, engine.player.y, cleaver);
      engine.map.addItemAt(engine.player.x, engine.player.y, spear);
      const save = serializeGame(engine, profile);
      const underfoot = save.map.groundItems.flatMap((tile) => tile.items);
      for (const node of underfoot) {
        if (node.id === 'cleaver-1') {
          node.quality = 'cursed';
          delete node.modifiers;
        }
        // A save from before ranged weapons were removed may carry a rangedConfig on an item: it is ignored.
        if (node.id === 'spear-legacy') Object.assign(node, { quality: 'enchanted', rangedConfig: { range: 6, ammoType: 'arrow' } });
      }

      const loaded = load(save);
      const after = loaded.map.getItemsAt(loaded.player.x, loaded.player.y);
      const loadedCleaver = after.find((i) => i.id === 'cleaver-1')!;
      const loadedSpear = after.find((i) => i.id === 'spear-legacy')!;
      expect(loadedSpear.quality).toBe('normal');
      expect(loadedSpear).not.toHaveProperty('rangedConfig');
      expect(loadedCleaver.quality).toBe('normal');
      expect(loadedCleaver.modifiers.map((m) => m.name)).toEqual(['Blighted']);
      expect(loadedCleaver.isBound()).toBe(true);
    },
  ],

  // Monster definition fields
  [
    'monsters: restores loot tables and other definition-only fields on every floor',
    () => {
      const { engine, profile } = newCharacter('Looter', { manifest: cotwManifest });
      engine.changeFloor(2);
      engine.changeFloor(3); // floor 2 is now a stored floor

      const loaded = roundTrip(engine, profile);

      const maps = [loaded.map, loaded.storedFloors.get(2)];
      let checked = 0;
      for (const map of maps) {
        for (const m of map?.getAllEntities() ?? []) {
          if (!(m instanceof Monster)) continue;
          const monsterDef = loaded.registries.monsters.get(m.definitionId);
          if (!monsterDef?.lootTable?.length) continue;
          expect(m.lootTable).toHaveLength(monsterDef.lootTable.length);
          expect(m.onHitAffliction).toEqual(monsterDef.onHitAffliction);
          checked++;
        }
      }
      // Floors 2 and 3 always hold monsters with loot tables; guard against a vacuous pass.
      expect(checked).toBeGreaterThan(0);
    },
  ],
  [
    "monsters: restores a monster's hooks",
    () => {
      const { engine, profile } = newCharacter('Hooker', { manifest: cotwManifest });
      const monsterDef = cotwManifest.monsters.find((d) => d.hooks?.length)!;
      engine.addEntity(createScaledMonster(monsterDef, 'hooked-1', { x: engine.player.x + 1, y: engine.player.y }, 1));

      const loaded = roundTrip(engine, profile);

      const monster = loaded.map.getAllEntities().find((e) => e.id === 'hooked-1') as Monster;
      expect(monster.hooks).toEqual(monsterDef.hooks);
    },
  ],
  [
    'monsters: keeps how far floor catch-up has scaled a monster, so a reload cannot compound it',
    () => {
      const { engine, profile } = newCharacter('Returner', { manifest: cotwManifest });
      const veteran = createScaledMonster(cotwManifest.monsters[0], 'veteran-1', { x: engine.player.x + 1, y: engine.player.y }, 1);
      veteran.catchUpScale = 1.25;
      engine.addEntity(veteran);

      const loaded = roundTrip(engine, profile);

      expect((loaded.map.getAllEntities().find((e) => e.id === 'veteran-1') as Monster).catchUpScale).toBe(1.25);
    },
  ],
  [
    'monsters: keeps where a hunter last saw the hero, and its search',
    () => {
      const { engine, profile } = newCharacter('Hunted', { manifest: cotwManifest });
      const hunter = createScaledMonster(cotwManifest.monsters[0], 'hunter-1', { x: engine.player.x + 1, y: engine.player.y }, 1);
      hunter.pursuit = { x: 4, y: 7, searchTurns: 3, searching: true };
      engine.addEntity(hunter);

      const loaded = roundTrip(engine, profile);

      expect((loaded.map.getAllEntities().find((e) => e.id === 'hunter-1') as Monster).pursuit).toEqual({ x: 4, y: 7, searchTurns: 3, searching: true });
    },
  ],

  // NPC sprite
  [
    'npc sprite: keeps the sprite of whoever stands in another’s place',
    () => {
      const { engine, profile } = newCharacter('Keeper', { seed: 8 });
      engine.changeFloor(2);
      const { width, height } = engine.map;
      const [at, beside] = Array.from({ length: width * height }, (_, i) => ({ x: i % width, y: Math.floor(i / width) }))
        .filter((p) => engine.map.isPassable(p.x, p.y) && !engine.map.getEntityAt(p.x, p.y));
      engine.map.addEntity(new NPC({ id: 'stand-in', name: 'Eir', role: 'villager', position: at, spriteKey: 'prologue-eir' }));
      engine.map.addEntity(new NPC({ id: 'plain', name: 'Leif', role: 'villager', position: beside }));

      const loaded = roundTrip(engine, profile);

      expect((loaded.map.getEntityById('stand-in') as NPC).spriteKey).toBe('prologue-eir');
      expect((loaded.map.getEntityById('plain') as NPC).spriteKey).toBeUndefined();
    },
  ],

  // Respawn timer
  [
    'respawn timer: a reload on a cleared floor does not respawn at once',
    () => {
      const { engine, profile } = newCharacter('Clearer', { seed: 8 });
      engine.changeFloor(2);
      for (const m of engine.map.getAllEntities()) if (m instanceof Monster && m !== engine.companion) engine.removeEntity(m);
      // Cleared at floor turn 100; 10 turns later, well inside the 60-turn interval.
      engine.map.floorTurnCount = 100;
      engine.floorManager.checkClearedFloorRespawn(engine);
      expect(engine.map.isCleared).toBe(true);
      engine.map.floorTurnCount = 110;

      const loaded = roundTrip(engine, profile);

      expect(loaded.floorManager.checkClearedFloorRespawn(loaded)).toHaveLength(0);
    },
  ],
  [
    'quick bar: a spell the hero bound to two keys stays on both',
    () => {
      const { engine } = newCharacter('Twice', { seed: 4 });
      const spell = cotwManifest.spells![3].id;
      engine.player.learnSpell(spell);
      engine.player.setQuickSpell(1, spell);
      engine.player.setQuickSpell(6, spell);

      expect(roundTrip(engine).player.quickSpells).toEqual(engine.player.quickSpells);
    },
  ],
  [
    'monsters: a raised foe and a summoned ally still drop no loot after a load',
    () => {
      const { engine } = newCharacter('Raiser', { seed: 4 });
      engine.changeFloor(1);
      const { player } = engine;
      // An ogre's table always pays, so a second payment can't hide behind a roll.
      const foe = Monster.createFromDefinition('ogre', 'foe', { x: player.x + 1, y: player.y }, engine.registries);
      engine.addEntity(foe);
      foe.statusManager.applyStatus({ type: 'rises_when_slain', duration: 10, potency: 50 });
      DeathResolver.resolveDeath(engine, player, foe);
      SpellPipeline.executeSummonEffect(engine, player, { type: 'summon', monsterId: 'ogre', duration: 50, friendly: true });

      const loaded = roundTrip(engine);
      const allies = loaded.map.getAllEntities().filter((e): e is Monster => e instanceof Monster && e.faction === 'player');
      const onTheGround = () => loaded.map.getAllGroundItems().reduce((n, pile) => n + pile.items.length, 0);
      const before = onTheGround();
      for (const ally of allies) DeathResolver.resolveDeath(loaded, undefined, ally);

      expect({ allies: allies.length, newDrops: onTheGround() - before }).toEqual({ allies: 2, newDrops: 0 });
    },
  ],
];

describe('save/load round trips', () => {
  it.each(rows)('%s', (_name, run) => {
    run();
  });
});
