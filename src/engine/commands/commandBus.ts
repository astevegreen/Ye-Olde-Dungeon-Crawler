import type { GameEngine } from '../engine';
import type { ActionResult, VisualEffectDescriptor } from '../types';
import type { Action } from '../actions/action';
import { flightRecorder } from '../debug/flightRecorder';
import { COMPANION_COMMANDS } from './companionCommands';
import type { CommandContext, CommandHandler } from './commandContext';
import { ITEM_COMMANDS } from './itemCommands';
import { TOWN_COMMANDS } from './townCommands';

/** Every command the bus answers; a map, so a type named like an object's own member is still unknown. */
const COMMANDS: ReadonlyMap<string, CommandHandler> = new Map(Object.entries({ ...ITEM_COMMANDS, ...COMPANION_COMMANDS, ...TOWN_COMMANDS }));

/** Commands that change nothing a replay depends on: no checkpoint after them. */
const READ_ONLY_COMMANDS = new Set(['open_container', 'sage_advisory']);

/**
 * GameCommand — encapsulates a player/UI intent into a decoupled command message.
 */
export interface GameCommand {
  readonly type: string;
  readonly payload?: Record<string, unknown>;
}

/**
 * Result returned by the command bus after processing a command.
 */
export interface GameCommandResult {
  readonly success: boolean;
  readonly message?: string;
  readonly data?: unknown;
  readonly effects?: VisualEffectDescriptor[];
  /** The cast was refused for free, for where it was aimed alone (`ActionResult.aimAgain`). */
  readonly aimAgain?: boolean;
}

/**
 * Interface for the command bus dispatch layer.
 */
export interface GameCommandBus {
  dispatch(command: GameCommand): GameCommandResult;
  /** A player action an open menu or card takes outside a command (a Spellbook edit, a
   *  learned offer): its turn is answered by the monsters, as a command's is (`act`). */
  performAction(action: Action): ActionResult;
}

/**
 * EngineCommandBus — executes GameCommands by translating them into engine actions
 * and subsystem service calls. Decouples UI and rendering from concrete action classes.
 */
export class EngineCommandBus implements GameCommandBus {
  private readonly engine: GameEngine;
  private readonly context: CommandContext;

  constructor(engine: GameEngine) {
    this.engine = engine;
    this.context = { engine, act: (action) => this.act(action) };
  }

  /** Whether the command now running went through `handlePlayerAction` (`act`). */
  private acted = false;

  /**
   * Runs a command. One that changed state without going through `handlePlayerAction`
   * (a sort, a split, a junk mark, a pact, a trade, a town service, a companion skill) is
   * not in the replay trail, so it asks for a checkpoint: the replay then starts from the
   * state it left (ARCHITECTURE.md §2).
   */
  public dispatch(command: GameCommand): GameCommandResult {
    const outer = this.acted;
    this.acted = false;
    try {
      const result = this.run(command);
      if (result.success && !this.acted && !READ_ONLY_COMMANDS.has(command.type)) {
        flightRecorder.requestCheckpoint(`command: ${command.type}`);
      }
      return result;
    } finally {
      this.acted = outer;
    }
  }

  /**
   * A command's player action, through the pipeline and so into the trail. A modal pause
   * stops the world idling, not the turn an action costs: one taken from inside an open menu
   * (a potion drunk, armour swapped) lets the monsters answer it, as it would with the menu
   * closed and as the replay, never paused, does.
   */
  public performAction(action: Action): ActionResult {
    return this.act(action);
  }

  private act(action: Action): ActionResult {
    this.acted = true;
    const paused = this.engine.isPaused;
    if (paused) this.engine.setPaused(false);
    try {
      return this.engine.handlePlayerAction(action);
    } finally {
      if (paused) this.engine.setPaused(true);
    }
  }

  private run({ type, payload }: GameCommand): GameCommandResult {
    const handler = COMMANDS.get(type);
    return handler ? handler(this.context, payload ?? {}) : { success: false, message: `Unknown command type: '${type}'` };
  }
}
