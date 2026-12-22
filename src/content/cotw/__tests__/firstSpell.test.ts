import { describe, it, expect } from 'vitest';
import { GameEngine, createWorldState, getCurrentObjective, setFlag } from '../../../engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { Player } from '../../../engine/entities/player';
import { Item } from '../../../engine/items/item';
import { MovementAction } from '../../../engine/actions/movement';
import { WaitAction } from '../../../engine/actions/wait';
import { serializeGame, deserializeGame } from '../../../engine/storage/serializer';
import { ReadLearningStoneAction } from '../../../engine/magic/learningStones';
import { DungeonArc } from '../../../engine/quest/dungeonArc';
import { getObjectiveLine } from '../../../ui/console/consoleModel';
import { cotwManifest } from '../index';
import { COTW_OBJECTIVES } from '../objectives';
import { COTW_DEEPEST_FLOOR_COUNTER } from '../spellTablets';
import { GATEWARD_HEARD_FLAG, PROLOGUE_ENDED_FLAG } from '../prologue';
import { FIRST_STONE_READ_FLAG, FIRST_STONE_READ_TRACKED_FLAG } from '../firstSpell';
import { COTW_LEARNING_STONES } from '../learningStones';
import { HEARTH_TEAR_RETURNED_FLAG, RELIC_RECOVERED_FLAG } from '../relic';

describe('"Find a learning stone…" in the HUD objective', () => {
  const objectiveAt = (deepest: number, flags: string[]) => {
    const worldState = createWorldState();
    worldState.counters[COTW_DEEPEST_FLOOR_COUNTER] = deepest;
    for (const f of flags) setFlag(worldState, f, true);
    const view = {
      manifest: { objectives: COTW_OBJECTIVES },
      getWorldFlag: (f: string) => Boolean(worldState.flags[f]),
      getWorldCounter: (c: string) => worldState.counters[c] ?? 0,
    };
    return getCurrentObjective(view as never)?.id;
  };

  const afterRaid = [PROLOGUE_ENDED_FLAG, GATEWARD_HEARD_FLAG];

  it('follows Hallvard and the stairs, and stands until a stone is read', () => {
    expect(objectiveAt(0, [PROLOGUE_ENDED_FLAG])).toBe('cotw_objective_prologue_gateward');
    expect(objectiveAt(0, afterRaid)).toBe('cotw_objective_shops');
    expect(objectiveAt(0, [...afterRaid, 'cotw_shop_visited'])).toBe('cotw_objective_descend');
    expect(objectiveAt(1, afterRaid)).toBe('cotw_objective_first_spell');
    expect(objectiveAt(4, afterRaid)).toBe('cotw_objective_first_spell');
    expect(objectiveAt(5, afterRaid)).toBe('cotw_objective_first_spell_later');
    expect(objectiveAt(4, [...afterRaid, FIRST_STONE_READ_FLAG])).toBe('cotw_objective_act1');
  });

  // The owner's call (issue #33): a hero who never reads a stone still gets the main-quest lines.
  it('ends when the Hearth-Tear is recovered, though no stone was read', () => {
    expect(objectiveAt(25, [...afterRaid, RELIC_RECOVERED_FLAG])).toBe('cotw_objective_return');
    expect(objectiveAt(25, [...afterRaid, RELIC_RECOVERED_FLAG, HEARTH_TEAR_RETURNED_FLAG])).toBe('cotw_objective_act2');
  });

  it('reads "Find a learning stone on floor 4 and learn a new spell."', () => {
    expect(COTW_OBJECTIVES.find((o) => o.id === 'cotw_objective_first_spell')?.text).toBe('Find a learning stone on floor 4 and learn a new spell.');
  });

  it('drops the floor number from floor 5 on, and keeps it dropped', () => {
    const text = (id: string) => COTW_OBJECTIVES.find((o) => o.id === id)?.text;
    expect(text('cotw_objective_first_spell_later')).toBe('Find a learning stone and learn a new spell.');
    // The deepest floor reached is what counts, so climbing back to floor 4 keeps the later line.
    expect(objectiveAt(4, afterRaid)).toBe('cotw_objective_first_spell');
    expect(objectiveAt(7, afterRaid)).toBe('cotw_objective_first_spell_later');
    expect(objectiveAt(7, [...afterRaid, FIRST_STONE_READ_FLAG])).toBe('cotw_objective_act1');
    expect(objectiveAt(7, [...afterRaid, RELIC_RECOVERED_FLAG])).not.toMatch(/first_spell/);
    expect(objectiveAt(4, [...afterRaid, RELIC_RECOVERED_FLAG])).not.toMatch(/first_spell/);
  });

  it('never shows before the prologue has ended', () => {
    expect(objectiveAt(1, [])).toBe('cotw_objective_act1');
  });

  it('labels the way to the stone', () => {
    for (const id of ['cotw_objective_first_spell', 'cotw_objective_first_spell_later']) expect(COTW_OBJECTIVES.find((o) => o.id === id)?.pointToLearningStone).toEqual({
      carrier: 'shard-carrier',
      shard: 'shard',
      stone: 'broken stone',
    });
  });

  it.each([1, 2, 3])('points at the shard-carrier on a generated floor 4 (seed %i)', (seed) => {
    const { map, playerSpawn } = DungeonArc.generateFloor(4, seed * 7919, cotwManifest.quest, cotwManifest);
    const player = new Player({ position: playerSpawn, stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 } });
    const engine = new GameEngine({ map, player, floor: 4, manifest: cotwManifest, seed });
    for (const f of afterRaid) engine.setWorldFlag(f, true);
    engine.worldState.counters[COTW_DEEPEST_FLOOR_COUNTER] = 4;
    const line = getObjectiveLine(engine);
    expect(line?.text).toBe('Find a learning stone on floor 4 and learn a new spell.');
    expect(line?.bearing).toMatch(/^shard-carrier \d+ steps? [NSEW]+$/);
  });

  it.each([1, 2, 3])('still points toward a stone on a generated floor 6, past floor 4 (seed %i)', (seed) => {
    const { map, playerSpawn } = DungeonArc.generateFloor(6, seed * 7919, cotwManifest.quest, cotwManifest);
    const player = new Player({ position: playerSpawn, stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 } });
    const engine = new GameEngine({ map, player, floor: 6, manifest: cotwManifest, seed });
    for (const f of afterRaid) engine.setWorldFlag(f, true);
    engine.worldState.counters[COTW_DEEPEST_FLOOR_COUNTER] = 6;
    const line = getObjectiveLine(engine);
    expect(line?.text).toBe('Find a learning stone and learn a new spell.');
    expect(line?.bearing).toMatch(/^(shard-carrier|shard|broken stone) \d+ steps? [NSEW]+$/);
  });
});

