import { isDialogKey, pressFocusedButton } from './pressFocused';
import { replaceToasts } from './toast';

export interface UIModal {
  readonly id: string;
  isOpen: boolean;
  /**
   * Returns whether the modal used the key. Either way it goes no further than the stack. For
   * an unused one the stack has defaults: Escape closes the modal, and Enter or Space presses
   * the button that has focus in its `focusRoot`.
   */
  handleKeyDown(e: KeyboardEvent): boolean;
  open?(...args: any[]): void;
  close(): void;
  onPush?(): void;
  onPop?(): void;
  /**
   * The dialog's element. While the modal is on top, the stack keeps keyboard focus inside
   * it: focus moves there when it opens, Tab cycles within it, and focus goes back to where
   * it was once the last modal closes. Without it, focus can stay on a HUD button behind the
   * dialog, where a keyboard player can't see it. Modals that hold focus on their own element
   * leave it out.
   */
  focusRoot?(): HTMLElement | null;
}

export type ModalPauseCallback = (paused: boolean) => void;

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function activeElement(): HTMLElement | null {
  return typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
}

/** Drawn on screen: not detached, and neither it nor an ancestor is `display: none`. */
function isShown(el: HTMLElement): boolean {
  return el.isConnected && el.getClientRects().length > 0;
}

/** Tab and Shift+Tab move between the root's controls, wrapping at either end. */
export function cycleFocusWithin(root: HTMLElement | null | undefined, backwards: boolean): void {
  if (!root) return;
  const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isShown);
  if (items.length === 0) {
    root.focus({ preventScroll: true });
    return;
  }
  const at = items.indexOf(activeElement() as HTMLElement);
  const next = backwards ? (at <= 0 ? items.length - 1 : at - 1) : at < 0 || at === items.length - 1 ? 0 : at + 1;
  items[next].focus({ preventScroll: true });
}

export class ModalStackManager {
  private stack: UIModal[] = [];
  private onPauseChange?: ModalPauseCallback;
  /** What had focus when the first modal opened; it gets focus back when the last one closes. */
  private returnFocus: HTMLElement | null = null;
  /** The key that last pressed a focused button, until a fresh key goes down. */
  private heldPress: string | null = null;

  constructor(onPauseChange?: ModalPauseCallback) {
    this.onPauseChange = onPauseChange;
  }

  public setPauseHandler(handler: ModalPauseCallback): void {
    this.onPauseChange = handler;
  }

  public get size(): number {
    return this.stack.length;
  }

  public isEmpty(): boolean {
    return this.stack.length === 0;
  }

  public top(): UIModal | undefined {
    return this.stack.length > 0 ? this.stack.at(-1) : undefined;
  }

  public has(modalId: string): boolean {
    return this.stack.some((m) => m.id === modalId);
  }

  public getStackIds(): string[] {
    return this.stack.map((m) => m.id);
  }

  /**
   * Pushes a modal onto the top of the stack.
   * Halts the action scheduler / sets active input trap.
   */
  public push(modal: UIModal): void {
    // If modal already in stack, remove prior occurrence to move it to the top
    const existingIdx = this.stack.findIndex((m) => m.id === modal.id);
    if (existingIdx >= 0) {
      this.stack.splice(existingIdx, 1);
    }

    const wasEmpty = this.stack.length === 0;
    if (wasEmpty) this.returnFocus = activeElement();
    this.stack.push(modal);
    modal.isOpen = true;

    if (modal.onPush) {
      modal.onPush();
    }

    if (wasEmpty && this.onPauseChange) {
      this.onPauseChange(true);
    }
    this.claimFocus(modal);
    replaceToasts();
  }

  /**
   * Moves focus into the modal's root. Some callers push before they build or draw the
   * dialog (`push` then `open`; the shop builds its scrim on first open), so a root not
   * there or not shown yet is tried again once the caller's code has run.
   */
  private claimFocus(modal: UIModal): void {
    if (this.focusInto(modal)) return;
    queueMicrotask(() => {
      if (this.top() === modal && modal.isOpen) this.focusInto(modal);
    });
  }

  /** False only when the modal has a root that isn't built or drawn yet. */
  private focusInto(modal: UIModal): boolean {
    if (!modal.focusRoot) return true;
    const root = modal.focusRoot();
    if (!root) return false;
    const active = activeElement();
    if (active && root.contains(active)) return true;
    if (!isShown(root)) return false;
    if (!root.hasAttribute('tabindex')) {
      root.tabIndex = -1;
      root.style.outline = 'none';
    }
    root.focus({ preventScroll: true });
    return true;
  }

