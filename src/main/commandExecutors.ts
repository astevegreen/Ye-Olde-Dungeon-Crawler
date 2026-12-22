import {
  ChannelRuneOfReturnAction,
  ClimbStairsAction,
  QuickLootAction,
  SageService,
  SearchAction,
  WaitAction,
  type CharacterProfile,
  type GameEngine,
  type SaveData,
  type VersionedSaveEnvelope,
} from '../engine';
import { runAndExplain } from '../ui/actionFeedback';
import type { CommandId } from './commandCatalog';
import { openLookMode } from './turnGate';

/** What the executors draw and open through: the canvas renderer's overlays and its redraw. */
export interface ExecutorRenderer {
  render(): void;
  inspectOverlay: { close(): void; open(engine: GameEngine): void };
  targetingOverlay: { close(): void };
  mapOverlay: { close(): void; open(engine: GameEngine): void };
}

/**
 * Everything the palette's executors reach for. The renderer, the input handler and the run
 * on screen are getters: they outlive one launch (or change under it), so an executor reads
 * the live one when it runs and never keeps a launch's own (see the note above `if (!renderer)`
 * in `launchGame`). The engine itself is the one each executor is handed.
 */
export interface CommandExecutorDeps {
  renderer: () => ExecutorRenderer | null;
  inputHandler: () => { openContextHelp(): void } | null;
  activeEngine: () => GameEngine | null;
  activeProfile: () => CharacterProfile | null;
  openMenuTab: (tabId: string) => void;
  triggerQuickSpell: (slotIndex: number) => void;
  /** Plays and redraws what the last action queued. */
  processVisualEffectsAndRender: () => Promise<void>;
  startRest: () => void;
  /** Auto-explore, as its key starts it. */
  startExplore: () => void;
  /** The walk to the known stairs down, as its key starts it. */
  startTravelToStairs: () => void;
  toggleDiagnostics: () => void;
  openMessageLog: () => void;
  toggleFeedback: () => void;
  promptSaveAndQuit: () => void;
  /** Starts the save file download for a profile; returns the file name. */
  downloadSave: (profileId: string) => string;
  saveEnvelope: (engine: GameEngine, profile: CharacterProfile) => VersionedSaveEnvelope<SaveData>;
  openSaveCode: (envelope: VersionedSaveEnvelope<SaveData>) => void;
  openSettings: () => void;
  runCompanionKey: (command: 'call' | 'skill') => void;
  openRuneTree: () => void;
}

export type CommandExecutors = Record<CommandId, (eng: GameEngine) => void>;

/**
 * The palette's executor for each catalog command. Ungated: `launchGame` wraps each in
 * `gateTurnCommand`, so a command that spends a turn is refused when the hero may not act.
 */
