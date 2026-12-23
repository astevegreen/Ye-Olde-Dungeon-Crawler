import type { GameEngine } from '../engine';
import { AutoRestManager, type AutoRestStepResult } from '../engine';

export interface AutoRestRunnerOptions {
  stepDelayMs?: number;
  maxTurns?: number;
  onStep?: (result: AutoRestStepResult) => void;
  onComplete?: (result: AutoRestStepResult) => void;
}

/** The pause between a rest's turns; a long one gets quicker once its first turns showed the clock run. */
const STEP_MS = 30;
const LONG_REST_STEP_MS = 8;
const LONG_REST_AFTER = 10;

/**
 * UI runner that orchestrates an interruptible rest loop with visual frame yields.
 */
export class AutoRestRunner {
  private isRunning = false;
  private timerId: number | null = null;
  private readonly engine: GameEngine;

  constructor(engine: GameEngine) {
    this.engine = engine;
  }

  public get active(): boolean {
    return this.isRunning;
  }

  /**
   * Starts an asynchronous resting sequence. Returns an abort function.
   */
  public start(options?: AutoRestRunnerOptions): () => void {
    if (this.isRunning) {
      this.cancel('Cancelled previous rest.');
    }

    const refusal = AutoRestManager.startRefusal(this.engine);
    if (refusal) {
      this.engine.log(refusal);
      return () => {};
    }

    const player = this.engine.player;
    this.isRunning = true;
    const initialHp = player.hp;
    const initialMana = player.mana;
    let currentTurn = 0;
    const maxTurns = options?.maxTurns ?? 100;

    const step = () => {
      if (!this.isRunning) return;
      // A dialog opened with the mouse presses no key to interrupt the rest: the modal
      // stack pauses the engine instead, and the rest stops there.
      if (this.engine.isPaused) {
        this.cancel('Rest interrupted.');
        return;
      }

      const result = AutoRestManager.stepRestTurn(
        this.engine,
        initialHp,
        initialMana,
        currentTurn,
        maxTurns
      );

      currentTurn = result.turn;
      if (options?.onStep) {
        options.onStep(result);
      }

      if (result.finished) {
        this.isRunning = false;
        this.timerId = null;
        if (options?.onComplete) {
          options.onComplete(result);
        }
        return;
      }

      // Schedule next step after delay
      this.timerId = window.setTimeout(step, options?.stepDelayMs ?? (currentTurn >= LONG_REST_AFTER ? LONG_REST_STEP_MS : STEP_MS));
    };

    // Begin first step
    this.timerId = window.setTimeout(step, 0);

    return () => this.cancel('Rest interrupted by user.');
  }

  /**
   * Immediately halts the resting sequence.
   */
  public cancel(reason?: string): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (reason) {
      this.engine.log(reason);
    }
  }
}
