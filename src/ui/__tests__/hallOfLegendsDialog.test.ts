import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Leaderboard, MemoryStorage, type HallOfFameEntry } from '../../engine';
import { resolveBranding } from '../branding';
import { HallOfLegendsDialog } from '../hallOfLegendsDialog';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

const champion = (over: Partial<HallOfFameEntry>): HallOfFameEntry => ({
  id: 'run-1',
  heroName: 'Ann',
  gender: 'female',
  status: 'fallen',
  epitaph: 'Slain on Floor 3',
  level: 4,
  deepestFloor: 3,
  turns: 400,
  xp: 900,
  goldCp: 120,
  score: 1200,
  date: 1700000000000,
  ...over,
});

describe('HallOfLegendsDialog', () => {
  let doc: Document;

  beforeEach(() => {
    doc = installDom();
    doc.body.innerHTML = '<div id="app"></div>';
  });

  afterEach(() => {
    removeDom();
  });

  const scrim = (): HTMLElement | null => doc.getElementById('valhalla-modal');

  const open = (champions: HallOfFameEntry[]) => {
    const leaderboard = new Leaderboard(new MemoryStorage());
    champions.forEach((c) => leaderboard.recordRun(c));
    const hall = new HallOfLegendsDialog({ leaderboard, branding: resolveBranding(), onShare: () => {}, onImport: () => {} });
    hall.open();
    return { hall, html: scrim()?.innerHTML ?? '' };
  };

  it('opens in the shared dialog frame under the pack-neutral hall name', () => {
    const { hall, html } = open([]);
    expect(scrim()?.id).toBe('valhalla-modal');
    expect(html).toContain('class="ui-dialog');
    expect(html).toContain(resolveBranding().hallOfFameName);
    expect(hall.isOpen).toBe(true);
    hall.close();
    expect(hall.isOpen).toBe(false);
  });

  it('holds focus and closes on Escape, which goes no further', () => {
    const { hall } = open([]);
    expect(doc.activeElement).toBe(scrim());
    let reached = false; // a key the dialog let through to the page
    doc.body.addEventListener('keydown', () => {
      reached = true;
    });
    const key = (k: string) => {
      reached = false;
      scrim()?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      return { stopped: !reached };
    };
    expect(key('a').stopped).toBe(false);
    expect(hall.isOpen).toBe(true);
    expect(key('Escape').stopped).toBe(true);
    expect(hall.isOpen).toBe(false);
  });

  it('with no champions, says so and offers nothing to copy or share', () => {
    const { html } = open([]);
    expect(html).toContain('No champions have yet entered');
    expect(html).toMatch(/id="btn-valhalla-copy"[^>]*disabled/);
    expect(html).toMatch(/id="btn-valhalla-share"[^>]*disabled/);
  });

  it('lists champions best first, selects the first, and escapes their names', () => {
    const { html } = open([
      champion({ id: 'a', heroName: '<Ann>', score: 1200 }),
      champion({ id: 'b', heroName: 'Bo', status: 'victorious', gender: 'male', score: 9000 }),
    ]);
    expect(html.indexOf('data-champion="b"')).toBeLessThan(html.indexOf('data-champion="a"'));
    expect(html).toMatch(/ui-option hall-row is-focused" data-champion="b"/);
    expect(html).toContain('&lt;Ann&gt;');
    expect(html).toContain('Victor');
    expect(html).toContain('9,000 pts');
    expect(html).not.toMatch(/id="btn-valhalla-share"[^>]*disabled/);
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
  });
});
