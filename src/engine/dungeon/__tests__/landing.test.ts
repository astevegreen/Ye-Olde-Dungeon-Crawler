import { describe, it, expect, vi } from 'vitest';
import { FIXTURE_SPELLS, fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { Item } from '../../items/item';
import type { ItemModifier } from '../../items/modifiers';
import type { GameContentManifest, TrapType } from '../../types/manifest';
import { MeleeAttackAction } from '../../actions/combat';
import { applyImpulse } from '../../combat/impulse';
import { MovementAction } from '../../actions/movement';
import { CastSpellAction } from '../../actions/spell-actions';
import { ManaOverflowManager } from '../../magic/manaOverflow';
import { SpellPipeline } from '../../magic/spellPipeline';
import { TrapInstance } from '../traps';
import { setFlag } from '../../state/worldState';

/**
 * A creature put down on a trap springs it, as a step or a shove does (the owner on 16 Dec 2026:
 * "One rule for every arrival"). The hero may leap clear of any trap but an alarm, so the hero's cases use alarms.
 */

const AT = { x: 10, y: 10 };

function build(manifest: GameContentManifest = fixtureManifest) {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { ...AT }, stats: { hp: 100, maxHp: 100, attack: 10, defense: 0 } });
  map.addEntity(player);
  const engine = new GameEngine({ map, player, manifest });
  const trap = (type: TrapType, x: number, y: number, disarmed = false) => {
    const t = new TrapInstance({ id: `${type}_${x}_${y}`, type, x, y, disarmed });
    map.addTrap(t);
    return t;
  };
  /** The same trap on every tile but the hero's. */
  const trapEverywhere = (type: TrapType) => {
    const traps: TrapInstance[] = [];
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (x !== AT.x || y !== AT.y) traps.push(trap(type, x, y));
    return traps;
  };
  const foe = (x: number, y: number) => {
    const m = new Monster({ id: 'foe', name: 'Foe', position: { x, y }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 }, speed: 100, definitionId: 'raider', aiType: 'melee', xpValue: 1 });
    map.addEntity(m);
    return m;
  };
  const cast = (id: string, x: number, y: number) => SpellPipeline.executeSpell(engine, FIXTURE_SPELLS.find((s) => s.id === id)!, player, { x, y });
  return { engine, map, player, trap, trapEverywhere, foe, cast };
}

function wear(player: Player, modifier: Partial<ItemModifier>, slot: 'fingerLeft' | 'fingerRight' = 'fingerLeft'): void {
  const ring = new Item({ id: `ring_${slot}`, name: 'Ring', category: 'ring', slot, weight: 100, bulk: 100, identified: true });
  ring.addModifier({ id: 'test-mod', name: 'Test Charm', alignment: 'chaotic', category: 'chaotic', ...modifier } as ItemModifier);
  player.inventory.paperdoll.equip(ring, slot);
}

const sprung = (traps: TrapInstance[]) => traps.filter((t) => t.triggered);

