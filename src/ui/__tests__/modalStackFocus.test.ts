import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { ModalStackManager, type UIModal } from '../modalStack';

/**
 * The stack keeps keyboard focus inside the top dialog (ARCHITECTURE.md §6): the soak's
 * chaos runs found focus left on a HUD button behind the potion picker, the character
 * menu, the shop, the choice and the diagnostics dialogs, and Tab walking out of them.
 * These run on a happy-dom page (tests/setup/happyDom.ts).
 */
/** An element of the page: `button` makes a <button>, a tag name gives that element. Its `id` is its name. */
function el(doc: Document, id: string, kind: boolean | string = false): HTMLElement {
  const e = doc.createElement(kind === true ? 'button' : kind === false ? 'div' : kind);
  e.id = id;
  return e;
}

const show = (e: HTMLElement, shown: boolean): void => {
  e.style.display = shown ? '' : 'none';
};

function dialog(id: string, root: HTMLElement | null): UIModal & { showing: boolean } {
  return {
    id,
    showing: true,
    get isOpen() {
      return this.showing;
    },
    set isOpen(v: boolean) {
      this.showing = v;
    },
    handleKeyDown: () => false,
    close() {
      this.showing = false;
      if (root) show(root, false);
    },
    focusRoot: () => root as HTMLElement,
  };
}

function tab(shift = false): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: shift, cancelable: true });
}

