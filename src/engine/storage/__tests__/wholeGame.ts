import { ProfileManager, MemoryStorage } from '../profile-manager';
import { GameEngine } from '../../engine';
import type { Monster } from '../../entities/monster';
import { Companion } from '../../entities/companion';
import { NPC } from '../../entities/npc';
import type { WandItem } from '../../items/consumables';
import type { Item } from '../../items/item';
import { createDungeonChest, createScaledItem } from '../../dungeon/lootSpawner';
import { createScaledMonster } from '../../dungeon/spawner';
import { addCurrencyToPlayer } from '../../economy/currency';
import { addExtraSlot } from '../../magic/grimoires';
import { SpellPipeline } from '../../magic/spellPipeline';
import { DeathResolver } from '../../combat/deathResolver';
import { WaitAction } from '../../actions/wait';
import { TrapInstance } from '../../dungeon/traps';
import { cotwManifest } from '../../../content/cotw';

/** A played game that moves most of the state a save keeps off its default, for the tests of saves. */

const itemDef = (id: string) => cotwManifest.items.find((d) => d.id === id)!;
const monsterDef = (id: string) => cotwManifest.monsters.find((d) => d.id === id)!;
export const must = <T>(value: T, what: string): NonNullable<T> => {
  if (!value) throw new Error(`The scenario no longer works: ${what}.`);
  return value;
};

export function order(engine: GameEngine, type: string, payload: Record<string, unknown> = {}): void {
  const { success, message } = engine.commandBus.dispatch({ type, payload });
  must(success, `${type} ${JSON.stringify(payload)}: ${message}`);
}

export const make = (engine: GameEngine, id: string, floor: number, rng = engine.rng): Item =>
  createScaledItem(itemDef(id), `whole-${id}-${floor}`, floor, rng, cotwManifest.itemFamilies);

export function wait(engine: GameEngine, turns: number): void {
  for (let i = 0; i < turns; i++) engine.handlePlayerAction(new WaitAction(engine.player));
}

/** The hero whose game it is, in town on the first turn. */
export function createWholeHero(storage = new MemoryStorage()) {
  const manager = new ProfileManager(storage, cotwManifest);
  const hero = manager.createCharacter('Whole', {
    seed: 4711,
    gender: 'female',
    difficulty: 'hard',
    maxFloor: 36,
    attributes: { strength: 17, intelligence: 13, constitution: 16, dexterity: 12 },
  });
  return { manager, ...hero };
}

/** Town: trade, the bank, the pacts, the companion, the hero's training. */
export function liveInTown(engine: GameEngine): void {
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
export function liveBelow(engine: GameEngine): void {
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