describe('landing on a trap by magic springs it', () => {
  it('an aimed blink', () => {
    const { player, trap, cast } = build();
    const alarm = trap('alarm', 13, 12);
    cast('steered_blink', 13, 12);
    expect(player.position).toEqual({ x: 13, y: 12 });
    expect(alarm.triggered).toBe(true);
    expect(alarm.revealed).toBe(true);
  });

  it('a random teleport', () => {
    const { engine, player, trapEverywhere } = build();
    const traps = trapEverywhere('alarm');
    SpellPipeline.teleportEntity(engine, player, 5);
    expect(sprung(traps).map((t) => ({ x: t.x, y: t.y }))).toEqual([player.position]);
  });

  it('a swap, for each creature on the tile it ends on', () => {
    const { player, trap, foe, cast } = build();
    const f = foe(15, 12);
    const alarm = trap('alarm', 15, 12);
    const pit = trap('pit', AT.x, AT.y);
    cast('switch', 15, 12);
    expect(player.position).toEqual({ x: 15, y: 12 });
    expect(alarm.triggered).toBe(true);
    expect(pit.triggered).toBe(true);
    expect(f.hp).toBe(40);
    expect(player.hp).toBe(100);
  });

  it("a Trickster's fling", () => {
    const { engine, player, trapEverywhere } = build();
    wear(player, { blinkEverySteps: 10, blinkRange: [2, 4] });
    engine.modifyWorldCounter('steps:test-mod', 9);
    const traps = trapEverywhere('alarm');
    engine.handlePlayerAction(new MovementAction(player, 1, 0));
    expect(player.position).not.toEqual({ x: 11, y: 10 });
    expect(traps.find((t) => t.x === player.x && t.y === player.y)?.triggered).toBe(true);
  });

  it("a mana surge's throw, told after the throw itself", () => {
    const displace = { kind: 'displace' as const, weight: 1, radius: 4, message: 'Displaced.', blockedMessage: 'Blocked.' };
    const tier = { minDebt: 1, label: 'Surge', color: '#fff', burstRadius: 1, burstDurationMs: 1, outcomes: [displace] };
    const manifest = { ...fixtureManifest, magic: { ...fixtureManifest.magic, overflow: { debtName: 'Debt', tiers: [tier] } } };
    const { engine, player, trapEverywhere } = build(manifest);
    const traps = trapEverywhere('alarm');
    ManaOverflowManager.evaluateOverflow(engine, player, 5);
    expect(sprung(traps).map((t) => ({ x: t.x, y: t.y }))).toEqual([player.position]);
    const said = engine.messages.findIndex((m) => m.includes('Displaced.'));
    expect(said).toBeGreaterThanOrEqual(0);
    expect(engine.messages.findIndex((m) => m.includes('alarm tripwire'))).toBeGreaterThan(said);
  });

  it('a slip aside from an evaded blow (Shadow-Step)', () => {
    const { engine, player, trapEverywhere, foe } = build();
    wear(player, { evadeBlinkRange: 1, evasionBonus: 1 });
    const f = foe(11, 10);
    const traps = trapEverywhere('alarm');
    for (let i = 0; i < 20 && player.x === AT.x && player.y === AT.y; i++) new MeleeAttackAction(f, player).perform(engine);
    expect(player.position).not.toEqual(AT);
    expect(sprung(traps).map((t) => ({ x: t.x, y: t.y }))).toEqual([player.position]);
  });
});

