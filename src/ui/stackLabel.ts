/**
 * How a stack count reads in the interface: "Torch ×5". The engine's `displayName` tags a
 * stack "(5x)"; the UI's other stack counts (cell badge, shop row, potion row, message-log
 * repeats) all use "×N", so every inventory name goes through here.
 */
const ENGINE_STACK_TAG = /\s\((\d+)x\)$/;

/** `name` with the engine's trailing "(Nx)" rewritten as " ×N"; any other name unchanged. */
export function stackLabel(name: string): string {
  return name.replace(ENGINE_STACK_TAG, ' ×$1');
}
