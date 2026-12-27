import { describe, it, expect } from 'vitest';
import { cotwManifest } from '..';
import { getMonsterDefinitionSpriteKey } from '../../../rendering/atlas/sprite-mapper';

const monsters = cotwManifest.monsters ?? [];
const pixelSprites = cotwManifest.pixelSprites ?? {};
const portraits = cotwManifest.portraits ?? {};
const hasSprite = (key: string) => key in pixelSprites || key in (cotwManifest.spriteRecipes ?? {});

// Wave 9a: Níðhögg, the draugr, Mímir. Wave 9b: the other eight bosses and four elites. Wave 9d: the
// first sixteen of the rank and file, one portrait per creature (owner, 10 Oct).
const CREATURES = [
  'nidhogg', 'draugr',
  'miniboss_frost_warden', 'sun_chariot_warden', 'miniboss_tar_abomination', 'miniboss_rot_matriarch',
  'miniboss_maw_herald', 'miniboss_marrow_eater', 'glod', 'ividja',
  'root_bound_berserker', 'ironwood_troll_wife', 'malice_weaver', 'hel_warden',
  'myling', 'kirkegrim', 'root_wraith', 'skeleton', 'nar', 'silver_wight',
  'wolf', 'prologue_rime_wolf', 'brim_howler', 'draugr_warrior', 'deep_lode_pit_draugr', 'prologue_coven_thrall', 'warded_thrall',
  'giant_rat', 'glacier_borer', 'rotwood_crawler', 'quicksilver_leech',
  'kobold', 'kobold_shaman', 'goblin', 'hoarfrost_skraeling', 'troll_wife_warlock', 'prologue_coven_warlock', 'winter_hag',
  'dark_sorcerer', 'sol_brand_zealot', 'cave_troll', 'ogre', 'orc', 'jotun_champion', 'fire_giant',
  'huldra', 'huldra_hollow_back', 'fylgja', 'nacken', 'nisse', 'skratti', 'slag_amorphous',
  'captive_of_the_chariot', 'choke_damp_phantasm', 'bark_husk_miner', 'bellows_automaton', 'prismatic_mirror_skulker',
  'shadow_fiend', 'garmling', 'nastrond_feaster', 'frost_drake', 'ancient_wyrm', 'grave_wyrmling',
  'cinder_gilded_duergar', 'haugbui', 'forge_wretch',
  'amber_sap_weeper', 'yggdrasil_parasite',
];
// Wave 9c: every townsperson who greets (Ivalda at her anvil in Gunther's armory), and the Oath's two
// companions, the only ones (owner, 10 Oct). Hrefna the völva joined them after the raid (sprint M3).
const TOWNSFOLK = [
  'npc-sage', 'npc-olaf', 'npc-gunther', 'npc-astrid', 'npc-priest',
  'npc-banker', 'npc-guard', 'npc-trainer', 'npc-rune-smith', 'npc-ivalda',
  'npc-hrefna',
];
const COMPANIONS = ['hearth_frost_hound', 'ember_fang_wolf'];
// The rescued villagers, who live in town afterwards and talk on every visit; Hallvard speaks once
// and has none (owner, 10 Oct).
const VILLAGERS = [
  'prologue-eir', 'prologue-sigrun', 'prologue-brandr',
  'captive_villager_1', 'captive_villager_2', 'captive_villager_3', 'captive_villager_4', 'npc-gudrun',
];

describe('cotw portraits (art wave 9)', () => {
  it('keys each portrait by the sprite its creature, townsperson or companion draws with', () => {
    expect(Object.keys(portraits).sort()).toEqual([...CREATURES, ...TOWNSFOLK, ...COMPANIONS, ...VILLAGERS].sort());
    for (const id of CREATURES) {
      const def = monsters.find((m) => m.id === id);
      expect(def, id).toBeDefined();
      expect(getMonsterDefinitionSpriteKey(def!, hasSprite, cotwManifest.atlas?.spriteTagRules)).toBe(id);
    }
    for (const key of [...TOWNSFOLK, ...COMPANIONS, ...VILLAGERS]) expect(key in pixelSprites, key).toBe(true);
    expect(cotwManifest.town.npcs.map((n) => n.id).filter((id) => !TOWNSFOLK.includes(id))).toEqual([]);
    for (const id of COMPANIONS) expect(cotwManifest.companions?.some((c) => c.id === id), id).toBe(true);
  });

  it('paints four idle frames, each a full opaque square at the size asked', () => {
    for (const [key, sprite] of Object.entries(portraits)) {
      expect([key, sprite.frames]).toEqual([key, 4]);
      const px = sprite.render(0, 96);
      expect(px.length).toBe(96 * 96 * 4);
      let clear = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] < 255) clear++;
      expect([key, clear]).toEqual([key, 0]);
      expect(Buffer.from(sprite.render(2, 96)).equals(Buffer.from(px)), key).toBe(false);
    }
  }, 30_000);
});

describe('cotw painted screens (art wave 9a)', () => {
  const screens = cotwManifest.screenArt;

  it('paints the title, the death screen and each of the quest\'s endings', () => {
    expect(screens?.title).toBeDefined();
    expect(screens?.death).toBeDefined();
    const endings = Object.keys(cotwManifest.quest?.endings ?? {}).sort();
    expect(endings).toEqual(['ragnarok', 'sealed']);
    expect(Object.keys(screens?.endings ?? {}).sort()).toEqual(endings);
  });

  it('opens a painting that fills the window when scaled, with its boxes inside it', () => {
    for (const [w, h] of [[1366, 768], [390, 844]] as const) {
      const p = screens!.title!.open(w, h);
      expect(p.width * p.scale).toBeGreaterThanOrEqual(w);
      expect(p.height * p.scale).toBeGreaterThanOrEqual(h);
      expect(Number.isInteger(p.scale) && p.scale >= 1).toBe(true);
      for (const box of [p.text, p.calm]) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.w).toBeLessThanOrEqual(w);
        expect(box.y + box.h).toBeLessThanOrEqual(h);
      }
      expect(p.paint(0).length).toBeGreaterThanOrEqual(p.width * p.height * 4);
    }
  });
});
