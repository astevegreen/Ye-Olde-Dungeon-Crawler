import { describe, expect, it, vi } from 'vitest';
import { envelopeToJson, keepFloorText, saveToSafeJson } from '../saveJson';
import type { SaveData, SerializedMap } from '../types';

const floor = (name: string) => ({ width: 2, height: 1, name }) as unknown as SerializedMap;
const saveOf = (fields: Record<string, unknown>) => fields as unknown as SaveData;

describe('a save as text', () => {
  it('is what JSON.stringify writes: key order, escapes, and what it leaves out', () => {
    const save = saveOf({
      messages: ['say "storedMaps":{} aloud', 'ᚱune\n'],
      worldState: undefined,
      storedMaps: { 12: floor('twelve'), 3: floor('three') },
      'odd "key"': [undefined, Number.NaN, () => 1],
      onSave: () => 1,
      savedOn: new Date(0),
      companion: null,
    });
    const envelope = { schemaVersion: 1, note: undefined, data: save };
    expect(envelopeToJson(envelope)).toBe(JSON.stringify(envelope));
    expect(saveToSafeJson(save)).toBe(JSON.stringify(save));
    for (const storedMaps of [undefined, {}]) {
      expect(saveToSafeJson(saveOf({ storedMaps, turnCount: 1 }))).toBe(JSON.stringify({ storedMaps, turnCount: 1 }));
    }
  });

  it('writes a kept floor once, and any other floor every time', () => {
    const toJSON = vi.fn(() => 'kept');
    const kept = { toJSON } as unknown as SerializedMap;
    const other = floor('before');
    const save = saveOf({ storedMaps: { 1: kept, 2: other } });
    keepFloorText(kept);
    expect(saveToSafeJson(save)).toContain('before');
    keepFloorText(kept);
    Object.assign(other, { name: 'after' });
    expect(saveToSafeJson(save)).toContain('after');
    expect(toJSON).toHaveBeenCalledTimes(1);
  });

  it('is still written for a report when the state holds a cycle or a BigInt', () => {
    const cycle: Record<string, unknown> = { size: 10n };
    cycle.self = cycle;
    expect(JSON.parse(saveToSafeJson(saveOf({ turnCount: 4, worldState: cycle })))).toEqual({
      turnCount: 4,
      worldState: { size: '10', self: '[Circular]' },
    });
  });
});
