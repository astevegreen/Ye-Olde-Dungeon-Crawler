import { ChordBuffer } from '../ui/input/chordBuffer';
import { isAimConfirmKey } from './inputKeys';

/** What a press means to the keeper, as the player's bindings read it. */
export interface KeptPress {
  /** It opens the aim, Look, the map or a menu: the keys pressed after it are meant for that. */
  readonly opens: boolean;
  /** It opens a spell's aim, which the Enter, Space or F right after it fires. */
  readonly aims: boolean;
  /** It acts only while held down (the companion wheel): let go, it means nothing. */
  readonly hold: boolean;
  /** The game as the player saw it at the press: it plays only into the same one. */
  readonly scene: string;
}

/**
 * The one key pressed while tactical effects hold gameplay input (ARCHITECTURE.md §4), kept to
 * be played when they end instead of vanishing without a sign. One press, never a queue: the
 * last one counts, except that
 * - a key that opens something stays through the keys meant for what it opens (a menu's key,
 *   then an arrow in it, must not become a step);
 * - a spell's key keeps the Enter, Space or F right after it, for its aim alone: the pair is
 *   one cast. After any other key for the aim (a moved reticle) the confirm is not kept, or
 *   the spell would fire at another foe than the one meant;
 * - two arrows down together are one diagonal step, as in play;
 * - an auto-repeat is never kept, so a held key does not run the hero on.
 */
export class KeptKey {
  private presses: KeyboardEvent[] = [];
  private meaning: KeptPress | null = null;
  /** The press that fires the kept spell's aim. */
  private confirm: KeyboardEvent | null = null;
  /** A key meant for what the kept one opens was pressed, and not kept. */
  private passedOver = false;
  /** A mouse drag's step kept in place of a key: the same one press, under the same rules. */
  private step: readonly [number, number] | null = null;
  /** A click on the map kept in place of a key: what it does when it plays. */
  private click: (() => void) | null = null;
  private readonly released = new Set<string>();

  /** Keeps a fresh press in place of the last one. */
  public keep(e: KeyboardEvent, meaning: KeptPress, chords: boolean): void {
    if (this.meaning?.opens && !meaning.opens) {
      this.passedOver = true;
      return;
    }
    const first = this.presses[0];
    const together = chords && this.presses.length === 1 && !this.released.has(first.code) && perpendicular(first.code, e.code);
    this.drop();
    this.presses = together ? [first, e] : [e];
    this.meaning = meaning;
  }

  /** Keeps the confirm pressed right after a spell's key along with it; false when the key is no such press. */
  public keepConfirm(e: KeyboardEvent): boolean {
    if (e.repeat || !this.meaning?.aims || this.confirm || this.passedOver || !isAimConfirmKey(e.code)) return false;
    this.confirm = e;
    return true;
  }

  /** Keeps a mouse drag's step in place of the last press, as a movement key's. */
  public keepStep(dx: number, dy: number, scene: string): void {
    if (this.meaning?.opens) return;
    this.drop();
    this.step = [dx, dy];
    this.meaning = { opens: false, aims: false, hold: false, scene };
  }

  /** Keeps a click on the map in place of the last press; after a key that opens something it was meant for that. */
  public keepClick(click: () => void, scene: string): void {
    if (this.meaning?.opens) {
      this.passedOver = true;
      return;
    }
    this.drop();
    this.click = click;
    this.meaning = { opens: false, aims: false, hold: false, scene };
  }

  /** The kept key went up before it was played. */
  public release(code: string): void {
    if (!this.presses.some((p) => p.code === code)) return;
    if (this.meaning?.hold) this.drop();
    else this.released.add(code);
  }

  public get isEmpty(): boolean {
    return this.presses.length === 0 && !this.step && !this.click;
  }

  public drop(): void {
    this.presses = [];
    this.step = null;
    this.click = null;
    this.meaning = null;
    this.confirm = null;
    this.passedOver = false;
    this.released.clear();
  }

  /** Hands over the kept press (or drag step, or click), the confirm for its aim and the keys already let go, or nothing when the game is no longer the one it was pressed in. */
  public take(scene: string): { presses: KeyboardEvent[]; confirm: KeyboardEvent | null; released: string[]; step: readonly [number, number] | null; click: (() => void) | null } | null {
    const taken = this.meaning?.scene === scene ? { presses: this.presses, confirm: this.confirm, released: [...this.released], step: this.step, click: this.click } : null;
    this.drop();
    return taken;
  }
}

const isVertical = (code: string) => code === 'ArrowUp' || code === 'ArrowDown';

/** Two arrows that make a diagonal together. */
function perpendicular(a: string, b: string): boolean {
  return ChordBuffer.isArrowKey(a) && ChordBuffer.isArrowKey(b) && isVertical(a) !== isVertical(b);
}
