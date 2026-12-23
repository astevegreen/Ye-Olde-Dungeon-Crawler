import type { GameEngine } from '../../engine';
import type { ContextAction } from './consoleModel';

/**
 * The context key re-reads the situation on every press, so a second F after the blow that
 * killed the last foe started a rest (AI playtest round 1), or took the stairs the hero stood on
 * (round 12). That one press is held, with a word: the next one acts. The console's button is the same press and is held the same way.
 * Anything that takes a turn in between, or another engine (a load, a new run), ends the hold.
 */
const HELD: Partial<Record<ContextAction['kind'], string>> = {
  rest: 'The fight is over. Press again to rest.',
  descend: 'The fight is over. Press again to go down the stairs.',
  ascend: 'The fight is over. Press again to go up the stairs.',
};

export class ContextKeyGuard {
  /** Where and when the context key last killed, while nothing has happened since. */
  private kill: { engine: GameEngine; turn: number } | null = null;

  /** Why this press is held, if it is: the first rest or stairs offered straight after a kill. Clears the hold. */
  public hold(engine: GameEngine, action: ContextAction): string | undefined {
    const justKilled = this.kill?.engine === engine && this.kill.turn === engine.turnCount;
    this.kill = null;
    return justKilled ? HELD[action.kind] : undefined;
  }

  /**
   * The context key's attack at the foe `dx`, `dy` from the hero: `strike` performs it. The foe
   * is found before the blow, so a kill is noted however it fell (a counter-blow included).
   */
  public attack(engine: GameEngine, dx: number, dy: number, strike: () => void): void {
    const hero = engine.player;
    const foe = engine.map.getEntityAt(hero.x + dx, hero.y + dy);
    const standing = !!foe?.isAlive();
    strike();
    this.kill = standing && !foe?.isAlive() ? { engine, turn: engine.turnCount } : null;
  }
}
