import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStorage, ProfileManager, WaitAction, flightRecorder, loadReplayState, replayActionTrail, serializeGame, type GameEngine } from '../../engine';
import { cotwManifest } from '../../content/cotw';
import { SessionGuard } from '../sessionGuard';

function playSomeTurns() {
  const pm = new ProfileManager(new MemoryStorage(), cotwManifest);
  const { engine } = pm.createCharacter('Frozen', { manifest: cotwManifest });
  engine.changeFloor(2);
  for (let i = 0; i < 4; i++) engine.handlePlayerAction(new WaitAction(engine.player));
  return engine;
}

describe('SessionGuard', () => {
  it('reports a session that never exited cleanly, with its replay data and last input', () => {
    const storage = new MemoryStorage();
    const engine = playSomeTurns();
    new SessionGuard(storage, { buildId: 'abc1234' }).noteInput(engine, 'KeyZ');

    // Next launch.
    const record = new SessionGuard(storage, {}).takeUnfinished();
    expect(record?.lastInput).toBe('KeyZ');
    expect(record?.buildId).toBe('abc1234');
    expect(record?.floor).toBe(2);
    expect(record?.replay).not.toBeNull();
    // Taking it clears it.
    expect(new SessionGuard(storage, {}).takeUnfinished()).toBeNull();
  });

  it('does not report a session that ended normally, was hidden, or is old', () => {
    const engine = playSomeTurns();

    const ended = new MemoryStorage();
    const g1 = new SessionGuard(ended, {});
    g1.noteInput(engine, 'KeyA');
    g1.end();
    expect(new SessionGuard(ended, {}).takeUnfinished()).toBeNull();

    const hidden = new MemoryStorage();
    const g2 = new SessionGuard(hidden, {});
    g2.noteInput(engine, 'KeyA');
    g2.setVisible(false); // a phone evicting a background tab is not a freeze
    expect(new SessionGuard(hidden, {}).takeUnfinished()).toBeNull();

    const old = new MemoryStorage();
    new SessionGuard(old, {}).noteInput(engine, 'KeyA');
    expect(new SessionGuard(old, {}).takeUnfinished(Date.now() + 8 * 24 * 3600 * 1000)).toBeNull();
  });

  it('feeds a report, filed from the menu, that replays to where the session stopped', () => {
    const storage = new MemoryStorage();
    const engine = playSomeTurns();
    new SessionGuard(storage, {}).noteInput(engine, 'ArrowUp');
    const record = new SessionGuard(storage, {}).takeUnfinished()!;

    flightRecorder.restoreRecovered(record.replay, record.events);
    const pkg = flightRecorder.generatePackage(undefined, undefined, { scope: 'crash' });
    expect(pkg.reproduction?.floor).toBe(2);
    expect(pkg.markdownReport).toContain('recovered from an earlier session');

    const loaded = loadReplayState(JSON.stringify(pkg), cotwManifest);
    if (!loaded.ok) throw new Error(loaded.message);
    replayActionTrail(loaded.value.engine, loaded.value.trail);
    expect(loaded.value.engine.turnCount).toBe(engine.turnCount);
    expect(loaded.value.engine.prng.getState()).toBe(engine.prng.getState());
  });

  it("doesn't hand one game's replay data to another", () => {
    playSomeTurns();
    const pm = new ProfileManager(new MemoryStorage(), cotwManifest);
    const { engine: fresh } = pm.createCharacter('Fresh', { manifest: cotwManifest });
    expect(flightRecorder.getReplayData(fresh)).toBeNull();
    expect(flightRecorder.getReplayParts(fresh)).toBeNull();
  });
});