describe("the arrivals that are no spell of the creature's own", () => {
  /** A pit on every tile the creature could come down on, but the rune's own and the hero's. */
  const pitsRound = ({ trap }: ReturnType<typeof build>, rune: { x: number; y: number }) => {
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if ((x !== rune.x || y !== rune.y) && (x !== AT.x || y !== AT.y)) trap('pit', x, y);
  };

  it('a teleport rune sets its victim down on the trap where it comes out', () => {
    const s = build();
    const f = s.foe(4, 5);
    s.trap('teleport', 5, 5);
    pitsRound(s, { x: 5, y: 5 });
    new MovementAction(f, 1, 0).perform(s.engine);
    expect(f.position).not.toEqual({ x: 5, y: 5 });
    expect(f.hp).toBe(40);
  });

  it('a rune never sends anyone onto another armed rune', () => {
    const { engine, trap, foe } = build();
    const f = foe(4, 5);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if ((x !== 15 || y !== 15) && (x !== AT.x || y !== AT.y)) trap('teleport', x, y);
    new MovementAction(f, 1, 0).perform(engine);
    expect(f.position).toEqual({ x: 15, y: 15 });
  });

  it('a shove onto a rune meets the trap and the ground where it comes out once', () => {
    const s = build();
    const f = s.foe(4, 5);
    s.trap('teleport', 5, 5);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (x !== 5 || y !== 5) s.engine.surfaces.setSurface(x, y, 'fire', 5);
    const landOn = vi.spyOn(s.engine.surfaces, 'landOn');
    applyImpulse(s.engine, s.player, f, 1, 0, 1);
    expect(f.position).not.toEqual({ x: 5, y: 5 });
    expect(f.hp).toBeLessThan(50);
    expect(landOn).toHaveBeenCalledTimes(1);
  });

  it('a pull ends where a rune carries its victim off', () => {
    const s = build();
    const f = s.foe(16, 10);
    const runes = [s.trap('teleport', 15, 10)];
    // Every tile but the far corner is taken from the rune's exits by a rune of its own.
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if ((x !== 1 || y !== 1) && (x !== 15 || y !== 10)) runes.push(s.trap('teleport', x, y));
    const hook = { ...FIXTURE_SPELLS.find((sp) => sp.id === 'switch')!, id: 'hook', name: 'Hook', effects: [{ type: 'pull' as const, distance: 5 }] };
    SpellPipeline.executeSpell(s.engine, hook, s.player, { x: 16, y: 10 });
    expect(f.position).toEqual({ x: 1, y: 1 });
    // Dragged on from the corner, it would spring the next one.
    expect(sprung(runes)).toEqual([runes[0]]);
  });

  it('a wall raised under a creature moves it onto the trap beside it', () => {
    const s = build();
    const f = s.foe(14, 10);
    pitsRound(s, { x: 14, y: 10 });
    const cairn = { ...FIXTURE_SPELLS.find((sp) => sp.id === 'steered_blink')!, id: 'cairn', name: 'Cairn', effects: [{ type: 'raise_wall' as const, hp: 30, turns: 15 }] };
    SpellPipeline.executeSpell(s.engine, cairn, s.player, { x: 14, y: 10 });
    expect(s.map.tempWalls.has(14, 10)).toBe(true);
    expect(f.position).not.toEqual({ x: 14, y: 10 });
    expect(f.hp).toBe(40);
  });

  it('a companion the hero trades places with meets the tile the hero left', () => {
    const { engine, player, trap, foe } = build();
    const friend = foe(11, 10);
    friend.setFaction('player');
    const pit = trap('pit', AT.x, AT.y);
    new MovementAction(player, 1, 0).perform(engine);
    expect(player.position).toEqual({ x: 11, y: 10 });
    expect(friend.position).toEqual(AT);
    expect(pit.triggered).toBe(true);
    expect(friend.hp).toBe(40);
    expect(player.hp).toBe(100);
  });
});

describe('what a landing on a trap leaves out', () => {
  it('a disarmed trap stays quiet', () => {
    const { trap, cast } = build();
    const alarm = trap('alarm', 13, 12, true);
    cast('steered_blink', 13, 12);
    expect(alarm.triggered).toBe(false);
  });

  it('a Trap-Dancer springs nothing', () => {
    const { player, trap, cast } = build();
    wear(player, { trapImmune: true });
    const alarm = trap('alarm', 13, 12);
    cast('steered_blink', 13, 12);
    expect(player.position).toEqual({ x: 13, y: 12 });
    expect(alarm.triggered).toBe(false);
  });

  it('a creature a teleport rune carries off does not meet the ground of the tile it left', () => {
    const { engine, trap, foe } = build();
    const f = foe(5, 5);
    trap('teleport', 5, 5);
    engine.surfaces.setSurface(AT.x, AT.y, 'fire', 5);
    trap('teleport', AT.x, AT.y);
    SpellPipeline.swapPlaces(engine, engine.player, f);
    expect(f.position).not.toEqual(AT);
    expect(f.hp).toBe(50);
  });

  it('a creature still on its trap meets the ground there too', () => {
    const { engine, trap, foe } = build();
    const f = foe(15, 12);
    trap('pit', AT.x, AT.y);
    engine.surfaces.setSurface(AT.x, AT.y, 'fire', 5);
    SpellPipeline.swapPlaces(engine, engine.player, f);
    expect(f.position).toEqual(AT);
    expect(f.hp).toBeLessThan(40);
  });
});

