import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { LearningStoneCard } from '../learningStoneCard';
import type { LearningStoneCard as StoneCardData } from '../../engine';

const data = (over: Partial<StoneCardData> = {}): StoneCardData => ({
  stoneName: 'Broken Stone',
  faces: [
    { id: 'firebolt', name: 'Firebolt', description: 'A bolt of fire.' },
    { id: 'phase_door', name: 'Phase Door', description: 'A short hop.' },
  ],
  shortcut: false,
  costShare: 1,
  runeName: 'Fire Rune',
  ...over,
});

const key = (k: string) => ({ key: k, preventDefault: () => {} }) as unknown as KeyboardEvent;

describe('LearningStoneCard', () => {
  let doc: Document;
  const html = () => (doc.querySelector('.ui-scrim') as HTMLElement).innerHTML;
  let read: Array<string | null>;
  let closed: number;
  const make = () => new LearningStoneCard({ onRead: (id) => read.push(id), onClose: () => closed++ });

  beforeEach(() => {
    read = [];
    closed = 0;
    doc = installDom();
  });
  afterEach(() => {
    removeDom();
  });

  it('shows both faces to read, the rune, and Not now', () => {
    make().open(data());
    expect(html()).toContain('Read Firebolt');
    expect(html()).toContain('Read Phase Door');
    expect(html()).toContain('Take Fire Rune');
    expect(html()).toContain('Not now');
    expect(html()).not.toContain('less for the rest');
  });

  it('reads a face by its number key, and closes', () => {
    const card = make();
    card.open(data());
    card.handleKeyDown(key('2'));
    expect(read).toEqual(['phase_door']);
    expect(closed).toBe(1);
    expect(card.isOpen).toBe(false);
  });

  it('closes on Escape without reading', () => {
    const card = make();
    card.open(data());
    card.handleKeyDown(key('Escape'));
    expect(read).toEqual([]);
    expect(closed).toBe(1);
  });

  it('says what a shortcut saves', () => {
    make().open(data({ shortcut: true, costShare: 0.9 }));
    expect(html()).toContain('10% less for the rest of this run');
    expect(html()).toContain('The shard sings');
  });

  it('with no spell left, offers only the rune', () => {
    make().open(data({ faces: [] }));
    expect(html()).not.toContain('Read ');
    expect(html()).toContain('no spell left');
    expect(html()).toContain('Take Fire Rune');
  });
});
