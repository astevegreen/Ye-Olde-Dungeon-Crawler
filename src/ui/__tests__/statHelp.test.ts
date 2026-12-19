import { describe, it, expect } from 'vitest';
import type { GameContentManifest } from '../../engine';
import { statHelp } from '../statHelp';

describe('the creation screen’s stat help', () => {
  it('says what every hero’s stats give, and promises no pack rule the pack lacks', () => {
    const bare = { mana: { name: 'Ether', unit: 'ether' } } as unknown as GameContentManifest;
    const help = statHelp(bare);
    expect(help.strength).toBe('melee damage and how much you can carry');
    expect(help.intelligence).toMatch(/^your \S+ pool$/);
    expect(help.constitution).toBe('hit points');
    expect(help.dexterity).toBe('speed and defence');
  });

  it('says CON speeds level-up healing only when the pack scales it with CON', () => {
    const flat = { progressionConfig: { levelUpHeal: { percent: 0.3 } } } as unknown as GameContentManifest;
    expect(statHelp(flat).constitution).toBe('hit points');
  });

  it('names every rule the pack sets', () => {
    const full = {
      combatConfig: { attributeScaling: { meleeDamagePerStrength: 1, meleeHitPercentPerDexterity: 2, evasionPerDexterity: 0.01, spellPowerPerIntelligence: 0.03 } },
      progressionConfig: { levelUpHeal: { percent: 0.3, perConstitutionAbove: 0.03 } },
    } as unknown as GameContentManifest;
    expect(statHelp(full)).toMatchObject({
      strength: 'melee damage and how much you can carry',
      intelligence: expect.stringMatching(/ pool and spell power$/),
      constitution: 'hit points and healing at each new level',
      dexterity: 'speed, defence, your chance to hit and dodging blows',
    });
  });
});
