import { describe, it, expect, vi } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { Item } from '../../items/item';
import { ScrollItem } from '../../items/consumables';
import { WaitAction } from '../../actions/wait';
import { MovementAction } from '../../actions/movement';
import { MeleeAttackAction, WindUpExecuteAction } from '../../actions/combat';
import { ReadScrollAction } from '../../actions/spell-actions';
import { applyConsequences } from '../../actions/choiceAction';
import { TrapInstance } from '../../dungeon/traps';
import { applyImpulse } from '../impulse';
import { DeathResolver } from '../deathResolver';
import { cotwManifest } from '../../../content/cotw';

/**
 * Whole-codebase review, 2026-10-06, area 3 (combat / magic / status): regression guards for
 * the findings fixed since. R-cmbt-1, -2, -7 and -8: a death from a status tick while
 * paralysed, a choice consequence, a trap stepped on while poisoned or an ice slide ends the
 * run once, with its cause. R-cmbt-3: a death the hero's last stand refuses leaves the hero
 * on the map after a chasm plunge. R-cmbt-4, -5 and -6: wind-ups, bonusDamage hooks and
 * poison and burning ticks go through the victim's affinity. R-cmbt-11: a Scroll of Identify
 * read with nothing to identify is kept, and costs no turn. R-cmbt-13: a kill a hook makes resolves once.
 * R-cmbt-14: an attacker killed by melee reflection or a retaliation hook stops attacking, and a bite that kills
 * the hero as it dies still ends the run. R-cmbt-15: a paralysed hero's turns still run the
 * environmental updates.
 */

function make(playerHp = 100, size = 14) {
  const map = new GameMap(size, size, TILES.FLOOR);
  const player = new Player({
    id: 'hero',
    name: 'Hero',
    position: { x: 3, y: 3 },
    stats: { hp: playerHp, maxHp: 100, attack: 10, defense: 0 },
  });
  map.addEntity(player);
  const engine = new GameEngine({ map, player, seed: 7 });
  return { map, player, engine };
}

function mon(id: string, x: number, y: number, hp = 30, extra: Record<string, unknown> = {}): Monster {
  return new Monster({
    id,
    name: id,
    position: { x, y },
    stats: { hp, maxHp: hp, attack: 10, defense: 0 },
    speed: 100,
    definitionId: id,
    aiType: 'melee',
    ...extra,
  } as never);
}

function weapon(opts: Record<string, unknown>): Item {
  return new Item({
    id: 'w',
    name: 'Test Blade',
    unidentifiedName: 'Blade',
    category: 'weapon',
    slot: 'mainHand',
    weight: 100,
    bulk: 100,
    stats: { attackBonus: 3 },
    identified: true,
    ...opts,
  } as never);
}

describe('R-cmbt-1 · a paralysed hero killed by a status tick is resolved (engine.ts paralysis branch)', () => {
  it('a poisoned, paralysed hero at 2 HP who waits ends the run as fallen', () => {
    const { player, engine } = make(2);
    player.statusManager.applyStatus({ type: 'paralysis', duration: 3 }, [], player, engine);
    player.statusManager.applyStatus({ type: 'poison', duration: 5, potency: 3 }, [], player, engine);

    engine.handlePlayerAction(new WaitAction(player));

    expect(player.isAlive()).toBe(false);
    expect(engine.gameState.runStatus).toBe('fallen');
  });
});

describe('R-cmbt-2 · a damagePlayer choice consequence that kills ends the run', () => {
  it('a 15 HP consequence on a 5 HP hero ends the run as fallen', () => {
    const { player, engine } = make(5);

    applyConsequences([{ type: 'damagePlayer', amount: 15 }] as never, engine, player);

    expect(player.isAlive()).toBe(false);
    expect(engine.gameState.runStatus).toBe('fallen');
  });
});

describe('R-cmbt-3 · a chasm plunge leaves a hero whose death is refused (Einherjar) on the map', () => {
  it('a hero whose last stand refuses the death is still on the map afterwards', () => {
    const { map, player, engine } = make(50);
    (player as unknown as { perkModifiers: unknown[] }).perkModifiers.push({
      id: 'perk:einherjar',
      name: 'Einherjar',
      alignment: 'positive',
      category: 'blessed',
      lastStandPerFloor: true,
    });
    map.setTile(4, 3, TILES.CHASM);
    const brute = mon('brute', 2, 3, 100);
    map.addEntity(brute);

    applyImpulse(engine, brute, player, 1, 0, 2);

    expect(player.isAlive()).toBe(true); // the last stand held
    expect(map.getEntityById(player.id)).toBe(player); // and the hero is still on the map
  });
});

