import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { GameEngine, GameMap, MemoryStorage, MovementAction, Player, TILES, type CharacterProfile } from '../../engine';
import { InputHandler } from '../../rendering/input-handler';
import { MapOverlay } from '../../rendering/map-overlay';
import { BestiaryTab } from '../characterMenu/bestiaryTab';
import { StoryTab } from '../characterMenu/storyTab';
import { CharacterMenuModal } from '../characterMenu/characterMenuModal';
import type { GameState } from '../characterMenu/gameState';
import type { MenuTab } from '../characterMenu/menuTab';
import { ChoiceModal } from '../choiceModal';
import { MasteryChoiceModal } from '../masteryChoiceModal';
import { ControlsPrimer } from '../controlsPrimer';
import { MessageLogModal } from '../messageLogModal';
import { ModalStackManager } from '../modalStack';
import { SaveSlotModal } from '../saveSlotModal';
import { SaveCodeModal } from '../saveCodeModal';
import { setupSaveDragAndDrop, showManifestMismatchDialog } from '../saveImporter';
import { SettingsManager, hardWiredConflict, isHardWiredChord, bindingNeverFires } from '../settings/settingsManager';
import { KeybindModal } from '../settings/keybindModal';
import { formatGroundStatus } from '../sidebar/sidebarModel';
import { dialogKeyTools } from './dialogKeys';

// The canvas drawer needs a 2d context, which the test page has none of.
vi.mock('../../rendering/floorMap', () => ({ drawFloorMap: vi.fn() }));

const manifest = {
  id: 'test_pack',
  name: 'Test Pack',
  monsters: [],
  items: [],
  spells: [],
  loreEntries: [{ id: 'verse', flag: 'verse_read', title: 'A Verse', text: 'Words.' }],
  monsterCategories: [{ id: 'wolf', name: 'Wolves', members: ['wolf'], masteryKills: 15 }],
  perks: [{ id: 'pack_sense', name: 'Pack-Sense', description: 'x', source: 'family', category: 'wolf', effects: { sensesWithin: 10 } }],
} as any;

let doc: Document;
beforeEach(() => {
  doc = installDom();
});
afterEach(() => removeDom());

const makeEngine = (floor = 2): GameEngine =>
  new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }), floor, manifest });