  /**
   * After a modal leaves the stack: the modal now on top takes focus, or, when none is left,
   * focus goes back to what had it before the first one opened. That happens only if focus
   * was lost with the dialog, not if something else has taken it since. With nothing to go
   * back to (WebKit doesn't focus a clicked button), focus leaves the closed dialog for the
   * page, rather than staying on a hidden element.
   */
  private settleFocus(removed: UIModal): void {
    const top = this.top();
    if (top) {
      this.claimFocus(top);
      return;
    }
    const back = this.returnFocus;
    this.returnFocus = null;
    const body = typeof document === 'undefined' ? null : document.body;
    const active = activeElement();
    const inRemoved = Boolean(active && removed.focusRoot?.()?.contains(active));
    const lost = !active || active === body || !active.isConnected || inRemoved;
    if (!lost) return;
    if (back && back !== body && back.isConnected && back !== active) back.focus({ preventScroll: true });
    if (inRemoved && activeElement() === active) active?.blur();
  }

  /** Tab and Shift+Tab move between the root's controls, wrapping at either end. */
  private cycleFocus(modal: UIModal, backwards: boolean): void {
    cycleFocusWithin(modal.focusRoot?.(), backwards);
  }

  /**
   * Closes and pops the top modal.
   * Resumes the scheduler only when the stack is completely empty.
   */
  public pop(): UIModal | undefined {
    if (this.stack.length === 0) {
      return undefined;
    }

    const topModal = this.stack.pop()!;
    topModal.isOpen = false;
    topModal.close();

    if (topModal.onPop) {
      topModal.onPop();
    }

    if (this.stack.length === 0 && this.onPauseChange) {
      this.onPauseChange(false);
    }
    this.settleFocus(topModal);
    replaceToasts();

    return topModal;
  }

  /**
   * Closes a specific modal by ID if present in the stack.
   */
  public remove(modalId: string): boolean {
    const idx = this.stack.findIndex((m) => m.id === modalId);
    if (idx === -1) return false;

    const modal = this.stack.splice(idx, 1)[0];
    modal.isOpen = false;
    modal.close();
    if (modal.onPop) {
      modal.onPop();
    }

    if (this.stack.length === 0 && this.onPauseChange) {
      this.onPauseChange(false);
    }
    this.settleFocus(modal);
    replaceToasts();

    return true;
  }

  /**
   * Closes all open modals and clears the stack in LIFO order.
   */
  public closeAll(): void {
    while (this.stack.length > 0) {
      this.pop();
    }
  }

  /**
   * Whether this is the auto-repeat of a key that pressed a dialog's button. The press may
   * have closed the dialog, and the key still held would then act on whatever is there now:
   * Space would pass turns, Enter would take the stairs.
   */
  public isHeldPress(e: KeyboardEvent): boolean {
    if (!e.repeat) this.heldPress = null;
    return this.heldPress !== null && this.heldPress === e.code;
  }

  /** For a dialog outside the stack (the map viewer): this key's auto-repeats do nothing, as after a stack button press. */
  public markHeldPress(e: KeyboardEvent): void {
    if (!e.repeat) this.heldPress = e.code;
  }

  /**
   * Traps keystrokes and routes them exclusively to the top active modal. One the modal does
   * not handle still closes it (Escape) or presses its focused button (Enter, Space).
   */
  public handleKeyDown(e: KeyboardEvent): boolean {
    // Purge any modals that are already closed from the top of the stack
    while (this.stack.length > 0 && !this.stack.at(-1)!.isOpen) {
      this.pop();
    }

    const active = this.top();
    if (!active) {
      return false;
    }

    // A key that closes a dialog, or opens one over it, must do nothing more while held:
    // its repeats would act on whatever is there now (Enter would take the stairs).
    const dialogKey = !e.repeat && isDialogKey(e);
    const markIfLeft = (): void => {
      if (dialogKey && (!active.isOpen || this.top() !== active)) this.heldPress = e.code;
    };
    const handled = active.handleKeyDown(e);
    // If the modal closed itself as a result of handling the key event, purge it immediately
    if (!active.isOpen) {
      this.remove(active.id);
    }

    // Tab never walks out of the dialog onto the HUD behind it. A modal that moves its own
    // focus with Tab (the character menu's tabs and panels) has already called preventDefault.
    if (e.key === 'Tab' && !e.defaultPrevented) {
      e.preventDefault();
      if (active.isOpen) this.cycleFocus(active, e.shiftKey);
    }

    if (handled) {
      markIfLeft();
      return true;
    }

    // Default modal behavior: Escape closes the active top modal
    if (e.code === 'Escape' || e.key === 'Escape') {
      this.pop();
      markIfLeft();
      return true;
    }

    // Enter and Space press the button that has focus, as the browser would have.
    if (active.isOpen && pressFocusedButton(e, active.focusRoot?.())) this.heldPress = e.code;

    // Modal traps all inputs to prevent gameplay leak
    return true;
  }
}