describe('R-cmbt-4 · a telegraphed wind-up ability deals the element it declares', () => {
  const surgeLoss = (affinity?: string) => {
    const { map, player, engine } = make();
    if (affinity) (player as unknown as { elementalResistances: Record<string, string> }).elementalResistances.fire = affinity;
    const shaman = mon('shaman', 6, 3);
    map.addEntity(shaman);

    new WindUpExecuteAction(shaman, { x: 3, y: 3 }, 'Hellfire Surge', 2.2, {
      targetTiles: [{ x: 3, y: 3 }],
      element: 'fire',
    }).perform(engine);

    return { lost: 100 - player.hp, messages: engine.messages };
  };

  it('a fire wind-up does nothing to a fire-immune hero', () => {
    const { lost, messages } = surgeLoss('immune');
    expect(lost).toBe(0);
    expect(messages.some((m) => m.includes('unharmed by the fire'))).toBe(true);
  });

  it('a fire-resistant hero takes half of what an unprotected one does', () => {
    expect(surgeLoss().lost).toBe(22);
    expect(surgeLoss('resistant').lost).toBe(11);
  });
});

describe('R-cmbt-5 · an elemental bonusDamage hook goes through the target’s affinity', () => {
  const hookLoss = (withHook: boolean, fire: string) => {
    const { map, player, engine } = make();
    const w = weapon(
      withHook ? { hooks: [{ event: 'onHit', chance: 1, action: { type: 'bonusDamage', amount: 9, element: 'fire' } }] } : {}
    );
    player.inventory.primaryPack.addItem(w);
    player.inventory.equipFromPack(w.id);
    const imp = mon('imp', 4, 3, 200, { resistances: { fire } });
    map.addEntity(imp);
    new MeleeAttackAction(player, imp).perform(engine);
    return 200 - imp.hp;
  };

  it('a fire bonusDamage hook adds nothing against a fire-immune monster', () => {
    expect(hookLoss(true, 'immune')).toBe(hookLoss(false, 'immune'));
  });

  it('a fire-weak monster takes half as much again from the hook (9 becomes 14)', () => {
    expect(hookLoss(true, 'weak') - hookLoss(false, 'weak')).toBe(14);
  });
});

describe('R-cmbt-6 · poison and burning ticks go through the victim’s affinity', () => {
  it('a poison-immune hero takes no damage from a poison tick', () => {
    const { player, engine } = make();
    (player as unknown as { elementalResistances: Record<string, string> }).elementalResistances.poison = 'immune';
    player.statusManager.applyStatus({ type: 'poison', duration: 5, potency: 4 }, [], player, engine);

    engine.handlePlayerAction(new WaitAction(player));

    expect(100 - player.hp).toBe(0);
    expect(engine.messages.some((m) => m.includes('periodic poison damage'))).toBe(false);
  });

  it('a poison-resistant sleeping monster takes half of each tick and sleeps on', () => {
    const { map, engine } = make();
    const rat = mon('rat', 10, 10, 30, { resistances: { poison: 'resistant' }, aiState: 'sleeping' });
    map.addEntity(rat);
    rat.statusManager.applyStatus({ type: 'poison', duration: 5, potency: 4 }, [], rat, engine);

    rat.statusManager.tick(rat, engine);

    expect(30 - rat.hp).toBe(2);
    expect(rat.aiState).toBe('sleeping');
  });

  it('a fire-resistant monster burning at 6 takes 3 a turn (the cotw burning status)', () => {
    const { map, engine } = make();
    const imp = mon('imp', 10, 10, 30, { resistances: { fire: 'resistant' } });
    map.addEntity(imp);
    const burning = cotwManifest.statusHandlers?.burning;
    expect(burning?.onTick).toBeDefined();

    const res = burning!.onTick!(imp, { type: 'burning', duration: 4, potency: 6 } as never, engine);

    expect(res.damageTaken).toBe(3);
  });
});

