import { PRNG } from '../dungeon/prng';
import { classifyLoadError, migrateForLoad, MISSING_SAVE, SaveLoadError, type LoadOutcome } from './loadResult';
import { DungeonGenerator } from '../dungeon/dungeon-generator';
import { TownMapGenerator } from '../town/townMap';
import { InventoryManager } from '../inventory/inventory-manager';
import { Player } from '../entities/player';
import { GameEngine } from '../engine';
import { ItemFactory } from '../items/factory';
import type { Merchant } from '../economy/merchant';
import type { GameMap } from '../grid/map';
import { envelopeToJson } from './saveJson';
import { serializeGame, deserializeGame } from './serializer';
import { activateRegistries, activeRegistries } from '../registries';
import { beginPrologue } from '../quest/prologue';
import type { CharacterProfile, RosterManifest, SaveData, StorageAdapter } from './types';
import { CharacterRoller } from '../character/characterRoller';
import type { CharacterAttributes, Gender } from '../character/types';
import { defaultMigrator, CURRENT_SCHEMA_VERSION, type VersionedSaveEnvelope } from './migrator';
import { generateSaveFilename, createSavePackage } from './saveTransfer';
import type { GameContentManifest } from '../types/manifest';
import type { GameDifficulty } from '../types';
import { assignStat, pendingStatPicks } from '../magic/grimoires';
import { DIFFICULTY_MAX_FLOORS, DEFAULT_DIFFICULTY } from '../types';

/** Minimal download adapter interface — implemented by PlatformAdapter in src/ui/platform.ts */
export interface DownloadAdapter {
  triggerFileDownload(filename: string, content: string, mimeType: string): void;
}

export const DEFAULT_HEADLESS_MANIFEST: GameContentManifest = {
  id: 'headless_default',
  name: 'Headless Dungeon',
  monsters: [],
  items: [],
  spells: [],
  town: {
    name: 'Town',
    width: 50,
    height: 30,
    playerSpawn: { x: 5, y: 5 },
    stairsDown: { x: 25, y: 15 },
    buildings: [],
    npcs: [],
  },
  quest: {
    id: 'headless_quest',
    name: 'Dungeon Crawl',
    maxFloor: 5,
    bossMonsterId: 'boss-monster',
    relicItemId: 'quest-relic',
    victoryNpcId: 'npc-elder',
    victoryFloor: 0,
    victoryDialogue: 'Victory!',
    victoryScoreBonus: 1000,
    bossFloorLayout: {
      width: 44,
      height: 34,
      playerSpawn: { x: 22, y: 28 },
      stairsUp: { x: 22, y: 29 },
      bossSpawn: { x: 22, y: 7 },
    },
    floorEncounters: {},
  },
  atlas: { themeId: 'classic' },
  starterKit: {
    weaponItemId: 'dagger',
    purseItemId: 'coin_purse',
    coins: [
      { denomination: 'copper', count: 50 },
      { denomination: 'silver', count: 10 },
      { denomination: 'gold', count: 2 },
    ],
    beltItemId: 'utility_belt',
    beltSlotItemIds: ['wand_lightning'],
    packItemIds: ['travel_bread', 'health_potion', 'mana_potion', 'scroll_phase_door'],
  },
};

export class MemoryStorage implements StorageAdapter {
  private store = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  public removeItem(key: string): void {
    this.store.delete(key);
  }

  public clear(): void {
    this.store.clear();
  }
}

export function getDefaultStorage(): StorageAdapter {
  return new MemoryStorage();
}

export class ProfileManager {
  private storage: StorageAdapter;
  private defaultManifest?: GameContentManifest;
  public static defaultManifest?: GameContentManifest;

  constructor(storage?: StorageAdapter, defaultManifest?: GameContentManifest) {
    this.storage = storage ?? getDefaultStorage();
    this.defaultManifest = defaultManifest ?? ProfileManager.defaultManifest;
  }

  public get manifest(): GameContentManifest | undefined {
    return this.defaultManifest;
  }

  public get manifestId(): string {
    return this.defaultManifest?.id ?? 'default';
  }

  public get rosterKey(): string {
    return `${this.manifestId}_profile_roster_v2`;
  }

  public get saveKeyPrefix(): string {
    return `${this.manifestId}_save_`;
  }

