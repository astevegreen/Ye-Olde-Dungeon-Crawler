import { pressFocusedButton } from './pressFocused';
import { createDialogScrim, dialogButton, dialogHtml } from './dialog';
import { escapeHtml } from './html';
import type { UiIconName } from './icons';

export interface ConfirmDialogOptions {
  title: string;
  /** Plain text. */
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  icon?: UiIconName;
  /** The confirm button's look: red for something that can't be undone (the default), plain otherwise. */
  danger?: boolean;
  /** Where focus starts: the dialog itself (the default), or the cancel button, so a stray Enter backs out. */
  initialFocus?: 'dialog' | 'cancel';
  onConfirm: () => void;
  onCancel?: () => void;
}

const CONFIRM_ID = 'confirm-dialog';

/**
 * Asks before something that can't be undone, in the one dialog frame, in place of the
 * browser's `confirm()`. It sits on the system layer above the dialog that asked, holds
 * focus, so it takes its own keys on the menus where InputHandler is off (Escape cancels),
 * and hands focus back to whatever had it.
 */
export function showConfirmDialog(options: ConfirmDialogOptions): void {
  const scrim = createDialogScrim(CONFIRM_ID, 'system');
  if (!scrim) return;
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  scrim.innerHTML = dialogHtml({
    title: options.title,
    icon: options.icon,
    size: 'narrow',
    body: `<div class="ui-dialog-lede">${escapeHtml(options.message)}</div>`,
    actions:
      dialogButton('btn-confirm-cancel', options.cancelLabel ?? 'Cancel', { key: 'Esc' }) +
      dialogButton('btn-confirm-ok', options.confirmLabel, { danger: options.danger ?? true }),
  });
  scrim.tabIndex = -1;
  scrim.style.outline = 'none';

  let settled = false;
  /** The Enter or Space key that is down and was seen by the dialog (`code`), until its keyup. */
  let heldCode: string | null = null;
  const onWindowKeyUp = (e: KeyboardEvent): void => {
    if (e.code === heldCode) heldCode = null;
  };
  window.addEventListener('keyup', onWindowKeyUp, true);
  /** A key still held when the dialog closes must not act on what is behind it (a Raise button that
   *  takes focus would be pressed by every repeat): its repeats are swallowed until it comes up. */
  const swallowHeldKey = (code: string): void => {
    const release = (): void => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
    };
    const onDown = (e: KeyboardEvent): void => {
      if (e.code !== code) return;
      // A fresh press means the keyup was lost (alt-tab, released elsewhere): stop swallowing, let it through.
      if (!e.repeat) {
        release();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onUp = (e: KeyboardEvent): void => {
      if (e.code === code) release();
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
  };
  const settle = (confirmed: boolean): void => {
    if (settled) return;
    settled = true;
    scrim.style.display = 'none';
    scrim.innerHTML = '';
    scrim.removeEventListener('keydown', onKey);
    window.removeEventListener('keyup', onWindowKeyUp, true);
    if (heldCode) swallowHeldKey(heldCode);
    returnFocus?.focus();
    if (confirmed) options.onConfirm();
    else options.onCancel?.();
  };
  const onKey = (e: KeyboardEvent): void => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      settle(false);
    } else if (e.key === 'Enter' || e.key === ' ') {
      // Presses the focused button once; a repeat is cancelled and presses nothing (pressFocused.ts).
      heldCode = e.code;
      pressFocusedButton(e, scrim);
    } else if (e.key === 'Tab') {
      // Tab cycles the dialog's own buttons; it never reaches the screen behind. From outside the
      // list (focus on the dialog itself) it goes to the first button, Shift+Tab to the last.
      const buttons = [...scrim.querySelectorAll<HTMLElement>('button:not([disabled])')];
      if (buttons.length === 0) return;
      e.preventDefault();
      const at = buttons.indexOf(document.activeElement as HTMLElement);
      let next: number;
      if (at < 0) next = e.shiftKey ? buttons.length - 1 : 0;
      else next = (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  };
  scrim.addEventListener('keydown', onKey);
  scrim.querySelector('#btn-confirm-cancel')?.addEventListener('click', () => settle(false));
  scrim.querySelector('#btn-confirm-ok')?.addEventListener('click', () => settle(true));
  scrim.style.display = 'flex';
  const cancelBtn = scrim.querySelector<HTMLElement>('#btn-confirm-cancel');
  if (options.initialFocus === 'cancel' && cancelBtn) cancelBtn.focus();
  else scrim.focus();
}