const keyEvent = (code: string, key: string, repeat = false): KeyboardEvent =>
  ({ code, key, repeat, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as KeyboardEvent;

function hudButton(): HTMLButtonElement {
  const button = doc.createElement('button');
  doc.body.appendChild(button);
  button.focus();
  return button;
}

describe('a key held on a dialog itself', () => {
  const held = () => keyEvent('Enter', 'Enter', true);

  it('does not confirm a choice', () => {
    const picked = vi.fn();
    const modal = new ChoiceModal();
    modal.open({ id: 'c', title: 'T', description: 'D', options: [{ id: 'a', label: 'A' }] } as any, makeEngine(), picked);
    (modal as any).openedAt = 0;
    const e = held();
    expect(modal.handleKeyDown(e)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(picked).not.toHaveBeenCalled();
  });

  it('does not confirm a mastery perk', () => {
    const engine = makeEngine();
    for (let i = 0; i < 15; i++) engine.compendium.recordKill('wolf', 'Wolf');
    const modal = new MasteryChoiceModal();
    modal.enqueue({ scope: 'category', masteryId: 'wolf', name: 'Wolves', kills: 15 });
    modal.open(engine);
    (modal as any).openedAt = 0;
    modal.handleKeyDown(keyEvent('ArrowDown', 'ArrowDown'));
    modal.handleKeyDown(held());
    expect(modal.isOpen).toBe(true);
  });

  it('does not close the controls primer', () => {
    const onClose = vi.fn();
    const primer = new ControlsPrimer({ keyFor: () => undefined, spellNames: () => [], manaName: () => 'Mana', onOpenControls: () => {}, onHideForGood: () => {}, onClose });
    primer.open();
    expect(primer.handleKeyDown(held())).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('that closed a dialog does not go on to climb stairs', () => {
    const engine = makeEngine(2);
    engine.map.setTile(5, 5, TILES.STAIRS_DOWN);
    const input = new InputHandler(engine, vi.fn(), vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, new SettingsManager(new MemoryStorage()));
    input.enabled = true;
    const modal = new ChoiceModal(() => input.modalStack.remove('choice'));
    modal.open({ id: 'c', title: 'T', description: 'D', options: [{ id: 'a', label: 'A' }] } as any, engine, () => {});
    (modal as any).openedAt = 0;
    input.modalStack.push(modal);

    input.handleKeyDown(keyEvent('Enter', 'Enter'));
    expect(modal.isOpen).toBe(false);
    for (let i = 0; i < 3; i++) input.handleKeyDown(held());
    expect(engine.currentFloor).toBe(2);
    input.destroy();
  });
});

describe('focus across the redraws of the character menu', () => {
  const stateOf = (engine: GameEngine): GameState =>
    ({ engine, worldState: engine.worldState, player: engine.player, map: engine.map, currentFloor: engine.currentFloor, turnCount: engine.turnCount, manifest: engine.manifest }) as unknown as GameState;

  const mount = (tab: MenuTab, engine: GameEngine): HTMLElement => {
    const container = doc.createElement('div');
    doc.body.appendChild(container);
    tab.mount(container);
    tab.onActivate(stateOf(engine));
    return container;
  };

  it('stays on a tab of the strip and on a footer button', () => {
    doc.body.innerHTML = '<div id="app"></div>';
    const engine = makeEngine();
    // A tab whose footer button is always there to press.
    const withButton: MenuTab = {
      id: 'character',
      label: 'Character',
      material: 'codex',
      hotkeyActionId: 'character',
      mount: () => {},
      unmount: () => {},
      onActivate: () => {},
      handleKeyDown: () => false,
      footer: () => ({ keys: [], actions: [{ id: 'go', label: 'Go', run: () => {} }] }),
    } as unknown as MenuTab;
    const menu = new CharacterMenuModal([withButton, new StoryTab()], () => stateOf(engine));
    menu.open('character');
    const root = menu.focusRoot()!;

    const tabButton = () => root.querySelector<HTMLElement>('.character-menu-tab-btn[aria-selected="true"]')!;
    tabButton().focus();
    const before = tabButton();
    menu.refreshChrome();
    expect(before.isConnected).toBe(false);
    expect(doc.activeElement).toBe(tabButton());

    const footer = root.querySelector<HTMLElement>('button[data-action-id]');
    expect(footer).not.toBeNull();
    const id = footer!.dataset.actionId;
    footer!.focus();
    menu.refreshChrome();
    expect((doc.activeElement as HTMLElement).dataset.actionId).toBe(id);
  });

  it('goes with the bestiary filter an arrow key picks, and to the tab when the filter empties the list', () => {
    const engine = makeEngine();
    const tab = new BestiaryTab();
    const container = mount(tab, engine);
    container.querySelector<HTMLElement>('[data-filter="all"]')!.focus();
    tab.handleKeyDown(keyEvent('ArrowRight', 'ArrowRight'));
    expect((doc.activeElement as HTMLElement).dataset.filter).toBe('discovered');

    // From a row, a filter with nothing in it leaves no row to take focus: it stays in the tab.
    tab.handleKeyDown(keyEvent('ArrowLeft', 'ArrowLeft'));
    container.querySelector<HTMLElement>('.bs-row')?.focus();
    tab.handleKeyDown(keyEvent('ArrowLeft', 'ArrowLeft'));
    expect(container.querySelector('.bs-row')).toBeNull();
    expect(container.contains(doc.activeElement)).toBe(true);
  });

  it('keeps the bestiary scrolled across a redraw, and starts a new filter at the top', () => {
    const tab = new BestiaryTab();
    const container = mount(tab, makeEngine());
    const pane = (selector: string) => container.querySelector<HTMLElement>(selector)!;
    pane('.bs-list').scrollTop = 40;
    pane('.bs-detail').scrollTop = 25;
    tab.render();
    expect(pane('.bs-list').scrollTop).toBe(40);
    expect(pane('.bs-detail').scrollTop).toBe(25);
    tab.handleKeyDown(keyEvent('ArrowRight', 'ArrowRight'));
    expect(pane('.bs-list').scrollTop).toBe(0);
  });

  it('goes with the story panel an arrow key picks', () => {
    const tab = new StoryTab();
    const container = mount(tab, makeEngine());
    const selected = () => container.querySelector<HTMLElement>('button[data-panel][aria-selected="true"]')!;
    selected().focus();
    const first = selected().dataset.panel;
    tab.handleKeyDown(keyEvent('ArrowRight', 'ArrowRight'));
    expect(selected().dataset.panel).not.toBe(first);
    expect(doc.activeElement).toBe(selected());
  });
});

describe('focus after the map viewer', () => {
  let hud: HTMLElement;
  let engine: GameEngine;
  let map: MapOverlay;
  let input: InputHandler;

  beforeEach(() => {
    hud = hudButton();
    engine = makeEngine();
    map = new MapOverlay();
    input = new InputHandler(engine, vi.fn(), vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, map);
    input.enabled = true;
    map.open(engine);
  });
  afterEach(() => input.destroy());

  it('is where the map found it when Look follows', () => {
    map.close();
    input.handleKeyDown(keyEvent('KeyX', 'x'));
    expect(map.isOpen).toBe(false);
    expect(doc.activeElement).toBe(hud);
  });

  it('is where the map found it once the message log that closed the map is read', () => {
    const stack = new ModalStackManager();
    const log = new MessageLogModal({ openKey: () => 'Shift+M', isOpenKey: () => false, onClose: () => stack.pop() });
    // As main.ts opens it: the viewer closes first.
    map.close();
    stack.push(log);
    log.open(['A line.'], 'Hero');
    expect(doc.activeElement).not.toBe(hud);
    stack.handleKeyDown(keyEvent('Escape', 'Escape'));
    expect(log.isOpen).toBe(false);
    expect(doc.activeElement).toBe(hud);
  });
});

describe('focus across the redraws of the save list', () => {
  it('stays on the pressed row button', () => {
    const profile = { id: 'h1', name: 'Sven', level: 1, floor: 0, hp: 10, maxHp: 10, strength: 10, lastSaved: 1, questStatus: 'active' } as unknown as CharacterProfile;
    const modal = new SaveSlotModal({ profileManager: { listProfiles: () => [profile] } as any, onLoadProfile: async () => true, onLoadAutosave: async () => true });
    modal.open();
    for (const selector of ['.btn-load-profile', '.btn-delete-profile', '#btn-close-saveslot-bottom']) {
      const before = doc.querySelector<HTMLElement>(selector)!;
      before.focus();
      modal.render();
      expect(before.isConnected).toBe(false);
      expect(doc.activeElement).toBe(doc.querySelector(selector));
    }
  });
});

describe('key settings', () => {
  it('judges a typed > ahead of the key it sits on (Dvorak)', () => {
    expect(hardWiredConflict('stairs', 'Shift+KeyE', '>')).toBeNull();
    expect(isHardWiredChord('Shift+KeyE', '>')).toBe(true);
    expect(hardWiredConflict('wait', 'Shift+KeyE', '>')).not.toBeNull();
  });

  it('marks a saved binding that never fires', () => {
    expect(bindingNeverFires('wait', 'Shift+Period')).not.toBeNull();
    expect(bindingNeverFires('wait', 'Space')).toBeNull();
    const settings = new SettingsManager(new MemoryStorage());
    settings.updateSettings({ keybinds: { ...settings.getKeybinds(), wait: ['Space', 'Shift+Period'] } });
    const modal = new KeybindModal({ settingsManager: settings });
    modal.open();
    const dead = doc.querySelectorAll('.keybind-badge.is-dead');
    expect(dead).toHaveLength(1);
    expect(dead[0].textContent).toContain('never fires');
    modal.close();
  });

  it('drops [Enter] from the stair hints once Enter has another job', () => {
    const engine = makeEngine();
    engine.map.setTile(5, 5, TILES.STAIRS_DOWN);
    const settings = new SettingsManager(new MemoryStorage());
    const input = new InputHandler(engine, vi.fn(), vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, settings);
    expect(formatGroundStatus(engine, 5, 5).promptText).toContain('[Enter]');
    settings.bindKey('wait', 'Enter');
    input.setEngine(engine);
    const hint = formatGroundStatus(engine, 5, 5).promptText;
    expect(hint).toContain('[>]');
    expect(hint).not.toContain('Enter');
    // The log line on stepping onto stairs says the same.
    engine.map.setTile(5, 4, TILES.STAIRS_UP);
    new MovementAction(engine.player, 0, -1).perform(engine);
    expect(engine.messages.some((m) => m.includes("Press '>' to ascend"))).toBe(true);
    input.destroy();
  });
});

describe('save code and import leftovers', () => {
  const tools = dialogKeyTools(() => doc);

  it('Enter held on Close does not press the button that takes focus back', () => {
    const opener = hudButton();
    const modal = new SaveCodeModal({ profileManager: {} as any, activeManifestId: 'cotw' });
    modal.open();
    const close = doc.getElementById('btn-savecode-close')!;
    close.focus();
    tools.keydown(['Enter', 'Enter']);
    close.click();
    expect(doc.activeElement).toBe(opener);
    expect(tools.keydown(['Enter', 'Enter'], true).defaultPrevented).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
  });

  it("a second warning takes the first one's listeners down, and answers only itself", () => {
    const opener = hudButton();
    const answers: string[] = [];
    const warn = (name: string) =>
      showManifestMismatchDialog({ detectedManifestId: 'other', activeGameName: 'G', heroName: name, onConfirm: () => answers.push(`yes ${name}`), onCancel: () => answers.push(`no ${name}`) });
    warn('one');
    warn('two');
    tools.keydown(['Escape', 'Escape']);
    expect(answers).toEqual(['no two']);
    expect(doc.activeElement).toBe(opener);
  });

  it('a file dropped on the window is read and handed over, and the overlay goes', async () => {
    const container = doc.createElement('div');
    doc.body.appendChild(container);
    const got = vi.fn();
    vi.stubGlobal('FileReader', (window as unknown as { FileReader: unknown }).FileReader);
    const unmount = setupSaveDragAndDrop({ container, onSaveFile: got });
    const overlay = container.querySelector<HTMLElement>('.save-drop-overlay')!;
    const drag = (type: string, files: File[] = []) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'dataTransfer', { value: { files, dropEffect: 'none' } });
      container.dispatchEvent(e);
      return e;
    };

    drag('dragenter');
    expect(overlay.style.display).toBe('flex');
    drag('dragleave');
    expect(overlay.style.display).toBe('none');
    drag('dragenter');
    expect(drag('dragover').defaultPrevented).toBe(true);
    expect(drag('drop', [new window.File(['the save'], 'hero.sav')]).defaultPrevented).toBe(true);
    expect(overlay.style.display).toBe('none');
    await vi.waitFor(() => expect(got).toHaveBeenCalledWith('the save', 'hero.sav'));

    unmount();
    expect(container.querySelector('.save-drop-overlay')).toBeNull();
  });
});
