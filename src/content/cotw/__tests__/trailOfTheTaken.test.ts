import { describe, it, expect } from 'vitest';
import { DungeonArc } from '../../../engine/quest/dungeonArc';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { TrapInstance } from '../../../engine/dungeon/traps';
import { Player } from '../../../engine/entities/player';
import { deserializeGame, serializeGame } from '../../../engine/storage/serializer';
import { NPC } from '../../../engine/entities/npc';
import { Monster, MovementAction, SearchAction, WaitAction, getCounter, getFlag, setFlag, incrementCounter } from '../../../engine';
import type { ChoiceDefinition } from '../../../engine';
import { cotwManifest } from '../index';
import { GATEWARD_HEARD_FLAG, PROLOGUE_ENDED_FLAG } from '../prologue';
import { COTW_GRIMOIRES } from '../grimoires';
import { COTW_QUEST } from '../quest';
import { COTW_TERRAIN_SPRITES } from '../terrain';
import { COTW_CHOICES } from '../choices';
import { COTW_FIRST_TIME_HINTS } from '../hints';
import { getObjectiveLine } from '../../../ui/console/consoleModel';
import { COTW_DEEPEST_FLOOR_COUNTER } from '../spellTablets';
import { populateHomecoming, GUDRUN_POSITION } from '../homecoming';
import { rescueCaptiveVillager } from '../hostageRitual';
import { GUDRUN_CHOICE, GUDRUN_FOUND_FLAG, GUDRUN_ID, KNOCKING_EVENT, TRAIL_FLOOR, TRAIL_TILES } from '../trailOfTheTaken';

const SEEDS = Array.from({ length: 30 }, (_, i) => 104729 + i * 7919);
const TRAIL = new Set(TRAIL_TILES.map((t) => t.type));

/** Floor 1 as generated from `seed`, the hero on its stairs, no monster to walk in on them. */
function floorOne(seed: number) {
  const player = new Player({ id: 'hero', name: 'Hild', position: { x: 1, y: 1 }, stats: { hp: 40, maxHp: 40, attack: 10, defense: 5 }, grimoireSystem: COTW_GRIMOIRES });
  const registries = new GameEngine({ map: new GameMap(3, 3, TILES.FLOOR), player, manifest: cotwManifest, floor: TRAIL_FLOOR }).registries;
  const floor = DungeonArc.generateFloor(TRAIL_FLOOR, seed, { ...COTW_QUEST }, cotwManifest, 1, undefined, registries);
  const { map } = floor;
  const monsters = map.getAllEntities().filter((e) => e instanceof Monster).map(({ x, y }) => ({ x, y }));
  for (const e of map.getAllEntities()) if (e instanceof Monster) map.removeEntity(e);
  let stairs = { x: -1, y: -1 };
  for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (map.getTile(x, y)?.type === 'stairs_up') stairs = { x, y };
  player.x = stairs.x;
  player.y = stairs.y;
  const engine = new GameEngine({ map, player, manifest: cotwManifest, floor: TRAIL_FLOOR });
  const gudrun = map.getEntityById(GUDRUN_ID) as NPC;
  const stepTo = (x: number, y: number) => {
    map.moveEntity(player, x, y);
    engine.handlePlayerAction(new WaitAction(player));
  };
  const cells = (types: Set<string>) => {
    const out: Array<{ x: number; y: number; type: string }> = [];
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
      const type = map.getTile(x, y)!.type;
      if (types.has(type)) out.push({ x, y, type });
    }
    return out;
  };
  const said = (part: string) => engine.messages.filter((m) => m.includes(part)).length;
  return { engine, map, player, gudrun, monsters, stairs, stepTo, cells, said };
}

function choose(engine: GameEngine, optionId: string): void {
  engine.onChoiceInteract = (choice: ChoiceDefinition, onSelect) => {
    if (choice.id === GUDRUN_CHOICE.id) onSelect(optionId);
  };
}