describe('a landing that kills the hero', () => {
  /** A hero at 1 HP who can't leap clear of a trap. */
  function doomed(manifest?: GameContentManifest) {
    const s = build(manifest);
    s.player.dexterity = 5;
    s.player.hp = 1;
    const runStates: string[] = [];
    s.engine.gameState.onStateChanged = (status) => void runStates.push(status);
    return { ...s, runStates };
  }

  function expectPitDeath({ engine, player, runStates }: ReturnType<typeof doomed>): void {
    expect(player.isAlive()).toBe(false);
    expect(runStates).toEqual(['fallen']);
    expect(engine.gameState.causeOfDeath).toContain('a pit trap');
  }

  it("a Trickster's fling ends the step there, the death recorded once", () => {
    const s = doomed();
    wear(s.player, { blinkEverySteps: 1, blinkRange: [2, 4] });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (Math.max(Math.abs(x - 11), Math.abs(y - 10)) >= 2) s.trap('pit', x, y);
    s.engine.handlePlayerAction(new MovementAction(s.player, 1, 0));
    expect(s.player.position).not.toEqual({ x: 11, y: 10 });
    expectPitDeath(s);
  });

  it('a swap still puts the other creature down on its own tile', () => {
    const s = doomed();
    const f = s.foe(15, 12);
    s.trap('pit', 15, 12);
    const under = s.trap('pit', AT.x, AT.y);
    s.cast('switch', 15, 12);
    expectPitDeath(s);
    expect(f.position).toEqual(AT);
    expect(under.triggered).toBe(true);
    expect(f.hp).toBe(40);
  });

  it.each([
    ['dies: no surge follows', 1, false],
    ['lives: the surge follows', 100, true],
  ])('a blink on mana debt, and the hero %s', (_case, hp, surged) => {
    const tier = { minDebt: 1, label: 'Surge', color: '#fff', burstRadius: 1, burstDurationMs: 1, outcomes: [{ kind: 'message' as const, weight: 1, message: 'It surges.' }] };
    const s = doomed({ ...fixtureManifest, magic: { ...fixtureManifest.magic, overflow: { debtName: 'Debt', tiers: [tier] } } });
    s.player.hp = hp;
    s.player.mana = 0;
    s.trap('pit', 13, 12);
    const result = new CastSpellAction(s.player, 'steered_blink', 13, 12).perform(s.engine);
    expect(result.success).toBe(true);
    expect(s.player.position).toEqual({ x: 13, y: 12 });
    expect(s.player.isAlive()).toBe(surged);
    expect(s.engine.messages.some((m) => m.includes('It surges.'))).toBe(surged);
    expect(s.player.voidDebt > 0).toBe(surged);
  });
});

describe('the hero meets the tile a landing puts them on, as a step does', () => {
  const CHOICE = { id: 'shrine', title: 'The Shrine', description: 'Kneel?', cancelable: true, options: [{ id: 'kneel', label: 'Kneel', consequences: [] }] };

  it('an aimed blink onto stairs announces them', () => {
    const { engine, map, cast } = build();
    map.setTile(13, 12, TILES.STAIRS_DOWN);
    cast('steered_blink', 13, 12);
    expect(engine.player.position).toEqual({ x: 13, y: 12 });
    expect(engine.messages.some((m) => m.includes('stairs leading down'))).toBe(true);
  });

  it("a random teleport onto a tile's choice opens it", () => {
    const { engine, map, player } = build({ ...fixtureManifest, choices: { ...fixtureManifest.choices, shrine: CHOICE } });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (x !== AT.x || y !== AT.y) map.setTile(x, y, { ...TILES.FLOOR, interactionHandlerId: 'shrine' });
    const opened: string[] = [];
    engine.onChoiceInteract = (choice) => void opened.push(choice.title);
    SpellPipeline.teleportEntity(engine, player, 5);
    expect(player.position).not.toEqual(AT);
    expect(opened).toEqual(['The Shrine']);
  });

  it("a Trickster's fling onto a tile's choice opens it once", () => {
    const { engine, map, player } = build({ ...fixtureManifest, choices: { ...fixtureManifest.choices, shrine: CHOICE } });
    wear(player, { blinkEverySteps: 1, blinkRange: [2, 4] });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (Math.max(Math.abs(x - 11), Math.abs(y - 10)) >= 2) map.setTile(x, y, { ...TILES.FLOOR, interactionHandlerId: 'shrine' });
    const opened: string[] = [];
    engine.onChoiceInteract = (choice) => void opened.push(choice.title);
    engine.handlePlayerAction(new MovementAction(player, 1, 0));
    expect(opened).toEqual(['The Shrine']);
  });

  it('a swap with a creature standing on stairs announces them', () => {
    const { engine, map, foe, cast } = build();
    foe(15, 12);
    map.setTile(15, 12, TILES.STAIRS_UP);
    cast('switch', 15, 12);
    expect(engine.player.position).toEqual({ x: 15, y: 12 });
    expect(engine.messages.some((m) => m.includes('stairs leading up'))).toBe(true);
  });
});

