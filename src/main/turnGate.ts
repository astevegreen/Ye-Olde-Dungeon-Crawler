import { isTacticalEffect, type ActionResult, type VisualEffectDescriptor } from '../engine';

/** What the gate reads of the engine and the input handler. */
interface GateEngine {
  readonly isPaused: boolean;
}
interface GateInput {
  readonly enabled: boolean;
  readonly isInputLocked: boolean;
  readonly modalStack: { readonly size: number };
}

/**
 * Whether a HUD button or the mouse may act now: the keys' own gate. A run loaded, input
 * enabled, no effect playback holding input (§4), no dialog up, and the world not paused
 * (the F1 card and the aiming reticle leave the HUD clickable while the world is paused).
 */
export function canPlayerAct(
  engine: GateEngine | null | undefined,
  input: GateInput | null | undefined,
  lookOrMapOpen = false
): boolean {
  return !!engine && !!input && !lookOrMapOpen && input.enabled && !input.isInputLocked && input.modalStack.size === 0 && !engine.isPaused;
}

/** The hero's movements that run on their own, a turn at a time. */
export interface HeroMotion {
  autoRestRunner?: { readonly active: boolean; cancel(reason?: string): void };
  navigationController?: { cancel(reason?: string): void };
  autoExplorer?: { stop(): void };
}

/**
 * Takes the turn for a HUD button, as a key press does: a rest under way ends and the press does
 * no more (false); a walk or auto-explore ends and the button acts (true). Without it the walk
 * went on beside the rest or the wait it was given.
 */
export function claimTurn(motion: HeroMotion | null | undefined): boolean {
  if (motion?.autoRestRunner?.active) {
    motion.autoRestRunner.cancel('Rest interrupted.');
    return false;
  }
  motion?.navigationController?.cancel('Travel halted.');
  motion?.autoExplorer?.stop();
  return true;
}

/**
 * One gate for every palette command that spends a turn (`spendsTurn` in the catalog, so
 * tsc makes each new command choose). Look mode and the map viewer sit outside the stack
 * and count as "not your turn": a pick while either is open does nothing, never a free
 * turn (decision: no close-then-act, so the palette never changes a mode behind the
 * player's back). Commands that spend no turn run as they are.
 */
export function gateTurnCommand<E>(spendsTurn: boolean, execute: (eng: E) => void, canAct: () => boolean): (eng: E) => void {
  if (!spendsTurn) return execute;
  return (eng) => {
    if (canAct()) execute(eng);
  };
}

/** What a new run must not inherit: Look mode and the map viewer sit outside the stack. */
export function closeRunOverlays(overlays: ReadonlyArray<{ close(): void } | null | undefined>): void {
  for (const o of overlays) o?.close();
}

/**
 * Look mode, from the HUD button or the palette: aiming and the map viewer close first, so
 * Look is the one thing open and owns the keys (the map would otherwise keep them).
 */
export function openLookMode<E>(
  overlays: { targetingOverlay: { close(): void }; mapOverlay: { close(): void }; inspectOverlay: { open(engine: E): void } },
  engine: E,
  motion: { autoRestRunner?: { cancel(): void }; navigationController?: { cancel(): void } } = {}
): void {
  // A rest or click-travel under way would keep spending turns behind the open Look.
  motion.autoRestRunner?.cancel();
  motion.navigationController?.cancel();
  overlays.targetingOverlay.close();
  overlays.mapOverlay.close();
  overlays.inspectOverlay.open(engine);
}

/** What the HUD Look button reaches for; each is read when the button is clicked. */
export interface HudLookDeps<E> {
  engine: () => E | null;
  renderer: () => {
    targetingOverlay: { close(): void };
    mapOverlay: { close(): void };
    inspectOverlay: { open(engine: E): void };
    navigationController?: { cancel(): void };
    render(): void;
  } | null;
  autoRestRunner: () => { cancel(): void } | undefined;
}

/** The HUD Look button's click: Look pauses the world, so a rest or click-travel under way ends first. */
export function createHudLookHandler<E>(deps: HudLookDeps<E>): () => void {
  return () => {
    const engine = deps.engine();
    const renderer = deps.renderer();
    if (!engine || !renderer) return;
    openLookMode(renderer, engine, { autoRestRunner: deps.autoRestRunner(), navigationController: renderer.navigationController });
    renderer.render();
  };
}

const STOCK_PIPELINE_ERROR = 'An unexpected error occurred; the action could not be completed.';

/**
 * Shows an action's isolated pipeline failure (§4), once: the HUD refreshes many times a
 * turn, and the engine's result is read-only here (§7.2), so the reporter remembers which
 * failed result it already showed.
 */
export function createPipelineErrorReporter(show: (message: string) => void): (result: ActionResult | null | undefined) => void {
  let lastReported: ActionResult | null = null;
  return (result) => {
    if (!result?.pipelineError || result === lastReported) return;
    lastReported = result;
    show(result.message ?? STOCK_PIPELINE_ERROR);
  };
}

/**
 * Plays one batch of visual effects. Only tactical effects gate input (§4): a batch with one
 * takes its own hold for as long as it plays, and lets go even if playback throws; ambient
 * effects play on while the player acts. A later batch's hold keeps input locked until it
 * ends too.
 */
export async function playEffectBatch(
  pending: VisualEffectDescriptor[],
  play: (effects: VisualEffectDescriptor[]) => Promise<void>,
  holdInput: (() => () => void) | undefined
): Promise<void> {
  if (pending.length === 0) return;
  const release = pending.some(isTacticalEffect) ? holdInput?.() : undefined;
  try {
    await play(pending);
  } finally {
    release?.();
  }
}
