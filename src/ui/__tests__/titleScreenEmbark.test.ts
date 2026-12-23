import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ProfileManager, MemoryStorage } from '../../engine';
import { cotwManifest } from '../../content/cotw';
import { TitleScreen } from '../title-screen';
import { showConfirmDialog } from '../confirmDialog';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * Points still to place when the hero is embarked are lost for good (the owner's cap of 16 on a
 * starting stat stands), so Create & Embark and Enter in the name box ask once first (D1-11).
 */

type OnNew = ConstructorParameters<typeof TitleScreen>[0]['onNewCharacter'];

interface Harness {
  doc: Document;
  screen: TitleScreen;
  onNew: ReturnType<typeof vi.fn<OnNew>>;
}

function bodyOfIndexHtml(): string {
  const html = readFileSync('index.html', 'utf8');
  const start = html.indexOf('<body>') + '<body>'.length;
  return html.slice(start, html.indexOf('<script type="module"'));
}

const pool = (doc: Document): number => Number(doc.getElementById('roller-pool-points')?.textContent);
const el = (doc: Document, id: string): HTMLElement => doc.getElementById(id) as HTMLElement;
const dialogOpen = (doc: Document): boolean => {
  const scrim = doc.getElementById('confirm-dialog');
  return !!scrim && scrim.style.display !== 'none' && scrim.innerHTML !== '';
};
const pressEnterInName = (doc: Document, repeat = false): void => {
  el(doc, 'new-hero-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, repeat }));
};
const clickCreate = (doc: Document): void => el(doc, 'btn-create-embark').click();

const ENTRY_PATHS = [
  { path: 'Create & Embark', start: clickCreate },
  { path: 'Enter in the name box', start: (doc: Document) => pressEnterInName(doc) },
];

const STATS = ['strength', 'intelligence', 'constitution', 'dexterity'] as const;

/** Leaves exactly `n` points unplaced: every stat down to its floor, then points back in. */
function leavePoints(screen: TitleScreen, doc: Document, n: number): void {
  for (const stat of STATS) for (let i = 0; i < 8; i++) screen.adjustStat(stat, -1);
  let i = 0;
  while (pool(doc) > n) screen.adjustStat(STATS[i++ % STATS.length], 1);
  expect(pool(doc)).toBe(n);
}

describe('hero creation with points still to place', () => {
  let h: Harness;

  beforeEach(() => {
    const doc = installDom();
    doc.body.innerHTML = bodyOfIndexHtml();
    const onNew = vi.fn<OnNew>();
    const screen = new TitleScreen({
      profileManager: new ProfileManager(new MemoryStorage(), cotwManifest),
      onResume: () => {},
      onNewCharacter: onNew,
    });
    screen.show();
    h = { doc, screen, onNew };
  });

  afterEach(() => {
    removeDom();
  });

  it('says under the stat rows what each attribute feeds, in the pack’s own words', () => {
    const lines = [...h.doc.querySelectorAll('#stat-help li')].map((li) => li.textContent);
    expect(lines).toEqual([
      'STR melee damage and how much you can carry',
      'INT your Seiðr pool and spell power',
      'CON hit points and healing at each new level',
      'DEX speed, defence, your chance to hit and dodging blows',
    ]);
  });

  it.each(ENTRY_PATHS)('$path with points left asks first and does not embark', ({ start }) => {
    leavePoints(h.screen, h.doc, 5);
    start(h.doc);
    expect(h.onNew).not.toHaveBeenCalled();
    expect(dialogOpen(h.doc)).toBe(true);
    expect(h.doc.getElementById('confirm-dialog')?.textContent).toContain(
      '5 points still to place. Each raises a stat above, and any left are lost if you embark now. Place them, or embark without them?'
    );
  });

  it.each(ENTRY_PATHS)('$path with one point left words the question for one point', ({ start }) => {
    leavePoints(h.screen, h.doc, 1);
    start(h.doc);
    const text = h.doc.getElementById('confirm-dialog')?.textContent ?? '';
    expect(text).toContain('1 point still to place. It raises a stat above, and is lost if you embark now. Place it, or embark without it?');
    expect(text).not.toContain('1 points');
  });

  it.each(ENTRY_PATHS)('$path: the buttons are named and going back is focused first', ({ start }) => {
    leavePoints(h.screen, h.doc, 5);
    start(h.doc);
    expect(el(h.doc, 'btn-confirm-cancel').textContent).toContain('Place them');
    expect(el(h.doc, 'btn-confirm-ok').textContent).toContain('Embark without them');
    expect(h.doc.activeElement).toBe(el(h.doc, 'btn-confirm-cancel'));
  });

  it.each(ENTRY_PATHS)('$path: placing them goes back with everything kept', ({ start }) => {
    (el(h.doc, 'new-hero-name') as HTMLInputElement).value = 'Hild';
    h.screen.setGender('female');
    h.screen.setDifficulty('hard');
    leavePoints(h.screen, h.doc, 3);
    const attrs = STATS.map((s) => el(h.doc, { strength: 'val-str', intelligence: 'val-int', constitution: 'val-con', dexterity: 'val-dex' }[s]).textContent);
    start(h.doc);
    el(h.doc, 'btn-confirm-cancel').click();

    expect(h.onNew).not.toHaveBeenCalled();
    expect(dialogOpen(h.doc)).toBe(false);
    expect((el(h.doc, 'new-hero-name') as HTMLInputElement).value).toBe('Hild');
    expect(el(h.doc, 'btn-gender-female').classList.contains('active')).toBe(true);
    expect(el(h.doc, 'btn-diff-hard').classList.contains('active')).toBe(true);
    expect(pool(h.doc)).toBe(3);
    expect(['val-str', 'val-int', 'val-con', 'val-dex'].map((id) => el(h.doc, id).textContent)).toEqual(attrs);
    // Focus lands on a Raise button, where the points are placed.
    expect(h.doc.activeElement?.id).toMatch(/^btn-inc-(str|int|con|dex)$/);
  });

  it.each(ENTRY_PATHS)('$path: Escape means going back', ({ start }) => {
    leavePoints(h.screen, h.doc, 5);
    start(h.doc);
    el(h.doc, 'confirm-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(h.onNew).not.toHaveBeenCalled();
    expect(dialogOpen(h.doc)).toBe(false);
    expect(pool(h.doc)).toBe(5);
  });

  it.each(ENTRY_PATHS)('$path: embarking without them embarks exactly as before', ({ start }) => {
    (el(h.doc, 'new-hero-name') as HTMLInputElement).value = 'Hild';
    leavePoints(h.screen, h.doc, 5);
    const shown = ['val-str', 'val-int', 'val-con', 'val-dex'].map((id) => Number(el(h.doc, id).textContent));
    start(h.doc);
    el(h.doc, 'btn-confirm-ok').click();

    expect(h.onNew).toHaveBeenCalledTimes(1);
    const [name, options] = h.onNew.mock.calls[0];
    expect(name).toBe('Hild');
    expect(Object.values(options?.attributes ?? {})).toEqual(shown);
  });

  it.each(ENTRY_PATHS)('$path with no points left embarks at once, with no question', ({ start }) => {
    leavePoints(h.screen, h.doc, 0);
    start(h.doc);
    expect(dialogOpen(h.doc)).toBe(false);
    expect(h.onNew).toHaveBeenCalledTimes(1);
  });

  it.each(ENTRY_PATHS)('$path with every stat at the cap asks nothing, as no point can be placed', ({ start }) => {
    const internals = h.screen as unknown as { attributes: Record<string, number>; poolPoints: number };
    internals.attributes = { strength: 16, intelligence: 16, constitution: 16, dexterity: 16 };
    internals.poolPoints = 5;
    start(h.doc);
    expect(dialogOpen(h.doc)).toBe(false);
    expect(h.onNew).toHaveBeenCalledTimes(1);
  });

  it('a held Enter in the name box neither embarks nor opens a second question', () => {
    leavePoints(h.screen, h.doc, 5);
    pressEnterInName(h.doc);
    pressEnterInName(h.doc, true);
    pressEnterInName(h.doc, true);
    expect(h.onNew).not.toHaveBeenCalled();
    expect(dialogOpen(h.doc)).toBe(true);
  });

  it('Tab stays inside the question', () => {
    leavePoints(h.screen, h.doc, 5);
    clickCreate(h.doc);
    const ok = el(h.doc, 'btn-confirm-ok');
    ok.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    ok.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(h.doc.activeElement).toBe(el(h.doc, 'btn-confirm-cancel'));
  });

  it('Enter in the name box is cancelled, repeats too, so the browser does not click the question it opens', () => {
    leavePoints(h.screen, h.doc, 5);
    const first = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    el(h.doc, 'new-hero-name').dispatchEvent(first);
    const again = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat: true });
    el(h.doc, 'new-hero-name').dispatchEvent(again);
    expect(first.defaultPrevented).toBe(true);
    expect(again.defaultPrevented).toBe(true);
  });

  it('with less room under the cap than points, the question counts what can be placed', () => {
    const internals = h.screen as unknown as { attributes: Record<string, number>; poolPoints: number };
    internals.attributes = { strength: 16, intelligence: 16, constitution: 15, dexterity: 14 };
    internals.poolPoints = 5;
    clickCreate(h.doc);
    expect(h.doc.getElementById('confirm-dialog')?.textContent).toContain('3 points still to place. Each raises a stat above, and any left are lost if you embark now. Place them, or embark without them?');
  });

  it('a held Enter on the question presses nothing, and after it closes the held key is swallowed', () => {
    leavePoints(h.screen, h.doc, 5);
    clickCreate(h.doc);
    const repeatOn = (target: EventTarget): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, repeat: true });
      target.dispatchEvent(e);
      return e;
    };
    expect(repeatOn(el(h.doc, 'btn-confirm-cancel')).defaultPrevented).toBe(true);
    expect(dialogOpen(h.doc)).toBe(true);
    // One real press answers "Place them"; the key stays down, and its repeats reach the Raise button.
    el(h.doc, 'btn-confirm-cancel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    expect(dialogOpen(h.doc)).toBe(false);
    const raise = h.doc.activeElement as HTMLElement;
    expect(repeatOn(raise).defaultPrevented).toBe(true);
    h.doc.defaultView?.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter' }));
    expect(repeatOn(raise).defaultPrevented).toBe(false);
  });
  it('a lost keyup does not leave the next hold of the key swallowed', () => {
    leavePoints(h.screen, h.doc, 5);
    clickCreate(h.doc);
    const key = (repeat: boolean): KeyboardEvent => new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, repeat });
    el(h.doc, 'btn-confirm-cancel').dispatchEvent(key(false));
    const raise = h.doc.activeElement as HTMLElement;
    // No keyup ever arrives (alt-tab, released elsewhere); the key is pressed again.
    const fresh = key(false);
    raise.dispatchEvent(fresh);
    const held = key(true);
    raise.dispatchEvent(held);
    expect(fresh.defaultPrevented).toBe(false);
    expect(held.defaultPrevented).toBe(false);
  });
});

