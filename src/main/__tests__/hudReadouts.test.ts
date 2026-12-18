import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { GameEngine } from '../../engine';
import type { ResolvedBranding } from '../../ui/branding';
import type { LogRun } from '../../ui/logClassifier';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { firstKeyLabel, renderHeaderInfo, renderMessageLog, renderVitalOrbs } from '../hudReadouts';

const brand = { xpName: 'XP', townName: 'Hollow' } as ResolvedBranding;

interface FakePlayer {
  name: string;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  level: number;
  xp: number;
  xpToNextLevel: number;
  isAtLevelCap: boolean;
  unspentStatPoints: number;
}

function fakeEngine(over: Partial<FakePlayer> = {}, floor = 3, renown = 0, titles: { category?: string; threshold: number; title: string }[] = []) {
  const player: FakePlayer = {
    name: 'Hero',
    hp: 5,
    maxHp: 20,
    mana: 3,
    maxMana: 12,
    level: 4,
    xp: 25,
    xpToNextLevel: 100,
    isAtLevelCap: false,
    unspentStatPoints: 0,
    ...over,
  };
  const engine = {
    player,
    currentFloor: floor,
    manifest: { renownTitles: titles },
    worldState: { flags: {}, counters: { 'renown:total': renown } },
  };
  return { engine: engine as unknown as GameEngine, player };
}

let doc: Document;
const byId = (id: string) => doc.getElementById(id) as HTMLElement;

beforeEach(() => {
  doc = installDom();
});
afterEach(() => {
  removeDom();
});

describe('renderHeaderInfo', () => {
  beforeEach(() => {
    doc.body.innerHTML = `
      <span id="header-name"></span><span id="header-floor"></span><span id="header-level"></span>
      <span id="header-renown"></span><div id="header-xp-fill"></div><div id="hud-portrait"></div>
      <button id="btn-alloc-points"></button>`;
  });

  it('writes name, floor, level, experience and renown', () => {
    const { engine } = fakeEngine({}, 3, 7);
    renderHeaderInfo(engine, 'Aldric', brand);
    expect(byId('header-name').textContent).toBe('Aldric');
    expect(byId('header-floor').textContent).toBe('Floor 3');
    expect(byId('header-level').textContent).toBe('Lvl 4');
    expect(byId('header-renown').textContent).toBe('Renown 7');
    expect(byId('header-xp-fill').style.width).toBe('25%');
    expect(byId('hud-portrait').title).toBe('Aldric\nFloor 3\nLevel 4 — 25/100 XP to level 5\nRenown 7');
  });

  it('names the town on floor 0 and shows the earned title in place of the renown number', () => {
    const { engine } = fakeEngine({}, 0, 50, [{ threshold: 10, title: 'Wanderer' }, { threshold: 40, title: 'Hero' }]);
    renderHeaderInfo(engine, 'Aldric', brand);
    expect(byId('header-floor').textContent).toBe('Hollow');
    expect(byId('header-renown').textContent).toBe('Hero');
    expect(byId('hud-portrait').title.split('\n').slice(0, 2)).toEqual(['Aldric, Hero', 'Town: Hollow']);
  });

  it('fills the bar and drops the next-level text at the level cap', () => {
    const { engine } = fakeEngine({ isAtLevelCap: true, level: 30 });
    renderHeaderInfo(engine, 'Aldric', brand);
    expect(byId('header-xp-fill').style.width).toBe('100%');
    expect(byId('hud-portrait').title).toContain('Level 30 — XP at its height');
    expect(byId('hud-portrait').title).not.toContain('to level');
  });

  it('caps the bar at 100% and survives a zero requirement', () => {
    renderHeaderInfo(fakeEngine({ xp: 500 }).engine, 'A', brand);
    expect(byId('header-xp-fill').style.width).toBe('100%');
    renderHeaderInfo(fakeEngine({ xp: 5, xpToNextLevel: 0 }).engine, 'A', brand);
    expect(byId('header-xp-fill').style.width).toBe('100%');
  });

  it.each([
    [0, true, '', null],
    [1, false, '+1 pt', '1 stat point to spend'],
    [3, false, '+3 pts', '3 stat points to spend'],
  ])('with %i unspent points the allocate button hidden=%s, reads "%s"', (points, hidden, text, label) => {
    renderHeaderInfo(fakeEngine({ unspentStatPoints: points }).engine, 'A', brand);
    expect(byId('btn-alloc-points').hidden).toBe(hidden);
    expect(byId('btn-alloc-points').textContent).toBe(text);
    expect(byId('btn-alloc-points').getAttribute('aria-label')).toBe(label);
  });

  it('does not throw when the page has none of the elements', () => {
    doc.body.innerHTML = '';
    expect(() => renderHeaderInfo(fakeEngine().engine, 'A', brand)).not.toThrow();
  });
});

