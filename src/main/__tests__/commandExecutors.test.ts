import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ChannelRuneOfReturnAction,
  ClimbStairsAction,
  ItemFactory,
  GameEngine,
  GameMap,
  Player,
  QuickLootAction,
  SearchAction,
  TILES,
  WaitAction,
  type CharacterProfile,
} from '../../engine';
import { COMMAND_CATALOG, type CommandId, type CommandMetadata } from '../commandCatalog';
import { createCommandExecutors, type CommandExecutorDeps, type ExecutorRenderer } from '../commandExecutors';
import { gateTurnCommand } from '../turnGate';

const makeEngine = (): GameEngine => {
  const map = new GameMap(8, 8);
  map.fill(TILES.FLOOR);
  const player = new Player({ position: { x: 3, y: 3 } });
  map.addEntity(player);
  return new GameEngine({ map, player });
};

/** Every dependency a spy, so a test sees which one an executor reached for. */
function makeDeps(over: Partial<CommandExecutorDeps> = {}) {
  const renderer = {
    render: vi.fn(),
    inspectOverlay: { close: vi.fn(), open: vi.fn() },
    targetingOverlay: { close: vi.fn() },
    mapOverlay: { close: vi.fn(), open: vi.fn() },
  } satisfies ExecutorRenderer;
  const inputHandler = { openContextHelp: vi.fn() };
  const profile = { id: 'p1' } as CharacterProfile;
  const deps = {
    renderer: () => renderer,
    inputHandler: () => inputHandler,
    activeEngine: () => null,
    activeProfile: () => profile,
    openMenuTab: vi.fn(),
    triggerQuickSpell: vi.fn(),
    processVisualEffectsAndRender: vi.fn(() => Promise.resolve()),
    startRest: vi.fn(),
    startExplore: vi.fn(),
    startTravelToStairs: vi.fn(),
    toggleDiagnostics: vi.fn(),
    openMessageLog: vi.fn(),
    toggleFeedback: vi.fn(),
    promptSaveAndQuit: vi.fn(),
    downloadSave: vi.fn(() => 'hero.cotw'),
    saveEnvelope: vi.fn(() => ({}) as never),
    openSaveCode: vi.fn(),
    openSettings: vi.fn(),
    runCompanionKey: vi.fn(),
    openRuneTree: vi.fn(),
    ...over,
  } satisfies CommandExecutorDeps;
  return { deps, renderer, inputHandler };
}

const catalog = COMMAND_CATALOG as readonly CommandMetadata[];
/** The hero an action was built for (actions name it `player` or `entity`). */
const actor = (action: unknown): unknown => (action as { player?: unknown; entity?: unknown }).player ?? (action as { entity?: unknown }).entity;

describe('commandExecutors: one executor per catalog command', () => {
  it('has an executor for every catalog id and no other', () => {
    const executors = createCommandExecutors(makeDeps().deps);
    expect(Object.keys(executors).sort()).toEqual(catalog.map((c) => c.id).sort());
  });
});

