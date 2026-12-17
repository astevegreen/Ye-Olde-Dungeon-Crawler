import type { Action } from '../actions/action';
import type { GameEngine } from '../engine';
import type { Item } from '../items/item';
import { getItemById, itemIndex } from '../items/itemIndex';
import type { ActionResult } from '../types';
import type { GameCommandResult } from './commandBus';

/** A command's payload, as the caller sent it: each handler reads the fields it knows. */
export type CommandPayload = Readonly<Record<string, unknown>>;

/** What a command handler works with: the engine, and the bus's way of taking a turn. */
export interface CommandContext {
  readonly engine: GameEngine;
  /** A player action through the pipeline, and so into the replay trail (`EngineCommandBus.act`). */
  act(action: Action): ActionResult;
}

export type CommandHandler = (ctx: CommandContext, payload: CommandPayload) => GameCommandResult;

/** Command handlers by command type. */
export type CommandTable = Readonly<Record<string, CommandHandler>>;

export const refused = (message: string): GameCommandResult => ({ success: false, message });

/** What a turn spent by a command answers. */
export const turnResult = ({ success, message }: Pick<ActionResult, 'success' | 'message'>): GameCommandResult => ({ success, message });

/** What a cast (a spell, a scroll, a wand) answers: its effects, and whether only its aim was at fault. */
export const castResult = ({ success, message, effects, aimAgain }: ActionResult): GameCommandResult => ({ success, message, effects, aimAgain });

/** Logs what a service outside the turn order answered, and answers the same. */
export function logged({ engine }: CommandContext, { success, message }: { success: boolean; message: string }): GameCommandResult {
  engine.log(message);
  return { success, message };
}

/**
 * Resolves an item id through the flat index (ARCHITECTURE.md §5) rather than walking
 * packs and floor tiles. Reachability is unchanged: a command may only act on an item the
 * player carries, wears, or is standing on.
 */
export function resolveItem(engine: GameEngine, itemId?: string): Item | undefined {
  if (!itemId) return undefined;
  const item = getItemById(itemId);
  if (!item) return undefined;

  const player = engine.player;
  const location = itemIndex.locationOf(itemId);
  if (!location) return undefined;
  if (location.kind === 'ground') {
    return engine.map.getItemsAt(player.x, player.y).includes(item) ? item : undefined;
  }
  if (player.inventory.findItemById(itemId)) return item;
  // The active companion's pack is reachable too — that is what taking an item back
  // from it means (ARCHITECTURE.md §3).
  return engine.companion?.inventory.findItemById(itemId) ? item : undefined;
}

/** The item a command names: the one it carries, or the one its `itemId` resolves to. */
export function itemOf({ engine }: CommandContext, payload: CommandPayload): Item | undefined {
  return (payload.item as Item | undefined) ?? resolveItem(engine, payload.itemId as string);
}