describe('R-cmbt-7 · a hero killed by their own action while poisoned dies once', () => {
  it('a poisoned hero stepping on a lethal pit trap triggers exactly one death', () => {
    const { map, player, engine } = make(3);
    player.dexterity = 5; // no leaping clear
    player.statusManager.applyStatus({ type: 'poison', duration: 5, potency: 2 }, [], player, engine);
    map.addTrap(new TrapInstance({ id: 't', type: 'pit', x: 4, y: 3, damage: 10 }));
    let deaths = 0;
    engine.gameState.onStateChanged = () => {
      deaths += 1;
    };

    engine.handlePlayerAction(new MovementAction(player, 1, 0));

    expect(player.isAlive()).toBe(false);
    expect(deaths).toBe(1);
    expect(engine.gameState.killerName).toBe('a pit trap');
  });
});

describe('R-cmbt-8 · an ice-slide death carries its cause', () => {
  it('a hero killed by a wall splat after sliding on ice is not "Slain by Mortal Wounds"', () => {
    const { map, player, engine } = make(1);
    map.setTile(6, 3, TILES.WALL);
    engine.surfaces.setSurface(4, 3, 'ice_sheet', 5);

    engine.handlePlayerAction(new MovementAction(player, 1, 0));

    expect(player.isAlive()).toBe(false);
    expect(engine.gameState.killerName).not.toBe('Mortal Wounds');
  });
});

describe('R-cmbt-11 · reading a Scroll of Identify with nothing to identify keeps the scroll', () => {
  it('the scroll stays in the pack when the cast fails for lack of a target', () => {
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 2 } });
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player, manifest: cotwManifest });
    const scroll = new ScrollItem({ id: 'scroll-id', name: 'Scroll of Identify', spellId: 'identify', identified: true });
    player.inventory.primaryPack.addItem(scroll);

    const res = new ReadScrollAction(player, scroll).perform(engine);

    expect(res.success).toBe(false); // nothing to identify: the cast fails
    expect(player.inventory.findItemById(scroll.id)).toBe(scroll); // and the scroll is still there
  });

  it('the refused read is no turn: the hero keeps its energy (§4)', () => {
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 2 } });
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player, manifest: cotwManifest, seed: 7 });
    const scroll = new ScrollItem({ id: 'scroll-id', name: 'Scroll of Identify', spellId: 'identify', identified: true });
    player.inventory.primaryPack.addItem(scroll);
    player.energy = 100;
    const turn = engine.turnCount;

    const res = engine.handlePlayerAction(new ReadScrollAction(player, scroll));

    expect(res.message).toBe('You have no unidentified items to decipher.');
    expect(res.cost).toBe(0);
    expect(engine.turnCount).toBe(turn);
    expect(player.energy).toBe(100);
  });
});

describe('R-cmbt-13 · no affix block runs on a defender a hook already killed: the kill resolves once', () => {
  it('one blow that kills through its hook emits one entity_killed event', () => {
    const { map, player, engine } = make();
    const w = weapon({
      elementalAffix: { element: 'cold', bonusDamage: 5, name: 'of Cold' },
      hooks: [{ event: 'onHit', chance: 1, action: { type: 'bonusDamage', amount: 50, element: 'fire' } }],
    });
    player.inventory.primaryPack.addItem(w);
    player.inventory.equipFromPack(w.id);
    const goblin = mon('goblin', 4, 3, 20, { xpValue: 10 });
    map.addEntity(goblin);
    const killed: string[] = [];
    engine.onGameEvent = (e) => {
      if (e.type === 'entity_killed') killed.push(String(e.targetId));
    };

    new MeleeAttackAction(player, goblin).perform(engine);

    expect(killed).toEqual(['goblin']);
  });
});

describe("a weapon's element that lands the killing blow", () => {
  it('is the element the death resolves with, for a kill rite to read', () => {
    const { map, player, engine } = make();
    const w = weapon({ elementalAffix: { element: 'cold', bonusDamage: 500, name: 'of Cold' } });
    player.inventory.primaryPack.addItem(w);
    player.inventory.equipFromPack(w.id);
    const goblin = mon('goblin', 4, 3, 200);
    map.addEntity(goblin);
    const resolved = vi.spyOn(DeathResolver, 'resolveDeath');

    const res = new MeleeAttackAction(player, goblin).perform(engine);

    expect(res.message).toMatch(/bursts with cold for \d+ bonus damage! goblin is slain!$/);
    expect(resolved).toHaveBeenCalledOnce();
    expect(resolved.mock.calls[0]).toContainEqual(expect.objectContaining({ damageElement: 'cold' }));
    resolved.mockRestore();
  });
});

