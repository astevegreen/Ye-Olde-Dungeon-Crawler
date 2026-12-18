import type { GameContentManifest } from '../engine';
import { codesLabel } from '../ui/keyLabel';
import { catalogForPack, type CommandId, type CommandMetadata } from './commandCatalog';
import { gateTurnCommand } from './turnGate';

/** One palette entry as the command palette registers it. */
export interface PaletteCommand<E> extends CommandMetadata {
  id: CommandId;
  /** The chip: the keys its action is bound to now, then its hard-wired key. */
  shortcut: () => string;
  execute: (engine: E) => void;
}

/**
 * The catalog for a pack as palette entries: each chip reads its action's keys as bound now (so
 * it follows a rebind), and a command that spends the hero's turn runs only when the turn gate
 * allows it.
 */
export function paletteCommands<E>(
  manifest: Pick<GameContentManifest, 'branding'> | undefined,
  executors: Record<CommandId, (engine: E) => void>,
  codesFor: (actionId: string) => readonly string[],
  canAct: () => boolean
): PaletteCommand<E>[] {
  return catalogForPack(manifest).map((meta) => ({
    ...meta,
    shortcut: () => [meta.binding ? codesLabel(codesFor(meta.binding)) : '', meta.fixedKeys ?? ''].filter(Boolean).join(' / '),
    execute: gateTurnCommand(meta.spendsTurn, executors[meta.id], canAct),
  }));
}
