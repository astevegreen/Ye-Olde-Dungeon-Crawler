import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Item, Player, getAltarDefinition } from '../../engine';
import { COTW_ESSENCE_RUNES } from '../../content/cotw/items/essences';
import { COTW_MAGIC } from '../../content/cotw/magic';
import { COTW_GRIMOIRES } from '../../content/cotw/grimoires';
import { COTW_SPELLS } from '../../content/cotw/spells';
import { AltarModal, forgePreviewHtml } from '../altarModal';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

describe('AltarModal', () => {
  let scrim: HTMLElement;
  let engine: GameEngine;

  beforeEach(() => {
    installDom();
    const player = new Player({
      id: 'hero',
      name: 'Hero',
      position: { x: 5, y: 5 },
      spellsKnown: ['magic_arrow', 'firebolt'],
      grimoireSystem: COTW_GRIMOIRES,
    });
    engine = new GameEngine({
      map: new GameMap(15, 15),
      player,
      manifest: { id: 'test_pack', name: 'Test Pack', spells: COTW_SPELLS, monsters: [], items: COTW_ESSENCE_RUNES, magic: COTW_MAGIC } as any,
    });
    const def = COTW_ESSENCE_RUNES.find((d) => d.id === 'essence_kenaz')!;
    for (let i = 0; i < 3; i++) {
      player.inventory.primaryPack.addItem(
        new Item({ id: `kenaz-${i}`, name: def.name, category: 'quest', definitionId: def.id, weight: def.weight, bulk: def.bulk, quality: 'normal', identified: true, value: 0 })
      );
    }
  });

  afterEach(() => {
    removeDom();
    vi.restoreAllMocks();
  });

  const open = (altarId: string) => {
    const modal = new AltarModal();
    modal.open(engine, getAltarDefinition(engine, altarId)!, () => {}, () => {});
    scrim = document.getElementById('altar-modal-overlay')!;
    return modal;
  };

  it('lists each placed spell as a slot to double, with its grimoire and place', () => {
    open('galdr_altar_tyr');
    expect(scrim.innerHTML.match(/data-slot="mani\|/g)).toHaveLength(2);
    expect(scrim.innerHTML).toContain('Firebolt');
    expect(scrim.innerHTML).toContain('Slot whose lend is doubled');
  });

  it('previews a forge: the new title and how it strikes, or why the element is refused', () => {
    const modal = open('galdr_altar_odin') as any;
    modal.offeringIndex = modal.offerings.findIndex((o: { id: string }) => o.id === 'essence_kenaz');
    modal.targetSpellId = 'magic_arrow';
    modal.render();
    expect(scrim.innerHTML).toContain('Spell to forge');
    expect(scrim.innerHTML).toContain('Magic Arrow, rune-forged');
    expect(scrim.innerHTML).toContain('strikes as arcane or fire');
    modal.targetSpellId = 'firebolt';
    modal.render();
    expect(scrim.innerHTML).toContain('Firebolt already carries fire.');
  });

  it('says of a spell that deals no damage what its cast gains, not how it strikes', () => {
    engine.player.learnSpellResult('grith');
    expect(forgePreviewHtml(engine, 'grith', 'cold').html).toContain('its cast adds Chill.');
    expect(forgePreviewHtml(engine, 'grith', 'cold').html).not.toContain('strikes as');
    expect(forgePreviewHtml(engine, 'grith', 'arcane')).toEqual({ ok: false, html: 'Grið would take nothing from arcane.' });
    expect(forgePreviewHtml(engine, 'magic_arrow', 'fire').html).toContain('and lends Burning to its neighbours');
    expect(forgePreviewHtml(engine, 'firebolt', 'arcane').html).not.toContain('lends');
  });

  it('says up front what burning costs, and names a rune by its own name', () => {
    open('galdr_altar_tyr');
    expect(scrim.innerHTML).toContain('you forget it for good');
    expect(scrim.innerHTML).toContain('that one is used up');
    expect(scrim.innerHTML).toContain('Kenaz Essence-Rune');
    expect(scrim.innerHTML).toContain('essence · fire ×3');
    expect(scrim.innerHTML).toContain('spell · ');
  });

  it("asks Hel no offering, and re-picks a grimoire's stats on the upper floors", () => {
    engine.currentFloor = 7;
    engine.player.assignGrimoireStat('mani', 'x', 'power');
    const modal = open('galdr_altar_hel') as any;
    expect(scrim.innerHTML).not.toContain('Offering to burn');
    expect(scrim.innerHTML).toContain('data-restat-grimoire="mani"');
    expect(modal.request()).toBeUndefined();
    modal.restat = { grimoireId: 'mani', stats: { x: 'power' } };
    expect(modal.preview().text).toContain('keeps the stats it has');
    modal.restat = { grimoireId: 'mani', stats: { x: 'range' } };
    modal.render();
    expect(scrim.innerHTML).toContain('across <b>Range</b>');
    expect(modal.request()).toEqual({ restat: { grimoireId: 'mani', stats: { x: 'range' } } });
  });

  it("offers Hel's deeper altars a place for a new slot, beyond the outline too", () => {
    engine.currentFloor = 31;
    const modal = open('galdr_altar_hel') as any;
    expect(scrim.innerHTML).toContain('Where the new slot goes');
    expect(scrim.innerHTML).toContain('Máni · Right, 2 out');
    expect(scrim.innerHTML).toContain('beside Firebolt');
    modal.slot = { grimoireId: 'mani', x: 0, y: 1 };
    expect(modal.preview().text).toContain('first to reach down');
    expect(modal.request()).toEqual({ slot: { grimoireId: 'mani', x: 0, y: 1 } });
  });

  it("names both kinds of offering in each of the pack's altar descriptions that takes one", () => {
    for (const altar of COTW_MAGIC.altars!.filter((a) => !a.free)) {
      expect(altar.description, altar.id).toContain('a spell you know or an Essence-Rune');
    }
  });
});
