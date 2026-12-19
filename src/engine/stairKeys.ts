/**
 * Which keys the stair hints name. The key bindings live in presentation, so it hands the
 * engine a reader; with none (headless runs) Enter climbs, as by default.
 */
const readers = new WeakMap<object, () => boolean>();

/** Tells the hints whether Enter still climbs stairs for this engine's player. */
export function setEnterClimbsStairs(engine: object, read: () => boolean): void {
  readers.set(engine, read);
}

/** Whether the stair hints may name Enter. */
export function enterClimbsStairs(engine: object): boolean {
  return readers.get(engine)?.() ?? true;
}

/** The tile fields that make stairs (`TileDefinition`'s). */
interface StairsTile {
  type?: string;
  interactionHandlerId?: string;
  isStairsDown?: boolean;
  isStairsUp?: boolean;
}

/** What the hero is told on stairs: the line and the keys that climb them; undefined off stairs. */
export function stairsLine(engine: object, tile: StairsTile | null | undefined): string | undefined {
  const handlerId = tile?.interactionHandlerId ?? tile?.type;
  const keys = `Press '>'${enterClimbsStairs(engine) ? ' or [Enter]' : ''}`;
  if (handlerId === 'stairs_down' || tile?.isStairsDown) return `You stand upon stairs leading down. ${keys} to descend.`;
  if (handlerId === 'stairs_up' || tile?.isStairsUp) return `You stand upon stairs leading up. ${keys} to ascend.`;
  return undefined;
}