describe('holy ground burns a Hel-touched hero however they arrive', () => {
  const sacred = (map: GameMap) => {
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (x !== AT.x || y !== AT.y) map.setTile(x, y, { ...TILES.FLOOR, sacred: true });
  };

  it.each([
    ['an aimed blink', (s: ReturnType<typeof build>) => s.cast('steered_blink', 13, 12)],
    ['a random teleport', (s: ReturnType<typeof build>) => SpellPipeline.teleportEntity(s.engine, s.player, 5)],
    ['a swap', (s: ReturnType<typeof build>) => { s.foe(15, 12); s.cast('switch', 15, 12); }],
    ['a shove', (s: ReturnType<typeof build>) => applyImpulse(s.engine, s.foe(9, 10), s.player, 1, 0, 1)],
  ])('%s', (_how, arrive) => {
    const s = build();
    wear(s.player, { sacredGroundBurn: 5 });
    sacred(s.map);
    arrive(s);
    expect(s.player.position).not.toEqual(AT);
    expect(s.player.hp).toBe(95);
  });

  it("a Trickster's fling burns at the step and again where it lands", () => {
    const s = build();
    wear(s.player, { sacredGroundBurn: 5, blinkEverySteps: 1, blinkRange: [2, 4] });
    sacred(s.map);
    s.engine.handlePlayerAction(new MovementAction(s.player, 1, 0));
    expect(s.player.position).not.toEqual({ x: 11, y: 10 });
    expect(s.player.hp).toBe(90);
  });
});

describe("a Trickster's fling", () => {
  it("refreshes the hero's view before the landing", () => {
    const { engine, player } = build();
    wear(player, { blinkEverySteps: 1, blinkRange: [2, 4] });
    const seen = vi.spyOn(engine, 'updateFov');
    const landed = vi.spyOn(engine.surfaces, 'landOn');
    engine.handlePlayerAction(new MovementAction(player, 1, 0));
    expect(landed).toHaveBeenCalled();
    expect(seen).toHaveBeenCalled();
    expect(seen.mock.invocationCallOrder[0]).toBeLessThan(landed.mock.invocationCallOrder[0]);
  });

  it('senses secret doors round where the hero lands, not the tile stepped onto', () => {
    const { engine, map, player } = build();
    player.intelligence = 20;
    player.dexterity = 20;
    wear(player, { blinkEverySteps: 1, blinkRange: [4, 4] });
    // One landing left: every other tile four from the step is rock.
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (Math.max(Math.abs(x - 11), Math.abs(y - 10)) === 4 && (x !== 15 || y !== 10)) map.setTile(x, y, TILES.WALL);
    map.setTile(16, 10, TILES.SECRET_DOOR);
    map.setTile(12, 11, TILES.SECRET_DOOR);
    engine.handlePlayerAction(new MovementAction(player, 1, 0));
    expect(player.position).toEqual({ x: 15, y: 10 });
    expect(map.getTile(16, 10)?.type).not.toBe('secret_door');
    expect(map.getTile(12, 11)?.type).toBe('secret_door');
  });
});