  public getManifest(): RosterManifest {
    const raw = this.storage.getItem(this.rosterKey);
    if (!raw) {
      return { profiles: [] };
    }
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.profiles)) {
        return parsed as RosterManifest;
      }
      return { profiles: [] };
    } catch {
      return { profiles: [] };
    }
  }

  private saveManifest(manifest: RosterManifest): void {
    try {
      this.storage.setItem(this.rosterKey, JSON.stringify(manifest));
    } catch (e: any) {
      if (
        e?.name === 'QuotaExceededError' ||
        e?.code === 22 ||
        e?.code === 1014 ||
        e?.number === -2147024882
      ) {
        throw new Error(
          'Local storage quota exceeded. Please delete or export older character saves to free space.'
        );
      }
      throw e;
    }
  }

  public listProfiles(): CharacterProfile[] {
    return this.getManifest().profiles;
  }

  public getProfile(profileId: string): CharacterProfile | null {
    return this.listProfiles().find((p) => p.id === profileId) ?? null;
  }

  /**
   * Rolls a new adventurer, generates initial town or dungeon floor, seeds gear and coins, and saves.
   */
  public createCharacter(
    name: string,
    options?: {
      gender?: Gender;
      difficulty?: GameDifficulty;
      maxFloor?: number;
      attributes?: CharacterAttributes;
      strength?: number;
      hp?: number;
      seed?: number;
      startInTown?: boolean;
      /** Begin with the pack's prologue (`manifest.prologue`), when it has one and the hero starts in town. */
      prologue?: boolean;
      /** The stat the first grimoire's first axis grows (the title screen's pick); the pack's suggestion when absent. */
      firstGrimoireStat?: string;
      manifest?: GameContentManifest;
    }
  ): { profile: CharacterProfile; engine: GameEngine } {
    const trimmedName = name.trim() || 'Adventurer';
    // purity-allow: profile identity is storage metadata, not simulation state — seeding it would collide across characters sharing a seed (ARCHITECTURE.md §7.2)
    const profileId = `hero_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const gender = options?.gender ?? 'male';
    const difficulty = options?.difficulty ?? DEFAULT_DIFFICULTY;
    const maxFloor = options?.maxFloor ?? DIFFICULTY_MAX_FLOORS[difficulty];
    const manifest = options?.manifest ?? this.defaultManifest ?? DEFAULT_HEADLESS_MANIFEST;

    const attributes: CharacterAttributes = options?.attributes ?? {
      strength: options?.strength ?? 15,
      intelligence: 15,
      constitution: 15,
      dexterity: 15,
    };
    const derived = CharacterRoller.calculateDerivedStats(attributes, manifest.progressionConfig);
    const maxHp = options?.hp ?? (options?.attributes ? derived.maxHp : 35);
    const maxMana = options?.attributes ? derived.maxMana : 30;
    const startInTown = options?.startInTown ?? true;

    // The run's seeded stream is created first, before the map and the engine, so the
    // starting floor, starting gear rolls, and the engine all draw from one PRNG
    // (ARCHITECTURE.md §7.2). The wall clock is the run's one entropy source.
    const runPrng = new PRNG(options?.seed ?? (Date.now() >>> 0));

    let map: GameMap;
    let playerSpawn: { x: number; y: number };
    let startingFloor = 0;
    const initialMerchants = new Map<string, Merchant>();

    if (startInTown) {
      startingFloor = 0;
      const townGen = new TownMapGenerator(50, 30, manifest.town, manifest.tiles ?? []);
      const town = townGen.generate();
      map = town.map;
      playerSpawn = options?.prologue && manifest.prologue ? manifest.prologue.playerSpawn : town.playerSpawn;
      for (const [k, m] of town.merchants) {
        initialMerchants.set(k, m);
      }
    } else {
      startingFloor = 1;
      const generator = new DungeonGenerator({
        width: 48,
        height: 32,
        maxRooms: 10,
        minRoomSize: 5,
        maxRoomSize: 10,
        seed: Math.floor(runPrng.next() * 0x100000000),
        spawnMonsters: true,
        monsterCandidates: Array.isArray(manifest.monsters) ? manifest.monsters : Object.values(manifest.monsters ?? {}),
        roomDecoration: manifest.roomDecoration,
      });
      const dungeon = generator.generate();
      map = dungeon.map;
      playerSpawn = dungeon.playerSpawn;

      // Seed Ground Loot in starting dungeon room
      const startRoom = dungeon.rooms[0];
      if (startRoom) {
        map.addItemAt(
          Math.min(startRoom.x2 - 1, playerSpawn.x + 1),
          playerSpawn.y,
          ItemFactory.createBroadsword(`${profileId}-ground-sword`)
        );
        map.addItemAt(
          playerSpawn.x,
          Math.min(startRoom.y2 - 1, playerSpawn.y + 1),
          ItemFactory.createWoodenShield(`${profileId}-ground-shield`)
        );
        map.addItemAt(
          Math.max(startRoom.x1 + 1, playerSpawn.x - 1),
          playerSpawn.y,
          ItemFactory.createLeatherArmor(`${profileId}-ground-armor`)
        );
      }
    }

    // 2. Initialize Player with rolled attributes
    const player = new Player({
      id: profileId,
      name: trimmedName,
      gender,
      difficulty,
      maxFloor,
      position: playerSpawn,
      strength: attributes.strength,
      intelligence: attributes.intelligence,
      constitution: attributes.constitution,
      dexterity: attributes.dexterity,
      stats: { hp: maxHp, maxHp, attack: derived.baseAttack, defense: derived.baseDefense },
      speed: derived.speed,
      mana: maxMana,
      maxMana,
      spellsKnown: manifest.starterKit?.spellsKnown ?? (manifest.spells?.length ? manifest.spells.map(s => s.id) : undefined),
      grimoireSystem: manifest.magic?.grimoires,
      // The pack's slots, as a load gives them (deserializeGame): the engine's defaults otherwise.
      inventory: new InventoryManager({ ownerId: profileId, slots: manifest.equipmentSlots }),
    });

    // The first stat of the first open grimoire, as the title screen chose it.
    if (player.grimoireSystem && player.grimoireState && options?.firstGrimoireStat) {
      const first = pendingStatPicks(player.grimoireSystem, player.grimoireState)[0];
      if (first) assignStat(player.grimoireSystem, player.grimoireState, { ...first, statId: options.firstGrimoireStat });
    }

    // 3. Equip starting kit from the run's stream (created above).
    CharacterRoller.equipStartingKit(player, profileId, manifest.starterKit, manifest.items, () => runPrng.next());

    // 4. Initialize Engine
    const engine = new GameEngine({
      prng: runPrng,
      map,
      player,
      fovRadius: 8,
      floor: startingFloor,
      manifest,
    });
    for (const [k, m] of initialMerchants) {
      engine.merchants.set(k, m);
    }

    // A prologue logs its own opening in place of the town's welcome.
    const inPrologue = startInTown && !!options?.prologue && beginPrologue(engine);
    if (startInTown && !inPrologue) {
      engine.log(`Welcome to ${manifest.town?.name ?? 'the town'}, ${trimmedName}! Visit the shops to gear up before braving the cellar.`);
    } else if (!startInTown) {
      engine.log(`Welcome, ${trimmedName}! Press [I] for Inventory, [G] to pick up items.`);
    }

    // 5. Register profile and save game state
    const profile: CharacterProfile = {
      id: profileId,
      name: trimmedName,
      gender: player.gender,
      difficulty,
      maxFloor,
      attributes: player.attributes,
      questStatus: 'active',
      level: 1,
      floor: startingFloor,
      lastSaved: Date.now(),
      hp: player.hp,
      maxHp: player.maxHp,
      strength: player.strength,
      mana: player.mana,
      maxMana: player.maxMana,
      xp: player.xp,
      xpToNextLevel: player.xpToNextLevel,
      manifestId: manifest.id,
    };

    this.saveCharacter(engine, profile);
    return { profile, engine };
  }

  /**
   * Serializes current engine state and updates character profile in manifest. The save
   * carries every visited floor inline (ARCHITECTURE.md §5).
   */
  public saveCharacter(engine: GameEngine, profile: CharacterProfile): void {
    this.writeSave(serializeGame(engine, profile), engine, profile);
  }

  /**
   * Writes an already-serialized payload and updates the roster. A dead player's state
   * is never written: the slot keeps the last living save, so death is recorded on the
   * roster but can't be resumed (ARCHITECTURE.md §5).
   */
  private writeSave(saveData: SaveData, engine: GameEngine, profile: CharacterProfile): void {
    if (engine.player.isAlive()) {
      this.writePayload(saveData, engine, profile);
    }
    this.updateRoster(engine, profile);
  }

  private writePayload(saveData: SaveData, engine: GameEngine, profile: CharacterProfile): void {
    const envelope: VersionedSaveEnvelope<SaveData> = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      contentManifestId: engine.manifest?.id ?? this.manifestId,
      timestamp: Date.now(),
      data: saveData,
    };
    const saveKey = `${this.saveKeyPrefix}${profile.id}`;

    // Store isolated save payload with quota safety
    try {
      this.storage.setItem(saveKey, envelopeToJson(envelope));
    } catch (e: any) {
      if (
        e?.name === 'QuotaExceededError' ||
        e?.code === 22 ||
        e?.code === 1014 ||
        e?.number === -2147024882
      ) {
        throw new Error(
          'Local storage quota exceeded. Please delete or export older character saves to free space.'
        );
      }
      throw e;
    }
  }

  private updateRoster(engine: GameEngine, profile: CharacterProfile): void {
    const manifest = this.getManifest();
    const existingIdx = manifest.profiles.findIndex((p) => p.id === profile.id);
    const updatedProfile: CharacterProfile = {
      ...profile,
      gender: engine.player.gender,
      attributes: engine.player.attributes,
      questStatus: profile.questStatus ?? 'active',
      level: engine.player.level,
      floor: engine.currentFloor,
      xp: engine.player.xp,
      xpToNextLevel: engine.player.xpToNextLevel,
      hp: engine.player.hp,
      maxHp: engine.player.maxHp,
      strength: engine.player.strength,
      mana: engine.player.mana,
      maxMana: engine.player.maxMana,
      lastSaved: Date.now(),
    };

    if (existingIdx !== -1) {
      manifest.profiles[existingIdx] = updatedProfile;
    } else {
      manifest.profiles.unshift(updatedProfile);
    }
    manifest.activeProfileId = profile.id;
    this.saveManifest(manifest);
  }

  /**
   * Loads and deserializes a character save by profile ID.
   */
  /**
   * Loads a character, reporting *why* a load failed (ARCHITECTURE.md §5). Presentation
   * notifies the player for every reason except `missing`.
   */
  public loadCharacterResult(
    profileId: string,
    manifest?: GameContentManifest
  ): LoadOutcome<{ engine: GameEngine; profile: CharacterProfile }> {
    const saveKey = `${this.saveKeyPrefix}${profileId}`;
    const raw = this.storage.getItem(saveKey);
    if (!raw) {
      return MISSING_SAVE;
    }

    try {
      const envelope = migrateForLoad(raw);
      const effectiveManifest = manifest ?? this.defaultManifest ?? DEFAULT_HEADLESS_MANIFEST;
      const result = deserializeGame(envelope.data, effectiveManifest);

      // Update active profile in roster
      const roster = this.getManifest();
      roster.activeProfileId = profileId;
      this.saveManifest(roster);

      return { ok: true, value: result };
    } catch (err) {
      const failure = classifyLoadError(err);
      console.error(`Failed to load save for ${profileId} (${failure.reason}):`, err);
      return failure;
    }
  }

  /** Back-compatible shape: the loaded game, or `null` for any failure. */
  public loadCharacter(
    profileId: string,
    manifest?: GameContentManifest
  ): { engine: GameEngine; profile: CharacterProfile } | null {
    const outcome = this.loadCharacterResult(profileId, manifest);
    return outcome.ok ? outcome.value : null;
  }

  /**
   * Deletes a character and removes isolated save payload without affecting other profiles.
   */
  public deleteCharacter(profileId: string): boolean {
    const saveKey = `${this.saveKeyPrefix}${profileId}`;
    this.storage.removeItem(saveKey);

    const manifest = this.getManifest();
    const prevCount = manifest.profiles.length;
    manifest.profiles = manifest.profiles.filter((p) => p.id !== profileId);

    if (manifest.activeProfileId === profileId) {
      manifest.activeProfileId = manifest.profiles[0]?.id;
    }

    this.saveManifest(manifest);
    return manifest.profiles.length < prevCount;
  }

  /**
   * Exports character save state as a portable JSON string.
   */
  public exportHero(profileId: string): string {
    const saveKey = `${this.saveKeyPrefix}${profileId}`;
    const raw = this.storage.getItem(saveKey);
    if (!raw) {
      throw new Error(`Save state for character ID ${profileId} not found.`);
    }
    return raw;
  }

  /**
   * Validates and imports an external save payload into the local roster. Everything is
   * checked before anything is written: a save that would not load (unreadable, below the
   * version floor, from a newer engine, incomplete, a fallen hero, or failing to deserialize)
   * throws a `SaveLoadError` with its typed reason and a player-facing message, and leaves the
   * roster and every save as they were.
   */
  public importHero(jsonString: string): CharacterProfile {
    let envelope: VersionedSaveEnvelope<SaveData>;
    try {
      envelope = migrateForLoad(jsonString) as VersionedSaveEnvelope<SaveData>;
    } catch (err) {
      throw asImportError(err);
    }

    const parsed = envelope.data;
    // These two keep their own sentences: the reason is `corrupt`, but "damaged" would
    // misdescribe a fallen hero, and the incomplete-save text was what players already saw.
    if (!parsed?.profile || !parsed.player || !parsed.map) {
      throw new SaveLoadError('corrupt', 'Incomplete save data: missing profile, player, or map.');
    }
    // A dead hero's state is never loadable (§5).
    if (Number(parsed.player.hp) <= 0) {
      throw new SaveLoadError('corrupt', 'This hero has fallen: a fallen hero cannot be restored.');
    }
    // It must load as it stands, or it would become a roster entry (and the active hero)
    // that fails on Continue. A copy, so the trial load cannot touch what is stored. A
    // successful load activates the throwaway engine's registries; the live game, which may
    // save next (a mid-game import), gets its own back either way.
    const live = activeRegistries();
    try {
      deserializeGame(structuredClone(parsed), this.defaultManifest ?? DEFAULT_HEADLESS_MANIFEST);
    } catch (err) {
      throw asImportError(err);
    } finally {
      activateRegistries(live);
    }

    // Ensure imported profile has a valid unique ID if collision occurs
    let profileId = parsed.profile.id;
    const existing = this.getProfile(profileId);
    if (existing) {
      // purity-allow: see the profile-id note above — identity, not simulation state
      profileId = `hero_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      parsed.profile.id = profileId;
      parsed.player.id = profileId;
    }

    parsed.profile.lastSaved = Date.now();
    envelope.timestamp = Date.now();
    const saveKey = `${this.saveKeyPrefix}${profileId}`;
    this.storage.setItem(saveKey, JSON.stringify(envelope));

    const manifest = this.getManifest();
    manifest.profiles.unshift(parsed.profile);
    manifest.activeProfileId = profileId;
    this.saveManifest(manifest);

    return parsed.profile;
  }

  /**
   * Exports character save state as a portable VersionedSaveEnvelope.
   */
  public exportHeroEnvelope(profileId: string): VersionedSaveEnvelope<SaveData> {
    const raw = this.exportHero(profileId);
    const { envelope } = defaultMigrator.migrate(raw);
    return envelope as VersionedSaveEnvelope<SaveData>;
  }

  /**
   * Prompts browser download of discrete `.cotw` formatted save file.
   * Format: `${characterName}_Floor${currentFloor}_${manifestId}_${timestamp}.cotw`
   *
   * @param adapter - Mandatory {@link DownloadAdapter} for platform file download.
   */
  public triggerCotwDownload(profileId: string, adapter: DownloadAdapter): string {
    const profile = this.getProfile(profileId);
    const envelope = this.exportHeroEnvelope(profileId);
    const packageJson = createSavePackage(envelope);
    const heroName = profile?.name || envelope.data.profile.name || 'hero';
    const floor = envelope.data.currentFloor ?? profile?.floor ?? 0;
    const manifestId = envelope.contentManifestId || this.manifestId;
    const fileName = generateSaveFilename(heroName, floor, manifestId, envelope.timestamp);

    adapter.triggerFileDownload(fileName, packageJson, 'application/json');

    return fileName;
  }

  /**
   * Prompts browser download of `<hero_name>.sav` (or `.cotw`).
   */
  public triggerHeroDownload(profileId: string, adapter: DownloadAdapter): void {
    this.triggerCotwDownload(profileId, adapter);
  }
}

/** A failed import as a `SaveLoadError` whose message is the player-facing sentence for its reason. */
function asImportError(err: unknown): SaveLoadError {
  const failure = classifyLoadError(err);
  if (failure.reason === 'missing') return new SaveLoadError('corrupt', failure.message);
  return new SaveLoadError(failure.reason, failure.message);
}