describe('the trail of the taken', () => {
  it('leads from the stairs to Gudrun’s wall on every floor 1, broken only by other ground', () => {
    for (const seed of SEEDS) {
      const { engine, map, gudrun, monsters, stairs, cells, player, said } = floorOne(seed);
      expect(monsters.filter((m) => Math.abs(m.x - gudrun.x) <= 1 && m.y >= gudrun.y && m.y <= gudrun.y + 1), `seed ${seed}: no one in the cell`).toEqual([]);
      expect(gudrun, `seed ${seed}`).toBeInstanceOf(NPC);
      expect(map.getTile(gudrun.x, gudrun.y + 2)?.type, `seed ${seed}`).toBe('secret_door');
      engine.handlePlayerAction(new WaitAction(player));
      const marks = cells(TRAIL);
      expect(marks.filter((m) => map.getTrapAt(m.x, m.y)), `seed ${seed}: no pit under the marks`).toEqual([]);
      const near = (at: { x: number; y: number }) => Math.min(...marks.map((m) => Math.max(Math.abs(m.x - at.x), Math.abs(m.y - at.y))));
      expect(near(stairs), `seed ${seed}: from the stairs`).toBeLessThanOrEqual(2);
      expect(marks, `seed ${seed}: to the wall`).toContainEqual(expect.objectContaining({ x: gudrun.x, y: gudrun.y + 3 }));
      expect(marks.filter((m) => m.type === 'trail_mitten'), `seed ${seed}`).toHaveLength(1);
      expect(said('Someone was dragged this way')).toBe(1);
    }
  }, 30_000);

  it('drops something of each villager the raid took, and reads each once', () => {
    const { engine, player, cells, stepTo, said } = floorOne(SEEDS[0]);
    setFlag(engine.worldState, 'prologue-eir_taken', true);
    setFlag(engine.worldState, 'prologue-brandr_taken', true);
    engine.handlePlayerAction(new WaitAction(player));
    expect(cells(new Set(['trail_candle', 'trail_ribbon', 'trail_glove', 'trail_mitten'])).map((c) => c.type).sort()).toEqual(['trail_candle', 'trail_glove']);
    const candle = cells(new Set(['trail_candle']))[0];
    stepTo(candle.x, candle.y);
    stepTo(candle.x, candle.y);
    expect(said('Eir was carrying one like it')).toBe(1);
  });

  it('is found by searching at the knocking, and she gives one gift and goes home', () => {
    for (const [option, item] of [['broth', 'hearth_broth_flask'], ['draught', 'mana_potion']]) {
      const { engine, map, player, gudrun, stepTo, said } = floorOne(SEEDS[1]);
      const events: string[] = [];
      engine.onGameEvent = (e) => events.push(e.type);
      const carried = () => player.inventory.getAllCarriedItems().filter((i) => i.definitionId === item).length;
      const before = carried();
      stepTo(gudrun.x, gudrun.y + 3);
      expect(said('There must be a door here')).toBe(1);
      expect(events.filter((t) => t === KNOCKING_EVENT)).toHaveLength(1);

      const door = { x: gudrun.x, y: gudrun.y + 2 };
      for (let i = 0; i < 40 && map.getTile(door.x, door.y)?.type === 'secret_door'; i++) engine.handlePlayerAction(new SearchAction(player, engine.rng));
      expect(map.getTile(door.x, door.y)?.type).toBe('door_closed');

      choose(engine, option);
      map.moveEntity(player, gudrun.x, gudrun.y + 1);
      engine.handlePlayerAction(new MovementAction(player, 0, -1));
      engine.handlePlayerAction(new WaitAction(player));
      expect(getFlag(engine.worldState, GUDRUN_FOUND_FLAG)).toBe(true);
      expect(map.getEntityById(GUDRUN_ID)).toBeNull();
      expect(carried()).toBe(before + 1);
    }
  });

  it('knocks from a direction within earshot, and not once she is gone', () => {
    const { engine, player, gudrun, stepTo, said } = floorOne(SEEDS[2]);
    stepTo(gudrun.x, gudrun.y + 6);
    expect(said('from behind the rock to the north')).toBe(1);
    setFlag(engine.worldState, GUDRUN_FOUND_FLAG, true);
    const heard = said('nocking');
    for (let i = 0; i < 20; i++) engine.handlePlayerAction(new WaitAction(player));
    expect(said('nocking')).toBe(heard);
  });

  it('makes the knocking the goal, with a bearing, from the first knock until she is found', () => {
    const { engine, gudrun, stepTo } = floorOne(SEEDS[2]);
    const goal = () => getObjectiveLine(engine);
    // The run as it stands under the cellar: the raid over, floor 1 the deepest.
    setFlag(engine.worldState, PROLOGUE_ENDED_FLAG, true);
    incrementCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER, 1 - getCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER));
    expect(goal()?.text).not.toContain('knocking');
    stepTo(gudrun.x, gudrun.y + 6);
    expect(goal()?.text).toContain('Someone is knocking');
    expect(goal()?.text).not.toContain('Gudrun');
    expect(goal()?.bearing).toMatch(/^knocking 6 .*N/);
    setFlag(engine.worldState, GUDRUN_FOUND_FLAG, true);
    expect(goal()?.text).not.toContain('knocking');
  });

  it('gives the goal up at floor 4, whose learning stone comes first', () => {
    const { engine, gudrun, stepTo } = floorOne(SEEDS[2]);
    for (const flag of [PROLOGUE_ENDED_FLAG, GATEWARD_HEARD_FLAG]) setFlag(engine.worldState, flag, true);
    stepTo(gudrun.x, gudrun.y + 6);
    expect(getObjectiveLine(engine)?.text).toContain('Someone is knocking');
    incrementCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER, 4 - getCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER));
    expect(getObjectiveLine(engine)?.text).toContain('learning stone');
  });

  it('counts only turns toward the next knock, not a free action', () => {
    const { engine, player, gudrun, stepTo, said } = floorOne(SEEDS[2]);
    stepTo(gudrun.x, gudrun.y + 6);
    const heard = said('nocking');
    const nowhere = { x: player.x, y: player.y };
    for (let i = 0; i < 40; i++) {
      expect(engine.handlePlayerAction(new MovementAction(player, 100, 100)).cost).toBe(0);
      expect({ x: player.x, y: player.y }).toEqual(nowhere);
    }
    expect(said('nocking')).toBe(heard);
    for (let i = 0; i < 40; i++) engine.handlePlayerAction(new WaitAction(player));
    expect(said('nocking')).toBeGreaterThan(heard);
  });

  it('clears a pit from under the marks', () => {
    const { engine, map, player, gudrun } = floorOne(SEEDS[0]);
    map.addTrap(new TrapInstance({ id: 'pit', type: 'pit', x: gudrun.x, y: gudrun.y + 3 }));
    engine.handlePlayerAction(new WaitAction(player));
    expect(map.getTrapAt(gudrun.x, gudrun.y + 3)).toBeNull();
  });

  it('does not knock for a hero already in the cell with her', () => {
    const { engine, map, player, gudrun, said } = floorOne(SEEDS[2]);
    map.moveEntity(player, gudrun.x, gudrun.y + 1);
    for (let i = 0; i < 10; i++) engine.handlePlayerAction(new WaitAction(player));
    expect(said('nocking')).toBe(0);
  });

  it('waits when told “Not yet”, and asks again', () => {
    const { engine, map, player, gudrun } = floorOne(SEEDS[2]);
    let asked = 0;
    engine.onChoiceInteract = (choice) => { if (choice.id === GUDRUN_CHOICE.id) asked++; };
    map.moveEntity(player, gudrun.x, gudrun.y + 1);
    for (let i = 0; i < 2; i++) engine.handlePlayerAction(new MovementAction(player, 0, -1));
    expect(asked).toBe(2);
    expect(map.getEntityById(GUDRUN_ID)).toBe(gudrun);
  });

  it('is empty once the watch has dug her out', () => {
    const { engine, map, player } = floorOne(SEEDS[2]);
    incrementCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER, 5);
    engine.handlePlayerAction(new WaitAction(player));
    expect(map.getEntityById(GUDRUN_ID)).toBeNull();
  });

  it('shows the Search hint at the wall', () => {
    expect(Object.values(COTW_FIRST_TIME_HINTS).filter((h) => h.showOn?.some((on) => on.type === KNOCKING_EVENT))).toHaveLength(1);
  });

  it('leaves a floor saved without her alone', () => {
    const { engine, map, player, gudrun, cells } = floorOne(SEEDS[3]);
    map.removeEntity(gudrun);
    engine.handlePlayerAction(new WaitAction(player));
    expect(cells(TRAIL)).toEqual([]);
  });

  it('keeps its marks, and her, through a save', () => {
    const { engine, player, cells } = floorOne(SEEDS[4]);
    engine.handlePlayerAction(new WaitAction(player));
    const { marks, gudrun } = afterReload(engine);
    expect(marks).toEqual(cells(TRAIL));
    expect(gudrun?.choiceId).toBe(GUDRUN_CHOICE.id);
  });

  it('draws every tile of it', () => {
    for (const type of TRAIL) expect(`${type}~prop` in COTW_TERRAIN_SPRITES, type).toBe(true);
    expect(COTW_CHOICES[GUDRUN_CHOICE.id]).toBe(GUDRUN_CHOICE);
  });
});

