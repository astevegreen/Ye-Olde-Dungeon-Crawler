import type { ProfileManager } from './profile-manager';
import type { AutosaveManager } from './autosaveManager';

/** What the main menu's Continue resumes, or `null` when no unfinished run exists. */
export type ContinueTarget =
  | { kind: 'autosave'; profileId?: string; profileName: string; floor: number }
  | { kind: 'profile'; profileId: string; profileName: string; floor: number };

/**
 * Continue resumes an unfinished run only: the autosave when its hero has neither fallen nor
 * won, else the most recently saved hero still on the quest. A victory is as final as a death:
 * an ended run's saves stay loadable through Load Saved Game; they are just never offered as
 * Continue (ARCHITECTURE.md §5).
 */
export function resolveContinueTarget(
  profiles: ProfileManager,
  autosaves?: AutosaveManager
): ContinueTarget | null {
  const unfinished = profiles.listProfiles().filter((p) => (p.questStatus ?? 'active') === 'active');

  const autosave = autosaves?.getAutosaveMetadata();
  if (autosave && (!autosave.profileId || unfinished.some((p) => p.id === autosave.profileId))) {
    return { kind: 'autosave', ...autosave };
  }

  const latest = [...unfinished].sort((a, b) => b.lastSaved - a.lastSaved)[0];
  return latest ? { kind: 'profile', profileId: latest.id, profileName: latest.name, floor: latest.floor } : null;
}
