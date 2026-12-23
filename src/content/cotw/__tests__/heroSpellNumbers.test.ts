import { describe, it, expect } from 'vitest';
import { cotwManifest } from '../index';
import { COTW_GRIMOIRES } from '../grimoires';
import { ProfileManager, MemoryStorage } from '../../../engine/storage/profile-manager';
import { CastSpellAction } from '../../../engine/actions/spell-actions';
import { SpellPipeline } from '../../../engine/magic/spellPipeline';
import { effectiveManaCost, effectiveSpellPower, heroCastPreview, heroResolvedCast } from '../../../engine/magic/castNumbers';
import { GameMap, Monster, TILES, type GameEngine } from '../../../engine';

/** A new hero past the raid, their first spell shaped by `stat`, alone on an open floor. */
function newHero(stat?: string): GameEngine {
  const { engine } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Hild', { manifest: cotwManifest, seed: 5, firstGrimoireStat: stat });
  const map = new GameMap(20, 20, TILES.FLOOR);
  engine.map = map;
  engine.player.x = 5;
  engine.player.y = 5;
  map.addEntity(engine.player);
  return engine;
}

const foe = (engine: GameEngine, x: number, y: number): Monster => {
  const m = new Monster({ id: 'foe', name: 'Foe', position: { x, y }, stats: { hp: 500, maxHp: 500, attack: 1, defense: 0 } });
  engine.map.addEntity(m);
  return m;
};
const arrow = (engine: GameEngine) => cotwManifest.spells!.find((s) => s.id === 'magic_arrow' && !!engine)!;

describe('what a spell is said to do, against what it does (AI playtest rounds 12-13)', () => {
  it('counts the slot’s Power in the damage shown', () => {
    const plain = newHero();
    const strong = newHero('power');
    const shown = (e: GameEngine) => effectiveSpellPower(e, e.player, heroCastPreview(e, arrow(e)));
    expect(shown(strong)).toBeGreaterThan(shown(plain));

    const target = foe(strong, 8, 5);
    const expected = shown(strong);
    new CastSpellAction(strong.player, 'magic_arrow', 8, 5).perform(strong);
    expect(500 - target.hp).toBe(expected);
  });

  it('keeps hero creation’s words for Magic Arrow true', () => {
    const says = (id: string) => COTW_GRIMOIRES.stats.find((s) => s.id === id)!.firstSpellHelp;
    const stats = (id: string) => heroResolvedCast(newHero(id), 'magic_arrow')!.stats;
    const base = arrow(newHero());

    expect(says('power')).toContain(`${Math.round((stats('power').powerMultiplier - 1) * 100)}%`);
    const thrifty = newHero('thrift').player;
    expect(says('thrift')).toBe(`Magic Arrow costs ${effectiveManaCost(thrifty, base)} Seiðr instead of ${base.manaCost}.`);
    const far = newHero('range');
    expect(says('range')).toBe(`Magic Arrow flies ${heroCastPreview(far, base).range} tiles instead of ${base.range}.`);
    expect(stats('swift').castTimeFraction).toBe(3 / 4);
    expect(says('swift')).toContain('three quarters');
    for (const id of ['area', 'duration']) {
      const shaped = heroCastPreview(newHero(id), base);
      expect(shaped).toMatchObject({ areaOfEffect: base.areaOfEffect, effects: base.effects });
      expect(says(id)).toMatch(/^Nothing for Magic Arrow/);
    }
  });

  it('refuses a heal at full health free, and casts it once it would do something', () => {
    const engine = newHero();
    const { player } = engine;
    const heal = cotwManifest.spells!.find((s) => s.effects.length > 0 && s.effects.every((e) => e.type === 'heal') && s.targetingMode === 'self')!;
    player.learnSpellResult(heal.id);
    player.maxMana = 50;
    player.mana = 50;
    player.hp = player.maxHp;
    const cast = () => new CastSpellAction(player, heal.id, player.x, player.y).perform(engine);

    expect(cast()).toMatchObject({ success: false, cost: 0 });
    expect(player.mana).toBe(50);
    expect(engine.messages.filter((m) => m === 'You are already at full health.')).toHaveLength(1);

    player.hp -= 5;
    expect(cast().success).toBe(true);
    expect(player.mana).toBeLessThan(50);
  });

  it('still casts a heal at full health for what its neighbours lend: a cleansing, or a strike at a foe beside the hero', () => {
    const engine = newHero();
    const heal = cotwManifest.spells!.find((s) => s.effects.length > 0 && s.effects.every((e) => e.type === 'heal') && s.targetingMode === 'self')!;
    engine.player.hp = engine.player.maxHp;
    const lend = (id: string) => [COTW_GRIMOIRES.lending!.flavours.find((f) => f.id === id)!];
    const refused = (id: string) => SpellPipeline.healRefusal(engine, engine.player, heal, lend(id)) !== null;

    expect(refused('healing')).toBe(false);
    expect(refused('cold')).toBe(true);
    expect(refused('shadow')).toBe(true); // a drain only heals, too
    foe(engine, 6, 5);
    expect(refused('cold')).toBe(false);
  });
});
