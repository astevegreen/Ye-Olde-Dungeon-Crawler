import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SagaShareModal } from '../sagaShareModal';
import { Leaderboard, type HallOfFameEntry } from '../../engine';
import { MemoryStorage } from '../../engine';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

describe('SagaShareModal (Headless)', () => {
  let doc: Document;
  let leaderboard: Leaderboard;

  const testEntry: HallOfFameEntry = {
    id: 'hero-freya',
    heroName: 'Freya the Shieldmaiden',
    gender: 'female',
    status: 'victorious',
    epitaph: 'Restored peace to Midgard',
    level: 7,
    deepestFloor: 8,
    turns: 950,
    xp: 8000,
    goldCp: 50000,
    score: 12500,
    date: 1700000000000,
  };

  beforeEach(() => {
    doc = installDom();
    leaderboard = new Leaderboard(new MemoryStorage());
  });

  afterEach(() => {
    removeDom();
  });

  it('initializes in closed state and creates modal DOM elements', () => {
    const modal = new SagaShareModal({ leaderboard });
    expect(modal.isOpen).toBe(false);
    expect(modal.id).toBe('saga-share-modal');
  });

  it('takes its own Escape, and hands focus back to what opened it', () => {
    const hall = doc.createElement('button');
    doc.body.appendChild(hall);
    hall.focus();
    const modal = new SagaShareModal({ leaderboard });
    modal.openImport();
    const scrim = doc.getElementById('saga-share-modal');
    expect(doc.activeElement).toBe(scrim);

    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const stop = vi.spyOn(e, 'stopPropagation');
    scrim!.dispatchEvent(e);
    expect(stop).toHaveBeenCalled();
    expect(modal.isOpen).toBe(false);
    expect(doc.activeElement).toBe(hall);
  });

  it('openShare populates share code, web share link, and preview', () => {
    const modal = new SagaShareModal({ leaderboard });
    modal.openShare(testEntry);

    expect(modal.isOpen).toBe(true);

    const codeInput = doc.getElementById('saga-code-input') as HTMLInputElement;
    const urlInput = doc.getElementById('saga-url-input') as HTMLInputElement;

    expect(codeInput.value.startsWith('SAGA1_')).toBe(true);
    expect(urlInput.value).toContain('?saga=SAGA1_');
  });

  it('each tab shows its own section and footer buttons', () => {
    const modal = new SagaShareModal({ leaderboard });
    const el = (id: string) => doc.getElementById(id) as HTMLElement;
    modal.openImport();
    expect(el('tab-saga-import').getAttribute('aria-selected')).toBe('true');
    expect(el('saga-import-section').style.display).toBe('flex');
    expect(el('saga-share-section').style.display).toBe('none');
    expect(el('btn-saga-inscribe').hidden).toBe(false);
    expect(el('btn-saga-share-close').hidden).toBe(true);
    modal.switchTab('share');
    expect(el('tab-saga-share').getAttribute('aria-selected')).toBe('true');
    expect(el('btn-saga-inscribe').hidden).toBe(true);
    expect(el('btn-saga-copy-epitaph').hidden).toBe(false);
  });

  it('openImport prepares import tab and inspects prefilled query string', () => {
    const modal = new SagaShareModal({ leaderboard });
    const code = Leaderboard.encodeRunShare(testEntry);
    const shareUrl = `https://cotw.game/play?saga=${code}`;

    modal.openImport(shareUrl);
    expect(modal.isOpen).toBe(true);

    const inspected = modal.inspectInputCode();
    expect(inspected).not.toBeNull();
    expect(inspected?.heroName).toBe('Freya the Shieldmaiden');
    expect(inspected?.score).toBe(12500);
  });

  it('inscribeInspectedSaga records run to leaderboard and invokes callback', () => {
    const inscribedSpy = vi.fn();
    const modal = new SagaShareModal({
      leaderboard,
      onSagaInscribed: inscribedSpy,
    });

    const code = Leaderboard.encodeRunShare(testEntry);
    modal.openImport(code);
    modal.inspectInputCode();
    modal.inscribeInspectedSaga();

    expect(inscribedSpy).toHaveBeenCalledWith(expect.objectContaining({ heroName: 'Freya the Shieldmaiden' }));
    expect(leaderboard.getChampions().length).toBe(1);
    expect(leaderboard.getChampions()[0].heroName).toBe('Freya the Shieldmaiden');
  });

  it('handles Escape key to close modal', () => {
    const closeSpy = vi.fn();
    const modal = new SagaShareModal({
      leaderboard,
      onClose: closeSpy,
    });

    modal.openShare(testEntry);
    expect(modal.isOpen).toBe(true);

    const handled = modal.handleKeyDown({ key: 'Escape', preventDefault: vi.fn() } as unknown as KeyboardEvent);
    expect(handled).toBe(true);
    expect(modal.isOpen).toBe(false);
    expect(closeSpy).toHaveBeenCalled();
  });
});