describe('commandExecutors: each does its action on the engine it is handed', () => {
  let a: GameEngine;
  let b: GameEngine;
  beforeEach(() => {
    a = makeEngine();
    b = makeEngine();
  });

  it.each([
    ['wait', WaitAction],
    ['search', SearchAction],
    ['quick-loot', QuickLootAction],
    ['stairs', ClimbStairsAction],
    ['channel_rune_of_return', ChannelRuneOfReturnAction],
  ] as const)(
    '%s acts for the hero of the engine it is handed',
    (id, actionClass) => {
      const { deps } = makeDeps();
      const executors = createCommandExecutors(deps);
      const onA = vi.spyOn(a, 'handlePlayerAction').mockReturnValue({ success: true, cost: 0 });
      const onB = vi.spyOn(b, 'handlePlayerAction').mockReturnValue({ success: true, cost: 0 });
      executors[id](a);
      executors[id](b); // the same executors, a later run's engine
      expect(onA).toHaveBeenCalledTimes(1);
      expect(onB).toHaveBeenCalledTimes(1);
      expect(onA.mock.calls[0][0]).toBeInstanceOf(actionClass);
      expect(onB.mock.calls[0][0]).toBeInstanceOf(actionClass);
      expect(actor(onA.mock.calls[0][0])).toBe(a.player);
      expect(actor(onB.mock.calls[0][0])).toBe(b.player);
      expect(deps.processVisualEffectsAndRender).toHaveBeenCalledTimes(2);
    }
  );

  it.each([
    ['sort-pack', 'sort_pack'],
    ['dismiss_companion', 'dismiss_companion'],
    ['consolidate-coins', 'consolidate_coins'],
  ] as const)('%s dispatches %s on the engine it is handed', (id, type) => {
    const executors = createCommandExecutors(makeDeps().deps);
    const onA = vi.spyOn(a.commandBus, 'dispatch');
    const onB = vi.spyOn(b.commandBus, 'dispatch');
    executors[id](b);
    expect(onA).not.toHaveBeenCalled();
    expect(onB).toHaveBeenCalledWith(expect.objectContaining({ type }));
  });

  it('consolidate-coins names the container that took the coins (a belt), as the inventory does', () => {
    b.player.inventory.paperdoll.equip(ItemFactory.createCoinPurse('belt-purse'), 'waist');
    b.player.inventory.primaryPack.addItem(ItemFactory.createGoldCoins('loose-gold', 5));
    const { deps } = makeDeps();
    createCommandExecutors(deps)['consolidate-coins'](b);
    const line = b.messages.at(-1) ?? '';
    expect(line).toMatch(/^Consolidated 1 coin stack into .+\.$/);
    expect(line).toBe('Consolidated 1 coin stack into belt.');
    createCommandExecutors(deps)['consolidate-coins'](b);
    expect(b.messages.at(-1)).toBe('No loose coins in backpack to consolidate.');
  });

  it('sort-pack sorts by category and redraws', () => {
    const { deps, renderer } = makeDeps();
    const onB = vi.spyOn(b.commandBus, 'dispatch');
    createCommandExecutors(deps)['sort-pack'](b);
    expect(onB).toHaveBeenCalledWith({ type: 'sort_pack', payload: { mode: 'category' } });
    expect(renderer.render).toHaveBeenCalledTimes(1);
  });

  it('run-advisory opens the context help and redraws', () => {
    const { deps, inputHandler, renderer } = makeDeps();
    createCommandExecutors(deps)['run-advisory'](b);
    expect(inputHandler.openContextHelp).toHaveBeenCalledTimes(1);
    expect(renderer.render).toHaveBeenCalledTimes(1);
  });

  it('inventory opens its tab and redraws', () => {
    const { deps, renderer } = makeDeps();
    createCommandExecutors(deps).inventory(b);
    expect(deps.openMenuTab).toHaveBeenCalledWith('inventory');
    expect(renderer.render).toHaveBeenCalledTimes(1);
  });

  it('dismiss_companion redraws', () => {
    const { deps, renderer } = makeDeps();
    createCommandExecutors(deps).dismiss_companion(b);
    expect(renderer.render).toHaveBeenCalledTimes(1);
  });

  describe('summon_companion', () => {
    const setup = (state: Record<string, unknown>) => {
      Object.assign(b, state);
      const made = makeDeps();
      const dispatch = vi.spyOn(b.commandBus, 'dispatch');
      createCommandExecutors(made.deps).summon_companion(b);
      return { ...made, dispatch };
    };

    it('says so when the companion is already at your side', () => {
      const { dispatch, renderer } = setup({ companion: { name: 'Fenrir' }, dismissedCompanion: { companionDefinitionId: 'x' } });
      expect(b.messages.at(-1)).toBe('Fenrir is already at your side.');
      expect(dispatch).not.toHaveBeenCalled();
      expect(renderer.render).toHaveBeenCalledTimes(1);
    });

    it('summons a dismissed companion by its definition', () => {
      const { dispatch, renderer } = setup({ dismissedCompanion: { companionDefinitionId: 'wolf' } });
      expect(dispatch).toHaveBeenCalledWith({ type: 'summon_companion', payload: { companionId: 'wolf' } });
      expect(renderer.render).toHaveBeenCalledTimes(1);
    });

    it('says there is none yet when the campaign has companions', () => {
      const { dispatch } = setup({ manifest: { companions: [{ id: 'wolf' }] } });
      expect(b.messages.at(-1)).toBe('You have no companion yet.');
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('says none is available when the campaign has no companions', () => {
      const { dispatch } = setup({ manifest: { companions: [] } });
      expect(b.messages.at(-1)).toBe('No companion is available in this campaign.');
      expect(dispatch).not.toHaveBeenCalled();
    });
  });

  it.each(['run-advisory', 'consolidate-coins', 'summon_companion'] as const)('%s logs to the engine it is handed', (id) => {
    const executors = createCommandExecutors(makeDeps().deps);
    const before = a.messages.length;
    executors[id](b);
    expect(b.messages.length).toBeGreaterThan(0);
    expect(a.messages).toHaveLength(before);
  });

  it('inspect and map open their overlays on the handed engine, through the live renderer', () => {
    const { deps, renderer } = makeDeps();
    const executors = createCommandExecutors(deps);
    executors.inspect(a);
    executors.inspect(b);
    expect(renderer.inspectOverlay.open).toHaveBeenLastCalledWith(b);
    executors.map(b);
    expect(renderer.mapOverlay.open).toHaveBeenLastCalledWith(b);
    expect(renderer.inspectOverlay.close).toHaveBeenCalled();
  });

  it('does nothing visible when no renderer is up yet, and reads the renderer when it runs', () => {
    let current: ExecutorRenderer | null = null;
    const { deps, renderer } = makeDeps({ renderer: () => current });
    const executors = createCommandExecutors(deps);
    expect(() => executors.inspect(a)).not.toThrow();
    expect(renderer.inspectOverlay.open).not.toHaveBeenCalled();
    current = renderer;
    executors.inspect(a);
    expect(renderer.inspectOverlay.open).toHaveBeenCalledWith(a);
  });

  it('export-save logs the file name on the handed engine, or the failure', () => {
    const { deps } = makeDeps();
    createCommandExecutors(deps)['export-save'](b);
    expect(deps.downloadSave).toHaveBeenCalledWith('p1');
    expect(b.messages.at(-1)).toBe('Exported character save to hero.cotw.');
    const failing = makeDeps({
      downloadSave: () => {
        throw new Error('no storage');
      },
    });
    createCommandExecutors(failing.deps)['export-save'](a);
    expect(a.messages.at(-1)).toBe('Export failed: no storage');
  });

  it('save-code opens the envelope of the run on screen, read when it runs', () => {
    let live: GameEngine | null = null;
    const { deps } = makeDeps({ activeEngine: () => live });
    const executors = createCommandExecutors(deps);
    executors['save-code'](a);
    expect(deps.openSaveCode).not.toHaveBeenCalled();
    live = b;
    executors['save-code'](a);
    expect(deps.saveEnvelope).toHaveBeenCalledWith(b, expect.objectContaining({ id: 'p1' }));
    expect(deps.openSaveCode).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['spellbook', 'openMenuTab', ['spellbook']],
    ['inventory', 'openMenuTab', ['inventory']],
    ['compendium', 'openMenuTab', ['bestiary']],
    ['allocate-stats', 'openMenuTab', ['character']],
    ['character_menu', 'openMenuTab', ['character']],
    ['pacts', 'openMenuTab', ['pacts']],
    ['story', 'openMenuTab', ['story']],
    ['cast-quick-spell-1', 'triggerQuickSpell', [0]],
    ['rest', 'startRest', []],
    ['explore', 'startExplore', []],
    ['travel-stairs', 'startTravelToStairs', []],
    ['diagnostics', 'toggleDiagnostics', []],
    ['message-log', 'openMessageLog', []],
    ['feedback', 'toggleFeedback', []],
    ['save-quit', 'promptSaveAndQuit', []],
    ['settings', 'openSettings', []],
    ['rune_of_return_tree', 'openRuneTree', []],
    ['use_companion_skill', 'runCompanionKey', ['skill']],
  ] as const)('%s calls %s', (id, dep, args) => {
    const { deps } = makeDeps();
    createCommandExecutors(deps)[id](a);
    expect(deps[dep]).toHaveBeenCalledWith(...args);
  });

  it('help opens the context help through the live input handler', () => {
    const { deps, inputHandler } = makeDeps();
    createCommandExecutors(deps).help(a);
    expect(inputHandler.openContextHelp).toHaveBeenCalledTimes(1);
  });
});

describe('commandExecutors: the turn gate still refuses a command that spends a turn', () => {
  const gated = (id: CommandId, canAct: () => boolean, deps: CommandExecutorDeps) => {
    const meta = catalog.find((c) => c.id === id)!;
    return gateTurnCommand(meta.spendsTurn, createCommandExecutors(deps)[id], canAct);
  };

  it.each(catalog.filter((c) => c.spendsTurn).map((c) => c.id as CommandId))('%s does nothing while the hero may not act', (id) => {
    const engine = makeEngine();
    const { deps } = makeDeps();
    const acted = vi.spyOn(engine, 'handlePlayerAction');
    gated(id, () => false, deps)(engine);
    expect(acted).not.toHaveBeenCalled();
    for (const fn of Object.values(deps)) {
      if (typeof fn === 'function' && 'mock' in fn) expect(fn).not.toHaveBeenCalled();
    }
  });

  it('runs once the gate opens', () => {
    const engine = makeEngine();
    const { deps } = makeDeps();
    const acted = vi.spyOn(engine, 'handlePlayerAction').mockReturnValue({ success: true, cost: 0 });
    gated('wait', () => true, deps)(engine);
    expect(acted).toHaveBeenCalledTimes(1);
  });
});
