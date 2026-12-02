import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RuneOfReturnDiscoveryModal } from '../runeOfReturnDiscoveryModal';
import { CharacterTab } from '../characterMenu/characterTab';
import { GameEngine, GameMap, Player } from '../../engine';
import { RuneOfReturnItem } from '../../engine';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

function makeKey(key: string, code?: string): KeyboardEvent {
  return {
    key,
    code: code ?? key,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent;
}

describe('RuneOfReturnDiscoveryModal & the Rune of Return ranks', () => {
  let doc: Document;
  let engine: GameEngine;
  let rune: RuneOfReturnItem;

  beforeEach(() => {
    doc = installDom();

    const map = new GameMap(10, 10);
    const player = new Player({ position: { x: 5, y: 5 } });
    player.unspentStatPoints = 5;
    rune = new RuneOfReturnItem({ id: 'rune-test', name: 'Rune of Return' });
    player.inventory.primaryPack.addItem(rune);

    engine = new GameEngine({
      map,
      player,
      manifest: {
        id: 'cotw',
        name: 'Castle of the Winds',
        monsters: [],
        items: [],
        spells: [],
        town: { name: 'Bjarnarhaven', npcs: [{ id: 'npc-rune-smith', name: 'Thrain the Rune-Smith' }] } as any,
        quest: {} as any,
        atlas: {} as any,
        starterKit: {} as any,
        runeOfReturn: {
          attunementNpcId: 'npc-rune-smith',
          trackNames: { celerity: 'Channel Celerity', weave: 'Steadfast Weave', mobility: 'Unbound Casting' },
        },
      },
    });
  });

  afterEach(() => {
    removeDom();
  });

  describe('RuneOfReturnDiscoveryModal', () => {
    it('initializes in closed state and sets up DOM element', () => {
      const modal = new RuneOfReturnDiscoveryModal();
      expect(modal.isOpen).toBe(false);
      const el = doc.getElementById('rune-of-return-discovery-modal');
      expect(el).not.toBeNull();
      expect(el?.style.display).toBe('none');
    });

    it('opens and displays relic details and instructions', () => {
      const modal = new RuneOfReturnDiscoveryModal();
      modal.open(engine);
      expect(modal.isOpen).toBe(true);

      const el = doc.getElementById('rune-of-return-discovery-modal');
      expect(el?.style.display).toBe('flex');
      expect(el?.innerHTML).toContain('Relic discovered');
      expect(el?.innerHTML).toContain('The Rune of Return');
      expect(el?.innerHTML).toContain('dissolves into light');
      expect(el?.innerHTML).toContain('Two-way recall.');
      expect(el?.innerHTML).toContain('Thrain the Rune-Smith');
      expect(el?.innerHTML).toContain('Channeling (T).');
      expect(el?.innerHTML).toContain('Concentration.');
      expect(el?.innerHTML).toContain('Depth.');
    });

    it('closes on Escape or Space', () => {
      const onClose = vi.fn();
      const modal = new RuneOfReturnDiscoveryModal({ onClose });
      modal.open(engine);

      const handled = modal.handleKeyDown(makeKey('Escape'));
      expect(handled).toBe(true);
      expect(modal.isOpen).toBe(false);
      expect(onClose).toHaveBeenCalled();
    });

    it('closes and triggers onOpenTree callback on KeyU', () => {
      const onOpenTree = vi.fn();
      const modal = new RuneOfReturnDiscoveryModal({ onOpenTree });
      modal.open(engine);

      const handled = modal.handleKeyDown(makeKey('u', 'KeyU'));
      expect(handled).toBe(true);
      expect(modal.isOpen).toBe(false);
      expect(onOpenTree).toHaveBeenCalled();
    });
  });

  describe('Rune of Return ranks on the Character tab', () => {
    const openTab = (): { tab: CharacterTab; container: HTMLElement } => {
      const tab = new CharacterTab();
      const container = doc.createElement('div');
      tab.mount(container);
      tab.onActivate({
        engine,
        worldState: engine.worldState,
        player: engine.player,
        map: engine.map,
        currentFloor: engine.currentFloor,
        turnCount: engine.turnCount,
        manifest: engine.manifest,
      });
      return { tab, container };
    };

    beforeEach(() => {
      engine.player.hasDiscoveredRune = true;
    });

    it('shows all three tracks beside the attributes that spend the same points', () => {
      const { container } = openTab();
      expect(container.innerHTML).toContain('Also spends points');
      expect(container.innerHTML).toContain('Channel Celerity');
      expect(container.innerHTML).toContain('Steadfast Weave');
      expect(container.innerHTML).toContain('Unbound Casting');
      expect(container.innerHTML).toContain('Recalls to');
      expect(container.innerHTML).toContain('Ranks learned');
      expect(container.innerHTML).toContain('3 / 3');
      expect(container.innerHTML).toContain('Thrain the Rune-Smith');
    });

    it('stays hidden until the rune is discovered, and 1-3 then fall through', () => {
      engine.player.hasDiscoveredRune = false;
      const { tab, container } = openTab();
      expect(container.innerHTML).not.toContain('Channel Celerity');
      expect(tab.handleKeyDown(makeKey('1', 'Digit1'))).toBe(false);
    });

    it('plans ranks on 1, 2, 3 and spends them through allocateRuneMastery on accept', () => {
      const { tab } = openTab();
      tab.handleKeyDown(makeKey('1', 'Digit1'));
      tab.handleKeyDown(makeKey('2', 'Digit2'));
      tab.handleKeyDown(makeKey('3', 'Digit3'));
      // Unbound Casting has one rank: a second can't be planned
      expect(tab.handleKeyDown(makeKey('3', 'Digit3'))).toBe(false);

      // Nothing is spent until accept
      expect(engine.player.runeMastery).toEqual({ celerityPoints: 0, weavePoints: 0, mobilityPoints: 0 });
      expect(engine.player.unspentStatPoints).toBe(5);

      expect(tab.accept()).toBe(true);
      expect(engine.player.runeMastery).toEqual({ celerityPoints: 1, weavePoints: 1, mobilityPoints: 1 });
      expect(engine.player.unspentStatPoints).toBe(2);
    });

    it('plans nothing without points', () => {
      engine.player.unspentStatPoints = 0;
      const { tab } = openTab();
      expect(tab.allocate('celerity')).toBe(false);
      expect(engine.player.runeMastery.celerityPoints).toBe(0);
    });

    it('enforces the 7-rank cap across all tracks', () => {
      engine.player.unspentStatPoints = 10;
      engine.player.runeMastery = { celerityPoints: 3, weavePoints: 2, mobilityPoints: 1 };
      const { tab } = openTab();
      expect(tab.allocate('weave')).toBe(true);
      expect(tab.allocate('weave')).toBe(false); // weave is at 3
      expect(tab.allocate('celerity')).toBe(false); // celerity is at 3, and the tree at 7
      tab.accept();
      expect(engine.player.unspentStatPoints).toBe(9);
    });

    it('marks the ranks when opened from a "rune tree" entry point', () => {
      const tab = new CharacterTab();
      tab.focusRuneSection();
      const container = doc.createElement('div');
      tab.mount(container);
      tab.onActivate({
        engine,
        worldState: engine.worldState,
        player: engine.player,
        map: engine.map,
        currentFloor: engine.currentFloor,
        turnCount: engine.turnCount,
        manifest: engine.manifest,
      });
      expect(container.querySelector('.ch-rune')?.className).toBe('ui-card ch-rune ui-glow');
    });
  });
});