describe('Modal stack focus', () => {
  let doc: Document;
  let hudButton: HTMLElement;
  let stack: ModalStackManager;

  beforeEach(() => {
    doc = installDom();
    hudButton = el(doc, 'hud-button', true);
    doc.body.appendChild(hudButton);
    hudButton.focus();
    stack = new ModalStackManager();
  });

  afterEach(() => {
    removeDom();
  });

  function makeRoot(name: string, ...rows: string[]): { root: HTMLElement; rows: HTMLElement[] } {
    const root = el(doc, name);
    const rowEls = rows.map((r) => el(doc, r, true));
    root.append(...rowEls);
    doc.body.appendChild(root);
    return { root, rows: rowEls };
  }

  it('moves focus off the HUD button into the dialog when it opens', () => {
    const { root } = makeRoot('picker', 'row-1');
    stack.push(dialog('potion-picker', root));
    expect(doc.activeElement).toBe(root);
    expect(root.tabIndex).toBe(-1);
  });

  it('leaves focus alone when it is already inside the dialog', () => {
    const { root, rows } = makeRoot('menu', 'row-1', 'row-2');
    rows[1].focus();
    stack.push(dialog('character-menu', root));
    expect(doc.activeElement).toBe(rows[1]);
  });

  it('gives focus back to what had it when the last dialog closes', () => {
    const { root } = makeRoot('picker', 'row-1');
    stack.push(dialog('potion-picker', root));
    stack.pop();
    expect(doc.activeElement).toBe(hudButton);
  });

  it('drops focus from the closed dialog when nothing had it before (WebKit clicks)', () => {
    (doc.activeElement as HTMLElement).blur(); // WebKit doesn't focus a clicked button
    const { root, rows } = makeRoot('menu', 'row-1');
    stack.push(dialog('character-menu', root));
    rows[0].focus();
    stack.pop();
    expect(doc.activeElement).toBe(doc.body);
  });

  it("doesn't take focus back from something that took it since", () => {
    const { root } = makeRoot('picker', 'row-1');
    const field = el(doc, 'search-field', true);
    doc.body.appendChild(field);
    stack.push(dialog('potion-picker', root));
    field.focus();
    stack.pop();
    expect(doc.activeElement).toBe(field);
  });

  it('hands focus to the dialog underneath when the top one closes', () => {
    const menu = makeRoot('menu', 'row-1');
    const choice = makeRoot('choice', 'option-1');
    stack.push(dialog('character-menu', menu.root));
    stack.push(dialog('choice', choice.root));
    expect(doc.activeElement).toBe(choice.root);
    stack.remove('choice');
    expect(doc.activeElement).toBe(menu.root);
    stack.remove('character-menu');
    expect(doc.activeElement).toBe(hudButton);
  });

  it('focuses a dialog drawn just after it was pushed (push, then open)', async () => {
    const { root } = makeRoot('diagnostics', 'tab-1');
    show(root, false);
    stack.push(dialog('diagnostic-modal', root));
    expect(doc.activeElement).toBe(hudButton);
    show(root, true); // what the caller's open() does right after the push
    await Promise.resolve();
    expect(doc.activeElement).toBe(root);
  });

  it('focuses a dialog whose element is only built after the push (first shop visit)', async () => {
    // The soak's player seed 1 walked into the bank: the shop builds its scrim the first
    // time it opens, after it pushes itself, and focus stayed on the HUD's "Esc Menu".
    let built: HTMLElement | null = null;
    stack.push({ ...dialog('shop', null), focusRoot: () => built as HTMLElement });
    built = makeRoot('shop-dialog', 'leave').root; // what open() does right after the push
    await Promise.resolve();
    expect(doc.activeElement).toBe(built);
  });

  it('keeps Tab and Shift+Tab inside the dialog, wrapping at either end', () => {
    const { root, rows } = makeRoot('shop', 'buy', 'sell', 'leave');
    stack.push(dialog('shop', root));
    const forward = [tab(), tab(), tab(), tab()].map((e) => {
      stack.handleKeyDown(e);
      expect(e.defaultPrevented).toBe(true);
      return doc.activeElement?.id;
    });
    expect(forward).toEqual(['buy', 'sell', 'leave', 'buy']);
    stack.handleKeyDown(tab(true));
    expect(doc.activeElement).toBe(rows[2]);
  });

  it('Tab skips disabled controls and tabindex -1, and stops on any other tabindex', () => {
    const root = el(doc, 'shop');
    const buy = el(doc, 'buy', true);
    const off = el(doc, 'off', true);
    off.setAttribute('disabled', '');
    const muted = el(doc, 'muted');
    muted.setAttribute('tabindex', '-1');
    const field = el(doc, 'field', 'input');
    field.setAttribute('disabled', '');
    const note = el(doc, 'note');
    note.setAttribute('tabindex', '0');
    const plain = el(doc, 'plain');
    const leave = el(doc, 'leave', true);
    root.append(buy, off, muted, field, note, plain, leave);
    doc.body.appendChild(root);
    stack.push(dialog('shop', root));

    const visited = [tab(), tab(), tab(), tab()].map((e) => {
      stack.handleKeyDown(e);
      return doc.activeElement?.id;
    });

    expect(visited).toEqual(['buy', 'note', 'leave', 'buy']);
  });

  it("skips controls that aren't shown", () => {
    const { root, rows } = makeRoot('shop', 'buy', 'hidden', 'leave');
    show(rows[1], false);
    stack.push(dialog('shop', root));
    stack.handleKeyDown(tab());
    stack.handleKeyDown(tab());
    expect(doc.activeElement).toBe(rows[2]);
  });

  it('lets a dialog that moves its own focus with Tab keep doing so', () => {
    const { root, rows } = makeRoot('menu', 'panel-1', 'panel-2');
    const menu = dialog('character-menu', root);
    menu.handleKeyDown = (e) => {
      e.preventDefault();
      rows[1].focus();
      return true;
    };
    stack.push(menu);
    stack.handleKeyDown(tab());
    expect(doc.activeElement).toBe(rows[1]);
  });

  it('still stops Tab for a dialog without a root, leaving focus where it is', () => {
    stack.push({ id: 'targeting', isOpen: true, handleKeyDown: () => false, close: () => undefined });
    expect(doc.activeElement).toBe(hudButton);
    const e = tab();
    stack.handleKeyDown(e);
    expect(e.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(hudButton);
  });
});
