import { safeJsonStringify } from './safeJson';
import type { SaveData, SerializedMap } from './types';

/**
 * A save as JSON text, the same to the character as `JSON.stringify`, with the floors the hero
 * isn't on turned into text once instead of at every save: at depth they are nine tenths of it.
 */

/** The floors whose text is kept, each with that text once a save has written it. */
const floorText = new WeakMap<SerializedMap, string | undefined>();

/** Lets saves reuse the text of `map`. Only for a map that nothing changes from here on. */
export function keepFloorText(map: SerializedMap): void {
  if (!floorText.has(map)) floorText.set(map, undefined);
}

function floorToJson(map: SerializedMap): string {
  const kept = floorText.get(map);
  if (kept !== undefined) return kept;
  const text = JSON.stringify(map);
  if (floorText.has(map)) floorText.set(map, text);
  return text;
}

/** An object as `JSON.stringify` writes it, each property by `write`; one it can't write is left out. */
function objectToJson<V>(entries: Array<[string, V]>, write: (property: V, key: string) => string | undefined): string {
  const parts: string[] = [];
  for (const [key, property] of entries) {
    const text = write(property, key);
    if (text !== undefined) parts.push(`${JSON.stringify(key)}:${text}`);
  }
  return `{${parts.join(',')}}`;
}

const saveToJson = (save: SaveData): string =>
  objectToJson(Object.entries(save), (property, key) =>
    key === 'storedMaps' && property ? objectToJson(Object.entries<SerializedMap>(property), floorToJson) : JSON.stringify(property)
  );

/** A save in its envelope, as storage keeps it. */
export function envelopeToJson(envelope: { data: SaveData }): string {
  return objectToJson(Object.entries(envelope), (property, key) => (key === 'data' ? saveToJson(property) : JSON.stringify(property)));
}

/** A save for a bug report's checkpoint, which is written even when the state is broken (a cycle, a BigInt). */
export function saveToSafeJson(save: SaveData): string {
  try {
    return saveToJson(save);
  } catch {
    return safeJsonStringify(save);
  }
}