describe('SessionGuard, storing the checkpoint apart from the trail', () => {
  const RECORD = 'yodc:session-guard';
  const CHECKPOINT = 'yodc:session-guard-checkpoint';

  /** A storage that can refuse a write (full), or drop it (the tab was killed first). */
  class TestStorage extends MemoryStorage {
    public readonly writes: Array<{ key: string; length: number }> = [];
    public limit = Infinity;
    public lost: string | null = null;
    public setItem(key: string, value: string): void {
      this.writes.push({ key, length: value.length });
      if (value.length > this.limit) throw new Error('QuotaExceededError');
      if (key !== this.lost) super.setItem(key, value);
    }
  }

  /** A hero with a floor behind them, whose checkpoint the guard holds and whose trail has begun. */
  function guarded(storage = new TestStorage()) {
    const engine = playSomeTurns();
    const guard = new SessionGuard(storage, {});
    const press = (key = 'KeyS') => {
      guard.noteInput(engine, key);
      engine.handlePlayerAction(new WaitAction(engine.player));
    };
    press();
    storage.writes.length = 0;
    return { engine, guard, storage, press };
  }
  const nextLaunch = (storage: MemoryStorage) => new SessionGuard(storage, {}).takeUnfinished();
  function replayedTurn(replay: string): number {
    const loaded = loadReplayState(replay, cotwManifest);
    if (!loaded.ok) throw new Error(loaded.message);
    expect(replayActionTrail(loaded.value.engine, loaded.value.trail).stoppedAt).toBeUndefined();
    return loaded.value.engine.turnCount;
  }
  const checkpointLength = (engine: GameEngine) => JSON.stringify(flightRecorder.getReplayData(engine)?.checkpoint).length;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes the checkpoint when there is a new one, and only the trail on a key press or a hidden tab', () => {
    const { engine, guard, storage, press } = guarded();
    const large = checkpointLength(engine) / 2;
    const stringify = vi.spyOn(JSON, 'stringify');

    for (let i = 0; i < 5; i++) press();
    guard.setVisible(false);
    guard.setVisible(true);
    const written = stringify.mock.results.map(({ value }) => String(value).length);
    expect(storage.writes).toHaveLength(7);
    expect(Math.max(...written, ...storage.writes.map(({ length }) => length))).toBeLessThan(large);

    flightRecorder.requestCheckpoint('test');
    storage.writes.length = 0;
    press();
    press();
    expect(storage.writes.filter(({ length }) => length > large)).toHaveLength(1);
    expect(replayedTurn(nextLaunch(storage)!.replay!)).toBe(engine.turnCount - 1);
  });

  it('gives back exactly the replay data a report filed in the session would hold', () => {
    const { engine, guard, storage, press } = guarded();
    for (let i = 0; i < 3; i++) press();
    guard.noteInput(engine, 'KeyZ');
    const live = flightRecorder.generatePackage(engine).reproduction?.replay;
    expect(live?.trail.length).toBeGreaterThan(3);
    const recovered = nextLaunch(storage)!;
    expect(JSON.parse(recovered.replay!)).toEqual(live);

    flightRecorder.restoreRecovered(recovered.replay, recovered.events);
    expect(flightRecorder.generatePackage().reproduction?.replay).toEqual(live);
  });

  it.each([
    ['the checkpoint', CHECKPOINT],
    ['the record', RECORD],
  ])('a tab killed before %s was written reports no replay rather than a trail on another checkpoint', (_what, lost) => {
    const { engine, storage, press } = guarded();
    for (let i = 0; i < 3; i++) press();
    engine.changeFloor(3);
    storage.lost = lost;
    press('KeyZ');

    const record = nextLaunch(storage);
    expect(record?.lastInput).toBe(lost === RECORD ? 'KeyS' : 'KeyZ');
    expect(record?.replay).toBeNull();
    expect([storage.getItem(RECORD), storage.getItem(CHECKPOINT)]).toEqual([null, null]);
  });

  it('a checkpoint cut short is reported as no replay', () => {
    const { storage } = guarded();
    storage.setItem(CHECKPOINT, storage.getItem(CHECKPOINT)!.slice(0, -100));
    expect(nextLaunch(storage)).toMatchObject({ lastInput: 'KeyS', replay: null });
  });

  it('a record cut short is nothing', () => {
    const { storage } = guarded();
    storage.setItem(RECORD, storage.getItem(RECORD)!.slice(0, -1));
    expect(nextLaunch(storage)).toBeNull();
  });

  it('recovers a record from a build that kept it all under one key, whatever checkpoint lies beside it', () => {
    const { engine, storage } = guarded();
    const old = {
      savedAt: Date.now(),
      buildId: 'abc1234',
      manifestId: 'cotw',
      heroName: 'Frozen',
      floor: 2,
      turn: engine.turnCount,
      lastInput: 'KeyZ',
      visible: true,
      replay: JSON.stringify(flightRecorder.getReplayData(engine)),
      events: flightRecorder.getRecentEvents(50),
    };
    storage.setItem(RECORD, JSON.stringify(old));

    const record = nextLaunch(storage)!;
    expect(record).toEqual(JSON.parse(JSON.stringify(old)));
    expect(replayedTurn(record.replay!)).toBe(engine.turnCount);
    expect(storage.getItem(CHECKPOINT)).toBeNull();
  });

  it('with no room for the checkpoint, keeps the rest, frees the room and waits for the next one', () => {
    const { engine, storage, press } = guarded();
    storage.limit = checkpointLength(engine) / 2;
    flightRecorder.requestCheckpoint('test');
    for (const key of ['KeyA', 'KeyB', 'KeyC']) press(key);
    expect(storage.writes.filter(({ key }) => key === CHECKPOINT)).toHaveLength(1);
    expect(storage.getItem(CHECKPOINT)).toBeNull();
    const record = storage.getItem(RECORD)!;
    expect(nextLaunch(storage)).toMatchObject({ lastInput: 'KeyC', replay: null });

    storage.setItem(RECORD, record);
    storage.limit = Infinity;
    flightRecorder.requestCheckpoint('test');
    press('KeyD');
    expect(replayedTurn(nextLaunch(storage)!.replay!)).toBe(engine.turnCount - 1);
  });

  it('with no room at all, keeps what it had; with storage blocked, does nothing', () => {
    const { engine, storage, press } = guarded();
    const [record, checkpoint] = [storage.getItem(RECORD), storage.getItem(CHECKPOINT)];
    storage.limit = 0;
    press('KeyZ');
    expect([storage.getItem(RECORD), storage.getItem(CHECKPOINT)]).toEqual([record, checkpoint]);

    const refuse = () => {
      throw new Error('SecurityError');
    };
    const blocked = new SessionGuard({ getItem: refuse, setItem: refuse, removeItem: refuse }, {});
    blocked.noteInput(engine, 'KeyS');
    blocked.setVisible(false);
    expect(blocked.takeUnfinished()).toBeNull();
    blocked.end();
  });

  it.each([
    ['played', (tab: SessionGuard, other: GameEngine) => tab.noteInput(other, 'KeyA')],
    ['closed', (tab: SessionGuard) => tab.end()],
  ])('stores its checkpoint again after another tab was %s', (_what, use) => {
    const { engine, storage, press } = guarded();
    use(new SessionGuard(storage, {}), engine);
    press('KeyZ');
    const record = nextLaunch(storage)!;
    expect(record.lastInput).toBe('KeyZ');
    expect(replayedTurn(record.replay!)).toBe(engine.turnCount - 1);
  });

  it('guards the game that plays on after the session was ended', () => {
    const { engine, guard, storage, press } = guarded();
    guard.end(); // the page went into the back-forward cache, or the crash dialog was closed
    press('KeyZ');
    const record = nextLaunch(storage)!;
    expect(record.lastInput).toBe('KeyZ');
    expect(replayedTurn(record.replay!)).toBe(engine.turnCount - 1);
  });

  it("drops the last game's checkpoint when another is loaded, and stores the new game's at its first action", () => {
    const { guard, storage } = guarded();
    const { engine: loaded } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Loaded', { manifest: cotwManifest });
    guard.noteInput(loaded, 'KeyA');
    expect(storage.getItem(CHECKPOINT)).toBeNull();
    expect(JSON.parse(storage.getItem(RECORD)!)).toMatchObject({ heroName: 'Loaded', checkpointId: null, trail: [] });

    loaded.handlePlayerAction(new WaitAction(loaded.player));
    guard.noteInput(loaded, 'KeyB');
    const record = nextLaunch(storage)!;
    expect(record).toMatchObject({ heroName: 'Loaded', lastInput: 'KeyB' });
    expect(replayedTurn(record.replay!)).toBe(loaded.turnCount);
  });

  it('leaves the floors a save shares as they were', () => {
    const { engine, storage, press } = guarded();
    const save = serializeGame(engine);
    const before = JSON.stringify(save.storedMaps);
    expect(save.storedMaps).toBeDefined();
    flightRecorder.requestCheckpoint('test');
    press();
    const record = nextLaunch(storage)!;
    flightRecorder.restoreRecovered(record.replay, record.events);
    expect(replayedTurn(record.replay!)).toBe(engine.turnCount - 1);
    expect(JSON.stringify(save.storedMaps)).toBe(before);
  });
});