export function createCommandExecutors(deps: CommandExecutorDeps): CommandExecutors {
  const { renderer, inputHandler, processVisualEffectsAndRender } = deps;
  return {
    inspect: (eng) => {
      const r = renderer();
      if (r) {
        openLookMode(r, eng);
        r.render();
      }
    },
    spellbook: () => deps.openMenuTab('spellbook'),
    // The same path as the quick-spell-1 key: an aimed spell starts aiming.
    'cast-quick-spell-1': () => deps.triggerQuickSpell(0),
    inventory: () => {
      deps.openMenuTab('inventory');
      renderer()?.render();
    },
    compendium: () => deps.openMenuTab('bestiary'),
    'allocate-stats': () => deps.openMenuTab('character'),
    character_menu: () => deps.openMenuTab('character'),
    pacts: () => deps.openMenuTab('pacts'),
    story: () => deps.openMenuTab('story'),
    'run-advisory': (eng) => {
      const rep = SageService.getRunAdvisory(eng);
      eng.log(`*** SAGE ADVISORY (Floor ${rep.targetFloor}): ${rep.summary} ***`);
      for (const w of rep.warnings) {
        eng.log(`[${w.severity.toUpperCase()}] ${w.title}: ${w.recommendation}`);
      }
      inputHandler()?.openContextHelp();
      renderer()?.render();
    },
    help: () => {
      inputHandler()?.openContextHelp();
    },
    'quick-loot': (eng) => {
      const act = new QuickLootAction(eng.player);
      eng.handlePlayerAction(act);
      void processVisualEffectsAndRender();
    },
    'sort-pack': (eng) => {
      eng.commandBus.dispatch({ type: 'sort_pack', payload: { mode: 'category' } });
      renderer()?.render();
    },
    'consolidate-coins': (eng) => {
      const res = (eng.commandBus.dispatch({ type: 'consolidate_coins' }).data as { count: number; into: string } | undefined) ?? { count: 0, into: '' };
      if (res.count > 0) {
        // Names what took the coins, as the inventory's own line does.
        eng.log(`Consolidated ${res.count} coin stack${res.count > 1 ? 's' : ''} into ${res.into}.`);
      } else {
        eng.log('No loose coins in backpack to consolidate.');
      }
      renderer()?.render();
    },
    wait: (eng) => {
      const act = new WaitAction(eng.player);
      eng.handlePlayerAction(act);
      void processVisualEffectsAndRender();
    },
    rest: () => deps.startRest(),
    explore: () => deps.startExplore(),
    'travel-stairs': () => deps.startTravelToStairs(),
    search: (eng) => {
      const act = new SearchAction(eng.player, eng.rng);
      eng.handlePlayerAction(act);
      void processVisualEffectsAndRender();
    },
    stairs: (eng) => {
      // Says why when it can't (not on stairs), as the keys and HUD button do.
      runAndExplain(eng, new ClimbStairsAction(eng.player));
      void processVisualEffectsAndRender();
    },
    map: (eng) => {
      const r = renderer();
      if (r) {
        r.inspectOverlay.close();
        r.targetingOverlay.close();
        r.mapOverlay.open(eng);
        r.render();
      }
    },
    diagnostics: () => {
      deps.toggleDiagnostics();
    },
    'message-log': () => {
      deps.openMessageLog();
    },
    feedback: () => {
      deps.toggleFeedback();
    },
    'save-quit': () => {
      deps.promptSaveAndQuit();
    },
    'export-save': (eng) => {
      const profile = deps.activeProfile();
      if (profile) {
        try {
          const fileName = deps.downloadSave(profile.id);
          eng.log(`Exported character save to ${fileName}.`);
          renderer()?.render();
        } catch (err) {
          eng.log(`Export failed: ${(err as Error).message}`);
        }
      }
    },
    'save-code': () => {
      const engine = deps.activeEngine();
      const profile = deps.activeProfile();
      if (engine && profile) deps.openSaveCode(deps.saveEnvelope(engine, profile));
    },
    settings: () => {
      deps.openSettings();
    },
    summon_companion: (eng) => {
      // The hero's own companion: the one dismissed or fallen (the engine refuses a
      // fallen one). A pack's story grants the first (`grantCompanion`); a key never does.
      const defId =
        eng.dismissedCompanion?.companionDefinitionId ??
        eng.deadCompanionRecord?.companionDefinitionId;
      if (eng.companion) {
        eng.log(`${eng.companion.name} is already at your side.`);
      } else if (defId) {
        eng.commandBus.dispatch({ type: 'summon_companion', payload: { companionId: defId } });
      } else {
        eng.log(eng.manifest?.companions?.length ? 'You have no companion yet.' : 'No companion is available in this campaign.');
      }
      renderer()?.render();
    },
    dismiss_companion: (eng) => {
      eng.commandBus.dispatch({ type: 'dismiss_companion' });
      renderer()?.render();
    },
    use_companion_skill: () => {
      deps.runCompanionKey('skill');
      void processVisualEffectsAndRender();
    },
    rune_of_return_tree: () => {
      deps.openRuneTree();
    },
    channel_rune_of_return: (eng) => {
      runAndExplain(eng, new ChannelRuneOfReturnAction(eng.player));
      void processVisualEffectsAndRender();
    },
  };
}
