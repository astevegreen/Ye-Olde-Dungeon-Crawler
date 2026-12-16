import { flightRecorder, type FlightEvent, type GameEngine, type StorageAdapter, type TrailEntry } from '../engine';

const KEY = 'yodc:session-guard';
/** The replay checkpoint, most of a megabyte for a deep hero, so written only when it changes. */
const CHECKPOINT_KEY = 'yodc:session-guard-checkpoint';
/** Older unfinished sessions aren't worth asking about. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** What a session had persisted when it last took an input. */
export interface UnfinishedSession {
  savedAt: number;
  appVersion?: string;
  buildId?: string;
  manifestId: string;
  heroName: string;
  floor: number;
  turn: number;
  /** The input the game was handling when it stopped, e.g. `KeyZ` or `tap on BUTTON`. */
  lastInput: string;
  /** False once the page is hidden, so a phone evicting a background tab isn't a freeze. */
  visible: boolean;
  /** Null when there was none, or when the checkpoint stored isn't the one the trail follows. */
  replay: string | null;
  events: FlightEvent[];
}

/**
 * `KEY`, written on every input: the trail, and the id of the checkpoint it follows. A build from
 * before the checkpoint had its own key left the whole `UnfinishedSession` here.
 */
type StoredSession = Omit<UnfinishedSession, 'replay'> & { checkpointId: string | null; trail: readonly TrailEntry[] };

/** `CHECKPOINT_KEY`. */
interface StoredCheckpoint {
  id: string;
  checkpoint: unknown;
}

/**
 * Detects a session that stopped responding. A hung page runs no more script, so nothing
 * can be reported from inside it; instead, every input first persists the replay data
 * and recent log, and a clean exit (`pagehide`, save & quit, the crash dialog) removes
 * the record. A record still there on the next launch, from a page that was visible,
 * means the last session hung, and a report can be filed for it from the menu.
 */
export class SessionGuard {
  /** Tells this page's checkpoints from another tab's, which share the two keys. */
  private readonly page = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  /** What this page last left under `KEY`; anything else there, and another tab has been at the keys. */
  private written: string | null = null;
  /** The last checkpoint this page tried to store, and whether it went in. */
  private checkpoint: { id: string; stored: boolean } | null = null;

  constructor(
    private readonly storage: StorageAdapter | null,
    private readonly build: { appVersion?: string; buildId?: string }
  ) {}

  /** Call before the game acts on an input. Never throws: a full storage quota is ignored. */
  public noteInput(engine: GameEngine, input: string): void {
    if (!this.storage) return;
    try {
      const replay = flightRecorder.getReplayParts(engine);
      // A game just loaded has none until its first action; the last game's would only take room.
      if (!replay && this.checkpoint) this.dropCheckpoint(this.storage);
      const record: StoredSession = {
        savedAt: Date.now(),
        ...this.build,
        manifestId: engine.manifest?.id ?? 'unknown',
        heroName: engine.player.name,
        floor: engine.currentFloor,
        turn: engine.turnCount,
        lastInput: input,
        visible: true,
        checkpointId: replay && this.storeCheckpoint(this.storage, `${this.page}:${replay.seq}`, replay.checkpoint),
        trail: replay?.trail ?? [],
        events: flightRecorder.getRecentEvents(50),
      };
      const text = JSON.stringify(record);
      this.storage.setItem(KEY, text);
      this.written = text;
    } catch {
      // Quota or privacy mode: freeze detection is best-effort.
    }
  }

  /**
   * Stores the checkpoint unless it is there already, and returns its id, or null when there is no
   * room for it. One that didn't fit isn't tried again on every key: the next checkpoint is.
   */
  private storeCheckpoint(storage: StorageAdapter, id: string, checkpoint: string): string | null {
    if (this.checkpoint?.id !== id || storage.getItem(KEY) !== this.written) {
      this.checkpoint = { id, stored: false };
      try {
        storage.setItem(CHECKPOINT_KEY, `{"id":${JSON.stringify(id)},"checkpoint":${checkpoint}}`);
        this.checkpoint.stored = true;
      } catch {
        // The one still there is of no use to the trail to come, and takes the room saves need.
        storage.removeItem(CHECKPOINT_KEY);
      }
    }
    return this.checkpoint.stored ? id : null;
  }

  private dropCheckpoint(storage: StorageAdapter): void {
    storage.removeItem(CHECKPOINT_KEY);
    this.checkpoint = null;
  }

  public setVisible(visible: boolean): void {
    try {
      const raw = this.storage?.getItem(KEY);
      const record = raw ? (JSON.parse(raw) as StoredSession | null) : null;
      if (!record || record.visible === visible) return;
      const text = JSON.stringify({ ...record, visible });
      this.storage?.setItem(KEY, text);
      if (raw === this.written) this.written = text;
    } catch {
      // best-effort
    }
  }

  /** The session ended normally; nothing to report. */
  public end(): void {
    this.written = null;
    this.checkpoint = null;
    try {
      // The record first: a checkpoint left without one is never read.
      this.storage?.removeItem(KEY);
      this.storage?.removeItem(CHECKPOINT_KEY);
    } catch {
      // best-effort
    }
  }

  /** The last session, if it stopped responding while visible. Clears it either way. */
  public takeUnfinished(now = Date.now()): UnfinishedSession | null {
    const record = this.read<StoredSession | UnfinishedSession>(KEY);
    const recent = !!record?.visible && now - record.savedAt <= MAX_AGE_MS;
    const unfinished = recent ? this.withReplay(record) : null;
    this.end();
    return unfinished;
  }

  /** Puts the replay data back together, or leaves it out when the two parts don't belong together. */
  private withReplay(record: StoredSession | UnfinishedSession): UnfinishedSession {
    if ('replay' in record) return record;
    const { checkpointId, trail, ...session } = record;
    const stored = checkpointId ? this.read<StoredCheckpoint>(CHECKPOINT_KEY) : null;
    const replay = stored && stored.id === checkpointId ? JSON.stringify({ checkpoint: stored.checkpoint, trail }) : null;
    return { ...session, replay };
  }

  private read<T>(key: string): T | null {
    try {
      const raw = this.storage?.getItem(key);
      return raw ? (JSON.parse(raw) as T | null) : null;
    } catch {
      return null;
    }
  }
}