function afterReload(engine: GameEngine) {
  const { map } = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), cotwManifest).engine;
  const out: Array<{ x: number; y: number; type: string }> = [];
  for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
    const type = map.getTile(x, y)!.type;
    if (TRAIL.has(type)) out.push({ x, y, type });
  }
  return { marks: out, gudrun: map.getEntityById(GUDRUN_ID) as NPC | null };
}

describe('Gudrun in Bjarnarhaven', () => {
  function town() {
    const player = new Player({ id: 'hero', name: 'Hild', position: { x: 31, y: 12 }, grimoireSystem: COTW_GRIMOIRES });
    const registries = new GameEngine({ map: new GameMap(40, 40, TILES.FLOOR), player, manifest: cotwManifest, floor: 0 }).registries;
    const floor = DungeonArc.generateFloor(0, 7, { ...COTW_QUEST }, cotwManifest, 1, undefined, registries);
    const engine = new GameEngine({ map: floor.map, player, manifest: cotwManifest, floor: 0 });
    return { engine, gudrun: () => engine.map.getEntityById(GUDRUN_ID) as NPC | null };
  }

  it('waits by the cellar stairs once found, and speaks of Leif by what became of him', () => {
    const { engine, gudrun } = town();
    populateHomecoming(engine);
    expect(gudrun()).toBeNull();
    setFlag(engine.worldState, GUDRUN_FOUND_FLAG, true);
    populateHomecoming(engine);
    expect(gudrun()).toMatchObject(GUDRUN_POSITION);
    expect(gudrun()?.dialogText).toContain('stand here by day');
    setFlag(engine.worldState, 'captive_villager_4_rescued', true);
    populateHomecoming(engine);
    expect(gudrun()?.greeting).toContain('He is home');
  });

  it('is dug out by the watch when the hero never found her, so skipping her costs nothing', () => {
    const { engine, gudrun } = town();
    incrementCounter(engine.worldState, COTW_DEEPEST_FLOOR_COUNTER, 5);
    populateHomecoming(engine);
    expect(gudrun()?.greeting).toContain('dug me out');
    expect(engine.messages.some((m) => m.includes('by the cellar stairs, watching for her son'))).toBe(true);
  });

  it('is said to be dug out, and seen where she stands, however late the hero first comes home', () => {
    const late = town();
    incrementCounter(late.engine.worldState, COTW_DEEPEST_FLOOR_COUNTER, 18);
    populateHomecoming(late.engine);
    expect(late.gudrun()?.greeting).toContain('dug me out');
    expect(late.gudrun()?.dialogText).toContain('black glass');

    const last = town();
    incrementCounter(last.engine.worldState, COTW_DEEPEST_FLOOR_COUNTER, 39);
    setFlag(last.engine.worldState, 'vidnir_slain', true);
    populateHomecoming(last.engine);
    expect(last.gudrun()).not.toMatchObject(GUDRUN_POSITION);
    expect(last.engine.messages.some((m) => m.includes('dug out Gudrun'))).toBe(true);
    expect(last.engine.messages.some((m) => m.includes('by the cellar stairs'))).toBe(false);
    expect(last.engine.messages.some((m) => m.includes('in the temple yard'))).toBe(true);
  });

  it('is on Leif’s lips at the altar only when the hero met her', () => {
    for (const met of [true, false]) {
      const { engine } = town();
      setFlag(engine.worldState, GUDRUN_FOUND_FLAG, met);
      engine.map.addEntity(new NPC({ id: 'captive_villager_4', name: 'Young Leif', role: 'villager', position: { x: 31, y: 14 } }));
      rescueCaptiveVillager(engine, 'captive_villager_4');
      expect(engine.messages.some((m) => m.includes('Mother is at the cellar door'))).toBe(met);
    }
  });
});
