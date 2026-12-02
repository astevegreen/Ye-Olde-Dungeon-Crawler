import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { GameOverDialog, type GameOverView } from '../gameOverDialog';
import { epitaphHtml } from '../epitaph';
import type { HallOfFameEntry } from '../../engine';

const ann: HallOfFameEntry = {
  id: 'ann', heroName: '<Ann>', gender: 'female', status: 'fallen', epitaph: 'Slain by Ogre on Floor 3', level: 4,
  deepestFloor: 3, turns: 1234, xp: 900, goldCp: 350, score: 1200, date: Date.UTC(2026, 9, 2),
};

const noop = () => {};
const view = (over: Partial<GameOverView> = {}): GameOverView => ({
  status: 'fallen',
  title: 'Fallen in Battle',
  banner: 'Your journey ends here.',
  factsHtml: epitaphHtml(ann, 'Megin'),
  exportLabel: 'Export save (.sav)',
  ...over,
});

describe('GameOverDialog', () => {
  let doc: Document;

  beforeEach(() => {
    doc = installDom();
    doc.body.innerHTML = '<div id="app"></div>';
  });

  afterEach(() => {
    removeDom();
  });

  /** The scrim of the dialog opened last (each `open` builds a new dialog). */
  const scrim = (): HTMLElement | null => {
    const all = doc.querySelectorAll<HTMLElement>('#game-over-modal');
    return all[all.length - 1] ?? null;
  };

  const open = (v: GameOverView) => {
    const dialog = new GameOverDialog({ onLoadAutosave: noop, onShare: noop, onExport: noop, onReport: noop, onReturn: noop });
    dialog.show(v);
    return { dialog, html: scrim()?.innerHTML ?? '' };
  };

  it('shows in the shared dialog frame, on the scrim the e2e tests look for', () => {
    const { dialog } = open(view());
    expect(scrim()?.id).toBe('game-over-modal');
    expect(scrim()?.className).toBe('ui-scrim');
    expect(scrim()?.innerHTML).toContain('class="ui-dialog');
    expect(dialog.isOpen).toBe(true);
    dialog.hide();
    expect(dialog.isOpen).toBe(false);
  });

  it('marks a loss and a win by tone and icon, with no colors of its own', () => {
    const lost = open(view()).html;
    expect(lost).toContain('data-icon="fallen"');
    expect(lost).toContain('go-banner is-lost');
    const won = open(view({ status: 'victorious', title: 'Victory!' })).html;
    expect(won).toContain('data-icon="trophy"');
    expect(won).toContain('go-banner is-won');
    expect(lost + won).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
  });

  it('escapes the epitaph and labels, and offers the autosave only when there is one', () => {
    const plain = open(view()).html;
    expect(plain).toContain('<dt>Hero</dt><dd>&lt;Ann&gt;</dd>');
    expect(plain).toContain('<dt>Wealth</dt><dd>350 CP</dd>');
    expect(plain).not.toMatch(/[╔║═]/);
    expect(plain).toContain('Export save (.sav)');
    expect(plain).not.toContain('btn-game-over-autosave');
    const withSave = open(view({ autosaveLabel: 'Load the autosave (Ann, F3)', score: 'Legends score: 1,200' })).html;
    expect(withSave).toContain('btn-game-over-autosave');
    expect(withSave).toContain('Legends score: 1,200');
  });

  it('offers a bug report with its key, and shows the lines that led to the fall', () => {
    const plain = open(view()).html;
    expect(plain).toContain('btn-game-over-report');
    expect(plain).toContain('Report a bug');
    expect(plain).not.toContain('game-over-recent');
    const withLines = open(view({ recentHtml: '<section class="recent-messages">The ogre hits you.</section>' })).html;
    expect(withLines).toContain('id="game-over-recent"');
    expect(withLines).toContain('The ogre hits you.');
  });

  it('never offers the autosave after a victory', () => {
    const won = open(view({ status: 'victorious', autosaveLabel: 'Load the autosave (Ann, F50)' })).html;
    expect(won).not.toContain('btn-game-over-autosave');
  });
});