describe('the confirmation dialog\'s Tab', () => {
  beforeEach(() => {
    installDom().body.innerHTML = '<div id="app"></div>';
    showConfirmDialog({ title: 'Delete?', message: 'Gone.', confirmLabel: 'Delete save', cancelLabel: 'Keep', onConfirm: () => {} });
  });
  afterEach(() => removeDom());

  it.each([
    { name: 'Tab from the dialog itself goes to the first button, Keep', shiftKey: false, landsOn: 'btn-confirm-cancel' },
    { name: 'Shift+Tab from the dialog itself goes to the last button', shiftKey: true, landsOn: 'btn-confirm-ok' },
  ])('$name', ({ shiftKey, landsOn }) => {
    const scrim = document.getElementById('confirm-dialog') as HTMLElement;
    expect(document.activeElement).toBe(scrim);
    scrim.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
    expect(document.activeElement?.id).toBe(landsOn);
  });
});

describe('Previous roll', () => {
  afterEach(() => removeDom());

  it('brings back the roll before, with its points as placed, and swaps back again', () => {
    const doc = installDom();
    doc.body.innerHTML = bodyOfIndexHtml();
    const screen = new TitleScreen({ profileManager: new ProfileManager(new MemoryStorage(), cotwManifest), onResume: vi.fn(), onNewCharacter: vi.fn() } as never);
    const shown = () => ['val-str', 'val-int', 'val-con', 'val-dex', 'roller-pool-points'].map((id) => el(doc, id).textContent).join();
    const back = el(doc, 'btn-roll-back') as HTMLButtonElement;
    expect(back.disabled, 'nothing to go back to yet').toBe(true);
    screen.adjustStat('strength', 1);
    const first = shown();
    el(doc, 'btn-roll-dice').click();
    const second = shown();
    expect(second).not.toBe(first);
    back.click();
    expect(shown()).toBe(first);
    back.click();
    expect(shown()).toBe(second);
  });
});
