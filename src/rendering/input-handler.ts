import {
  GameEngine,
  MovementAction,
  WaitAction,
  OpenDoorAction,
  CloseDoorAction,
  getAdjacentOpenDoors,
  PickUpAction,
  QuickLootAction,
  SearchAction,
  DisarmTrapAction,
  ClimbStairsAction,
  ChannelRuneOfReturnAction,
  AutoRestManager,
  type Action,
  flightRecorder,
  setEnterClimbsStairs,
} from '../engine';
import { runAndExplain } from '../ui/actionFeedback';
import type { AutoRestRunner } from '../ui/autoRestRunner';
import type { AutoExplorer } from '../ui/autoExplore';
import type { NavigationController } from '../ui/navigation';
import type { TargetingOverlay } from './targeting-overlay';
import type { ShopDialog } from '../ui/shop/shopDialog';
import type { InspectOverlay } from './inspect-overlay';
import type { MapOverlay } from './map-overlay';
import type { ContextHelp, OpenFlag } from '../ui/help/contextHelp';
import type { CommandPalette } from '../ui/help/commandPalette';
import type { RuneOfReturnDiscoveryModal } from '../ui/runeOfReturnDiscoveryModal';
import type { CharacterMenuModal } from '../ui/characterMenu/characterMenuModal';
import { ModalStackManager } from '../ui/modalStack';
import { SettingsManager } from '../ui/settings/settingsManager';
import { isConditionalKey, isFixedKey, type FixedKeyId } from '../ui/settings/fixedKeys';
import { companionWheelSlots, type CompanionWheelAction } from '../ui/companionWheel';
import { ChordBuffer } from '../ui/input/chordBuffer';
import type { RadialMenuOverlay } from './radialMenu';
import { KeptKey } from './keptKey';
import { ARROW_MOVES, LOOK_CURSOR_STEPS, MOVE_STEPS, MOVEMENT_KEYS, isModifierKey, isTextEntryTarget, resolveRadialDirection } from './inputKeys';

/** Fixed keys, and the actions bound to others, that open the aim, Look, the map or a menu (`KeptPress.opens`). */
const OPENING_KEYS: readonly FixedKeyId[] = [
  'look', 'map', 'inventory', 'spellbook', 'character', 'levelPoints', 'bestiary', 'pacts', 'menu', 'quit', 'help',
];
const OPENING_ACTIONS: ReadonlySet<string> = new Set([
  'inspect', 'map', 'message_log', 'inventory', 'cast_spell', 'character_menu', 'compendium', 'pact', 'story', 'rune_of_return_tree', 'radial_menu',
]);

const isEnter = (code: string) => code === 'Enter' || code === 'NumpadEnter';

export class InputHandler {
  private engine: GameEngine;
  private onActionProcessed: () => void;
  public readonly modalStack: ModalStackManager;
  public readonly settingsManager: SettingsManager;
  public readonly chordBuffer: ChordBuffer;
  public targetingOverlay?: TargetingOverlay;
  private _shopOverlay?: ShopDialog;
  public get shopOverlay(): ShopDialog | undefined {
    return this._shopOverlay;
  }
  public set shopOverlay(overlay: ShopDialog | undefined) {
    this._shopOverlay = overlay;
    if (overlay) {
      this.bindShopOverlay(overlay);
    }
  }
  public inspectOverlay?: InspectOverlay;
  public mapOverlay?: MapOverlay;
  public contextHelp?: ContextHelp;
  public commandPalette?: CommandPalette;
  /** Opens the Rune of Return ranks (on the Character tab); wired from main.ts. */
  public onOpenRuneTree?: () => void;
  public runeOfReturnDiscoveryModal?: RuneOfReturnDiscoveryModal;
  public characterMenuModal?: CharacterMenuModal;
  public radialMenuOverlay?: RadialMenuOverlay;
  public onSaveAndExit?: () => void;
  public onToggleDiagnostics?: () => void;
  public onToggleFeedback?: () => void;
  public onTriggerQuickSpell?: (slotIndex: number) => void;
  /** Opens or closes the command palette; wired from main.ts. */
  public onToggleCommandPalette?: () => void;
  /** Runs the console's context action; wired from main.ts. */
  public onContextAction?: () => void;
  /** Drinks the potion in a potion-row slot (0-based); wired from main.ts. */
  public onDrinkPotionSlot?: (slotIndex: number) => void;
  /** The companion keys: call it (or send it away), or have it use its skill. */
  public onCompanionCommand?: (command: 'call' | 'skill') => void;
  /** Opens the log's history (Shift+M by default). */
  public onOpenMessageLog?: () => void;
  /** Opens the inventory on the companion's pack (the companion wheel's pack wedge). */
  public onOpenCompanionPack?: () => void;
  /** A window opened over play: a mouse drag under way ends there; wired from main.ts. */
  public onWindowOpened?: () => void;
  public enabled = true;
  /** Effect batches holding input (`holdInput`); gameplay keys wait while any does. */
  private inputHolds = 0;
  /** The key pressed while they do, played when the last lets go. */
  private readonly keptKey = new KeptKey();
  /** The first-time hint card, which Enter closes; wired from main.ts. */
  public firstTimeHints?: { readonly isShown: boolean; dismiss(): void };
  public pendingCloseDoorDirection = false;

  /** While effects play, no gameplay key acts (§4): the last is kept for when they end. True while any batch holds input. */
  public get isInputLocked(): boolean {
    return this.inputHolds > 0;
  }

  /** `false` releases every hold (a new run, the diagnostics' "clear lock"); `true` takes one. */
  public set isInputLocked(locked: boolean) {
    this.inputHolds = locked ? Math.max(1, this.inputHolds) : 0;
    if (!locked) this.keptKey.drop();
  }

