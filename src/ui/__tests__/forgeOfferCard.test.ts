import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { ForgeOfferCard, type ForgeOfferView } from '../forgeOfferCard';

const free: ForgeOfferView = {
  index: 1,
  source: 'Ivalda’s forge',
  elements: ['cold', 'fire'],
  known: [
    { id: 'firebolt', name: 'Firebolt' },
    { id: 'slow', name: 'Slow' },
  ],
};

describe('ForgeOfferCard', () => {
  let doc: Document;
  const scrim = () => doc.getElementById('forge-offer-card') as HTMLElement;
  const html = () => scrim().innerHTML;
  /** Clicks the button the card shows for `attr` (a data attribute, or `id`) with `value`. */
  const press = (attr: string, value: string) => (scrim().querySelector(`[${attr}="${value}"]`) as HTMLElement | null)?.click();
  beforeEach(() => {
    doc = installDom();
  });
  afterEach(() => {
    removeDom();
  });

  it('asks for a spell and an element, previews the pair, then forges it and closes', () => {
    const forged: unknown[] = [];
    let closed = 0;
    const card = new ForgeOfferCard({
      preview: (spellId, element) => ({ html: `${spellId}+${element}`, ok: spellId === 'firebolt' && element === 'cold' }),
      onForge: (...args) => forged.push(args),
      onClose: () => closed++,
    });
    card.open(free);
    expect(html()).toContain('Ivalda’s forge');
    expect(html()).toContain('data-forge-element="cold"');
    expect(html()).toMatch(/id="forge-offer-forge"[^>]*disabled/);

    press('data-forge-spell', 'firebolt');
    press('data-forge-element', 'fire');
    expect(html()).toContain('firebolt+fire');
    expect(html()).toMatch(/id="forge-offer-forge"[^>]*disabled/);

    press('data-forge-element', 'cold');
    expect(html()).not.toMatch(/id="forge-offer-forge"[^>]*disabled/);
    press('id', 'forge-offer-forge');
    expect(forged).toEqual([[1, 'firebolt', 'cold']]);
    expect(closed).toBe(1);
    expect(card.isOpen).toBe(false);
  });

  it('a fixed element asks only for the spell; Not now closes without forging', () => {
    const forged: unknown[] = [];
    const card = new ForgeOfferCard({ preview: () => ({ html: 'ok', ok: true }), onForge: (...args) => forged.push(args), onClose: () => {} });
    card.open({ ...free, source: 'Skuld’s mirror', elements: ['healing'] });
    expect(html()).toContain('It works healing into one spell you know');
    expect(html()).not.toContain('data-forge-element');
    press('id', 'forge-offer-later');
    expect(forged).toEqual([]);
    expect(card.isOpen).toBe(false);
  });
});
