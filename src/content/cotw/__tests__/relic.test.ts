import { describe, it, expect } from 'vitest';
import { Container, GameEngine, GameMap, NPC, Player, TILES, WaitAction, createWorldState, setFlag, getCurrentObjective, type EngineContext } from '../../../engine';
import { DropAction, QuickLootAction } from '../../../engine/actions/inventory-actions';
import { deserializeGame, serializeGame } from '../../../engine/storage/serializer';
import { cotwManifest } from '../index';
import { COTW_GRIMOIRES } from '../grimoires';
import { HEARTH_COLD_STAGES, HEARTH_COLD_TURNS_COUNTER } from '../hearthCold';
import { createScaledItem } from '../../../engine';
import { COTW_ITEMS } from '../items';
import { COTW_RELIC_HOOK, HEARTH_TEAR_ID, HEARTH_TEAR_RETURNED_FLAG, RELIC_RECOVERED_FLAG } from '../relic';
import { COTW_TOWN_REACTIVE_HOOK } from '../narrative';
import { COTW_OBJECTIVES } from '../objectives';
import { COTW_DEEPEST_FLOOR_COUNTER } from '../spellTablets';
import { COTW_QUEST } from '../quest';
import { endingNarrative } from '../../../engine';

function context(floor: number): { engine: EngineContext; player: Player; logs: string[] } {
  const worldState = createWorldState();
  const logs: string[] = [];
  const player = new Player({ name: 'Sven', position: { x: 2, y: 2 } });
  const engine: EngineContext = {
    player,
    map: new GameMap(10, 10),
    surfaces: null as never,
    worldState,
    rng: () => 0.5,
    log: (m) => logs.push(m),
    getWorldFlag: (f) => Boolean(worldState.flags[f]),
    setWorldFlag: (f, v) => setFlag(worldState, f, v),
    currentFloor: floor,
    removeEntity: () => true,
    addEntity: () => true,
    compendium: null as never,
  };
  return { engine, player, logs };
}

const shard = () => createScaledItem(COTW_ITEMS.find((i) => i.id === HEARTH_TEAR_ID)!, 'shard-1', 25, () => 0.5);
const act = (hook: typeof COTW_RELIC_HOOK, { engine, player }: ReturnType<typeof context>) =>
  hook.execute({ action: null as never, actionType: 'WaitAction', actor: player, engine });

describe('The Hearth-Tear: reclaimed, carried home, the thaw', () => {
  it('is recovered once carried, even inside a nested container', () => {
    const ctx = context(25);
    act(COTW_RELIC_HOOK, ctx);
    expect(ctx.engine.getWorldFlag(RELIC_RECOVERED_FLAG)).toBe(false);

    const pouch = new Container({ id: 'pouch', name: 'Pouch', category: 'container', weight: 10, bulk: 10, quality: 'normal', identified: true, containerType: 'purse', maxWeightCapacity: 5000, maxBulkCapacity: 5000 });
    pouch.addItem(shard());
    ctx.player.inventory.primaryPack.addItem(pouch);
    act(COTW_RELIC_HOOK, ctx);
    expect(ctx.engine.getWorldFlag(RELIC_RECOVERED_FLAG)).toBe(true);
    expect(ctx.logs.some((l) => l.includes('Carry it home'))).toBe(true);
  });

  it("keeps Act 1's line up until the Hearth-Tear is found, whatever happened at the siphon", () => {
    const deep = context(22);
    const view = {
      manifest: { objectives: COTW_OBJECTIVES },
      getWorldFlag: (f: string) => deep.engine.getWorldFlag(f),
      getWorldCounter: (c: string) => deep.engine.worldState.counters[c] ?? 0,
    };
    deep.engine.worldState.counters[COTW_DEEPEST_FLOOR_COUNTER] = 22;
    setFlag(deep.engine.worldState, 'savior_of_jarnvidr', true);
    setFlag(deep.engine.worldState, 'blood_tainted_hero', true);
    expect(getCurrentObjective(view as never)?.id).toBe('cotw_objective_act1');

    setFlag(deep.engine.worldState, RELIC_RECOVERED_FLAG, true);
    expect(getCurrentObjective(view as never)?.id).toBe('cotw_objective_return');
  });

  it('asks to be carried home, and the errand ends with the thaw in town', () => {
    const view = (ctx: ReturnType<typeof context>) => ({
      manifest: { objectives: COTW_OBJECTIVES },
      getWorldFlag: (f: string) => ctx.engine.getWorldFlag(f),
      getWorldCounter: (c: string) => ctx.engine.worldState.counters[c] ?? 0,
    });
    const town = context(0);
    town.engine.worldState.counters[COTW_DEEPEST_FLOOR_COUNTER] = 26;
    setFlag(town.engine.worldState, RELIC_RECOVERED_FLAG, true);
    town.player.inventory.primaryPack.addItem(shard());
    expect(getCurrentObjective(view(town) as never)?.id).toBe('cotw_objective_return');

    act(COTW_TOWN_REACTIVE_HOOK, town);
    expect(town.engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG)).toBe(true);
    expect(town.logs.some((l) => l.includes('THE GREAT THAW'))).toBe(true);
    expect(getCurrentObjective(view(town) as never)?.id).toBe('cotw_objective_act2');
  });
});