type StoneRecord = { floor: number; spent?: boolean; found?: boolean };

/** A floor-5 hero after the raid whose floor-4 stone record reads `stone`, saved and loaded back. */
const savedAndLoaded = (stone: StoneRecord, { beforeTheFlag }: { beforeTheFlag: boolean }) => {
  const player = new Player({ position: { x: 2, y: 2 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 } });
  const engine = new GameEngine({ map: new GameMap(15, 15, TILES.FLOOR), player, floor: 5, manifest: cotwManifest, seed: 1337 });
  for (const f of [PROLOGUE_ENDED_FLAG, GATEWARD_HEARD_FLAG]) engine.setWorldFlag(f, true);
  engine.worldState.counters[COTW_DEEPEST_FLOOR_COUNTER] = 5;
  // A save written before this change has neither flag.
  if (beforeTheFlag) delete engine.worldState.flags[FIRST_STONE_READ_TRACKED_FLAG];
  player.learningStones.stones.push(stone);
  const { engine: reloaded } = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), cotwManifest);
  expect(reloaded.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(false);
  return reloaded;
};

describe('A hero saved before the flag existed', () => {
  it('is caught up on its first action when a stone was already read', () => {
    const engine = savedAndLoaded({ floor: 4, spent: true }, { beforeTheFlag: true });
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(true);
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_act1');
  });

  // The owner's call (issue #33): such a save cannot tell a read stone from a shard that faded unread.
  it('counts a shard that faded unread as read too', () => {
    const engine = savedAndLoaded({ floor: 4, found: true, spent: true }, { beforeTheFlag: true });
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(true);
  });

  it('keeps "Find a learning stone…" when no stone was read yet', () => {
    const engine = savedAndLoaded({ floor: 4, found: true }, { beforeTheFlag: true });
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(false);
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_first_spell_later');
  });

  it('is caught up only once: a shard fading later leaves the objective standing', () => {
    const engine = savedAndLoaded({ floor: 4, found: true }, { beforeTheFlag: true });
    engine.handlePlayerAction(new WaitAction(engine.player));
    engine.player.learningStones.stones[0].spent = true;
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(false);
  });
});

describe('A new run', () => {
  it('starts tracking the first read from its own world state', () => {
    expect(cotwManifest.initialWorldState?.flags[FIRST_STONE_READ_TRACKED_FLAG]).toBe(true);
  });

  it('keeps "Find a learning stone…" when a shard faded unread', () => {
    const engine = savedAndLoaded({ floor: 4, found: true, spent: true }, { beforeTheFlag: false });
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(false);
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_first_spell_later');
  });
});

describe('The first stone read', () => {
  const STONE_TILE = cotwManifest.tiles!.find((t) => t.type === COTW_LEARNING_STONES.tileId)!;

  /** A hero on floor 4 holding its shard, standing on the stone at (3, 2) with the card open. */
  const atTheStone = () => {
    const player = new Player({ position: { x: 2, y: 2 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 } });
    const engine = new GameEngine({ map: new GameMap(15, 15, TILES.FLOOR), player, floor: 4, manifest: cotwManifest, seed: 1337 });
    engine.map.setTile(3, 2, STONE_TILE);
    player.addItem(new Item({ id: 'shard-4', definitionId: COTW_LEARNING_STONES.shardItemId, name: 'Shard', category: 'quest', weight: 1, bulk: 1 }));
    engine.handlePlayerAction(new MovementAction(player, 1, 0));
    expect(player.x).toBe(3);
    return { engine, player };
  };

  it('sets the flag when the hero learns a face', () => {
    const { engine, player } = atTheStone();
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(false);
    expect(engine.handlePlayerAction(new ReadLearningStoneAction(player, 'firebolt')).success).toBe(true);
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(true);
  });

  it('sets the flag when the hero takes the rune instead', () => {
    const { engine, player } = atTheStone();
    expect(engine.handlePlayerAction(new ReadLearningStoneAction(player, null)).success).toBe(true);
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(true);
  });

  it('leaves it unset when the read is refused', () => {
    const { engine, player } = atTheStone();
    player.x = 8;
    expect(engine.handlePlayerAction(new ReadLearningStoneAction(player, 'firebolt')).success).toBe(false);
    expect(engine.getWorldFlag(FIRST_STONE_READ_FLAG)).toBe(false);
  });
});