describe('renderVitalOrbs', () => {
  beforeEach(() => {
    doc.body.innerHTML = `
      <span id="health-orb-text"></span><div id="health-orb-fill"></div>
      <span id="mana-orb-text"></span><div id="mana-orb-fill"></div>`;
  });

  it('writes each orb text and fill height', () => {
    renderVitalOrbs(fakeEngine({ hp: 5, maxHp: 20, mana: 3, maxMana: 12 }).engine);
    expect(byId('health-orb-text').textContent).toBe('5/20');
    expect(byId('health-orb-fill').style.height).toBe('25%');
    expect(byId('mana-orb-text').textContent).toBe('3/12');
    expect(byId('mana-orb-fill').style.height).toBe('25%');
  });

  it.each([
    ['empty', 0, 20, '0%'],
    ['overfull', 30, 20, '100%'],
    ['negative', -4, 20, '0%'],
    ['no maximum', 4, 0, '0%'],
  ])('clamps a %s orb', (_name, hp, maxHp, height) => {
    renderVitalOrbs(fakeEngine({ hp, maxHp }).engine);
    expect(byId('health-orb-fill').style.height).toBe(height);
  });

  it('does not throw when the page has none of the elements', () => {
    doc.body.innerHTML = '';
    expect(() => renderVitalOrbs(fakeEngine().engine)).not.toThrow();
  });
});

describe('renderMessageLog', () => {
  const run = (message: string, count = 1): LogRun => ({ message, count });
  const render = (runs: LogRun[], key = 'H', crit: ReadonlySet<string> = new Set()) =>
    renderMessageLog(fakeEngine().engine, () => runs, () => key, crit);

  beforeEach(() => {
    doc.body.innerHTML = '<span id="log-history-key"></span><div id="log-messages-stream"></div>';
  });

  it('prompts to explore when there is nothing to show', () => {
    render([]);
    expect(byId('log-messages-stream').textContent).toBe('Explore the dungeon.');
  });

  it('shows the last six lines, newest and recent marked, the rest muted', () => {
    render(Array.from({ length: 8 }, (_v, i) => run(`line ${i}`)));
    const lines = [...byId('log-messages-stream').children];
    expect(lines.map((l) => l.textContent)).toEqual(['line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7']);
    expect(lines[5].classList.contains('log-line-newest')).toBe(true);
    expect(lines[4].classList.contains('log-line-recent')).toBe(true);
    expect(lines[0].classList.contains('log-line-muted')).toBe(true);
  });

  it('shows a repeated line with its count', () => {
    render([run('The door creaks.', 3)]);
    expect(byId('log-messages-stream').textContent).toContain('The door creaks.');
    expect(byId('log-messages-stream').textContent).toContain('3');
  });

  it('tones a critical line', () => {
    render([run('Hero strikes the wolf.')], 'H', new Set(['Hero strikes the wolf.']));
    expect(byId('log-messages-stream').firstElementChild?.classList.contains('log-line-crit')).toBe(true);
  });

  it.each([
    ['H', 'H', ''],
    ['', '', 'none'],
  ])('shows history key %j and hides it when empty', (key, text, display) => {
    byId('log-history-key').textContent = 'old';
    render([], key);
    expect(byId('log-history-key').textContent).toBe(text);
    expect(byId('log-history-key').style.display).toBe(display);
  });

  it('does nothing without the stream element', () => {
    doc.body.innerHTML = '';
    expect(() => render([run('x')])).not.toThrow();
  });
});

describe('firstKeyLabel: the key chip of a potion slot or the context action', () => {
  it('writes an arrow key as its glyph and a shifted digit as a chord', () => {
    expect(firstKeyLabel(['ArrowUp', 'KeyW'])).toBe('▲');
    expect(firstKeyLabel(['Shift+Digit1'])).toBe('⇧1');
    expect(firstKeyLabel([])).toBe('');
  });
});
