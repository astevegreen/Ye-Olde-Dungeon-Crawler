import { describe, it, expect } from 'vitest';
import { allowIsolatedFailures } from '../../../tests/setup/isolatedFailures';
import { COTW_MAGIC } from '../../content/cotw/magic';
import type { Action } from '../actions/action';
import { MovementAction } from '../actions/movement';
import { CastSpellAction } from '../actions/spell-actions';
import { WaitAction } from '../actions/wait';
import { GameEngine } from '../engine';
import { Monster } from '../entities/monster';
import { Player } from '../entities/player';
import { GameMap } from '../grid/map';
import { TILES } from '../grid/tile';
import { deserializeGame, serializeGame } from '../storage/serializer';
import { BASE_ACTION_COST } from '../types';

/**
 * A stun or paralysis of N turns costs the hero N turns, whoever lands it ("N for both"; the
 * monster's half is R-pipe-7 in `pipelineRegressions.test.ts`). One the hero takes during their
 * own action used to lose a turn to that same action's status tick, so a 1-turn stun was free.
 */

type Hold = 'stunned' | 'paralysis';
const HOLDS: [Hold, number][] = [['stunned', 1], ['stunned', 2], ['stunned', 3], ['paralysis', 1], ['paralysis', 3]];

function scene(manifest?: unknown) {
  const map = new GameMap(14, 14, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 5 }, mana: 4, maxMana: 10, stats: { hp: 90, maxHp: 90, attack: 5, defense: 0 } });
  const engine = new GameEngine({ map, player: hero, floor: 1, seed: 11, ...(manifest ? { manifest: manifest as never } : {}) });
  return { engine, hero, map };
}

/** An action that does `effect` to the hero and spends `cost` energy. */
const ownAction = (hero: Player, effect: () => void, cost = BASE_ACTION_COST): Action => ({
  actionType: 'TestAction',
  entity: hero,
  perform: () => {
    effect();
    hero.consumeEnergy(cost);
    return { success: true, cost };
  },
});

/** How many Waits in a row are forced passes before one goes through. */
function forcedPasses(engine: GameEngine): number {
  for (let n = 0; n < 10; n++) {
    if (engine.handlePlayerAction(new WaitAction(engine.player)).success) return n;
  }
  throw new Error('the hero never got a turn back');
}

/** A monster far from the hero whose next turn does `effect`, and whose later turns only pass. */
function addCaster(engine: GameEngine, effect: () => void): Monster {
  const caster = new Monster({ id: 'caster', name: 'Caster', position: { x: 11, y: 11 }, stats: { hp: 9, maxHp: 9, attack: 1, defense: 0 }, speed: 100, definitionId: 'caster', aiType: 'melee' });
  let landed = false;
  caster.takeTurn = () => {
    if (!landed) effect();
    landed = true;
    caster.consumeEnergy(BASE_ACTION_COST);
    return { success: true, cost: BASE_ACTION_COST };
  };
  engine.addEntity(caster);
  return caster;
}

/** The hero steps east onto ice and slides into a wall. */
function splatOnIce(pace?: 'haste' | 'slow') {
  const made = scene();
  if (pace) made.hero.statusManager.applyStatus(pace, 10);
  made.map.setTile(5, 5, TILES.WALL);
  made.engine.surfaces.setSurface(4, 5, 'ice_sheet', 20, 1);
  const step = made.engine.handlePlayerAction(new MovementAction(made.hero, 1, 0));
  expect(step.success).toBe(true);
  expect(made.engine.messages.find((m) => m.includes('WALL SPLAT'))).toContain('is stunned');
  return made;
}

