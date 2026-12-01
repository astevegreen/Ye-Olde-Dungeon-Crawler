import { describe, it, expect, vi } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { createScaledItem } from '../../dungeon/lootSpawner';
import { getAltarDefinition, performAltarRite } from '../altars';
import type { AltarDefinition } from '../magicConfig';
import { COTW_MAGIC } from '../../../content/cotw/magic';
import { COTW_SPELLS } from '../../../content/cotw/spells';
import { COTW_ESSENCE_RUNES } from '../../../content/cotw/items/essences';
import { COTW_GRIMOIRES } from '../../../content/cotw/grimoires';

/**
 * Loki's gamble draws its spell from the spells the hero could still learn. A spell forgotten
 * this run is never learned again, and that includes the one just burned as the offering: the
 * draw that lands on one would announce a spell the hero never gets, and give nothing else.
 */
describe("Loki's gamble never draws a spell the hero can't learn", () => {
  const setup = () => {
    const player = new Player({
      position: { x: 5, y: 5 },
      mana: 50,
      maxMana: 50,
      stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 },
      spellsKnown: ['magic_arrow', 'firebolt', 'slow'],
      grimoireSystem: COTW_GRIMOIRES,
    });
    const engine = new GameEngine({
      map: new GameMap(15, 15, TILES.FLOOR),
      player,
      manifest: { id: 'test_pack', name: 'Test Pack', spells: COTW_SPELLS, monsters: [], items: COTW_ESSENCE_RUNES, magic: COTW_MAGIC } as any,
      seed: 7,
    });
    const loki = getAltarDefinition(engine, 'galdr_altar_loki')!;
    // Loki's own pool narrowed to one spell the hero starts with, so the draw is known.
    const narrowed = (spellId: string): AltarDefinition => ({ ...loki, gamble: { ...loki.gamble!, spellPool: [spellId] } });
    // The roll that gives a spell when one can be drawn.
    vi.spyOn(engine.prng, 'nextInt').mockReturnValueOnce(1);
    return { engine, player, narrowed };
  };

  it('the spell burned as the offering is not the one handed back', () => {
    const { engine, player, narrowed } = setup();
    const outcome = performAltarRite(engine, player, narrowed('slow'), 6, 5, { offeringKind: 'spell', offeringId: 'slow' });

    expect(outcome.success).toBe(true);
    expect(player.spellsKnown).not.toContain('slow');
    expect(outcome.message).not.toContain('galdr of Slow');
    // With no spell to draw, the roll falls through to a doubled lend.
    expect(player.grimoireState!.doubledSlots).toHaveLength(1);
  });

  it('a spell forgotten earlier in the run is not drawn', () => {
    const { engine, player, narrowed } = setup();
    player.forgetSpell('firebolt');
    const def = COTW_ESSENCE_RUNES.find((d) => d.id === 'essence_ansuz')!;
    player.inventory.primaryPack.addItem(createScaledItem(def, 'essence_ansuz-1', 1, () => 0.5));

    const outcome = performAltarRite(engine, player, narrowed('firebolt'), 6, 5, { offeringKind: 'essence', offeringId: 'essence_ansuz' });

    expect(outcome.success).toBe(true);
    expect(player.spellsKnown).not.toContain('firebolt');
    expect(outcome.message).not.toContain('galdr of Firebolt');
    expect(player.grimoireState!.doubledSlots).toHaveLength(1);
  });
});
