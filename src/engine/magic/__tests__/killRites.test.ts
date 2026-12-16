import { describe, it, expect, beforeEach } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { DeathResolver } from '../../combat/deathResolver';
import { applyImpulse } from '../../combat/impulse';
import { WindUpExecuteAction } from '../../actions/combat';
import { HookDispatcher } from '../../hooks/hookDispatcher';
import { MonsterRegistry } from '../../bestiary/monsterDefinitions';
import type { SpellDefinition } from '../types';
import type { KillRiteDefinition } from '../killRites';
import { FIXTURE_GRIMOIRES } from '../../../../tests/fixtures/fixture-pack';

describe('Kill rites', () => {
  let engine: GameEngine;
  let player: Player;

  const riteSpell: SpellDefinition = {
    id: 'jotunbrann',
    name: 'Jotunbrann',
    school: 'Combat',
    manaCost: 15,
    element: 'fire',
    range: 6,
    basePower: 25,
    areaOfEffect: 1,
    reflects: false,
    targetType: 'ray',
    targetingMode: 'ray',
    description: 'A primordial wave of thermal shock.',
    effects: [{ type: 'damage', amount: 25, element: 'fire' }],
  };

  const baseManifest = {
    id: 'test_pack',
    name: 'Test Pack',
    version: '1.0.0',
    description: 'Test pack description',
    dungeonFloors: 10,
    spells: [riteSpell],
    monsters: [],
    items: [
      { id: 'essence_fire', name: 'Fire Essence', category: 'quest', weight: 1, bulk: 1, identified: true },
    ],
    magic: {
      killRites: {
        title: 'Rites',
        prophecyLabel: 'Hint',
        reapedLabel: 'Done',
        learnMessage: 'You learn {spell} from {monster}.',
        essenceMessage: '{monster} leaves a {essence}.',
        essenceItems: { fire: 'essence_fire' },
      },
    },
  };

  const register = (id: string, rite: Partial<KillRiteDefinition>) =>
    MonsterRegistry.register({
      id,
      name: id,
      stats: { hp: 40, maxHp: 40, attack: 1, defense: 0 },
      speed: 100,
      aiType: 'melee',
      fleeHealthPercent: 0,
      xpValue: 0,
      lootTable: [],
      killRite: { hintVerse: '', essenceElement: 'fire', teachesSpellId: 'jotunbrann', ...rite },
    });

  const spawn = (definitionId: string) => {
    const m = new Monster({
      id: `m_${definitionId}`,
      definitionId,
      name: definitionId,
      position: { x: 5, y: 6 },
      stats: { hp: 40, maxHp: 40, attack: 1, defense: 0 },
      speed: 100,
      aiType: 'melee',
      xpValue: 0,
    });
    engine.map.addEntity(m);
    return m;
  };

  const essencesAt = (x: number, y: number) =>
    engine.map.getItemsAt(x, y).filter((i) => i.definitionId === 'essence_fire');

  beforeEach(() => {
    player = new Player({
      position: { x: 5, y: 5 },
      mana: 50,
      maxMana: 50,
      stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 },
      spellsKnown: [],
    });
    engine = new GameEngine({ map: new GameMap(15, 15, TILES.FLOOR), player, manifest: baseManifest as any, seed: 1337 });
  });

  it('teaches its spell the first time the rite is met', () => {
    register('fire_rite', { requiredDamageElement: 'fire' });
    const capture = engine.beginEventCapture();

    DeathResolver.resolveDeath(engine, player, spawn('fire_rite'), { damageElement: 'fire' });

    expect(player.spellsKnown).toContain('jotunbrann');
    expect(engine.compendium.isKillRitePerformed('fire_rite')).toBe(true);
    expect(capture.some((e) => e.type === 'kill_rite_performed')).toBe(true);
    expect(engine.messages.some((m) => /^You learn .+ from fire_rite\.$/.test(m))).toBe(true);
  });

  describe('teaching into grimoires', () => {
    // The fixture's grimoires hold 17 spells in all.
    const heroKnowing = (count: number) => {
      player = new Player({
        position: { x: 5, y: 5 },
        stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 },
        spellsKnown: Array.from({ length: count }, (_, i) => `spell_${i + 1}`),
        grimoireSystem: FIXTURE_GRIMOIRES,
      });
      engine = new GameEngine({ map: new GameMap(15, 15, TILES.FLOOR), player, manifest: baseManifest as any, seed: 1337 });
      register('fire_rite', { requiredDamageElement: 'fire' });
      DeathResolver.resolveDeath(engine, player, spawn('fire_rite'), { damageElement: 'fire' });
    };
    const flashes = () => engine.consumePendingVisualEffects().filter((e) => e.type === 'screen_flash');

    it('with every slot full, says the spell waits in the spellbook, and flashes', () => {
      heroKnowing(17);

      expect(player.spellsKnown).not.toContain('jotunbrann');
      expect(player.pendingSpellOffers).toEqual(['jotunbrann']);
      expect(engine.messages).toContain(
        'You learn Jotunbrann from fire_rite. Every slot in your grimoires is full: it waits in your spellbook until you make room.'
      );
      expect(flashes()).toHaveLength(1);
    });

    it('with a slot free, learns the spell with no word of a full grimoire', () => {
      heroKnowing(2);

      expect(player.spellsKnown).toContain('jotunbrann');
      expect(player.pendingSpellOffers).toEqual([]);
      expect(engine.messages).toContain('You learn Jotunbrann from fire_rite.');
      expect(engine.messages.some((m) => m.includes('grimoires is full'))).toBe(false);
      expect(flashes()).toHaveLength(1);
    });
  });

  it('does nothing when the killing blow has the wrong element', () => {
    register('fire_rite', { requiredDamageElement: 'fire' });
    const m = spawn('fire_rite');
    DeathResolver.resolveDeath(engine, player, m, { damageElement: 'cold' });
    expect(player.spellsKnown).not.toContain('jotunbrann');
    expect(engine.compendium.isKillRitePerformed('fire_rite')).toBe(false);
    expect(essencesAt(m.x, m.y)).toHaveLength(0);
  });

  it('counts a forged blow for a rite asking any element it carried', () => {
    register('fire_rite', { requiredDamageElement: 'fire' });
    DeathResolver.resolveDeath(engine, player, spawn('fire_rite'), { damageElement: 'cold', damageElements: ['cold', 'fire'] });
    expect(player.spellsKnown).toContain('jotunbrann');
  });

  it('drops an essence instead once the spell is known', () => {
    register('fire_rite', { requiredDamageElement: 'fire' });
    player.learnSpell('jotunbrann');
    const m = spawn('fire_rite');

    DeathResolver.resolveDeath(engine, player, m, { damageElement: 'fire' });

    expect(essencesAt(m.x, m.y)).toHaveLength(1);
  });

  it('drops an essence at the configured chance, with per-element overrides', () => {
    const rites = baseManifest.magic.killRites as Record<string, unknown>;
    const killMany = () => {
      let dropped = 0;
      for (let i = 0; i < 400; i++) {
        const m = spawn('fire_rite');
        DeathResolver.resolveDeath(engine, player, m, { damageElement: 'fire' });
        dropped += essencesAt(m.x, m.y).length;
        engine.map.getItemsAt(m.x, m.y).forEach((it) => engine.map.removeItemAt(m.x, m.y, it.id));
      }
      return dropped;
    };
    register('fire_rite', { requiredDamageElement: 'fire' });
    try {
      rites.essenceDropChance = 0.1;
      player.learnSpell('jotunbrann');
      const tenth = killMany();
      expect(tenth).toBeGreaterThan(20);
      expect(tenth).toBeLessThan(65);

      rites.essenceDropChanceByElement = { fire: 0 };
      expect(killMany()).toBe(0);
    } finally {
      delete rites.essenceDropChance;
      delete rites.essenceDropChanceByElement;
    }
  });

  it('counts a melee kill as a physical blow', () => {
    register('iron_rite', { requiredDamageElement: 'physical' });
    const m = spawn('iron_rite');
    DeathResolver.resolveDeath(engine, player, m, { damageElement: 'physical' });
    expect(player.spellsKnown).toContain('jotunbrann');
  });

  it('requires the victim to carry the named status', () => {
    register('slow_rite', { requiredVictimStatus: 'slow' });
    const fast = spawn('slow_rite');
    DeathResolver.resolveDeath(engine, player, fast, { damageElement: 'fire' });
    expect(player.spellsKnown).not.toContain('jotunbrann');

    const slowed = spawn('slow_rite');
    slowed.statusManager.applyStatus({ type: 'slow', duration: 5 }, slowed.statusImmunities, slowed, engine);
    DeathResolver.resolveDeath(engine, player, slowed, { damageElement: 'fire' });
    expect(player.spellsKnown).toContain('jotunbrann');
  });

  it('requires the player to carry debt for a debt rite', () => {
    register('debt_rite', { requiresCasterDebt: true });
    DeathResolver.resolveDeath(engine, player, spawn('debt_rite'), { damageElement: 'fire' });
    expect(player.spellsKnown).not.toContain('jotunbrann');

    player.voidDebt = 3;
    DeathResolver.resolveDeath(engine, player, spawn('debt_rite'), { damageElement: 'fire' });
    expect(player.spellsKnown).toContain('jotunbrann');
  });

  it("requires the player's HP at or below the rite's share", () => {
    register('desperate_rite', { maxCasterHpPercent: 50 });
    DeathResolver.resolveDeath(engine, player, spawn('desperate_rite'), { damageElement: 'fire' });
    expect(player.spellsKnown).not.toContain('jotunbrann');

    player.hp = 25;
    DeathResolver.resolveDeath(engine, player, spawn('desperate_rite'), { damageElement: 'fire' });
    expect(player.spellsKnown).toContain('jotunbrann');
  });

  describe('overkill', () => {
    it('reaps when the blow exceeds remaining HP by the required share of max HP', () => {
      register('overkill_rite', { requiresOverkillPercent: 50 });
      // 40 max HP -> 20 overkill needed; 40 into 10 remaining is 30 over
      DeathResolver.resolveDeath(engine, player, spawn('overkill_rite'), {
        damageElement: 'arcane',
        damageDealt: 40,
        remainingHpBeforeBlow: 10,
      });
      expect(player.spellsKnown).toContain('jotunbrann');
    });

    it('does not reap on too small an overkill', () => {
      register('overkill_rite', { requiresOverkillPercent: 50 });
      DeathResolver.resolveDeath(engine, player, spawn('overkill_rite'), {
        damageElement: 'arcane',
        damageDealt: 25,
        remainingHpBeforeBlow: 10,
      });
      expect(player.spellsKnown).not.toContain('jotunbrann');
    });

    it('does not reap from a kill that reports no blow', () => {
      register('overkill_rite', { requiresOverkillPercent: 50 });
      DeathResolver.resolveDeath(engine, player, spawn('overkill_rite'));
      expect(player.spellsKnown).not.toContain('jotunbrann');
    });

    // A proc reports the size of its blow; a wind-up, and a wall, report none.
    it.each<[string, boolean, (victim: Monster) => void]>([
      [
        "a hook's proc",
        true,
        (victim) =>
          HookDispatcher.executePrimitive({ type: 'bonusDamage', amount: 40 }, { engine, attacker: player }, player, victim, { executedHooks: 0, bonusDamage: 0, messages: [] }, 'Proc'),
      ],
      [
        "an ally's wind-up",
        false,
        (victim) => {
          const ally = spawn('ally');
          ally.setFaction('player');
          new WindUpExecuteAction(ally, { x: victim.x, y: victim.y }, 'Slam', 50).perform(engine);
        },
      ],
      [
        'a wall splat',
        false,
        (victim) => {
          engine.map.setTile(victim.x + 1, victim.y, TILES.WALL);
          applyImpulse(engine, player, victim, 1, 0, 10);
        },
      ],
    ])('%s reaping by its size: %s', (_source, reaps, kill) => {
      register('overkill_rite', { requiresOverkillPercent: 50 });
      const victim = spawn('overkill_rite');
      engine.map.moveEntity(victim, 8, 6);
      victim.hp = 10;
      kill(victim);
      expect(victim.isAlive()).toBe(false);
      expect(player.spellsKnown.includes('jotunbrann')).toBe(reaps);
    });
  });

  it('ignores kills by monsters and packs without a kill-rite config', () => {
    register('fire_rite', { requiredDamageElement: 'fire' });
    const other = spawn('fire_rite');
    DeathResolver.resolveDeath(engine, spawn('fire_rite'), other, { damageElement: 'fire' });
    expect(player.spellsKnown).not.toContain('jotunbrann');

    const bare = new GameEngine({
      map: new GameMap(15, 15, TILES.FLOOR),
      player,
      manifest: { ...baseManifest, magic: undefined } as any,
      seed: 1,
    });
    const m = new Monster({
      id: 'bare_m',
      definitionId: 'fire_rite',
      name: 'fire_rite',
      position: { x: 5, y: 6 },
      stats: { hp: 40, maxHp: 40, attack: 1, defense: 0 },
      speed: 100,
      aiType: 'melee',
      xpValue: 0,
    });
    bare.map.addEntity(m);
    DeathResolver.resolveDeath(bare, player, m, { damageElement: 'fire' });
    expect(player.spellsKnown).not.toContain('jotunbrann');
  });
});
