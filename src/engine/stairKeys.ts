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