describe('a landing while a choice window waits', () => {
  const CHOICE = { id: 'shrine', title: 'The Shrine', description: 'Kneel?', cancelable: true, options: [{ id: 'kneel', label: 'Kneel', consequences: [] }] };

  /** A hero whose step onto (11, 10) opens the shrine's window, left unanswered; every other tile is a shrine too. */
  function waiting() {
    const s = build({ ...fixtureManifest, choices: { ...fixtureManifest.choices, shrine: CHOICE, grove: { ...CHOICE, id: 'grove', title: 'The Grove' } } });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (x !== AT.x || y !== AT.y) s.map.setTile(x, y, { ...TILES.FLOOR, interactionHandlerId: 'shrine' });
    const windows: Array<{ pick: (id: string) => void; cancel?: () => void }> = [];
    s.engine.onChoiceInteract = (_choice, pick, cancel) => void windows.push({ pick, cancel });
    s.engine.handlePlayerAction(new MovementAction(s.player, 1, 0));
    expect(windows).toHaveLength(1);
    return { ...s, windows };
  }

  it('opens no second window over it (a slip aside, a surge throw)', () => {
    const { engine, player, windows } = waiting();
    SpellPipeline.teleportEntity(engine, player, 5);
    expect(player.position).not.toEqual({ x: 11, y: 10 });
    expect(windows).toHaveLength(1);
  });

  it.each([
    ['answered', (w: { pick: (id: string) => void }) => w.pick('kneel')],
    ['stepped away from', (w: { cancel?: () => void }) => w.cancel?.()],
  ])('meets the tile again once the window is %s', (_how, settle) => {
    const { engine, player, windows } = waiting();
    settle(windows[0]);
    // A choice not yet resolved everywhere else: the shrine's, once answered, is spent.
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (x !== player.x || y !== player.y) engine.map.setTile(x, y, { ...TILES.FLOOR, interactionHandlerId: 'grove' });
    SpellPipeline.teleportEntity(engine, player, 5);
    expect(windows).toHaveLength(2);
  });
});

describe('landings that end in town or on stairs', () => {
  it("a Trickster's fling into the victory portal enters it, as the step would", () => {
    const { engine, map, player } = build();
    wear(player, { blinkEverySteps: 1, blinkRange: [2, 4] });
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if (Math.max(Math.abs(x - 11), Math.abs(y - 10)) >= 2) map.setTile(x, y, { ...TILES.FLOOR, interactionHandlerId: 'quest_victory_portal' });
    engine.handlePlayerAction(new MovementAction(player, 1, 0));
    expect(engine.messages.some((m) => m.includes('victory portal'))).toBe(true);
  });

  it('a blink onto the victory portal leaves the hero standing on it', () => {
    const { engine, map, cast } = build();
    map.setTile(13, 12, { ...TILES.FLOOR, interactionHandlerId: 'quest_victory_portal' });
    cast('steered_blink', 13, 12);
    expect(engine.player.position).toEqual({ x: 13, y: 12 });
    expect(engine.messages.some((m) => m.includes('victory portal'))).toBe(false);
  });
});

