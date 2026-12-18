import { describe, it, expect } from 'vitest';
import { GameEngine, GameMap, Player, TILES } from '../../index';
import { AutosaveManager } from '../../storage/autosaveManager';
import { MemoryStorage } from '../../storage/profile-manager';
import { deserializeGame, serializeGame } from '../../storage/serializer';
import type { CharacterProfile } from '../../storage/types';
import type { ChoiceDefinition } from '../../types/choice';
import type { GameContentManifest } from '../../types/manifest';
import { MovementAction } from '../movement';

/**
 * A choice that comes once is marked offered as its window opens. A save written while the
 * window waits for its answer must not carry that mark, or the choice never comes again (D2-21).
 */
const CHOICE: ChoiceDefinition = {
  id: 'fork',
  title: 'The Fork',
  description: 'Left or right?',
  cancelable: true,
  options: [{ id: 'left', label: 'Left', consequences: [{ type: 'setFlag', flag: 'went_left', value: true }] }],
};

const KINDS: Array<[string, Partial<GameContentManifest>]> = [
  ['a story trigger', { storyChoiceTriggers: [{ id: 'fork', choiceId: 'fork' }] }],
  ['a level milestone', { levelMilestones: [{ id: 'fork', level: 1, choiceId: 'fork' }] }],
  ['an attribute milestone', { attributeMilestones: [{ id: 'fork', attribute: 'strength', threshold: 1, choiceId: 'fork' }] }],
];

type Window = { pick: (optionId: string) => void; cancel?: () => void };

/** Runs `engine` with a window that stays open until the test answers it. */
function watch(engine: GameEngine): Window[] {
  const windows: Window[] = [];
  engine.onChoiceInteract = (_choice, pick, cancel) => windows.push({ pick, cancel });
  return windows;
}

function offered(triggers: Partial<GameContentManifest>) {
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 5 } });
  const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player });
  (engine as { manifest: GameContentManifest }).manifest = { ...engine.manifest, choices: { fork: CHOICE }, ...triggers };
  const windows = watch(engine);
  step(engine);
  expect(windows).toHaveLength(1);
  return { engine, window: windows[0] };
}

const step = (engine: GameEngine) => engine.handlePlayerAction(new MovementAction(engine.player, 0, engine.player.y > 5 ? -1 : 1));

/** How many windows the loaded run opens in its next three steps. */
function offersAfter(loaded: GameEngine): Window[] {
  const windows = watch(loaded);
  for (let i = 0; i < 3; i++) step(loaded);
  return windows;
}

describe.each(KINDS)('%s, saved around its window', (_kind, triggers) => {
  it('offers the choice again after a load when the save caught the window open', () => {
    const { engine } = offered(triggers);
    const loaded = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), engine.manifest).engine;
    const windows = offersAfter(loaded);
    expect(windows).toHaveLength(1);
    windows[0].pick('left');
    expect(loaded.getWorldFlag('went_left')).toBe(true);
  });

  it.each([
    ['answered', (w: Window) => w.pick('left')],
    ['stepped away from', (w: Window) => w.cancel?.()],
  ])('never offers it again once %s', (_how, settle) => {
    const { engine, window } = offered(triggers);
    settle(window);
    const loaded = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), engine.manifest).engine;
    expect(offersAfter(loaded)).toHaveLength(0);
  });
});

describe('the run itself', () => {
  it('asks once while it goes on, and an autosave written under the window offers it again', () => {
    const { engine } = offered(KINDS[0][1]);
    const autosaves = new AutosaveManager(new MemoryStorage(), engine.manifest);
    expect(autosaves.autosave(engine, { id: 'hero', name: 'Hero' } as CharacterProfile)).toBe(true);
    expect(engine.getWorldFlag('fork_offered')).toBe(true);
    expect(offersAfter(engine)).toHaveLength(0);
    expect(offersAfter(autosaves.loadAutosave(engine.manifest)!.engine)).toHaveLength(1);
  });
});

describe('one window a step', () => {
  it("a tile's choice holds back a story trigger due on the same step", () => {
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 5 } });
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player });
    const crossroads: ChoiceDefinition = { ...CHOICE, id: 'crossroads', title: 'The Crossroads' };
    (engine as { manifest: GameContentManifest }).manifest = {
      ...engine.manifest,
      choices: { fork: CHOICE, crossroads },
      storyChoiceTriggers: [{ id: 'fork', choiceId: 'fork' }],
    };
    engine.map.setTile(3, 4, { ...TILES.FLOOR, interactionHandlerId: 'crossroads' });
    const titles: string[] = [];
    engine.onChoiceInteract = (choice) => void titles.push(choice.title);
    step(engine);
    expect(titles).toEqual(['The Crossroads']);
    // The story's choice waits for the next step, not lost.
    step(engine);
    expect(titles).toEqual(['The Crossroads', 'The Fork']);
  });
});
