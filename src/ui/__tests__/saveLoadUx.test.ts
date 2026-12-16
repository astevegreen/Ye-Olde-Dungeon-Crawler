import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MainMenu } from '../menus/mainMenu';
import { SaveSlotModal } from '../saveSlotModal';
import type { CharacterProfile } from '../../engine';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

describe('Menu Streamlining & Save/Load UX', () => {
  let mockDoc: Document;
  let mockProfileManager: any;
  let mockAutosaveManager: any;

  beforeEach(() => {
    mockDoc = installDom();
    const app = mockDoc.createElement('div');
    app.id = 'app';
    mockDoc.body.appendChild(app);

    mockProfileManager = {
      listProfiles: vi.fn().mockReturnValue([]),
      loadCharacter: vi.fn(),
      deleteProfile: vi.fn(),
    };

    mockAutosaveManager = {
      hasAutosave: vi.fn().mockReturnValue(false),
      getAutosaveMetadata: vi.fn().mockReturnValue(null),
      loadAutosave: vi.fn(),
    };
  });

  afterEach(() => {
    removeDom();
  });

  it('renders top-level Continue, Load Game, New Game, and Settings buttons', () => {
    const onNewGame = vi.fn();
    const onContinue = vi.fn();
    const onLoadGame = vi.fn();
    const onOpenSettings = vi.fn();

    const menu = new MainMenu({
      profileManager: mockProfileManager,
      autosaveManager: mockAutosaveManager,
      onNewGame,
      onContinue,
      onLoadGame,
      onOpenSettings,
      onOpenHelp: vi.fn(),
      onOpenValhalla: vi.fn(),
    });

    menu.show();

    const continueBtn = mockDoc.getElementById('btn-menu-continue') as HTMLButtonElement | null;
    const loadBtn = mockDoc.getElementById('btn-menu-load') as HTMLElement | null;
    const newGameBtn = mockDoc.getElementById('btn-menu-new-game') as HTMLElement | null;
    const settingsBtn = mockDoc.getElementById('btn-menu-settings');

    expect(continueBtn).toBeTruthy();
    expect(loadBtn).toBeTruthy();
    expect(newGameBtn).toBeTruthy();
    expect(settingsBtn).toBeTruthy();

    // With no saves, continue is disabled
    expect(continueBtn?.disabled).toBe(true);

    // Clicking Load Game invokes onLoadGame callback
    loadBtn?.click();
    expect(onLoadGame).toHaveBeenCalledTimes(1);

    // Clicking New Game invokes onNewGame callback
    newGameBtn?.click();
    expect(onNewGame).toHaveBeenCalledTimes(1);
  });

  it('enables Continue button with character metadata when profile exists', () => {
    const profile: CharacterProfile = {
      id: 'sven-1',
      name: 'Sven the Bold',
      level: 4,
      floor: 3,
      lastSaved: Date.now(),
      hp: 42,
      maxHp: 45,
      strength: 18,
      difficulty: 'hard',
      questStatus: 'active',
    };

    mockProfileManager.listProfiles.mockReturnValue([profile]);

    const menu = new MainMenu({
      profileManager: mockProfileManager,
      autosaveManager: mockAutosaveManager,
      onNewGame: vi.fn(),
      onContinue: vi.fn(),
      onLoadGame: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenHelp: vi.fn(),
      onOpenValhalla: vi.fn(),
    });

    menu.show();

    const continueBtn = mockDoc.getElementById('btn-menu-continue') as HTMLButtonElement | null;
    expect(continueBtn?.disabled).toBe(false);
    expect(continueBtn?.textContent).toContain('Sven the Bold');
    expect(continueBtn?.textContent).toContain('F3');
  });

  it("names the pack's town, not floor 0, for a hero saved in town", () => {
    const profile: CharacterProfile = {
      id: 'sven-1',
      name: 'Sven the Bold',
      level: 4,
      floor: 0,
      lastSaved: Date.now(),
      hp: 42,
      maxHp: 45,
      strength: 18,
      difficulty: 'hard',
      questStatus: 'active',
    };
    mockProfileManager.listProfiles.mockReturnValue([profile]);
    mockProfileManager.manifest = { town: { name: 'Hearthvale' } };

    const menu = new MainMenu({
      profileManager: mockProfileManager,
      autosaveManager: mockAutosaveManager,
      onNewGame: vi.fn(),
      onContinue: vi.fn(),
      onLoadGame: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenHelp: vi.fn(),
      onOpenValhalla: vi.fn(),
    });
    menu.show();

    const label = mockDoc.getElementById('btn-menu-continue')?.textContent;
    expect(label).toBe('Continue (Sven the Bold, Hearthvale)');
    const summary = mockDoc.getElementById('main-menu-save-summary')?.textContent;
    expect(summary).toContain('in Hearthvale');
    expect(summary).not.toContain('floor 0');
  });

  it.each([
    ['fallen', ['fallen'], 'Your last hero has fallen. Load a saved game or roll a new hero.'],
    ['fallen, several', ['fallen', 'fallen'], 'Your last hero has fallen. Load a saved game or roll a new hero.'],
    ['won', ['victorious'], 'Your last hero has won. Load a saved game or roll a new hero.'],
    ['won, several', ['victorious', 'victorious'], 'Your last hero has won. Load a saved game or roll a new hero.'],
    ['both', ['victorious', 'fallen'], 'Your heroes have all won or fallen. Load a saved game or roll a new hero.'],
  ] as const)('says how the runs ended when none is left to continue: %s', (_how, statuses, summary) => {
    mockProfileManager.listProfiles.mockReturnValue(
      statuses.map((questStatus, i) => ({ id: `hero-${i}`, name: `Hero ${i}`, floor: 50, lastSaved: i, questStatus }))
    );
    const menu = new MainMenu({
      profileManager: mockProfileManager,
      autosaveManager: mockAutosaveManager,
      onNewGame: vi.fn(),
      onContinue: vi.fn(),
      onLoadGame: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenHelp: vi.fn(),
      onOpenValhalla: vi.fn(),
    });
    menu.show();

    expect((mockDoc.getElementById('btn-menu-continue') as HTMLButtonElement).hidden).toBe(true);
    expect(mockDoc.getElementById('main-menu-save-summary')?.textContent).toBe(summary);
  });

  it('renders SaveSlotModal with metadata for both autosave and profiles', () => {
    mockAutosaveManager.getAutosaveMetadata.mockReturnValue({
      profileName: 'Astrid',
      floor: 7,
      timestamp: Date.now() - 50000,
    });

    const prof: CharacterProfile = {
      id: 'astrid-1',
      name: 'Astrid',
      level: 6,
      floor: 7,
      lastSaved: Date.now() - 50000,
      hp: 55,
      maxHp: 55,
      strength: 16,
      difficulty: 'hard',
      questStatus: 'active',
    };
    mockProfileManager.listProfiles.mockReturnValue([prof]);

    const onLoadProfile = vi.fn().mockReturnValue(true);
    const onLoadAutosave = vi.fn().mockReturnValue(true);

    const modal = new SaveSlotModal({
      profileManager: mockProfileManager,
      autosaveManager: mockAutosaveManager,
      onLoadProfile,
      onLoadAutosave,
    });

    modal.open();
    expect(modal.isOpen).toBe(true);

    const modalEl = mockDoc.getElementById('save-slot-modal');
    expect(modalEl).toBeTruthy();
    expect(modalEl?.innerHTML).toContain('Astrid');
    expect(modalEl?.innerHTML).toContain('Level 6');
    expect(modalEl?.innerHTML).toContain('Hard');
    expect(modalEl?.innerHTML).toContain('Autosave');
  });

  it('handles corrupted saves gracefully without throwing unhandled exceptions', async () => {
    const prof: CharacterProfile = {
      id: 'corrupt-1',
      name: 'Glitch',
      level: 1,
      floor: 1,
      lastSaved: Date.now(),
      hp: 10,
      maxHp: 10,
      strength: 10,
    };
    mockProfileManager.listProfiles.mockReturnValue([prof]);

    // Simulate corrupted save throwing during load
    const onLoadProfile = vi.fn().mockImplementation(() => {
      throw new Error('Unexpected token in JSON at position 42');
    });

    const modal = new SaveSlotModal({
      profileManager: mockProfileManager,
      autosaveManager: mockAutosaveManager,
      onLoadProfile,
      onLoadAutosave: vi.fn(),
    });

    modal.open();

    // Trigger loading corrupt profile directly through method: it settles, having caught it.
    await expect((modal as any).handleLoadProfile('corrupt-1')).resolves.toBeUndefined();
    expect(onLoadProfile).toHaveBeenCalledWith('corrupt-1');

    expect(modal.isOpen).toBe(true);
  });
});