describe('the hero meets the tile however else a landing puts them there', () => {
  const CHOICE = { id: 'shrine', title: 'The Shrine', description: 'Kneel?', cancelable: true, options: [{ id: 'kneel', label: 'Kneel', consequences: [] }] };
  const displace = { kind: 'displace' as const, weight: 1, radius: 4, message: 'Displaced.', blockedMessage: 'Blocked.' };
  const surgeTier = { minDebt: 1, label: 'Surge', color: '#fff', burstRadius: 1, burstDurationMs: 1, outcomes: [displace] };
  const manifest: GameContentManifest = {
    ...fixtureManifest,
    choices: { ...fixtureManifest.choices, shrine: CHOICE },
    magic: { ...fixtureManifest.magic, overflow: { debtName: 'Debt', tiers: [surgeTier] } },
  };
  const cairn = { ...FIXTURE_SPELLS.find((sp) => sp.id === 'steered_blink')!, id: 'cairn', name: 'Cairn', effects: [{ type: 'raise_wall' as const, hp: 30, turns: 15 }] };

  type Setup = ReturnType<typeof build>;
  /** Each arrival: the tile it starts from that the ground must leave plain, and what sets the hero down. */
  const arrivals: Array<[string, { plain?: { x: number; y: number }; arrange?: (s: Setup) => void; land: (s: Setup) => void }]> = [
    [
      "a teleport rune's exit",
      {
        plain: { x: 11, y: 10 },
        arrange: (s) => {
          s.player.dexterity = 5;
          s.trap('teleport', 11, 10);
        },
        land: (s) => void new MovementAction(s.player, 1, 0).perform(s.engine),
      },
    ],
    [
      "Shadow-Step's slip",
      {
        arrange: (s) => {
          wear(s.player, { evadeBlinkRange: 1, evasionBonus: 1 }, 'fingerRight');
          s.foe(11, 10);
        },
        land: (s) => {
          const f = s.map.getEntityById('foe')!;
          for (let i = 0; i < 20 && s.player.x === AT.x && s.player.y === AT.y; i++) new MeleeAttackAction(f, s.player).perform(s.engine);
        },
      },
    ],
    ["a mana surge's throw", { land: (s) => void ManaOverflowManager.evaluateOverflow(s.engine, s.player, 5) }],
    [
      'a wall raised under the hero',
      {
        arrange: (s) => void s.foe(13, 10),
        land: (s) => void SpellPipeline.executeSpell(s.engine, cairn, s.map.getEntityById('foe')!, { ...AT }),
      },
    ],
  ];

  /** Every tile but the hero's and `plain` made `tile`. */
  const everywhere = (map: GameMap, tile: typeof TILES.FLOOR, plain?: { x: number; y: number }) => {
    for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) if ((x !== AT.x || y !== AT.y) && (x !== plain?.x || y !== plain?.y)) map.setTile(x, y, tile);
  };

  it.each(arrivals)("%s burns a Hel-touched hero on holy ground", (_how, { plain, arrange, land }) => {
    const s = build(manifest);
    wear(s.player, { sacredGroundBurn: 5 });
    everywhere(s.map, { ...TILES.FLOOR, sacred: true }, plain);
    arrange?.(s);
    land(s);
    expect(s.player.position).not.toEqual(AT);
    expect(s.player.position).not.toEqual(plain);
    expect(s.player.hp).toBe(95);
  });

  it.each(arrivals)("%s opens the tile's choice", (_how, { plain, arrange, land }) => {
    const s = build(manifest);
    everywhere(s.map, { ...TILES.FLOOR, interactionHandlerId: 'shrine' }, plain);
    const opened: string[] = [];
    s.engine.onChoiceInteract = (choice) => void opened.push(choice.title);
    arrange?.(s);
    land(s);
    expect(s.player.position).not.toEqual(AT);
    expect(opened).toEqual(['The Shrine']);
  });
});