  /**
   * Holds input for one batch of effects and returns its release, which frees only that
   * hold: overlapping batches (a rest step's volley while the last one still flies) no
   * longer unlock each other early (R-rend-9). Calling the release twice does nothing.
   * The last release plays the key kept meanwhile.
   */
  public holdInput(): () => void {
    this.inputHolds++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (this.inputHolds === 0) return;
      this.inputHolds--;
      if (this.inputHolds === 0) this.playKeptKey();
    };
  }

  /** The game as the player sees it: a kept key plays only while none of this has changed since its press. */
  private get scene(): string {
    const { turnCount, currentFloor, player } = this.engine;
    return [turnCount, currentFloor, player.x, player.y, player.hp, !!this.inspectOverlay?.isOpen, !!this.mapOverlay?.isOpen, this.pendingCloseDoorDirection].join('|');
  }

  /** The action a key is bound to: its Shift chord first, then the bare key. */
  private boundAction(e: KeyboardEvent): string | undefined {
    return this.shiftChord(e) ?? this.settingsManager.getActionForCode(e.code);
  }

  /** Whether the key is an Enter with nothing to do but climb, wherever the hero stands. */
  private isStairsEnter(e: KeyboardEvent): boolean {
    return isConditionalKey('stairs', e.code) && (this.boundAction(e) ?? 'stairs') === 'stairs';
  }

  private get heroOnStairs(): boolean {
    const { player, map } = this.engine;
    const tile = map.getTile(player.x, player.y);
    return !!(tile?.isStairsDown || tile?.isStairsUp || tile?.type === 'stairs_down' || tile?.type === 'stairs_up');
  }

  /** Keeps a gameplay key pressed while effects hold input, to play when they end (`KeptKey`). */
  private keepKey(e: KeyboardEvent): void {
    if (e.repeat || isModifierKey(e.code)) return;
    // Escape takes back the key waiting.
    if (isFixedKey('menu', e) && !this.keptKey.isEmpty) {
      this.keptKey.drop();
      return;
    }
    // Enter for an aim that is no longer up: away from the stairs it does nothing, now or later.
    if (this.isStairsEnter(e) && !this.heroOnStairs) return;
    const meaning = { opens: this.opensSomething(e), aims: this.opensAim(e), hold: this.boundAction(e) === 'radial_menu', scene: this.scene };
    this.keptKey.keep(e, meaning, this.settingsManager.getSettings().arrowChordingEnabled);
  }

  /** Whether the key opens the aim, Look, the map, a menu or a prompt, which the keys after it are meant for. */
  private opensSomething(e: KeyboardEvent): boolean {
    // The one Ctrl or Cmd chord that comes this far is the command palette's.
    if (e.ctrlKey || e.metaKey) return true;
    if (this.opensAim(e)) return true;
    const chord = this.shiftChord(e);
    if (!chord && OPENING_KEYS.some((id) => isFixedKey(id, e))) return true;
    const action = chord ?? this.boundAction(e);
    if (action === 'close_door') return getAdjacentOpenDoors(this.engine.map, this.engine.player.x, this.engine.player.y).length > 1;
    return action !== undefined && OPENING_ACTIONS.has(action);
  }

  /** Whether the key casts a quick spell, whose aim takes the confirm after it. */
  private opensAim(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey) return false;
    const chord = this.shiftChord(e);
    return (!chord && isFixedKey('quickSpell', e)) || !!(chord ?? this.boundAction(e))?.startsWith('quick_spell_');
  }

  /** The action of the key's own Shift chord, which comes before the bare key's fixed meaning: Shift+1 drinks, 1 aims. */
  private shiftChord(e: KeyboardEvent): string | undefined {
    return e.shiftKey ? this.settingsManager.getActionForCode(`Shift+${e.code}`) : undefined;
  }

  /** Plays the kept key as if pressed now, unless a window, a death or a turn came in between. */
  private playKeptKey(): void {
    const kept = this.keptKey.take(this.scene);
    if (!kept || !this.enabled || !this.modalStack.isEmpty() || !this.engine.player.isAlive()) return;
    if (kept.step) this.takeStep(...kept.step);
    kept.click?.();
    for (const press of kept.presses) this.handleKeyDown(press);
    // For the aim alone: without one, Enter would climb the stairs and Space pass a turn. Effects
    // that began as the aim opened don't stop it: an open aim keeps its keys through a hold.
    if (kept.confirm && this.targetingOverlay?.isOpen) this.handleKeyDown(kept.confirm);
    // An arrow let go while it waited must not stay held in the chord buffer.
    for (const code of kept.released) this.chordBuffer.handleKeyUp(code);
  }

  /** Whether a movement key pressed now would move the hero, at once or when the effects end. */
  private get stepsReachTheHero(): boolean {
    if (!this.enabled || !this.modalStack.isEmpty() || this.engine.isPaused || !this.engine.player.isAlive()) return false;
    const taken = [this.targetingOverlay, this.inspectOverlay, this.mapOverlay, this.shopOverlay].some((o) => o?.isOpen);
    return !taken && !this.pendingCloseDoorDirection;
  }

  /**
   * One space of a mouse drag: what one tap of that direction's key does, whatever the bindings.
   * It ends a rest or a walk, and while effects hold input it is the one press kept (`KeptKey`).
   * `refused` when a window, the aim, Look or the map has the keys, which ends the drag.
   */
  public tapStep(dx: number, dy: number): 'taken' | 'kept' | 'refused' {
    if (!this.stepsReachTheHero) return 'refused';
    this.onBeforeInput?.('MouseDrag');
    if (this.autoRestRunner?.active) {
      this.autoRestRunner.cancel('Rest interrupted.');
      this.onActionProcessed();
      return 'taken';
    }
    if (this.navigationController?.isNavigating) {
      this.navigationController.cancel('Travel halted.');
      this.onActionProcessed();
    }
    if (this.isInputLocked) {
      this.keptKey.keepStep(dx, dy, this.scene);
      return 'kept';
    }
    this.takeStep(dx, dy);
    return 'taken';
  }

  /**
   * A click on the map while effects hold input: the one press kept, played when they end. Nothing
   * when they don't, or when a window, the aim, Look or the map has the input.
   */
  public keepClick(click: () => void): void {
    if (!this.isInputLocked || !this.stepsReachTheHero) return;
    // As a key does: it ends a rest and no more, and a walk before what it asks for.
    if (this.autoRestRunner?.active) {
      this.autoRestRunner.cancel('Rest interrupted.');
      this.onActionProcessed();
      return;
    }
    if (this.navigationController?.isNavigating) {
      this.navigationController.cancel('Travel halted.');
      this.onActionProcessed();
    }
    this.keptKey.keepClick(click, this.scene);
  }

  private takeStep(dx: number, dy: number): void {
    this.engine.handlePlayerAction(this.stepAction(dx, dy));
    this.onActionProcessed();
  }

  /**
   * Enter closes the first-time hint in play and goes no further; a dialog, the aim, Look, the
   * map and a prompt keep their own Enter. Held down, it closes one hint and does nothing more.
   */
  private closesHint(e: KeyboardEvent): boolean {
    if (!isEnter(e.code) || !this.firstTimeHints?.isShown) return false;
    if (!this.modalStack.isEmpty() || this.targetingOverlay?.isOpen || this.inspectOverlay?.isOpen || this.mapOverlay?.isOpen || this.pendingCloseDoorDirection) return false;
    if (e.repeat) return true;
    this.modalStack.markHeldPress(e);
    this.firstTimeHints.dismiss();
    return true;
  }
  public autoRestRunner?: AutoRestRunner;
  public navigationController?: NavigationController;
  public autoExplorer?: AutoExplorer;
  private radialHeldKeys = new Set<string>();

  private boundKeyDownHandler?: (e: KeyboardEvent) => void;
  private boundKeyUpHandler?: (e: KeyboardEvent) => void;
  private boundBlurHandler?: () => void;

  constructor(
    engine: GameEngine,
    onActionProcessed: () => void,
    onSaveAndExit?: () => void,
    targetingOverlay?: TargetingOverlay,
    shopOverlay?: ShopDialog,
    onToggleDiagnostics?: () => void,
    inspectOverlay?: InspectOverlay,
    contextHelp?: ContextHelp,
    commandPalette?: CommandPalette,
    mapOverlay?: MapOverlay,
    settingsManager?: SettingsManager,
    radialMenuOverlay?: RadialMenuOverlay
  ) {
    this.engine = engine;
    this.onActionProcessed = onActionProcessed;
    this.radialMenuOverlay = radialMenuOverlay;
    this.modalStack = new ModalStackManager((paused) => {
      if (paused) {
        this.keptKey.drop();
        this.onWindowOpened?.();
      }
      this.engine.setPaused(paused);
    });
    this.settingsManager = settingsManager ?? new SettingsManager();
    this.chordBuffer = new ChordBuffer({
      onMove: (dx, dy) => {
        if (!this.enabled || this.isInputLocked) return;
        // A step buffered before a dialog, the map, Look mode or the "Close which door?"
        // prompt opened is dropped, not run under it (§6). The buffer has already let go of it.
        if (!this.modalStack.isEmpty() || this.mapOverlay?.isOpen) return;
        if (this.inspectOverlay?.isOpen || this.pendingCloseDoorDirection) return;
        this.engine.handlePlayerAction(new MovementAction(this.engine.player, dx, dy));
        this.onActionProcessed();
      },
      isEnabled: () => this.settingsManager.getSettings().arrowChordingEnabled,
      getBufferMs: () => this.settingsManager.getSettings().arrowChordBufferMs,
    });
    this.onSaveAndExit = onSaveAndExit;
    this.targetingOverlay = targetingOverlay;
    this.shopOverlay = shopOverlay;
    this.onToggleDiagnostics = onToggleDiagnostics;
    this.inspectOverlay = inspectOverlay;
    this.contextHelp = contextHelp;
    this.commandPalette = commandPalette;
    this.mapOverlay = mapOverlay;
    this.tellStairHints();
    this.init();
  }

  /** The stair hints name Enter only while the player's bindings leave it to the stairs. */
  private tellStairHints(): void {
    setEnterClimbsStairs(this.engine, () => (this.settingsManager.getActionForCode('Enter') ?? 'stairs') === 'stairs');
  }

  public setEngine(engine: GameEngine): void {
    this.engine = engine;
    this.keptKey.drop();
    this.tellStairHints();
  }

  /**
   * Forgets everything the last run left in the handler, for a new run on the same one:
   * the effect lock, keys held when it ended (a keyup lost to a game over), a held radial
   * key, a "Close which door?" prompt, and a rest or travel still under way (R-main-6, R-rend-3).
   */
  public reset(): void {
    this.clearInputLock();
    this.radialHeldKeys.clear();
    this.pendingCloseDoorDirection = false;
    this.autoRestRunner?.cancel();
    this.autoExplorer?.stop();
    this.navigationController?.cancel();
  }

  private bindShopOverlay(overlay: ShopDialog): void {
    const self = this;
    const origOpen = overlay.onOpen;
    overlay.onOpen = (npc) => {
      if (origOpen) origOpen(npc);
      self.modalStack.push({
        id: 'shop',
        get isOpen() { return self.shopOverlay?.isOpen ?? false; },
        set isOpen(val: boolean) { if (!val) self.shopOverlay?.close(); },
        handleKeyDown: (ke: KeyboardEvent) => {
          if (!self.shopOverlay?.isOpen) return false;
          return self.shopOverlay.handleKeyDown(ke, self.engine);
        },
        close: () => { self.shopOverlay?.close(); },
        focusRoot: () => self.shopOverlay?.root ?? null,
      });
    };
    const origClose = overlay.onClose;
    overlay.onClose = () => {
      if (origClose) origClose();
      self.modalStack.remove('shop');
    };
  }

  public handleKeyUp(e: KeyboardEvent): void {
    // A released key is released even while input is off (the game-over screen came up
    // with the finger still down), or it stays "held" into the next run's chords.
    this.chordBuffer.handleKeyUp(e.code);
    this.keptKey.release(e.code);
    this.radialHeldKeys.delete(e.code);
    if (!this.enabled) return;
    // Radial menu confirms on release of the same key that opened it (hold-to-open).
    if (this.radialMenuOverlay?.isOpen && this.settingsManager.getActionForCode(e.code) === 'radial_menu') {
      this.radialHeldKeys.clear();
      this.confirmRadialMenu();
    }
  }

  private init(): void {
    this.boundKeyDownHandler = (e: KeyboardEvent) => {
      if (!this.enabled) return;
      this.handleKeyDown(e);
    };
    this.boundKeyUpHandler = (e: KeyboardEvent) => {
      this.handleKeyUp(e);
    };
    this.boundBlurHandler = () => {
      this.chordBuffer.clearAllKeys();
      this.keptKey.drop();
      this.radialHeldKeys.clear();
      if (this.radialMenuOverlay?.isOpen) {
        this.radialMenuOverlay.close();
        this.modalStack.remove('radial-menu');
        // Repaint, or the closed wheel stays drawn until the next render (R-rend-15).
        this.onActionProcessed();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.boundKeyDownHandler);
      window.addEventListener('keyup', this.boundKeyUpHandler);
      window.addEventListener('blur', this.boundBlurHandler);
    }
  }

  public destroy(): void {
    this.enabled = false;
    this.keptKey.drop();
    this.radialHeldKeys.clear();
    this.chordBuffer.destroy();
    if (typeof window !== 'undefined') {
      if (this.boundKeyDownHandler) {
        window.removeEventListener('keydown', this.boundKeyDownHandler);
      }
      if (this.boundKeyUpHandler) {
        window.removeEventListener('keyup', this.boundKeyUpHandler);
      }
      if (this.boundBlurHandler) {
        window.removeEventListener('blur', this.boundBlurHandler);
      }
    }
  }

  public cleanup(): void {
    this.destroy();
  }

  /** Opens the F1 help card for the current context, on the modal stack (§6). */
  public openContextHelp(): void {
    const help = this.contextHelp;
    if (!help || help.isOpen) return;
    // Every way the card closes (its X button too) takes its entry off the stack, or the
    // engine stays paused and HUD clicks take free turns (R-ui-1).
    help.open(this.engine, this.inventoryFlag, this.targetingOverlay, this.shopOverlay, this.inspectOverlay, this.mapOverlay, () =>
      this.modalStack.remove('context_help')
    );
    this.modalStack.push({
      id: 'context_help',
      get isOpen() { return help.isOpen; },
      set isOpen(val: boolean) { if (!val) help.close(); },
      handleKeyDown: (ke: KeyboardEvent) => {
        if ((isFixedKey('help', ke) && !(ke.code === 'Slash' && ke.shiftKey)) || isFixedKey('menu', ke)) {
          help.close();
          this.modalStack.remove('context_help');
          return true;
        }
        return false;
      },
      close: () => { help.close(); },
    });
  }

  public toggleCharacterMenu(tabId: string = 'character'): void {
    if (!this.characterMenuModal) return;
    if (this.characterMenuModal.isOpen && this.characterMenuModal.activeTabId === tabId) {
      this.characterMenuModal.close();
      this.modalStack.remove(this.characterMenuModal.id);
    } else {
      this.characterMenuModal.open(tabId);
      this.modalStack.push(this.characterMenuModal);
    }
    this.onActionProcessed();
  }

  /** Whether the character menu is open on the inventory, for the context help. */
  private get inventoryFlag(): OpenFlag {
    return { isOpen: Boolean(this.characterMenuModal?.isOpen && this.characterMenuModal.activeTabId === 'inventory') };
  }

  /** The inventory is the character menu's first tab. */
  public toggleInventory(): void {
    this.toggleCharacterMenu('inventory');
  }

  public clearInputLock(): void {
    this.isInputLocked = false;
    this.chordBuffer.clearAllKeys();
  }

  /** Resolves the currently-hovered radial-menu slot, executes it, and closes the menu. */
  public confirmRadialMenu(): void {
    const overlay = this.radialMenuOverlay;
    if (!overlay) return;
    this.radialHeldKeys.clear();
    const slot = overlay.getSelectedSlot();
    overlay.close();
    this.modalStack.remove('radial-menu');
    if (slot) {
      this.runCompanionWheel(slot.action);
    }
    this.onActionProcessed();
  }

  /** One wedge of the companion wheel: the same paths as the companion keys and the inventory. */
  private runCompanionWheel(action: CompanionWheelAction): void {
    switch (action.kind) {
      case 'call':
        this.onCompanionCommand?.('call');
        return;
      case 'skill': {
        const res = this.engine.commandBus.dispatch({ type: 'use_companion_skill', payload: { skillId: action.skillId } });
        if (!res.success && res.message) this.engine.log(res.message);
        return;
      }
      case 'pack':
        this.onOpenCompanionPack?.();
        return;
    }
  }

  /** Called with each game key before it is handled (the freeze guard persists state here). */
  public onBeforeInput?: (code: string) => void;

  public handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.enabled) return false;

    const code = e.code;
    // Repeats too: a held key acts on each one (a step down the corridor), and the record a
    // hang leaves must reach the step that hung. A persist costs well under a millisecond: the
    // replay checkpoint, the costly part, is written only when there is a new one.
    if (!isTextEntryTarget(e.target)) this.onBeforeInput?.(code || e.key);

    // Typing in a text field (bug-report form, save-code box, ...) belongs to that field:
    // no hotkeys, no movement, and no preventDefault — which had swallowed Space and the
    // caret arrows. Escape still reaches the top modal so the form can be dismissed.
    if (isTextEntryTarget(e.target)) {
      return code === 'Escape' && !this.modalStack.isEmpty() ? this.modalStack.handleKeyDown(e) : false;
    }

    // The game's own function keys are never the browser's: F1 opened the browser's Help
    // tab, F3 its find bar, and / Firefox's quick find, over the game (R-rend-5). Even while
    // effects lock input, the key must not fall through to the browser.
    if (isFixedKey('help', e) || isFixedKey('diagnostics', e) || isFixedKey('feedback', e)) {
      e.preventDefault();
    }

    // Global Developer Diagnostic overlay toggle: 'F2' or Backquote (`) / Tilde (~)
    // Checked before isInputLocked so testers can always summon diagnostics during animation freezes
    if (isFixedKey('diagnostics', e)) {
      flightRecorder.recordInput(code, 'ToggleDiagnostics');
      if (this.onToggleDiagnostics) {
        this.onToggleDiagnostics();
        return true;
      }
    }

    // Global Feedback & Bug Report overlay toggle: 'F3'
    if (isFixedKey('feedback', e)) {
      flightRecorder.recordInput(code, 'ToggleFeedback');
      if (this.onToggleFeedback) {
        this.onToggleFeedback();
        return true;
      }
    }

    // Ctrl, Alt and Meta chords belong to the browser and the system: Ctrl+F found text and
    // ran the context action, Ctrl+R reloaded after a rest, Alt+Left stepped west before
    // going back (R-rend-12). The command palette's Ctrl/Cmd+K is the one chord the game owns.
    const paletteChord = code === 'KeyK' && (e.ctrlKey || e.metaKey);
    if ((e.ctrlKey || e.altKey || e.metaKey) && !paletteChord) {
      // Except Alt with a movement key: Alt+Left/Right/Home is the browser's Back, Forward and
      // Home page, which would leave the game. It does nothing at all.
      if (e.altKey && MOVEMENT_KEYS.has(code)) e.preventDefault();
      return false;
    }

    // Navigation keys never scroll the page or press the HUD button that has focus. This
    // runs before the lock: a Space dropped during effect playback still clicked that
    // button on keyup (R-rend-10). A dialog's focused button is pressed by the modal stack.
    if (MOVEMENT_KEYS.has(code) || code === 'Space' || code === 'Enter' || code === 'NumpadEnter') {
      e.preventDefault();
    }

    // A key still held after it pressed a dialog's button does nothing more until it is let go.
    if (this.modalStack.isHeldPress(e)) return true;

    // While tactical effects play, a dialog keeps its keys and the last gameplay key waits (§4)
    if (this.isInputLocked) {
      if (!this.modalStack.isEmpty()) {
        return this.modalStack.handleKeyDown(e);
      }
      // A key still ends a rest: a caster hitting the resting hero turn after turn plays
      // its effects back to back, and the lock would never let a key through.
      if (this.autoRestRunner?.active) {
        this.autoRestRunner.cancel('Rest interrupted by keypress.');
        this.onActionProcessed();
        return true;
      }
      // As it stops click-travel in play: a trip walking on would leave the kept key behind.
      if (this.navigationController?.isNavigating) {
        this.navigationController.cancel('Navigation halted by keypress.');
        this.onActionProcessed();
      }
      if (!this.keptKey.keepConfirm(e) && !this.closesHint(e)) this.keepKey(e);
      return true;
    }

    // The companion wheel (docs/architecture/simulation-and-input.md): while open, directional
    // keys (arrows/WASD/vi/numpad) select a wedge instead of moving, Escape cancels,
    // and every other key is consumed so gameplay input can't leak through mid-selection.
    if (this.radialMenuOverlay?.isOpen) {
      if (code === 'Escape') {
        this.radialHeldKeys.clear();
        this.radialMenuOverlay.close();
        this.modalStack.remove('radial-menu');
        this.onActionProcessed();
        return true;
      }
      this.radialHeldKeys.add(code);
      const direction = resolveRadialDirection(this.radialHeldKeys, code);
      if (direction) {
        this.radialMenuOverlay.setHoveredDirection(direction);
        this.onActionProcessed();
      }
      return true;
    }

    // Interruption check for active Auto-Rest or Click-to-Move navigation
    if (this.autoRestRunner?.active) {
      this.autoRestRunner.cancel('Rest interrupted by keypress.');
      this.onActionProcessed();
      return true;
    }

    if (this.navigationController?.isNavigating) {
      this.navigationController.cancel('Navigation halted by keypress.');
      this.onActionProcessed();
    }

    if (this.closesHint(e)) return true;

    // Command palette: Ctrl+K / Cmd+K or Shift+/ ("?"), as the Help card and the header
    // button advertise. It opens only over the map (or closes itself when on top).
    if (paletteChord || (code === 'Slash' && e.shiftKey)) {
      const top = this.modalStack.top();
      if (this.onToggleCommandPalette && (!top || top.id === 'command-palette')) {
        e.preventDefault();
        this.onToggleCommandPalette();
        return true;
      }
    }

    // Hotkey: Smart F1 Context Help (F1 or Slash) - can be opened globally over any active modal
    if (isFixedKey('help', e) && !(code === 'Slash' && e.shiftKey)) {
      if (this.contextHelp) {
        if (this.contextHelp.isOpen) {
          this.contextHelp.close();
          this.modalStack.remove('context_help');
        } else {
          this.openContextHelp();
        }
        return true;
      }
    }

    // 0. Centralized LIFO Modal Stack routing: if any modal is open on the stack, route exclusively to top
    if (!this.modalStack.isEmpty()) {
      const handled = this.modalStack.handleKeyDown(e);
      if (handled) {
        this.onActionProcessed();
        return true;
      }
    }

    // 0.05. An open map owns the keyboard (§6): it closes on M/Esc/Space, pages floors,
    // and absorbs everything else, so no key reaches the simulation underneath it.
    if (this.mapOverlay?.isOpen) {
      this.mapOverlay.handleKeyDown(e, this.engine);
      // Space or Enter may have just closed the viewer or pressed its button: the key still held does nothing more.
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') this.modalStack.markHeldPress(e);
      this.onActionProcessed();
      return true;
    }

    // 0.1. Direction Prompt for Smart-Close Door
    if (this.pendingCloseDoorDirection) {
      if (code === 'Escape') {
        this.pendingCloseDoorDirection = false;
        this.engine.log('Cancelled door close.');
        this.onActionProcessed();
        return true;
      }
      // The direction keys are the player's movement bindings (a Shift chord first), as
      // for a step: a hard-coded list kept S, L, U and B, which are no longer moves, and
      // missed any key the player bound to a direction.
      const bound =
        (e.shiftKey ? this.settingsManager.getActionForCode(`Shift+${code}`) : undefined) ?? this.settingsManager.getActionForCode(code);
      const step = bound ? MOVE_STEPS[bound] : undefined;
      if (step) {
        this.pendingCloseDoorDirection = false;
        const p = this.engine.player;
        const targetX = p.x + step[0];
        const targetY = p.y + step[1];
        this.engine.handlePlayerAction(new CloseDoorAction(p, targetX, targetY));
        this.onActionProcessed();
        return true;
      }
      return true; // absorb other keys while waiting for direction
    }

    // Hotkey: Slayer's Compendium / Bestiary (KeyB when not inspecting)
    if (isFixedKey('bestiary', e) && !this.inspectOverlay?.isOpen && this.characterMenuModal) {
      this.toggleCharacterMenu('bestiary');
      return true;
    }

    // Hotkey: Ancient Run Pacts & Bounties (KeyP when not inspecting). Hard-wired keys are
    // positional (`code`), like every binding: matching the typed letter too made the key
    // that types 'p' on Colemak (QWERTY R) open Pacts instead of resting (R-rend-11).
    if (isFixedKey('pacts', e) && !this.inspectOverlay?.isOpen && this.characterMenuModal) {
      this.toggleCharacterMenu('pacts');
      return true;
    }

    // Hotkey: U spends level points, which happens on the Character tab (ADR-0011).
    if (isFixedKey('levelPoints', e) && !this.inspectOverlay?.isOpen && this.characterMenuModal) {
      this.toggleCharacterMenu('character');
      return true;
    }

    // 0.3. Handle Shop / Town Service modal if open
    if (this.shopOverlay?.isOpen) {
      const handled = this.shopOverlay.handleKeyDown(e, this.engine);
      if (handled) {
        this.onActionProcessed();
        return true;
      }
    }

    // 0.5. Handle Look / Inspect Mode if open
    if (this.inspectOverlay?.isOpen) {
      if (isFixedKey('menu', e) || isFixedKey('look', e)) {
        this.inspectOverlay.close();
        this.onActionProcessed();
        return true;
      }

      const step = Object.hasOwn(LOOK_CURSOR_STEPS, code) ? LOOK_CURSOR_STEPS[code] : undefined;
      if (step) {
        this.inspectOverlay.moveCursor(step[0], step[1], this.engine);
        this.onActionProcessed();
        return true;
      }

      // Absorb all other keys during Inspect Mode without advancing ticks
      return true;
    }

    // 1. Handle Targeting / Spellbook Mode if open
    if (this.targetingOverlay?.isOpen) {
      const handled = this.targetingOverlay.handleKeyDown(e, this.engine);
      if (handled) {
        this.onActionProcessed();
        return true;
      }
      return true; // absorb other keys during targeting to prevent leakage
    }

    const p = this.engine.player;

    // Toggle Look / Inspect Mode: 'KeyX' or 'KeyL'
    if (isFixedKey('look', e)) {
      if (this.targetingOverlay?.isOpen) {
        this.targetingOverlay.close();
      }
      this.inspectOverlay?.open(this.engine);
      this.onActionProcessed();
      return true;
    }

    // Toggle Spellbook / Cast Spell Mode: 'KeyZ'
    if (isFixedKey('spellbook', e) && this.characterMenuModal) {
      this.toggleCharacterMenu('spellbook');
      return true;
    }

    // Context action (F by default): whatever the console's context button offers here.
    if (this.settingsManager.getActionForCode(e.shiftKey ? `Shift+${code}` : code) === 'context_action' && this.onContextAction) {
      this.onContextAction();
      this.onActionProcessed();
      return true;
    }

    // Potion row (Shift+1..4 by default). Checked before the bare-digit spell keys
    // below, which would otherwise take Shift+1 as spell slot 1.
    const boundAction = this.settingsManager.getActionForCode(e.shiftKey ? `Shift+${code}` : code);
    if (boundAction?.startsWith('drink_potion_') && this.onDrinkPotionSlot) {
      const slotIdx = parseInt(boundAction.replace('drink_potion_', ''), 10) - 1;
      this.onDrinkPotionSlot(slotIdx);
      this.onActionProcessed();
      return true;
    }

    // Companion (Shift+C calls or sends it away, Shift+R its skill, by default). Checked
    // before the hard-wired C and R below, which would otherwise take the shifted keys.
    if ((boundAction === 'companion_call' || boundAction === 'companion_skill') && this.onCompanionCommand) {
      this.onCompanionCommand(boundAction === 'companion_call' ? 'call' : 'skill');
      this.onActionProcessed();
      return true;
    }

    // The log's history (Shift+M by default), checked before the hard-wired M below.
    if (boundAction === 'message_log' && this.onOpenMessageLog) {
      this.onOpenMessageLog();
      return true;
    }

    // Quick-Access Spells Bar: Digit1 - Digit0 (0-9 on top number row)
    // CRITICAL: Must not intercept Numpad1 - Numpad9 which are directional movement keys
    if (isFixedKey('quickSpell', e)) {
      const digit = parseInt(code.replace('Digit', ''), 10);
      if (!isNaN(digit)) {
        const slotIdx = digit === 0 ? 9 : digit - 1;
        if (this.onTriggerQuickSpell) {
          this.onTriggerQuickSpell(slotIdx);
          this.onActionProcessed();
          return true;
        }
      }
    }

    // Close Door Action: 'KeyC' (Smart-Close targeting)
    if (isFixedKey('closeDoor', e)) {
      this.smartCloseDoor();
      return true;
    }

    // Search Action (detect traps and secret doors): 'KeyS'
    if (isFixedKey('search', e)) {
      const searchAction = new SearchAction(p, this.engine.rng);
      this.engine.handlePlayerAction(searchAction);
      this.onActionProcessed();
      return true;
    }

    // Toggle Explored Map Overlay: 'KeyM'
    if (isFixedKey('map', e)) {
      if (this.targetingOverlay?.isOpen) {
        this.targetingOverlay.close();
      }
      if (this.inspectOverlay?.isOpen) {
        this.inspectOverlay.close();
      }
      if (this.mapOverlay) {
        this.mapOverlay.toggle(this.engine);
        this.onActionProcessed();
        return true;
      }
    }

    // Toggle inventory overlay
    if (isFixedKey('inventory', e)) {
      this.toggleInventory();
      return true;
    }

    // Escape in play opens Save & Exit.
    if (isFixedKey('menu', e) && this.onSaveAndExit) {
      this.onSaveAndExit();
      return true;
    }

    // Save & Return to Title hotkey: 'KeyQ'
    if (isFixedKey('quit', e)) {
      if (this.onSaveAndExit) {
        this.onSaveAndExit();
        return true;
      }
    }

    // Climb Stairs: '>' (Shift+Period), or Enter while standing on stairs, unless the player
    // gave Enter another action (then that action runs, as bound). Not '<': Settings gives
    // Shift+Comma to Quick-Loot, which this branch used to take first.
    if (isFixedKey('stairs', e) || (this.isStairsEnter(e) && this.heroOnStairs)) {
      runAndExplain(this.engine, new ClimbStairsAction(p));
      this.onActionProcessed();
      return true;
    }

    // Ground Loot Pick Up Action: Shift+KeyG / Shift+Comma for Quick-Loot All, or KeyG/Comma for single top item
    if (isFixedKey('quickLoot', e)) {
      const quickLoot = new QuickLootAction(p);
      this.engine.handlePlayerAction(quickLoot);
      this.onActionProcessed();
      return true;
    }

    if (isFixedKey('pickup', e)) {
      const pickAction = new PickUpAction(p);
      this.engine.handlePlayerAction(pickAction);
      this.onActionProcessed();
      return true;
    }

    // Check SettingsManager dynamic action mapping (including Shift chords)
    const effectiveCode = e.shiftKey ? `Shift+${code}` : code;
    const userAction = this.settingsManager.getActionForCode(effectiveCode) ?? this.settingsManager.getActionForCode(code);
    if (userAction === 'character_menu' || isFixedKey('character', e)) {
      if (this.characterMenuModal) {
        this.toggleCharacterMenu('character');
        return true;
      }
    }
    if (userAction === 'compendium') {
      if (this.characterMenuModal) {
        this.toggleCharacterMenu('bestiary');
        return true;
      }
    }
    if (userAction === 'pact') {
      if (this.characterMenuModal) {
        this.toggleCharacterMenu('pacts');
        return true;
      }
    }
    if (userAction === 'story' && this.characterMenuModal) {
      this.toggleCharacterMenu('story');
      return true;
    }
    if (userAction === 'inventory') {
      this.toggleInventory();
      return true;
    }
    if (userAction === 'cast_spell' && this.characterMenuModal) {
      this.toggleCharacterMenu('spellbook');
      return true;
    }
    if (userAction?.startsWith('quick_spell_')) {
      const slotNum = parseInt(userAction.replace('quick_spell_', ''), 10);
      const slotIdx = slotNum === 0 ? 9 : slotNum - 1;
      if (this.onTriggerQuickSpell) {
        this.onTriggerQuickSpell(slotIdx);
        this.onActionProcessed();
        return true;
      }
    }
    if (userAction === 'map') {
      if (this.targetingOverlay?.isOpen) this.targetingOverlay.close();
      if (this.inspectOverlay?.isOpen) this.inspectOverlay.close();
      if (this.mapOverlay) {
        this.mapOverlay.toggle(this.engine);
        this.onActionProcessed();
        return true;
      }
    }
    if (userAction === 'inspect') {
      if (this.targetingOverlay?.isOpen) this.targetingOverlay.close();
      this.inspectOverlay?.open(this.engine);
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'stairs') {
      runAndExplain(this.engine, new ClimbStairsAction(p));
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'pickup') {
      const pickAction = new PickUpAction(p);
      this.engine.handlePlayerAction(pickAction);
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'quick_loot') {
      const quickLoot = new QuickLootAction(p);
      this.engine.handlePlayerAction(quickLoot);
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'search') {
      const searchAction = new SearchAction(p, this.engine.rng);
      this.engine.handlePlayerAction(searchAction);
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'radial_menu' && !e.repeat && this.radialMenuOverlay) {
      // The companion wheel: a hero with no companion to command is told so, not shown an
      // empty wheel (R-rend-15).
      const slots = companionWheelSlots(this.engine);
      if (!slots) {
        this.engine.log('You have no companion to command.');
        this.onActionProcessed();
        return true;
      }
      const self = this;
      this.radialHeldKeys.clear();
      this.radialMenuOverlay.slots = slots;
      this.radialMenuOverlay.open();
      this.modalStack.push({
        id: 'radial-menu',
        get isOpen() { return self.radialMenuOverlay?.isOpen ?? false; },
        set isOpen(val: boolean) { if (!val) self.radialMenuOverlay?.close(); },
        // Directional selection and Escape are handled directly at the top of
        // InputHandler.handleKeyDown (before this modal-stack dispatch is ever
        // reached), so this modal only needs to exist for pause/LIFO bookkeeping.
        handleKeyDown: () => true,
        close: () => { self.radialMenuOverlay?.close(); },
      });
      this.onActionProcessed();
      return true;
    }
    // R (or wherever `rest` is bound): the one rest, a turn at a time (AutoRestManager).
    if (userAction === 'rest') {
      if (this.autoRestRunner) {
        this.autoRestRunner.start({
          onStep: () => this.onActionProcessed(),
          onComplete: () => this.onActionProcessed(),
        });
      } else {
        AutoRestManager.executeFullRest(this.engine);
      }
      this.onActionProcessed();
      return true;
    }
    // Shift+O (or wherever `explore` is bound): walk to unexplored ground until a foe shows.
    if (userAction === 'explore') {
      this.autoExplorer?.start({ onStep: () => this.onActionProcessed(), onDone: () => this.onActionProcessed() });
      this.onActionProcessed();
      return true;
    }
    // Shift+F (or wherever `travel_stairs` is bound): walk to the stairs down the hero has found.
    if (userAction === 'travel_stairs') {
      const refresh = () => this.onActionProcessed();
      this.navigationController?.travelToStairsDown({ onStep: refresh, onComplete: refresh, onCancel: refresh });
      refresh();
      return true;
    }
    // Any other key the player gives Smart Close Door (R-rend-14: only C had a handler).
    if (userAction === 'close_door') {
      this.smartCloseDoor();
      return true;
    }
    if (userAction === 'disarm_trap') {
      this.engine.handlePlayerAction(new DisarmTrapAction(p));
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'channel_rune_of_return') {
      runAndExplain(this.engine, new ChannelRuneOfReturnAction(p));
      this.onActionProcessed();
      return true;
    }
    if (userAction === 'rune_of_return_tree') {
      this.onOpenRuneTree?.();
      this.onActionProcessed();
      return true;
    }

    // Arrow keys: routed through ChordBuffer (micro-debounce chording or immediate standard
    // mode) while bound to their own direction; unbound or rebound, Settings decide below.
    if (ChordBuffer.isArrowKey(code) && this.settingsManager.getActionForCode(code) === ARROW_MOVES[code]) {
      this.chordBuffer.handleKeyDown(code, e.repeat);
      return true;
    }

    const action = this.createActionFromKey(code, e.shiftKey);
    if (!action) {
      return false;
    }

    // If movement action while inventory is open, close inventory

    this.engine.handlePlayerAction(action);
    this.onActionProcessed();
    return true;
  }

  /** Smart Close Door: the one open door beside the hero, else asks which, else says none. */
  private smartCloseDoor(): void {
    const p = this.engine.player;
    const openDoors = getAdjacentOpenDoors(this.engine.map, p.x, p.y);
    if (openDoors.length === 0) {
      this.engine.log('No open door nearby.');
    } else if (openDoors.length === 1) {
      this.engine.handlePlayerAction(new CloseDoorAction(p, openDoors[0].x, openDoors[0].y));
    } else {
      this.pendingCloseDoorDirection = true;
      this.engine.log('Close which door? [Direction]');
    }
    this.onActionProcessed();
  }

  private createActionFromKey(code: string, shift = false): Action | null {
    const p = this.engine.player;

    let dx = 0;
    let dy = 0;
    let isMovement = false;

    // The player's bindings alone decide: a key unbound in Settings does nothing. A legacy
    // table and a switch of the default keys used to answer it anyway (R-rend-13). A Shift
    // chord bound in Settings ("Shift+KeyV") comes first, then the bare key (R-ui-8).
    const boundActionId =
      (shift ? this.settingsManager.getActionForCode(`Shift+${code}`) : undefined) ?? this.settingsManager.getActionForCode(code);
    if (boundActionId) {
      switch (boundActionId) {
        case 'move_n': dx = 0; dy = -1; isMovement = true; break;
        case 'move_s': dx = 0; dy = 1; isMovement = true; break;
        case 'move_w': dx = -1; dy = 0; isMovement = true; break;
        case 'move_e': dx = 1; dy = 0; isMovement = true; break;
        case 'move_nw': dx = -1; dy = -1; isMovement = true; break;
        case 'move_ne': dx = 1; dy = -1; isMovement = true; break;
        case 'move_sw': dx = -1; dy = 1; isMovement = true; break;
        case 'move_se': dx = 1; dy = 1; isMovement = true; break;
        case 'wait': return new WaitAction(p);
        case 'search': return new SearchAction(p, this.engine.rng, 2);
        case 'pickup': return new PickUpAction(p);
        case 'quick_loot': return new QuickLootAction(p);
        case 'stairs': return new ClimbStairsAction(p);
      }
    }

    return isMovement ? this.stepAction(dx, dy) : null;
  }

  /** A movement key's action: a step, or opening the closed door in the way. */
  private stepAction(dx: number, dy: number): Action {
    const p = this.engine.player;
    const tile = this.engine.map.getTile(p.x + dx, p.y + dy);
    const door = tile && (tile.isClosedDoor || tile.type === 'door_closed');
    return door ? new OpenDoorAction(p, p.x + dx, p.y + dy) : new MovementAction(p, dx, dy);
  }
}
