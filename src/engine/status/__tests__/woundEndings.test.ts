import { describe, expect, it } from 'vitest';
import { fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { SpellPipeline } from '../../magic/spellPipeline';
import { MeleeAttackAction, WindUpExecuteAction } from '../../actions/combat';
import { BashDoorAction } from '../../actions/door';
import { applyImpulse } from '../../combat/impulse';
import { TrapInstance } from '../../dungeon/traps';
import { HookDispatcher, type HookDescriptor } from '../../hooks/hookDispatcher';
import type { Faction } from '../../types';

/** A raider with HP to spare at (6, 5), one tile east of the hero, and a watcher beside it. */
function scene(status?: string, faction: Faction = 'hostile', hp = 150) {
  const map = new GameMap(16, 12, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
  const engine = new GameEngine({ map, player: hero, seed: 11, manifest: fixtureManifest });
  const raider = (id: string, x: number, y: number, side: Faction) => {
    const m = Monster.createFromDefinition('raider', id, { x, y }, engine.registries);
    m.maxHp = m.hp = hp;
    m.setFaction(side);
    engine.addEntity(m);
    return m;
  };
  const bearer = raider('bearer', 6, 5, faction);
  // What the bearer's burst falls on: a foe of its own.
  const watcher = raider('watcher', 6, 6, faction === 'player' ? 'hostile' : 'player');
  if (status) bearer.statusManager.applyStatus({ type: status, duration: 50 });
  return { engine, map, hero, bearer, watcher };
}

type Scene = ReturnType<typeof scene>;

const proc = (event: HookDescriptor['event'], target: 'attacker' | 'defender'): HookDescriptor =>
  ({ id: `proc_${event}`, event, target, action: { type: 'bonusDamage', amount: 5 } }) as unknown as HookDescriptor;

/** Every way the world wounds a creature other than a blow or a spell's hit. */
const WOUNDS: Array<[string, (s: Scene) => void]> = [
  [
    'a wall splat',
    ({ engine, map, hero, bearer }) => {
      map.setTile(7, 5, TILES.WALL);
      applyImpulse(engine, hero, bearer, 1, 0, 2);
    },
  ],
  ['a pit trap', ({ engine, bearer }) => void new TrapInstance({ id: 't', type: 'pit', x: 6, y: 5 }).trigger(bearer, engine)],
  ['a dart trap', ({ engine, bearer }) => void new TrapInstance({ id: 't', type: 'arrow', x: 6, y: 5 }).trigger(bearer, engine)],
  [
    'a door that holds',
    ({ engine, map, bearer }) => {
      map.setTile(7, 5, { ...TILES.DOOR_CLOSED, locked: true, lockDifficulty: 99 });
      new BashDoorAction(bearer, 7, 5).perform(engine);
    },
  ],
  [
    'burning ground',
    ({ engine }) => {
      engine.surfaces.laySurface(engine, 6, 5, 'fire', 5);
      engine.surfaces.tick(engine);
    },
  ],
  [
    'burning gas',
    ({ engine }) => {
      engine.surfaces.layGas(engine, 6, 5, 'fire_storm', 5);
      engine.surfaces.tick(engine);
    },
  ],
  [
    "a hook's bonus damage",
    ({ engine, bearer, watcher }) => {
      watcher.hooks.push(proc('onHit', 'defender'));
      HookDispatcher.dispatch('onHit', { engine, attacker: watcher, defender: bearer, damage: 0 });
    },
  ],
];

const said = (engine: GameEngine, line: string) => engine.messages.filter((m) => m === line).length;
const onMap = (s: Scene, id: string) => s.map.getEntityById(id) !== null;
const WAKES = 'Raider takes up arms again!';

describe('any wound a creature survives sets off its struck endings', () => {
  it.each(WOUNDS)('%s ends the peace, once', (_name, wound) => {
    const s = scene('pacified');
    wound(s);

    expect(s.bearer.hp).toBeLessThan(s.bearer.maxHp);
    expect(s.bearer.statusManager.hasStatus('pacified')).toBe(false);
    expect(said(s.engine, WAKES)).toBe(1);
  });

  it.each(WOUNDS)('%s bursts a creature that bursts when struck', (_name, wound) => {
    const s = scene('spirit_burst', 'player');
    wound(s);

    expect(onMap(s, 'bearer')).toBe(false);
    expect(s.watcher.maxHp - s.watcher.hp).toBe(7);
  });

  it.each(WOUNDS)('%s takes and rolls the same from a creature with no such status', (_name, wound) => {
    const bare = scene();
    const bearing = scene('pacified');
    wound(bare);
    wound(bearing);

    expect(bare.bearer.hp).toBe(bearing.bearer.hp);
    expect(bare.engine.prng.getState()).toBe(bearing.engine.prng.getState());
    expect(bare.engine.messages).toEqual(bearing.engine.messages.filter((m) => m !== WAKES));
  });

  it.each(WOUNDS.filter(([name]) => name.startsWith('burning')))('%s that does no harm leaves the peace', (_name, wound) => {
    const s = scene('pacified');
    s.bearer.elementalResistances.fire = 'immune';
    wound(s);

    expect(s.bearer.hp).toBe(s.bearer.maxHp);
    expect(s.bearer.statusManager.hasStatus('pacified')).toBe(true);
  });

  it.each(WOUNDS)('%s that kills wakes nobody', (_name, wound) => {
    const s = scene('pacified');
    s.bearer.hp = 1;
    wound(s);

    expect(s.bearer.isAlive()).toBe(false);
    expect(said(s.engine, WAKES)).toBe(0);
  });
});

describe('a blow and a spell still set them off once', () => {
  const BLOWS: Array<[string, (s: Scene) => void]> = [
    [
      'melee',
      ({ engine, hero, bearer }) => {
        for (let i = 0; i < 30 && bearer.hp === bearer.maxHp; i++) new MeleeAttackAction(hero, bearer).perform(engine);
      },
    ],
    [
      'a spell',
      ({ engine, hero, bearer }) =>
        SpellPipeline.applyDamageEffect(engine, { ...fixtureManifest.spells![0], areaOfEffect: 0 }, hero, bearer, { type: 'damage', amount: 3, element: 'physical' }),
    ],
    [
      'a wind-up',
      ({ engine, bearer, watcher }) =>
        void new WindUpExecuteAction(watcher, { x: bearer.x, y: bearer.y }, 'Slam').perform(engine),
    ],
  ];

  it.each(BLOWS)('%s', (_name, blow) => {
    const s = scene('pacified');
    blow(s);

    expect(s.bearer.hp).toBeLessThan(s.bearer.maxHp);
    expect(said(s.engine, WAKES)).toBe(1);
  });

  it('a blow whose striker dies of the answer', () => {
    const s = scene('pacified');
    s.bearer.hooks.push(proc('onDamageTaken', 'attacker'));
    s.watcher.hp = 1;
    for (let i = 0; i < 30 && s.watcher.isAlive(); i++) new MeleeAttackAction(s.watcher, s.bearer).perform(s.engine);

    expect(s.watcher.isAlive()).toBe(false);
    expect(said(s.engine, WAKES)).toBe(1);
  });

  it('a wind-up the hero survives only by a last stand throws no one', () => {
    const s = scene();
    s.hero.perkModifiers.push({ id: 'perk:stand', name: 'Stand', alignment: 'positive', category: 'blessed', lastStandPerFloor: true });
    s.hero.hp = 1;
    new WindUpExecuteAction(s.bearer, { x: 5, y: 5 }, 'Slam', 2.2, { pushImpulse: 2 }).perform(s.engine);

    expect(s.hero.hp).toBe(1);
    expect(said(s.engine, 'Hero will not fall here! (Stand)')).toBe(1);
    expect({ x: s.hero.x, y: s.hero.y }).toEqual({ x: 5, y: 5 });
  });

  it('a blow whose proc wounds too bursts a decoy once', () => {
    const s = scene('spirit_burst', 'player');
    s.watcher.hooks.push(proc('onHit', 'defender'));
    for (let i = 0; i < 30 && onMap(s, 'bearer'); i++) new MeleeAttackAction(s.watcher, s.bearer).perform(s.engine);

    expect(onMap(s, 'bearer')).toBe(false);
    expect(s.watcher.maxHp - s.watcher.hp).toBe(7);
  });
});

describe('endings that wound', () => {
  it('two that stand together set each other off once each', () => {
    const s = scene('spirit_burst', 'player');
    s.watcher.statusManager.applyStatus({ type: 'spirit_burst', duration: 50 });
    s.engine.surfaces.laySurface(s.engine, 6, 5, 'fire', 5);
    s.engine.surfaces.tick(s.engine);

    expect(onMap(s, 'bearer')).toBe(false);
    expect(onMap(s, 'watcher')).toBe(false);
  });

  it('one shoved over a trap bursts there and is not pushed on', () => {
    const s = scene('spirit_burst', 'player');
    s.map.addTrap(new TrapInstance({ id: 't', type: 'pit', x: 7, y: 5 }));
    const pushed = applyImpulse(s.engine, s.hero, s.bearer, 1, 0, 3);

    expect(pushed.distanceTraveled).toBe(1);
    expect(s.map.getAllEntities()).not.toContain(s.bearer);
  });
});
