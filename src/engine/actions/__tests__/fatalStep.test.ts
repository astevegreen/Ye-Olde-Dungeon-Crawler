import { describe, it, expect, vi } from 'vitest';
import { TrapInstance } from '../../dungeon/traps';
import { GameEngine } from '../../engine';
import { Monster } from '../../entities/monster';
import { Player } from '../../entities/player';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Item } from '../../items/item';
import type { ItemModifier } from '../../items/modifiers';
import type { ChoiceDefinition } from '../../types/choice';
import type { GameContentManifest } from '../../types/manifest';
import type { TileDefinition } from '../../types';
import { MovementAction } from '../movement';

/**
 * A step that kills the hero ends there, whatever killed it: the tile the body lies on opens no
 * choice, announces no stairs, and its portal carries nobody to town.
 */

const choice = (id: string): ChoiceDefinition => ({
  id,
  title: id,
  description: id,
  options: [{ id: 'accept', label: 'Accept', consequences: [] }],
  cancelable: true,
});

const SHRINE: TileDefinition = { ...TILES.FLOOR, type: 'test_shrine', name: 'Shrine', interactionHandlerId: 'test_shrine' };
const PORTAL: TileDefinition = { ...TILES.FLOOR, type: 'test_portal', name: 'Portal', interactionHandlerId: 'quest_victory_portal' };

function scene(hp: number, manifestExtra: Partial<GameContentManifest> = {}) {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 }, stats: { hp, maxHp: 50, attack: 5, defense: 0 } });
  hero.dexterity = 5; // no leaping clear of a trap
  const manifest = {
    id: 'test',
    name: 'Test',
    choices: { test_shrine: choice('test_shrine'), test_story: choice('test_story') },
    ...manifestExtra,
  } as unknown as GameContentManifest;
  const engine = new GameEngine({ map, player: hero, floor: 1, seed: 5, manifest });
  const choices = vi.fn();
  engine.onChoiceInteract = choices;
  const runStates = vi.fn();
  engine.gameState.onStateChanged = runStates;
  const step = () => engine.handlePlayerAction(new MovementAction(hero, 1, 0));
  const said = (text: string) => engine.messages.some((m) => m.includes(text));
  return { map, hero, engine, choices, runStates, step, said };
}

type Scene = ReturnType<typeof scene>;

function wear({ hero }: Scene, effects: Partial<ItemModifier>): void {
  const ring = new Item({ id: 'ring', name: 'Ring', category: 'ring', slot: 'fingerLeft', weight: 1, bulk: 1, identified: true });
  ring.addModifier({ id: 'mod', name: 'Mod', alignment: 'chaotic', category: 'chaotic', ...effects });
  hero.inventory.paperdoll.equip(ring, 'fingerLeft');
}

const pitAt = (x: number) => new TrapInstance({ id: 'pit', type: 'pit', x, y: 5, damage: 10 });
/** Makes the tile the hero steps onto holy, whatever it offers. */
const consecrate = ({ map }: Scene) => map.setTile(6, 5, { ...map.getTile(6, 5)!, sacred: true });
const ice = ({ engine }: Scene) => engine.surfaces.setSurface(6, 5, 'ice_sheet', 50);

/** Each way a step can kill: what it lays, the cause it records, and the x where the hero ends. */
const WAYS: [string, { cause: string; endsAt: number; lay: (s: Scene) => void }][] = [
  ['fire underfoot', { cause: 'searing fire', endsAt: 6, lay: (s) => s.engine.surfaces.setSurface(6, 5, 'fire', 50) }],
  ['acid underfoot', { cause: 'acid', endsAt: 6, lay: (s) => s.engine.surfaces.setSurface(6, 5, 'acid_pool', 50) }],
  [
    'a slide into a wall',
    {
      cause: 'a wall splat',
      endsAt: 6,
      lay: (s) => {
        ice(s);
        s.map.setTile(7, 5, TILES.WALL);
      },
    },
  ],
  [
    'a slide into fire',
    {
      cause: 'searing fire',
      endsAt: 8,
      lay: (s) => {
        ice(s);
        s.engine.surfaces.setSurface(8, 5, 'fire', 50);
      },
    },
  ],
  ['a trap', { cause: 'a pit trap', endsAt: 6, lay: (s) => void s.map.addTrap(pitAt(6)) }],
  [
    'holy ground',
    {
      cause: 'holy ground',
      endsAt: 6,
      lay: (s) => {
        consecrate(s);
        wear(s, { sacredGroundBurn: 5 });
      },
    },
  ],
];