describe("the raid's barred doors keep every landing out of a house", () => {
  /*
   * A house east of the hero, its door open at (14, 10) and its inside x 15-17, y 8-12; the stairs
   * at (10, 12). While the raid runs its door is barred, so nothing inside has a way to the stairs.
   */
  const INSIDE = { x: 15, y: 10 };
  const inside = ({ x, y }: { x: number; y: number }) => x >= 15 && x <= 17 && y >= 8 && y <= 12;

  function raid(running: boolean, manifest: GameContentManifest = fixtureManifest) {
    const s = build({ ...manifest, prologue: { playerSpawn: { ...AT }, startFlag: 'raid', endFlag: 'raid_over', barsDoors: true } });
    s.engine.currentFloor = 0;
    setFlag(s.engine.worldState, 'raid', true);
    if (!running) setFlag(s.engine.worldState, 'raid_over', true);
    for (let y = 7; y <= 13; y++) for (let x = 14; x <= 18; x++) if (x === 14 || x === 18 || y === 7 || y === 13) s.map.setTile(x, y, TILES.WALL);
    s.map.setTile(14, 10, TILES.DOOR_OPEN);
    s.map.setTile(10, 12, TILES.STAIRS_DOWN);
    s.engine.updateFov();
    let n = 0;
    /** A creature on every free tile `allowed` takes, but those inside the house, so only those are left to land on. */
    const fillBut = (allowed: (x: number, y: number) => boolean) => {
      for (let y = 0; y < 20; y++) {
        for (let x = 0; x < 20; x++) {
          if (!allowed(x, y) || inside({ x, y }) || !s.map.isPassable(x, y) || s.map.getEntityAt(x, y)) continue;
          s.map.addEntity(new Monster({ id: `blocker_${n++}`, name: 'Blocker', position: { x, y }, stats: { hp: 50, maxHp: 50, attack: 0, defense: 0 }, speed: 1, faction: 'neutral' }));
        }
      }
    };
    return { ...s, fillBut };
  }
  const spell = (id: string) => FIXTURE_SPELLS.find((sp) => sp.id === id)!;

  it.each([
    [true, SpellPipeline.WOULD_STRAND],
    [false, null],
  ])('an aimed blink inside is refused while the raid runs (running: %s)', (running, refusal) => {
    const { engine, player } = raid(running);
    expect(engine.fov.isVisible(INSIDE.x, INSIDE.y)).toBe(true);
    expect(SpellPipeline.aimRefusal(engine, player, spell('steered_blink'), INSIDE)).toBe(refusal);
  });

  it.each([
    [true, SpellPipeline.WOULD_STRAND],
    [false, null],
  ])('a swap with a creature inside is refused while the raid runs (running: %s)', (running, refusal) => {
    const { engine, player, foe } = raid(running);
    foe(INSIDE.x, INSIDE.y);
    expect(SpellPipeline.aimRefusal(engine, player, spell('switch'), INSIDE)).toBe(refusal);
  });

  it.each([
    [true, false],
    [false, true],
  ])("a Trickster's fling never sets the hero down inside while the raid runs (running: %s)", (running, landsInside) => {
    const s = raid(running);
    wear(s.player, { blinkEverySteps: 1, blinkRange: [4, 4] });
    // The step ends on (11, 10): every landing four from it but the house's own is taken.
    s.fillBut((x, y) => Math.max(Math.abs(x - 11), Math.abs(y - 10)) === 4);
    s.engine.handlePlayerAction(new MovementAction(s.player, 1, 0));
    expect(inside(s.player)).toBe(landsInside);
    if (!landsInside) expect(s.player.position).toEqual({ x: 11, y: 10 });
  });

  it.each([
    [true, false],
    [false, true],
  ])("a mana surge never throws the hero inside while the raid runs (running: %s)", (running, landsInside) => {
    const displace = { kind: 'displace' as const, weight: 1, radius: 3, message: 'Displaced.', blockedMessage: 'Blocked.' };
    const tier = { minDebt: 1, label: 'Surge', color: '#fff', burstRadius: 1, burstDurationMs: 1, outcomes: [displace] };
    const s = raid(running, { ...fixtureManifest, magic: { ...fixtureManifest.magic, overflow: { debtName: 'Debt', tiers: [tier] } } });
    s.map.moveEntity(s.player, 12, 10);
    s.fillBut(() => true);
    ManaOverflowManager.evaluateOverflow(s.engine, s.player, 5);
    expect(inside(s.player)).toBe(landsInside);
    expect(s.engine.messages.some((m) => m.includes(landsInside ? 'Displaced.' : 'Blocked.'))).toBe(true);
  });
});
