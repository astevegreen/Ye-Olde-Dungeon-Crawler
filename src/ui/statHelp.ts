import type { CharacterAttributes, GameContentManifest } from '../engine';
import { resolveBranding } from './branding';

/** The creation screen's row order, with each attribute's short name. */
export const STAT_ROWS: ReadonlyArray<readonly [keyof CharacterAttributes, string]> = [
  ['strength', 'STR'],
  ['intelligence', 'INT'],
  ['constitution', 'CON'],
  ['dexterity', 'DEX'],
];

function list(parts: Array<string | false | undefined>): string {
  const kept = parts.filter((p): p is string => !!p);
  if (kept.length <= 1) return kept[0] ?? '';
  return `${kept.slice(0, -1).join(', ')} and ${kept.at(-1)}`;
}

/**
 * What each attribute feeds, in a few words, for the creation screen. What every hero gets
 * (`CharacterRoller.calculateDerivedStats`: STR's attack, DEX's defence and speed) is always said;
 * the pack's own rules (`combatConfig.attributeScaling`, a CON-scaled `progressionConfig.levelUpHeal`)
 * only when it sets them, so a pack without a rule never promises it.
 */
export function statHelp(manifest?: GameContentManifest): Record<keyof CharacterAttributes, string> {
  const scaling = manifest?.combatConfig?.attributeScaling ?? {};
  const mana = resolveBranding(manifest).manaName;
  return {
    strength: list(['melee damage', 'how much you can carry']),
    intelligence: list([`your ${mana} pool`, (scaling.spellPowerPerIntelligence ?? 0) > 0 && 'spell power']),
    constitution: list([
      'hit points',
      (manifest?.progressionConfig?.levelUpHeal?.perConstitutionAbove ?? 0) > 0 && 'healing at each new level',
    ]),
    dexterity: list([
      'speed',
      'defence',
      (scaling.meleeHitPercentPerDexterity ?? 0) > 0 && 'your chance to hit',
      (scaling.evasionPerDexterity ?? 0) > 0 && 'dodging blows',
    ]),
  };
}
