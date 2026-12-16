import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { GameEngine, GameMap, TILES, Player, type GrimoireState } from '../../engine';
import { fixtureManifest, FIXTURE_GRIMOIRES } from '../../../tests/fixtures/fixture-pack';
import { SpellbookTab } from '../characterMenu/spellbookTab';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * The tab redraws itself with `innerHTML` after a click or a key, which removed the focused
 * button and dropped focus on the page body. These run on a happy-dom page (real focus and selectors).
 */
const spell = (id: string, name: string) => ({ id, name, manaCost: 1, element: 'fire', range: 5, description: name, effects: [] });

describe('Spellbook focus across redraws', () => {
  let doc: Document;
  let tab: SpellbookTab;
  let container: HTMLElement;

  beforeEach(() => {
    doc = installDom();
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 1 }, spellsKnown: ['spark', 'frost', 'storm'] });
    const manifest = {
      id: 'test_pack',
      name: 'Test Pack',
      spells: [spell('spark', 'Spark'), spell('frost', 'Frost'), spell('storm', 'Storm')],
      magic: {
        learningStones: {
          tileId: 'stone',
          shardItemId: 'shard',
          stones: [{ floor: 4 }],
          zones: [
            { minFloor: 1, maxFloor: 9, spellIds: ['frost'], carrierIds: [] },
            { minFloor: 10, maxFloor: 19, spellIds: ['storm'], carrierIds: [] },
          ],
          elsewhere: [{ spellIds: ['spark'], where: 'Known from the start.' }],
          messages: { tablets: '', arrival: '', stoneFound: '', shardMarks: '', shortcut: '', learned: '', rune: '' },
        },
      },
    } as any;
    const engine = new GameEngine({ map: new GameMap(5, 5, TILES.FLOOR), player, manifest });
    tab = new SpellbookTab();
    container = doc.createElement('div');
    doc.body.appendChild(container);
    tab.mount(container);
    tab.onActivate({ engine, player } as any);
  });

  afterEach(() => removeDom());

  const el = (selector: string) => {
    const found = container.querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found!;
  };
  const press = (code: string) => tab.handleKeyDown({ code, preventDefault: () => {} } as unknown as KeyboardEvent);

  it('keeps focus on a clicked row, now redrawn as the selected one', () => {
    const row = el('[data-spell-index="2"]');
    row.focus();
    row.click();
    expect(row.isConnected).toBe(false); // the redraw replaced it
    expect(doc.activeElement).not.toBe(doc.body);
    expect(doc.activeElement?.getAttribute('data-spell-index')).toBe('2');
    expect(container.contains(doc.activeElement)).toBe(true);
  });

  it('keeps focus on the sub-tab a click switched to', () => {
    el('[data-sb-view="all"]').focus();
    el('[data-sb-view="all"]').click();
    expect(doc.activeElement?.getAttribute('data-sb-view')).toBe('all');
  });

  it('follows the selection a key moved: focus lands on the row now selected, and only that one is highlighted', () => {
    el('[data-spell-index="0"]').focus();
    press('ArrowDown');
    expect(doc.activeElement?.getAttribute('data-spell-index')).toBe('1');
    expect(doc.activeElement?.classList.contains('is-selected')).toBe(true);
    expect(container.querySelectorAll('.bs-row.is-selected')).toHaveLength(1);
  });

  it('follows the selection on the Spells page too', () => {
    press('KeyV');
    el('[data-catalog-index="0"]').focus();
    press('ArrowDown');
    expect(doc.activeElement?.getAttribute('data-catalog-index')).toBe('1');
    expect(doc.activeElement?.classList.contains('is-selected')).toBe(true);
  });

  it('keeps a control that is not a row on itself even after the selection moved', () => {
    el('[data-sb-view="all"]').focus();
    press('ArrowDown');
    expect(doc.activeElement?.getAttribute('data-sb-view')).toBe('all');
  });

  it('keeps focus on the sub-tab when V switches the page', () => {
    el('[data-sb-view="known"]').focus();
    press('KeyV');
    expect(doc.activeElement?.getAttribute('data-sb-view')).toBe('known');
  });

  it('leaves focus alone when it was outside the tab', () => {
    const outside = doc.createElement('button');
    doc.body.appendChild(outside);
    outside.focus();
    press('ArrowDown');
    expect(doc.activeElement).toBe(outside);
  });
});

const withStones = {
  ...fixtureManifest,
  magic: {
    ...fixtureManifest.magic,
    learningStones: {
      tileId: 'stone',
      shardItemId: 'shard',
      stones: [{ floor: 4 }],
      zones: [{ minFloor: 1, maxFloor: 9, spellIds: ['healing_light'], carrierIds: [] }],
      elsewhere: [],
      messages: { tablets: '', arrival: '', stoneFound: '', shardMarks: '', shortcut: '', learned: '', rune: '' },
    },
  },
} as any;

describe('Spellbook focus after Forget', () => {
  it('hands focus to the chosen row, not the Known / All spells switch, when the Forget button is replaced', () => {
    const doc = installDom();
    try {
      const player = new Player({
        id: 'hero',
        name: 'Hero',
        position: { x: 2, y: 5 },
        spellsKnown: ['forge_bolt', 'chain_lightning', 'healing_light'],
        grimoireSystem: FIXTURE_GRIMOIRES,
      });
      (player.grimoireState as GrimoireState).opened = ['row'];
      const engine = new GameEngine({ map: new GameMap(16, 12, TILES.FLOOR), player, floor: 1, manifest: withStones });
      const tab = new SpellbookTab();
      const container = doc.createElement('div');
      doc.body.appendChild(container);
      tab.mount(container);
      tab.onActivate({ engine, player } as any);
      expect(container.querySelector('[data-sb-view]')).not.toBeNull(); // the switch comes first in the page
      const ask = container.querySelector<HTMLElement>('[data-forget="ask"]')!;
      ask.focus();
      ask.click();
      expect(ask.isConnected).toBe(false);
      expect(container.querySelector('[data-forget="yes"]')).not.toBeNull();
      expect(doc.activeElement?.matches('.bs-row.is-selected')).toBe(true);
    } finally {
      removeDom();
    }
  });
});
