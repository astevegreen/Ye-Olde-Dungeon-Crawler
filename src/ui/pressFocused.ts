/**
 * Enter and Space on the button that has keyboard focus. `InputHandler` cancels both keys
 * before it routes them, so a focused HUD button never fires in play, and that also cancels
 * the browser's own press inside a dialog: the modal stack presses the button itself.
 */

/** Whether this key presses a focused button. The number pad's Enter has the same `key`. */
function isPressKey(e: KeyboardEvent): boolean {
  return e.key === 'Enter' || e.key === ' ';
}

/** Whether this key confirms or closes a dialog: Enter, Space or Escape. */
export function isDialogKey(e: KeyboardEvent): boolean {
  return isPressKey(e) || e.key === 'Escape';
}

/**
 * Whether this is the auto-repeat of such a key. A dialog cancels it and does nothing: a key
 * held since before the dialog opened must not confirm or close it.
 */
export function isRepeatedDialogKey(e: KeyboardEvent): boolean {
  return e.repeat && isDialogKey(e);
}

/** The enabled button inside `root` that has focus, if any. */
export function focusedButton(root: HTMLElement | null | undefined): HTMLElement | null {
  const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
  return root && active && root.contains(active) && active.matches('button:not([disabled])') ? active : null;
}

/**
 * Clicks the focused button of `root` for Enter or Space, and cancels the key so the browser
 * can't click it a second time. An auto-repeat is cancelled but presses nothing. Returns
 * whether it clicked.
 */
export function pressFocusedButton(e: KeyboardEvent, root: HTMLElement | null | undefined): boolean {
  const button = isPressKey(e) ? focusedButton(root) : null;
  if (!button) return false;
  e.preventDefault();
  if (e.repeat) return false;
  button.click();
  return true;
}

/**
 * For a dialog that takes Enter (or Space) itself: whether a button has focus, so the key is
 * that button's. The dialog returns false for it and the modal stack presses the button;
 * with focus anywhere else the dialog's own handling runs as before.
 */
export function focusedButtonTakesKey(e: KeyboardEvent, root: HTMLElement | null | undefined): boolean {
  return isPressKey(e) && focusedButton(root) !== null;
}
