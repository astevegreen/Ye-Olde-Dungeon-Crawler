import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  serializeGame,
  type AutosaveManager,
  type CharacterProfile,
  type GameContentManifest,
  type GameEngine,
  type GameStateSummary,
  type Leaderboard,
  type ProfileManager,
} from '../../engine';
import { allowIsolatedFailures } from '../../../tests/setup/isolatedFailures';
import { replayProfile } from '../../ui/replayProfile';
import { showToast } from '../../ui/toast';
import { createRunSaves } from '../runSaves';

vi.mock('../../ui/toast', () => ({ showToast: vi.fn() }));
vi.mock('../../engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine')>()),
  serializeGame: vi.fn(),
}));

const hero = (alive = true) => ({ player: { isAlive: () => alive }, turnCount: 50 }) as unknown as GameEngine;
const profile = (): CharacterProfile => ({ id: 'p1', name: 'Ylva' }) as CharacterProfile;

function setup(run: { engine: GameEngine; profile: CharacterProfile } | null = { engine: hero(), profile: profile() }, onScreen = true) {
  const profileManager = { saveCharacter: vi.fn(), loadCharacterResult: vi.fn() };
  const autosaveManager = { autosave: vi.fn(), shouldAutosave: vi.fn(() => true), loadAutosaveResult: vi.fn() };
  const hallOfFame = { recordRun: vi.fn(() => true) };
  const choice = { open: false };
  const closeWindows = vi.fn();
  const saves = createRunSaves({
    profileManager: profileManager as unknown as ProfileManager,
    autosaveManager: autosaveManager as unknown as AutosaveManager,
    manifest: { id: 'pack' } as GameContentManifest,
    hallOfFame: hallOfFame as unknown as Leaderboard,
    hallOfFameName: 'Hall',
    engine: () => run?.engine ?? null,
    profile: () => run?.profile ?? null,
    runOnScreen: () => onScreen,
    choiceOpen: () => choice.open,
    closeWindows,
  });
  return { saves, profileManager, autosaveManager, hallOfFame, choice, run, closeWindows };
}

beforeEach(() => vi.mocked(showToast).mockClear());

describe('createRunSaves', () => {
  it('writes the run on screen before a restore, and nothing from the title screen', () => {
    const shown = setup();
    shown.saves.saveRunOnScreen('restore');
    expect(shown.profileManager.saveCharacter).toHaveBeenCalledWith(shown.run!.engine, shown.run!.profile);
    expect(shown.autosaveManager.autosave).toHaveBeenCalledTimes(1);

    const title = setup(undefined, false);
    title.saves.saveRunOnScreen('restore');
    expect(title.profileManager.saveCharacter).not.toHaveBeenCalled();
  });

  it('holds a due autosave back while a story choice is open, and writes it after the answer', () => {
    const { saves, autosaveManager, choice, run } = setup();
    choice.open = true;
    saves.autosaveIfDue(run!.engine);
    expect(autosaveManager.autosave).not.toHaveBeenCalled();

    choice.open = false;
    saves.autosaveIfDue(run!.engine);
    expect(autosaveManager.autosave).toHaveBeenCalledWith(run!.engine, run!.profile);
  });

  it('never autosaves a replayed report hero over its real save', () => {
    const { saves, autosaveManager } = setup({ engine: hero(), profile: replayProfile(profile()) });
    const render = vi.fn();
    saves.autosaveIfDue(hero());
    saves.saveLiveRun('quit');
    saves.onFloorChanged(undefined, render)(2);
    expect(autosaveManager.autosave).not.toHaveBeenCalled();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['missing', false],
    ['corrupt', true],
  ])('a %s save loads as nothing; told to the player: %s', (reason, told) => {
    const { saves, profileManager, autosaveManager } = setup();
    const failure = { ok: false, reason, message: `${reason} save` };
    profileManager.loadCharacterResult.mockReturnValue(failure);
    autosaveManager.loadAutosaveResult.mockReturnValue(failure);
    expect(saves.loadProfile('p1')).toBeNull();
    expect(saves.loadAutosave()).toBeNull();
    expect(vi.mocked(showToast).mock.calls).toEqual(told ? [[`${reason} save`, 'error', 6000], [`${reason} save`, 'error', 6000]] : []);
  });

  it('gives a living hero a save code of the current schema, the pack and the serialized run', () => {
    const data = { hero: 'serialized' };
    vi.mocked(serializeGame).mockReturnValue(data as never);
    const { saves, run } = setup();
    const envelope = saves.liveEnvelope();
    expect(serializeGame).toHaveBeenCalledWith(run!.engine, run!.profile);
    expect(envelope).toEqual({ schemaVersion: CURRENT_SCHEMA_VERSION, contentManifestId: 'pack', timestamp: expect.any(Number), data });
  });

  it('has no save code for a fallen hero', () => {
    expect(setup({ engine: hero(false), profile: profile() }).saves.liveEnvelope()).toBeNull();
    expect(setup(null).saves.liveEnvelope()).toBeNull();
  });

  it('tells the player when the hall of fame refuses the ended run', () => {
    const { saves, hallOfFame, run } = setup();
    hallOfFame.recordRun.mockReturnValue(false);
    saves.onRunEnded(run!.engine, vi.fn())('victorious', { status: 'victorious', entry: {} } as unknown as GameStateSummary);
    expect(vi.mocked(showToast)).toHaveBeenCalledWith(
      "This run could not be added to the Hall: the browser's storage refused it.",
      'error',
      8000
    );
  });

  it('records the ended run, writes its fate, and shows the screen even when the write fails', () => {
    const { saves, profileManager, hallOfFame, run } = setup();
    profileManager.saveCharacter.mockImplementation(() => {
      throw new Error('quota');
    });
    allowIsolatedFailures(); // the failed write is recorded on purpose
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const showScreen = vi.fn();
    const summary = { status: 'fallen', entry: { epitaph: 'Slain by a wolf' } } as unknown as GameStateSummary;
    saves.onRunEnded(run!.engine, showScreen)('fallen', summary);
    expect(hallOfFame.recordRun).toHaveBeenCalledWith(summary.entry);
    expect(run!.profile).toMatchObject({ questStatus: 'fallen', epitaph: 'Slain by a wolf' });
    expect(vi.mocked(showToast)).toHaveBeenCalledWith('Could not save: quota', 'error', 8000);
    expect(showScreen).toHaveBeenCalledWith('fallen', summary);
  });

  it('closes every open window before the end screen, so a choice never stays beside it', () => {
    const { saves, run, closeWindows } = setup();
    const order: string[] = [];
    closeWindows.mockImplementation(() => order.push('close'));
    const showScreen = vi.fn(() => order.push('screen'));
    saves.onRunEnded(run!.engine, showScreen)('fallen', { status: 'fallen', entry: null } as unknown as GameStateSummary);
    expect(order).toEqual(['close', 'screen']);
  });

  it('autosaves on a floor change after the callback the engine already had, then redraws', () => {
    const { saves, autosaveManager } = setup();
    const order: string[] = [];
    const previous = vi.fn(() => order.push('previous'));
    autosaveManager.autosave.mockImplementation(() => order.push('autosave'));
    saves.onFloorChanged(previous, () => order.push('render'))(3);
    expect(previous).toHaveBeenCalledWith(3);
    expect(order).toEqual(['previous', 'autosave', 'render']);
  });
});
