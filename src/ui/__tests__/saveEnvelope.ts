import { CURRENT_SCHEMA_VERSION, type SaveData, type VersionedSaveEnvelope } from '../../engine';

/** A small, valid save of a hero named Sven, for the tests of the save-code and import windows. */
export function saveEnvelope(manifestId = 'cotw', floor = 1): VersionedSaveEnvelope<SaveData> {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    contentManifestId: manifestId,
    timestamp: 1700000000000,
    data: {
      savedAt: 1700000000000,
      turnCount: 1,
      currentFloor: floor,
      messages: [],
      profile: { id: 'h1', name: 'Sven', level: 1, floor, lastSaved: 1700000000000, hp: 30, maxHp: 30, strength: 14, manifestId },
      player: {
        id: 'h1', name: 'Sven', x: 1, y: 1, hp: 30, maxHp: 30, baseAttack: 5, baseDefense: 3, strength: 14, speed: 100, energy: 100,
        inventory: {
          paperdoll: {},
          primaryPack: { id: 'p', name: 'Pack', unidentifiedName: 'Pack', category: 'container', weight: 1, bulk: 1, quality: 'normal', identified: true, stats: {}, description: '', isContainer: true, containerType: 'pack', maxWeightCapacity: 500, maxBulkCapacity: 300, items: [] },
        },
      },
      map: { width: 20, height: 20, tilesRle: '20,20:0x400', groundItems: [], monsters: [] },
    },
  } as unknown as VersionedSaveEnvelope<SaveData>;
}
