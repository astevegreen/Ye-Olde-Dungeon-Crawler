import {
  CURRENT_SCHEMA_VERSION,
  flightRecorder,
  serializeGame,
  shouldNotifyPlayer,
  type AutosaveManager,
  type AutosaveSlot,
  type CharacterProfile,
  type GameContentManifest,
  type GameEngine,
  type GameStateSummary,
  type LoadFailure,
  type Leaderboard,
  type ProfileManager,
  type QuestStatus,
  type SaveData,
  type VersionedSaveEnvelope,
} from '../engine';
import { isReplayProfile } from '../ui/replayProfile';
import { safely } from '../ui/safeStep';
import { showToast } from '../ui/toast';

interface RunSavesDeps {
  profileManager: ProfileManager;
  autosaveManager: AutosaveManager;
  manifest: GameContentManifest;
  /** The hall of fame in browser storage; the engine records a finished run only into its own board. */
  hallOfFame: Leaderboard;
  hallOfFameName: string;
  engine: () => GameEngine | null;
  profile: () => CharacterProfile | null;
  /** Whether the game, not the title screen or main menu, is on screen. */
  runOnScreen: () => boolean;
  /** Whether a story choice waits for its answer. */
  choiceOpen: () => boolean;
  /** Closes every open window without answering it: a choice the dead hero cannot take. */
  closeWindows: () => void;
}

type Loaded = { engine: GameEngine; profile: CharacterProfile };

/**
 * The run's saves and loads: autosave, Save & Quit's write, the save-code envelope, the
 * game-over write, and loads that tell the player why they failed (ARCHITECTURE.md §5).
 */
export function createRunSaves(deps: RunSavesDeps) {
  const { profileManager, autosaveManager, manifest } = deps;

  /** A replayed report's hero is not autosaved: its real save would be overwritten. */
  const autosave = (engine: GameEngine, profile: CharacterProfile): void => {
    if (!isReplayProfile(profile)) autosaveManager.autosave(engine, profile);
  };

  /** A save the storage refused (a full quota): recorded and told, never fatal (R-stor-9). */
  const reportSaveFailure = (err: Error, label: string): void => {
    console.error(`[Save] ${label} failed:`, err);
    flightRecorder.recordError(err, { source: label });
    showToast(`Could not save: ${err.message}`, 'error', 8000);
  };

  /** Saves the live run as Save & Quit does; a write that fails cannot stop the caller. */
  const saveLiveRun = (label: string): void => {
    const engine = deps.engine();
    const profile = deps.profile();
    if (!engine || !profile) return;
    safely(label, () => profileManager.saveCharacter(engine, profile), reportSaveFailure);
    autosave(engine, profile);
  };

  /** A missing save is routine and stays silent; a corrupt, too-new or unmigratable one is shown. */
  const notifyFailure = (outcome: LoadFailure): null => {
    if (shouldNotifyPlayer(outcome)) showToast(outcome.message, 'error', 6000);
    return null;
  };

  const envelope = (engine: GameEngine, profile: CharacterProfile): VersionedSaveEnvelope<SaveData> => ({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    contentManifestId: manifest.id,
    timestamp: Date.now(),
    data: serializeGame(engine, profile),
  });

  return {
    saveLiveRun,

    /** The periodic background autosave, every 50 turns. Under an open choice it stays due until the answer. */
    autosaveIfDue(engine: GameEngine): void {
      if (deps.choiceOpen()) return;
      const profile = deps.profile();
      if (profile && autosaveManager.shouldAutosave(engine.turnCount)) autosave(engine, profile);
    },

    /**
     * A restore that starts another run (a dropped save file, a pasted save code, an F2
     * report) saves the run on screen first (R-main-11). From the title screen the run was
     * saved on the way out, and its hero may since have been deleted, so nothing is written.
     */
    saveRunOnScreen(label: string): void {
      if (deps.runOnScreen()) saveLiveRun(label);
    },

    loadProfile(profileId: string): Loaded | null {
      const outcome = profileManager.loadCharacterResult(profileId);
      return outcome.ok ? outcome.value : notifyFailure(outcome);
    },

    loadAutosave(slot: AutosaveSlot = 'latest'): Loaded | null {
      const outcome = autosaveManager.loadAutosaveResult(manifest, slot);
      return outcome.ok ? outcome.value : notifyFailure(outcome);
    },

    /** The save-code envelope of the run on screen, as it stands now. */
    envelope,

    /** The live run's envelope; a fallen run has no save code, its state is never loadable (§5). */
    liveEnvelope(): VersionedSaveEnvelope<SaveData> | null {
      const engine = deps.engine();
      const profile = deps.profile();
      return engine && profile && engine.player.isAlive() ? envelope(engine, profile) : null;
    },

    /**
     * The run's end: the hall of fame and the profile's fate are written first, but cannot
     * stop the screen, the only way to the death and victory screens; a full quota throws (R-stor-9).
     */
    onRunEnded(engine: GameEngine, showScreen: (status: QuestStatus, summary: GameStateSummary) => void) {
      return (status: QuestStatus, summary: GameStateSummary): void => {
        if (summary.entry && !deps.hallOfFame.recordRun(summary.entry)) {
          showToast(`This run could not be added to the ${deps.hallOfFameName}: the browser's storage refused it.`, 'error', 8000);
        }
        const profile = deps.profile();
        if (profile) {
          profile.questStatus = status;
          if (summary.entry?.epitaph) {
            profile.epitaph = summary.entry.epitaph;
          }
          safely('game-over save', () => profileManager.saveCharacter(engine, profile), reportSaveFailure);
        }
        // A death in the same turn as a choice would leave its window open beside the end screen.
        safely('closing windows', deps.closeWindows, (err, label) => flightRecorder.recordError(err, { source: label }));
        showScreen(status, summary);
      };
    },

    /** Chains the autosave on a floor change after whatever callback the engine already had. */
    onFloorChanged(previous: ((floor: number) => void) | undefined, render: () => void) {
      return (floor: number): void => {
        if (previous) previous(floor);
        const engine = deps.engine();
        const profile = deps.profile();
        if (engine && profile) autosave(engine, profile);
        render();
      };
    },
  };
}