describe('The Hearth-Tear dropped below', () => {
  const played = () => {
    const player = new Player({ id: 'hero', name: 'Sven', position: { x: 4, y: 5 }, stats: { hp: 40, maxHp: 40, attack: 10, defense: 5 }, grimoireSystem: COTW_GRIMOIRES });
    const engine = new GameEngine({ map: new GameMap(12, 12, TILES.FLOOR), player, floor: 24, manifest: cotwManifest });
    player.inventory.primaryPack.addItem(shard());
    engine.handlePlayerAction(new WaitAction(player));
    expect(engine.getWorldFlag(RELIC_RECOVERED_FLAG)).toBe(true);
    return engine;
  };
  const wait = (engine: GameEngine) => engine.handlePlayerAction(new WaitAction(engine.player));
  const drop = (engine: GameEngine) => engine.handlePlayerAction(new DropAction(engine.player, engine.player.inventory.primaryPack.getItem('shard-1')!));
  const greeting = (engine: GameEngine, id: string) => (engine.map.getEntityById(id) as NPC).greeting;
  const reload = (engine: GameEngine) => deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), cotwManifest).engine;

  it('brings no thaw, and the town and the objective say it is missing', () => {
    const engine = played();
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_return');
    engine.worldState.counters[HEARTH_COLD_TURNS_COUNTER] = HEARTH_COLD_STAGES[0].turns;
    drop(engine);
    expect(engine.messages.some((m) => m.includes('lies where you left it, on floor 24'))).toBe(true);
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_tear_left');

    engine.changeFloor(0);
    wait(engine);
    expect(engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG)).toBe(false);
    expect(engine.messages.some((m) => m.includes('THE GREAT THAW'))).toBe(false);
    expect(greeting(engine, 'npc-olaf')).not.toContain('Hearth-Tear is restored');
    expect(greeting(engine, 'npc-guard')).toBe(HEARTH_COLD_STAGES[0].greeting);
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_tear_left');
  });

  it('waits on its floor, through saves and loads, and brings the thaw once carried home', () => {
    let engine = played();
    const at = { x: engine.player.x, y: engine.player.y };
    drop(engine);
    engine = reload(engine);
    engine.changeFloor(0);
    wait(engine);
    engine = reload(engine);

    engine.changeFloor(24, at);
    expect(engine.map.getItemsAt(at.x, at.y).map((i) => i.definitionId)).toEqual([HEARTH_TEAR_ID]);
    engine.handlePlayerAction(new QuickLootAction(engine.player));
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_return');

    engine.changeFloor(0);
    wait(engine);
    expect(engine.getWorldFlag(HEARTH_TEAR_RETURNED_FLAG)).toBe(true);
    expect(greeting(engine, 'npc-olaf')).toContain('Hearth-Tear is restored');
    expect(getCurrentObjective(engine)?.id).toBe('cotw_objective_act2');
  });
});

describe('The Sealed ending, told by whether the Hearth-Tear came home', () => {
  const told = (returned: boolean): string => {
    const { engine } = context(50);
    if (returned) engine.setWorldFlag(HEARTH_TEAR_RETURNED_FLAG, true);
    return endingNarrative(COTW_QUEST.endings!.sealed, engine.worldState).join(' ');
  };

  it('says the hearths burn warm only after the Great Thaw', () => {
    expect(told(true)).toContain('hearths burn warm again');
    expect(told(true)).not.toContain('never came home');
  });

  it('says the Tear never came home when it did not', () => {
    expect(told(false)).toContain('never came home');
    expect(told(false)).not.toContain('burn warm');
  });
});