describe('an attacker that sacred ground kills as it strikes', () => {
  it('lands no blow', () => {
    const { map, player, engine } = make(3);
    const ring = new Item({ id: 'r', name: 'Hel Ring', category: 'ring', slot: 'ring1', weight: 1, bulk: 1, identified: true });
    ring.addModifier({ id: 'hel', name: 'Hel', alignment: 'negative', category: 'hexed', sacredGroundBurn: 5 });
    player.inventory.paperdoll.restore(ring, 'ring1');
    map.setTile(3, 3, { ...TILES.FLOOR, sacred: true });
    const goblin = mon('goblin', 4, 3);
    map.addEntity(goblin);

    expect(new MeleeAttackAction(player, goblin).perform(engine).message).toBe('Hero was consumed by holy ground!');
    expect(player.isAlive()).toBe(false);
    expect(goblin.hp).toBe(30);
  });
});

describe('R-cmbt-14 · an attacker killed by melee reflection stops attacking', () => {
  it('a rat slain by the reflected share of its own bite does not poison the hero', () => {
    const { map, player, engine } = make();
    const hide = new Item({
      id: 'h',
      name: 'Mirror Hide',
      unidentifiedName: 'x',
      category: 'armor',
      slot: 'torso',
      weight: 100,
      bulk: 100,
      stats: { defenseBonus: 0 },
      identified: true,
      wornEffects: { reflectMeleePercent: 5 },
    } as never);
    player.inventory.primaryPack.addItem(hide);
    player.inventory.equipFromPack(hide.id);
    const rat = mon('rat', 4, 3, 1, { onHitAffliction: { type: 'poison', chance: 1, duration: 5, potency: 2 } });
    map.addEntity(rat);

    new MeleeAttackAction(rat, player).perform(engine);

    expect(rat.isAlive()).toBe(false); // the reflection killed it
    expect(player.statusManager.hasStatus('poison')).toBe(false);
  });

  it('a bite that kills the hero as the reflection kills the rat still ends the run', () => {
    const { map, player, engine } = make(1);
    const hide = new Item({
      id: 'h',
      name: 'Mirror Hide',
      unidentifiedName: 'x',
      category: 'armor',
      slot: 'torso',
      weight: 100,
      bulk: 100,
      stats: { defenseBonus: 0 },
      identified: true,
      wornEffects: { reflectMeleePercent: 5 },
    } as never);
    player.inventory.primaryPack.addItem(hide);
    player.inventory.equipFromPack(hide.id);
    const rat = mon('rat', 4, 3, 1);
    map.addEntity(rat);

    new MeleeAttackAction(rat, player).perform(engine);

    expect(rat.isAlive()).toBe(false);
    expect(engine.gameState.runStatus).toBe('fallen');
    expect(engine.gameState.killerName).toBe('rat');
  });

  it('a rat slain by a retaliation hook mid-bite does not poison the hero either', () => {
    const { map, player, engine } = make();
    const hauberk = new Item({
      id: 'h',
      name: 'Dripping Hauberk',
      unidentifiedName: 'x',
      category: 'armor',
      slot: 'torso',
      weight: 100,
      bulk: 100,
      stats: { defenseBonus: 0 },
      identified: true,
      hooks: [{ event: 'onDamageTaken', chance: 1, action: { type: 'bonusDamage', amount: 6, element: 'acid' } }],
    } as never);
    player.inventory.primaryPack.addItem(hauberk);
    player.inventory.equipFromPack(hauberk.id);
    const rat = mon('rat', 4, 3, 1, { onHitAffliction: { type: 'poison', chance: 1, duration: 5, potency: 2 } });
    map.addEntity(rat);

    new MeleeAttackAction(rat, player).perform(engine);

    expect(player.hp).toBeLessThan(100); // the bite landed, so the hook fired
    expect(rat.isAlive()).toBe(false);
    expect(player.statusManager.hasStatus('poison')).toBe(false);
  });
});

describe('R-cmbt-15 · paralysed turns still run the environmental updates', () => {
  it('a lingering fire under a paralysed hero still burns and still decays', () => {
    const { player, engine } = make(100);
    engine.surfaces.setSurface(3, 3, 'fire', 5);
    player.statusManager.applyStatus({ type: 'paralysis', duration: 3 }, [], player, engine);

    for (let i = 0; i < 3; i++) engine.handlePlayerAction(new WaitAction(player));

    const remaining = engine.surfaces.getCell(3, 3)?.surface?.duration ?? 0;
    expect(100 - player.hp).toBeGreaterThan(0);
    expect(remaining).toBeLessThan(5);
  });
});
