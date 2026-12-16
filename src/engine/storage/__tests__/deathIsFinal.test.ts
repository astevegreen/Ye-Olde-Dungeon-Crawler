import { describe, it, expect, beforeEach } from 'vitest';
import { ProfileManager, MemoryStorage } from '../profile-manager';
import { AutosaveManager } from '../autosaveManager';
import { resolveContinueTarget } from '../continueTarget';
import { serializeGame, deserializeGame } from '../serializer';
import { encodeSaveCode, decodeSaveCode } from '../saveTransfer';
import { CURRENT_SCHEMA_VERSION } from '../migrator';

// A dead player's state is never written as a loadable save, and Continue never
// resumes a fallen run; earlier saves stay loadable (ARCHITECTURE.md §5).
describe('death is final for the dead state', () => {
  let storage: MemoryStorage;
  let profiles: ProfileManager;
  let autosaves: AutosaveManager;

  beforeEach(() => {
    storage = new MemoryStorage();
    profiles = new ProfileManager(storage);
    autosaves = new AutosaveManager(storage);
  });

  function kill(engine: { player: { takeDamage(n: number): unknown; isAlive(): boolean } }): void {
    engine.player.takeDamage(1_000_000);
    expect(engine.player.isAlive()).toBe(false);
  }

  it('keeps the last living save in the slot and records the death on the roster', () => {
    const { profile, engine } = profiles.createCharacter('Sven', { hp: 40 });
    profiles.saveCharacter(engine, profile);
    const livingSave = storage.getItem(`${profiles.saveKeyPrefix}${profile.id}`);

    kill(engine);
    profiles.saveCharacter(engine, { ...profile, questStatus: 'fallen', epitaph: 'Slain by a test' });

    expect(storage.getItem(`${profiles.saveKeyPrefix}${profile.id}`)).toBe(livingSave);
    expect(profiles.getProfile(profile.id)).toMatchObject({ questStatus: 'fallen', epitaph: 'Slain by a test' });
    expect(profiles.loadCharacter(profile.id)?.engine.player.isAlive()).toBe(true);
  });

  it('records the current floor on the roster', () => {
    const { profile, engine } = profiles.createCharacter('Astrid', { hp: 35 });
    engine.changeFloor(3);
    profiles.saveCharacter(engine, profile);
    expect(profiles.getProfile(profile.id)?.floor).toBe(3);
  });

  it('never autosaves a dead player', () => {
    const { profile, engine } = profiles.createCharacter('Bjorn', { hp: 30 });
    expect(autosaves.autosave(engine, profile)).toBe(true);
    const livingAutosave = storage.getItem(autosaves.autosaveKey);

    kill(engine);

    expect(autosaves.autosave(engine, profile)).toBe(false);
    expect(storage.getItem(autosaves.autosaveKey)).toBe(livingAutosave);
  });

  describe('a save code of the fallen run', () => {
    it('a 0-HP state loads as the dead hero it is, not on 1 HP', () => {
      const { profile, engine } = profiles.createCharacter('Hilda', { hp: 30 });
      kill(engine);
      const back = deserializeGame(serializeGame(engine, profile)).engine;
      expect(back.player.hp).toBe(0);
      expect(back.player.isAlive()).toBe(false);
    });

    it('is refused on restore: the fallen hero does not come back', () => {
      const { profile, engine } = profiles.createCharacter('Hilda', { hp: 30 });
      profiles.saveCharacter(engine, profile);
      kill(engine);
      profiles.saveCharacter(engine, { ...profile, questStatus: 'fallen' });
      const code = encodeSaveCode({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        contentManifestId: 'test',
        timestamp: 1700000000000,
        data: serializeGame(engine, profile),
      });

      const decoded = decodeSaveCode(code, { expectedManifestId: 'test' });
      expect(() => profiles.importHero(JSON.stringify(decoded))).toThrow(/fallen/);
      expect(profiles.listProfiles()).toHaveLength(1);
    });
  });

  describe('Continue', () => {
    it('resumes the autosave while its run is alive', () => {
      const { profile, engine } = profiles.createCharacter('Freya', { hp: 30 });
      profiles.saveCharacter(engine, profile);
      autosaves.autosave(engine, profile);

      expect(resolveContinueTarget(profiles, autosaves)).toMatchObject({ kind: 'autosave', profileId: profile.id });
    });

    /** The run ends as the game-over write records it: a fallen hero is dead, a victorious one lives. */
    function end(run: ReturnType<ProfileManager['createCharacter']>, questStatus: 'fallen' | 'victorious'): void {
      if (questStatus === 'fallen') kill(run.engine);
      profiles.saveCharacter(run.engine, { ...run.profile, questStatus });
    }

    it.each(['fallen', 'victorious'] as const)('is unavailable once the only run is %s, though its saves remain', (status) => {
      const run = profiles.createCharacter('Sven', { hp: 40 });
      profiles.saveCharacter(run.engine, run.profile);
      autosaves.autosave(run.engine, run.profile);
      end(run, status);

      expect(resolveContinueTarget(profiles, autosaves)).toBeNull();
      expect(autosaves.hasAutosave()).toBe(true);
      expect(profiles.loadCharacter(run.profile.id)).not.toBeNull();
    });

    it.each(['fallen', 'victorious'] as const)('skips a %s run and offers the latest hero still on the quest instead', (status) => {
      const living = profiles.createCharacter('Astrid', { hp: 35 });
      profiles.saveCharacter(living.engine, living.profile);
      const ended = profiles.createCharacter('Sven', { hp: 40 });
      profiles.saveCharacter(ended.engine, ended.profile);
      autosaves.autosave(ended.engine, ended.profile);
      end(ended, status);

      expect(resolveContinueTarget(profiles, autosaves)).toMatchObject({ kind: 'profile', profileId: living.profile.id });
    });
  });
});
