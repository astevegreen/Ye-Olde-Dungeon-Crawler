import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { GameEngine, GameMap, TILES, Player } from '../../engine';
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
          zones: [{ minFloor: 1, maxFloor: 9, spellIds: ['frost'], carrierIds: [] }],
          elsewhere: [],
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

  it('follows the selection a key moved, when a row had focus', () => {
    el('[data-spell-index="0"]').focus();
    press('ArrowDown');
    expect(doc.activeElement).not.toBe(doc.body);
    expect(doc.activeElement?.getAttribute('data-spell-index')).toBe('0');
    expect(container.contains(doc.activeElement)).toBe(true);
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
