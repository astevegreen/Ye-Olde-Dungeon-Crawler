import type { UIModal } from './modalStack';
import { createDialogScrim, dialogButton, dialogHtml } from './dialog';
import { escapeHtml, keyChip } from './html';
import { focusedButtonTakesKey, isDialogKey } from './pressFocused';

/** "A", "A and B", "A, B and C". */
function listNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** The diagonal moves, and the way each one steps. */
const DIAGONALS: ReadonlyArray<readonly [string, string]> = [
  ['move_nw', 'north-west'],
  ['move_ne', 'north-east'],
  ['move_sw', 'south-west'],
  ['move_se', 'south-east'],
];

export interface ControlsPrimerOptions {
  /** The label of the first key bound to an action, or undefined when none is. */
  keyFor: (action: string) => string | undefined;
  /** The labels of every key bound to an action, as the player bound them; the diagonals' letter keys come from here. */
  keysFor?: (action: string) => readonly string[];
  /** The display names of the spells the new hero knows, read as the primer opens. */
  spellNames: () => readonly string[];
  /** The pack's word for the spell resource (`resolveBranding(manifest).manaName`). */
  manaName: () => string;
  /** Opens Settings, on the keys (the player chose to look before setting out). */
  onOpenControls: () => void;
  /** The player ticked "Don't show this again". */
  onHideForGood: () => void;
  /** Closed, by either button or Escape; the caller pops it off the modal stack. */
  onClose: () => void;
}

/**
 * The one dialog before a new hero's first step (owner's ask, 2026-10-02): how to move,
 * diagonals above all, since a player who never learns them fights at a disadvantage, and
 * where to change any key. Kept to moving, the context key and the spells (owner, 19 Dec 2026:
 * AI playtesters read the longer card as homework), and auto-explore in a line, since testers ground
 * through floor 1 by hand without it (rounds 7-8); the rest is one K press away. The spells
 * fact names the hero's spells, the pack's spell resource and the Spellbook key (U3). Shown
 * while the player's "Controls reminder" setting is on; the dialog's own tick turns it off.
 */
export class ControlsPrimer implements UIModal {
  public readonly id = 'controls-primer';
  public isOpen = false;
  private readonly scrim: HTMLElement | null;

  constructor(private readonly options: ControlsPrimerOptions) {
    this.scrim = createDialogScrim(this.id);
  }

  public open(): void {
    if (!this.scrim) return;
    this.isOpen = true;
    this.render();
    this.scrim.style.display = 'flex';
  }

  /** The dialog, for the modal stack's focus handling (§6): Tab moves within it. */
  public focusRoot(): HTMLElement | null {
    return this.scrim;
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    const hide = this.scrim?.querySelector<HTMLInputElement>('#controls-primer-hide');
    if (hide?.checked) this.options.onHideForGood();
    if (this.scrim) this.scrim.style.display = 'none';
    this.options.onClose();
  }

  public handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false;
    // A focused button takes Enter and Space: the modal stack presses it.
    if (focusedButtonTakesKey(e, this.scrim)) return false;
    if (e.repeat) {
      if (isDialogKey(e)) e.preventDefault();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.code === 'KeyK') {
      e.preventDefault();
      this.openControls();
    }
    return true;
  }

  private openControls(): void {
    this.close();
    this.options.onOpenControls();
  }

  private render(): void {
    if (!this.scrim) return;
    const key = (action: string, fallback: string) => keyChip(this.options.keyFor(action) ?? fallback);
    const fact = (title: string, text: string) => `<div class="ui-fact"><b>${title}</b> ${text}</div>`;
    const mana = escapeHtml(this.options.manaName());
    const spells = this.options.spellNames().map((name) => escapeHtml(name));
    const known = spells.length ? `You know ${listNames(spells)}; each cast spends ${mana}. ` : `Spells spend ${mana}. `;
    // The letter keys bound to a diagonal (Y and N by default; U and B open other things), named as bound.
    const letters = DIAGONALS.flatMap(([action, bearing]) => {
      const letter = this.options.keysFor?.(action).find((label) => /^[A-Z]$/.test(label));
      return letter ? [`${keyChip(letter)} ${bearing}`] : [];
    });
    const verb = letters.length === 1 ? 'does' : 'do';
    const byLetter = letters.length ? `, and so ${verb} ${listNames(letters)}` : '';
    const explore = this.options.keyFor('explore');
    const exploring = explore ? ` ${keyChip(explore)} explores on its own until something turns up.` : '';
    this.scrim.innerHTML = dialogHtml({
      title: 'Before you set out',
      kicker: 'Controls',
      closeId: 'controls-primer-x',
      body: `
        <div class="ui-dialog-lede">A word on moving, since it matters from your first step.</div>
        ${fact('Move.', `The arrow keys, or the number pad. Walk into an enemy to strike it.${exploring}`)}
        ${fact('Diagonals.', `The number pad's corner keys (7, 9, 1, 3) step diagonally${byLetter}. With no number pad, press two arrow keys together: Up and Right steps north-east. Cutting corners keeps you out of a monster's reach.`)}
        ${fact('Act.', `${key('context_action', 'F')} does what the moment needs: strike, take the stairs, pick up, talk. The button under the map names it.`)}
        ${fact('Spells.', `${known}The number keys cast the spells on your belt; ${key('cast_spell', 'Z')} opens the Spellbook.`)}
        <div class="ui-note">In play, ${keyChip('Ctrl+K')} lists every command and its key; Esc opens the menu, where Settings changes any key.</div>
        <label class="ui-note"><input type="checkbox" id="controls-primer-hide"> Don't show this before new heroes</label>`,
      hints: [
        { keys: ['K'], label: 'see every key' },
        { keys: ['Enter'], label: 'begin' },
      ],
      actions:
        dialogButton('controls-primer-keys', 'See every key', { key: 'K' }) +
        dialogButton('controls-primer-begin', 'Begin', { primary: true, key: 'Enter' }),
    });
    this.scrim.querySelector('#controls-primer-x')?.addEventListener('click', () => this.close());
    this.scrim.querySelector('#controls-primer-begin')?.addEventListener('click', () => this.close());
    this.scrim.querySelector('#controls-primer-keys')?.addEventListener('click', () => this.openControls());
  }
}
