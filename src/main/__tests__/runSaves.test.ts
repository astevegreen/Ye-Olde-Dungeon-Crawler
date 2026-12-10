import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AutosaveManager, CharacterProfile, GameContentManifest, GameEngine, GameStateSummary, Leaderboard, ProfileManager } from '../../engine';
import { allowIsolatedFailures } from '../../../tests/setup/isolatedFailures';
import { replayProfile } from '../../ui/replayProfile';
import { showToast } from '../../ui/toast';
import { createRunSaves } from '../runSaves';

vi.mock('../../ui/toast', () => ({ showToast: vi.fn() }));

const hero = (alive = true) => ({ player: { isAlive: () => alive }, turnCount: 50 }) as unknown as GameEngine;
const profile = (): CharacterProfile => ({ id: 'p1', name: 'Ylva' }) as CharacterProfile;

function setup(run: { engine: GameEngine; profile: CharacterProfile } | null = { engine: hero(), profile: profile() }, onScreen = true) {
  const profileManager = { saveCharacter: vi.fn(), loadCharacterResult: vi.fn() };
  const autosaveManager = { autosave: vi.fn(), shouldAutosave: vi.fn(() => true), loadAutosaveResult: vi.fn() };
  const hallOfFame = { recordRun: vi.fn(() => true) };
  const saves = createRunSaves({
    profileManager: profileManager as unknown as ProfileManager,
    autosaveManager: autosaveManager as unknown as AutosaveManager,
    manifest: { id: 'pack' } as GameContentManifest,
    hallOfFame: hallOfFame as unknown as Leaderboard,
    hallOfFameName: 'Hall',
    engine: () => run?.engine ?? null,
    profile: () => run?.profile ?? null,
    runOnScreen: () => onScreen,
  });
  return { saves, profileManager, autosaveManager, hallOfFame, run };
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

  it('never autosaves a replayed report hero over its real save', () => {
    const { saves, autosaveManager } = setup({ engine: hero(), profile: replayProfile(profile()) });
    saves.autosaveIfDue(hero());
    saves.saveLiveRun('quit');
    expect(autosaveManager.autosave).not.toHaveBeenCalled();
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
    expect(vi.mocked(showToast)).toHaveBeenCalledTimes(told ? 2 : 0);
  });

  it('has no save code for a fallen hero', () => {
    expect(setup({ engine: hero(false), profile: profile() }).saves.liveEnvelope()).toBeNull();
    expect(setup(null).saves.liveEnvelope()).toBeNull();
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
