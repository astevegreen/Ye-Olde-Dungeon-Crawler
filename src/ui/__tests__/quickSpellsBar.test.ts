import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { QuickSpellsBar } from '../quickSpellsBar';
import { GameEngine, GameMap, TILES, Player } from '../../engine';

function buildEngine(quickSpells: string[]) {
  const map = new GameMap(10, 10, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 1 } });
  player.mana = 5;
  player.maxMana = 20;
  const manifest = {
    id: 'test_pack',
    name: 'Test Pack',
    spells: [
      { id: 'test:arrow', name: 'Magic Arrow', manaCost: 3 },
      { id: 'test:nova', name: 'Frost Nova Of The North', manaCost: 9 },
    ],
  } as any;
  const engine = new GameEngine({ map, player, manifest });
  quickSpells.forEach((id, i) => {
    player.quickSpells[i] = id;
  });
  return engine;
}

describe('QuickSpellsBar', () => {
  let parent: HTMLElement;
  /** A bar's slot buttons, once it is mounted on the page. */
  let slots: () => HTMLButtonElement[];

  beforeEach(() => {
    const doc = installDom();
    parent = doc.createElement('div');
    doc.body.appendChild(parent);
    slots = () => Array.from(parent.querySelectorAll('button'));
  });

  afterEach(() => {
    removeDom();
  });

  /** A bar mounted on the page, so its slots can be found by selector. */
  const makeBar = () => {
    const bar = new QuickSpellsBar({ onTriggerSlot: () => {}, onOpenSpellbook: () => {} });
    bar.mount(parent);
    return bar;
  };

  it('shows filled slots under their full names, plus a single "+ Spell" slot', () => {
    const bar = makeBar();
    bar.update(buildEngine(['test:arrow', 'test:nova']));

    const s = slots();
    expect(s).toHaveLength(10);
    expect(s[0].querySelector('.slot-badge-name')?.textContent).toBe('Magic Arrow');
    expect(s[1].querySelector('.slot-badge-name')?.textContent).toBe('Frost Nova Of The North');
    expect(s[2].hidden).toBe(false);
    expect(s[2].className).toContain('quick-spell-slot-add');
    expect(s.slice(3).every((slot) => slot.hidden)).toBe(true);
  });

  it('marks a spell you cannot afford and says why in its tooltip', () => {
    const bar = makeBar();
    bar.update(buildEngine(['test:arrow', 'test:nova']));

    const nova = slots()[1];
    expect(nova.className).toContain('quick-spell-slot-nomana');
    expect(nova.title).toContain('9 MP (you have 5)');
  });

  it('keeps a spell on its own key when earlier keys are empty', () => {
    const bar = makeBar();
    const engine = buildEngine([]);
    engine.player.quickSpells[4] = 'test:arrow';
    bar.update(engine);

    const s = slots();
    expect(s[0].className).toContain('quick-spell-slot-add'); // first free key
    expect(s[1].hidden).toBe(true);
    expect(s[4].hidden).toBe(false);
    expect(s[4].title).toContain('[5] Magic Arrow');
  });

  it('marks the cued slot with its key and verb, through redraws, until the cue clears', () => {
    const bar = makeBar();
    const engine = buildEngine(['test:arrow', 'test:nova']);
    bar.setCue(0);
    bar.update(engine);

    const s = slots();
    expect(s[0].className).toContain('hud-cue');
    expect(s[0].dataset.cue).toBe('1 Cast');
    expect(s[1].className).not.toContain('hud-cue');

    bar.setCue(null);
    expect(s[0].className).not.toContain('hud-cue');
    expect(s[0].dataset.cue).toBeUndefined();
  });

  it("frames each spell in its element's color and shows the pack's rune for it (N5, tracker 4.6)", () => {
    const map = new GameMap(10, 10, TILES.FLOOR);
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 1 } });
    player.mana = 20;
    const manifest = {
      id: 'test_pack',
      name: 'Test Pack',
      affinityMatrix: { elements: [{ id: 'fire', name: 'Fire', color: '#ff0000' }], defaultMultipliers: {} },
      spriteRecipes: { 'spell~fire': () => {}, 'spell~test:own': () => {} },
      spells: [
        { id: 'test:bolt', name: 'Bolt', manaCost: 3, element: 'fire', effects: [] },
        { id: 'test:own', name: 'Own Rune', manaCost: 3, element: 'fire', effects: [] },
        { id: 'test:shade', name: 'Shade', manaCost: 3, element: 'shadow', visual: { color: '#123456' }, effects: [] },
        { id: 'test:plain', name: 'Plain', manaCost: 3, effects: [] },
      ],
    } as any;
    const engine = new GameEngine({ map, player, manifest });
    ['test:bolt', 'test:own', 'test:shade', 'test:plain'].forEach((id, i) => (player.quickSpells[i] = id));
    const bar = makeBar();
    bar.update(engine);
    const s = slots();

    // The element's rune, the spell's own where the pack draws one, none where it draws neither.
    expect(s[0].innerHTML).toContain('data-rune="fire"');
    expect(s[1].innerHTML).toContain('data-rune="test:own"');
    expect(s[2].innerHTML).not.toContain('data-rune');
    // The pack's element color, else the spell's own color, else the role default.
    expect(s[0].style.getPropertyValue('--slot-tone')).toBe('#ff0000');
    expect(s[2].style.getPropertyValue('--slot-tone')).toBe('#123456');
    expect(s[3].style.getPropertyValue('--slot-tone')).toBe('');
    // The "+ Spell" slot after them carries no tone.
    expect(s[4].className).toContain('quick-spell-slot-add');
    expect(s[4].style.getPropertyValue('--slot-tone')).toBe('');
  });
  it('under the three grimoires, a spell in no slot shows as unplaced and not castable', () => {
    const engine = buildEngine(['test:arrow']);
    Object.defineProperty(engine.player, 'grimoireSystem', { value: {} });
    engine.diagnostics.resolvedCasts = () => [];
    const bar = makeBar();
    bar.update(engine);
    const first = slots()[0];

    expect(first.className).toContain('quick-spell-slot-unplaced');
    expect(first.className).not.toContain('quick-spell-slot-assigned');
    expect(first.title).toContain('in no grimoire slot');
    expect(first.innerHTML).toContain('place');
  });
});
