import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EndingDialog } from '../endingDialog';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

const keydown = (k: string) => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });

describe('EndingDialog', () => {
  let scrim: () => HTMLElement;
  beforeEach(() => {
    const doc = installDom();
    doc.body.innerHTML = '<div id="app"></div>';
    scrim = () => doc.getElementById('ending-modal')!;
  });
  afterEach(() => {
    removeDom();
  });

  it('tells the ending as escaped paragraphs under its title', () => {
    new EndingDialog().show({ title: 'Ragnarök', kicker: 'Sven · Level 31', paragraphs: ['The <root> splits.', 'The gods ride.'] }, () => {});
    const html = scrim().innerHTML;
    expect(html).toContain('Ragnarök');
    expect(html).toContain('Sven · Level 31');
    expect(html).toContain('<p>The &lt;root&gt; splits.</p><p>The gods ride.</p>');
    expect(html).toContain('btn-ending-continue');
    expect(scrim().style.display).toBe('flex');
  });

  it('moves on once, by its button or by Enter', () => {
    const byClick = vi.fn();
    const dialog = new EndingDialog();
    dialog.show({ title: 'The Root Sealed', paragraphs: ['Home.'] }, byClick);
    scrim().querySelector<HTMLElement>('#btn-ending-continue')!.click();
    scrim().querySelector<HTMLElement>('#btn-ending-continue')!.click();
    expect(byClick).toHaveBeenCalledTimes(1);
    expect(dialog.isOpen).toBe(false);

    const byKey = vi.fn();
    dialog.show({ title: 'The Root Sealed', paragraphs: ['Home.'] }, byKey);
    scrim().dispatchEvent(keydown('a'));
    expect(byKey).not.toHaveBeenCalled();
    scrim().dispatchEvent(keydown('Enter'));
    expect(byKey).toHaveBeenCalledTimes(1);
  });
});
