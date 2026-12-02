import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { SpellOfferCard, type SpellOffer } from '../spellOfferCard';

const offer: SpellOffer = {
  id: 'frost_nova',
  name: 'Frost Nova',
  description: 'A ring of cold.',
  canPlace: false,
  known: [
    { id: 'arrow', name: 'Magic Arrow' },
    { id: 'spark', name: 'Spark' },
  ],
};

describe('SpellOfferCard', () => {
  let doc: Document;
  const html = () => (doc.querySelector('.ui-scrim') as HTMLElement).innerHTML;
  beforeEach(() => {
    doc = installDom();
  });
  afterEach(() => {
    removeDom();
  });

  it('with no free slot, offers each known spell to forget and a Not now, and no Learn it', () => {
    const card = new SpellOfferCard({ onLearn: () => {}, onForgetAndLearn: () => {}, onClose: () => {} });
    card.open(offer);
    expect(card.isOpen).toBe(true);
    expect(html()).toContain('Learn Frost Nova?');
    expect(html()).toContain('data-forget-pick="arrow"');
    expect(html()).toContain('data-forget-pick="spark"');
    expect(html()).toContain('Not now');
    expect(html()).not.toContain('spell-offer-learn');
  });

  it('with a free slot, offers Learn it and no forgetting', () => {
    const card = new SpellOfferCard({ onLearn: () => {}, onForgetAndLearn: () => {}, onClose: () => {} });
    card.open({ ...offer, canPlace: true });
    expect(html()).toContain('spell-offer-learn');
    expect(html()).not.toContain('data-forget-pick');
  });

  it('Escape is Not now: it closes and reports it', () => {
    let closed = 0;
    const card = new SpellOfferCard({ onLearn: () => {}, onForgetAndLearn: () => {}, onClose: () => closed++ });
    card.open(offer);
    expect(card.handleKeyDown({ key: 'Escape', preventDefault: () => {} } as KeyboardEvent)).toBe(true);
    expect(card.isOpen).toBe(false);
    expect(closed).toBe(1);
  });
});