describe('a hold the hero takes during their own action', () => {
  it('a slide on ice into a wall costs the next turn, and only that one', () => {
    const { engine, hero } = splatOnIce();

    const next = engine.handlePlayerAction(new WaitAction(hero));
    expect(next).toMatchObject({ success: false, message: 'You are stunned!' });
    expect(forcedPasses(engine)).toBe(0);
  });

  it('a wall-splat stun still costs its turn after a save and load', () => {
    const { engine } = deserializeGame(serializeGame(splatOnIce().engine));

    expect(forcedPasses(engine)).toBe(1);
  });

  it('the Tier 2 overflow that "stuns for 1 turn" costs 1 turn', () => {
    const tier = COTW_MAGIC.overflow!.tiers[1];
    const stun = tier.outcomes.find((o) => o.kind === 'status')!;
    const { engine, hero } = scene({
      id: 'test_pack', name: 'Test Pack', version: '1.0.0', description: '', dungeonFloors: 10, monsters: [], items: [],
      spells: [{
        id: 'test_burst', name: 'Test Burst', school: 'Combat', manaCost: 10, element: 'fire', range: 5, basePower: 1, areaOfEffect: 0,
        reflects: false, targetType: 'ray', targetingMode: 'ray', description: '', effects: [{ type: 'damage', amount: 1, element: 'fire' }],
      }],
      magic: { overflow: { ...COTW_MAGIC.overflow!, tiers: [{ ...tier, outcomes: [stun] }] } },
    });

    expect(engine.handlePlayerAction(new CastSpellAction(hero, 'test_burst', 3, 9)).success).toBe(true);

    expect(engine.messages.some((m) => m.includes('stuns Hero for 1 turn'))).toBe(true);
    expect(forcedPasses(engine)).toBe(1);
  });

  it.each(HOLDS)('%s for %i costs exactly that many turns', (type, turns) => {
    const { engine, hero } = scene();
    engine.handlePlayerAction(ownAction(hero, () => hero.statusManager.applyStatus(type, turns)));
    expect(forcedPasses(engine)).toBe(turns);
  });

  it.each(['haste', 'slow'] as const)('a wall splat costs 1 turn under %s', (pace) => {
    expect(forcedPasses(splatOnIce(pace).engine)).toBe(1);
  });

  it('one landed by an action that then throws costs its turns', () => {
    allowIsolatedFailures();
    const { engine, hero } = scene();
    const result = engine.handlePlayerAction(ownAction(hero, () => {
      hero.statusManager.applyStatus('stunned', 2);
      throw new Error('test');
    }));
    expect(result).toMatchObject({ pipelineError: true, cost: 0 });
    expect(forcedPasses(engine)).toBe(2);
  });

  it('one landed by an action whose post-hook throws costs its turns', () => {
    allowIsolatedFailures();
    const { engine, hero } = scene();
    engine.actionPipeline.registerHooks([{ id: 'throws', phase: 'post', actionType: 'TestAction', execute: () => { throw new Error('test'); } }]);
    const result = engine.handlePlayerAction(ownAction(hero, () => hero.statusManager.applyStatus('stunned', 2)));
    expect(result).toMatchObject({ pipelineError: true, cost: BASE_ACTION_COST });
    expect(forcedPasses(engine)).toBe(2);
  });

  it('one landed by a free action costs its turns too, not one more', () => {
    const { engine, hero } = scene();
    engine.handlePlayerAction(ownAction(hero, () => hero.statusManager.applyStatus('stunned', 2), 0));
    expect(forcedPasses(engine)).toBe(2);
  });

  it('every other status the action lands still ticks with it', () => {
    const { engine, hero } = scene();
    engine.handlePlayerAction(ownAction(hero, () => {
      for (const type of ['stunned', 'poison', 'haste', 'slow', 'blindness'] as const) hero.statusManager.applyStatus(type, 4, 1);
    }));

    expect(Object.fromEntries(hero.statusManager.getAll().map((s) => [s.type, s.duration]))).toEqual({
      stunned: 4, poison: 3, haste: 3, slow: 3, blindness: 3,
    });
    expect(hero.hp).toBe(89);
  });
});

describe('a hold a monster lands on the hero', () => {
  it.each(HOLDS)('%s for %i, landed on its turn, costs exactly that many turns', (type, turns) => {
    const { engine, hero } = scene();
    addCaster(engine, () => hero.statusManager.applyStatus(type, turns));
    for (let i = 0; i < 5 && !hero.statusManager.hasStatus(type); i++) engine.handlePlayerAction(new WaitAction(hero));
    expect(hero.statusManager.getStatus(type)?.duration).toBe(turns);
    expect(forcedPasses(engine)).toBe(turns);
  });

  // A dialog put the monster's turn off: it moves inside the hero's call, before the action, which still runs.
  it.each([
    ['costs its turns', 0, 3],
    ['costs no more for a shorter hold the action lands over it', 1, 3],
    ['costs no more for an equal hold the action lands over it', 3, 3],
    ['costs the turns of a longer hold the action lands over it', 4, 4],
  ])('landed just before the action, %s', (_name, own, passes) => {
    const { engine, hero } = scene();
    addCaster(engine, () => hero.statusManager.applyStatus('stunned', 3)).energy = BASE_ACTION_COST;
    hero.energy = 0;
    engine.handlePlayerAction(ownAction(hero, () => { if (own > 0) hero.statusManager.applyStatus('stunned', own); }));
    expect(forcedPasses(engine)).toBe(passes);
  });
});