// A splat stuns, so its survivor meets the tile when the stun ends (heldHeroChoices.test.ts);
// a sprung trap turns its tile into TILES.TRAP, which offers nothing.
const WAYS_TO_ARRIVE = WAYS.filter(([way]) => way !== 'a slide into a wall' && way !== 'a trap');

/** What the tile the hero ends on offers: the tile, and the proof that it was met. */
const OFFERS: [string, { tile: TileDefinition; met: (s: Scene) => boolean }][] = [
  ['a choice', { tile: SHRINE, met: (s) => s.choices.mock.calls.length > 0 }],
  ['stairs', { tile: TILES.STAIRS_DOWN, met: (s) => s.said('You stand upon stairs') }],
  ['a portal', { tile: PORTAL, met: (s) => s.engine.currentFloor !== 1 || s.said('victory portal') }],
];

function stepOnto(tile: TileDefinition, hp: number, { endsAt, lay }: (typeof WAYS)[number][1]): Scene {
  const s = scene(hp);
  s.map.setTile(endsAt, 5, tile);
  lay(s);
  s.step();
  return s;
}

describe.each(WAYS)('a hero killed by %s', (_way, way) => {
  it.each(OFFERS)('does not meet %s, and the death is recorded once', (_offer, { tile, met }) => {
    const s = stepOnto(tile, 1, way);

    expect(s.hero.isAlive()).toBe(false);
    expect(s.engine.gameState.runStatus).toBe('fallen');
    expect(s.engine.gameState.causeOfDeath).toBe(`Slain by ${way.cause} on Floor 1`);
    expect(s.runStates.mock.calls.map(([status]) => status)).toEqual(['fallen']);
    expect(s.engine.currentFloor).toBe(1);
    expect(s.choices).not.toHaveBeenCalled();
    expect(met(s)).toBe(false);
    expect({ x: s.hero.x, y: s.hero.y }).toEqual({ x: way.endsAt, y: 5 });
  });
});

describe.each(WAYS_TO_ARRIVE)('a hero hurt but not killed by %s', (_way, way) => {
  it.each(OFFERS)('meets %s', (_offer, { tile, met }) => {
    const s = stepOnto(tile, 50, way);

    expect(s.hero.isAlive()).toBe(true);
    expect(s.hero.hp).toBeLessThan(50);
    expect(met(s)).toBe(true);
  });
});

describe('what else a fatal surface holds back', () => {
  const STORY = { storyChoiceTriggers: [{ id: 'test_trigger', choiceId: 'test_story' }] } as Partial<GameContentManifest>;

  it.each([
    ['dies: the story choice stays unoffered', 1, 0],
    ['lives: the story choice opens', 50, 1],
  ])('the hero %s', (_case, hp, offered) => {
    const s = scene(hp, STORY);
    s.engine.surfaces.setSurface(6, 5, 'fire', 50);

    s.step();

    expect(s.choices).toHaveBeenCalledTimes(offered);
    expect(s.engine.getWorldFlag('test_trigger_offered')).toBe(offered === 1);
  });

  it.each([
    ['dies: nothing flings the body', 1, false],
    ['lives: the tenth step flings it', 50, true],
  ])('the hero %s', (_case, hp, flung) => {
    const s = scene(hp);
    wear(s, { blinkEverySteps: 1, blinkRange: [2, 4] });
    s.engine.surfaces.setSurface(6, 5, 'fire', 50);

    s.step();

    expect(s.said('flings Hero across the floor')).toBe(flung);
  });

  it('a monster the fire kills leaves no trail, as one a trap kills leaves none', () => {
    const s = scene(50);
    const trail = { event: 'onMove' as const, action: { type: 'spawnSurface' as const, surfaceType: 'mud' as const, radius: 1, duration: 4 } };
    const weeper = new Monster({ id: 'weeper', name: 'Weeper', position: { x: 10, y: 10 }, stats: { hp: 1, maxHp: 9, attack: 1, defense: 0 }, hooks: [trail] });
    s.engine.addEntity(weeper);
    s.engine.surfaces.setSurface(11, 10, 'fire', 50);

    new MovementAction(weeper, 1, 0).perform(s.engine);

    expect(weeper.isAlive()).toBe(false);
    expect(s.engine.surfaces.getCell(11, 10)?.surface?.type).toBe('fire');
  });
});
