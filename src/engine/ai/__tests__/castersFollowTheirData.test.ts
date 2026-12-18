import { afterEach, describe, expect, it, vi } from 'vitest';
import { cotwManifest } from '../../../content/cotw';
import { CastSpellAction } from '../../actions/spell-actions';
import { WaitAction } from '../../actions/wait';
import type { MonsterDefinition, MonsterSpellPreference } from '../../bestiary/monsterDefinitions';
import { createScaledMonster } from '../../dungeon/spawner';
import { GameEngine } from '../../engine';
import type { Monster } from '../../entities/monster';
import { Player } from '../../entities/player';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { deserializeGame, serializeGame } from '../../storage/serializer';
import { MonsterAI } from '../behaviorTree';
import { castWouldReach } from '../perception';

/**
 * Owner, 16 Dec: "Casters follow their data: the bosses cast both spells, and the six casters wait
 * the turns they declare." Every cast reset the wait to 2 whatever the monster declared (CON-2), and
 * a first preference that always applied hid the ones after it (CON-1).
 */

const HERO = { x: 4, y: 5 };
const CASTER = { x: 7, y: 5 };
const def = (id: string) => cotwManifest.monsters.find((m) => m.id === id)!;

/** Hero and caster three tiles apart, each on its own rock in a chasm: spells cross, nobody walks. */
function arena(monsterDef: MonsterDefinition, seed = 7, aiType?: string) {
  const map = new GameMap(12, 11, TILES.CHASM);
  map.setTile(HERO.x, HERO.y, TILES.FLOOR);
  map.setTile(CASTER.x, CASTER.y, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: HERO, stats: { hp: 1e6, maxHp: 1e6, attack: 1, defense: 0 } });
  const engine = new GameEngine({ map, player, seed, manifest: cotwManifest });
  engine.registries.monsters.register(monsterDef);
  const monster = createScaledMonster({ ...monsterDef, aiType: aiType ?? monsterDef.aiType }, 'caster-1', CASTER, 1);
  monster.aiState = 'hunting';
  engine.addEntity(monster);
  return { engine, monster };
}

/** The two paths that cast: the registry's caster and turret routines. (A legacy caster runs the first.) */
const decide = {
  caster: MonsterAI.decideAction,
  immobile_turret: MonsterAI.decideAction,
};
const ROUTINES = ['caster', 'immobile_turret'] as const;
const aiTypeOf = (routine: (typeof ROUTINES)[number]) => (routine === 'immobile_turret' ? routine : 'caster');

/** What the caster does on each of its own next turns, played through the engine: a spell id, or null. */
function play(engine: GameEngine, monsterTurns: number): (string | null)[] {
  const turns: (string | null)[] = [];
  const spy = vi.spyOn(engine.actionPipeline, 'executeWithHooks');
  while (turns.length < monsterTurns) {
    spy.mockClear();
    engine.handlePlayerAction(new WaitAction(engine.player));
    for (const [action] of spy.mock.calls) {
      if ((action as { actor?: { id: string } }).actor?.id === 'caster-1' || (action as WaitAction).entity?.id === 'caster-1') {
        turns.push(action instanceof CastSpellAction ? action.spellId : null);
      }
    }
  }
  spy.mockRestore();
  return turns;
}

/** Turns from each cast to the next. */
function gaps(turns: (string | null)[]): number[] {
  const at = turns.flatMap((spell, i) => (spell ? [i] : []));
  return at.slice(1).map((turn, i) => turn - at[i]);
}

afterEach(() => vi.restoreAllMocks());

describe('a caster waits the turns it declares between casts', () => {
  it.each([
    ['huldra', 4],
    ['frost_drake', 3],
    ['ancient_wyrm', 3],
    ['troll_wife_warlock', 3],
    ['huldra_hollow_back', 3],
    ['miniboss_frost_warden', 3],
    ['shadow_fiend', 2],
  ])('%s casts at most every %i turns', (id, declared) => {
    expect(def(id).spellCooldown).toBe(declared);
    const { engine } = arena(def(id));
    // A wind-up between two casts only lengthens the gap.
    const seen = gaps(play(engine, 40));
    expect(Math.min(...seen)).toBe(declared);
  });

  const bolt = (spellCooldown?: number): MonsterDefinition => ({
    ...def('huldra'),
    id: 'test_caster',
    spells: ['firebolt'],
    spellPreferences: undefined,
    spellCooldown,
  });
  it.each([
    ['caster', 4, 4],
    ['immobile_turret', 4, 4],
    ['caster', undefined, 2],
    ['immobile_turret', undefined, 2],
  ] as const)('the %s routine, declaring %s, waits %i after a cast, and none after a cast it held back', (routine, declared, expected) => {
    const { engine, monster } = arena(bolt(declared), 7, aiTypeOf(routine));
    const between = { x: 5, y: 5 };

    monster.spellCooldown = 0;
    engine.map.setTile(between.x, between.y, TILES.WALL);
    expect(decide[routine](monster, engine)).not.toBeInstanceOf(CastSpellAction);
    expect(monster.spellCooldown).toBe(0);

    engine.map.setTile(between.x, between.y, TILES.CHASM);
    monster.alert();
    expect(decide[routine](monster, engine)).toBeInstanceOf(CastSpellAction);
    expect(monster.spellCooldown).toBe(expected);
  });

  it('holds across a save made mid-wait: the count left, then the declared gap again', () => {
    const { engine } = arena(def('huldra'));
    let sinceCast = 0;
    while (play(engine, 1)[0] === null) sinceCast++;
    expect(sinceCast).toBeLessThan(5);
    expect(play(engine, 1)).toEqual([null]);

    const { engine: loaded } = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), cotwManifest);

    expect((loaded.map.getEntityById('caster-1') as Monster).spellCooldown).toBe(3);
    expect(play(loaded, 7)).toEqual([null, null, 'slow', null, null, null, 'slow']);
  });
});

describe('a caster casts every spell its preferences allow', () => {
  /** The spells it picks over `n` turns on which it is ready to cast, at a hero suffering `statuses`. */
  function picks(monsterDef: MonsterDefinition, n: number, statuses: string[] = [], decide = MonsterAI.decideAction): string[] {
    const { engine, monster } = arena({ ...monsterDef, telegraphedAbility: undefined });
    for (const type of statuses) engine.player.statusManager.applyStatus({ type, duration: 5 }, [], engine.player, engine);
    return Array.from({ length: n }, () => {
      monster.spellCooldown = 0;
      return (decide(monster, engine) as CastSpellAction).spellId;
    });
  }

  const share = (cast: string[], spellId: string) => cast.filter((spell) => spell === spellId).length / cast.length;

  it.each(['sun_chariot_warden', 'nidhogg', 'miniboss_maw_herald'])('%s casts both its spells, in even shares', (id) => {
    const cast = picks(def(id), 400);
    expect(new Set(cast)).toEqual(new Set(['lightning_bolt', 'firebolt']));
    expect(Math.abs(share(cast, 'lightning_bolt') - 0.5)).toBeLessThan(0.1);
    // Same seed, same fight (§2): a replay sees the same spells.
    expect(picks(def(id), 400)).toEqual(cast);
  });

  it.each(['dark_sorcerer', 'ancient_wyrm'])('%s casts Slow at its declared four in ten, and else either bolt', (id) => {
    expect(def(id).spellPreferences![0]).toEqual({ spellId: 'slow', skipIfTargetHasStatus: 'slow', chance: 0.4 });
    const cast = picks(def(id), 2000);
    expect(Math.abs(share(cast, 'slow') - 0.4)).toBeLessThan(0.04);
    expect(Math.abs(share(cast, 'firebolt') - 0.3)).toBeLessThan(0.04);
    expect(Math.abs(share(cast, 'lightning_bolt') - 0.3)).toBeLessThan(0.04);
    // A slowed hero is not slowed again.
    expect(new Set(picks(def(id), 200, ['slow']))).toEqual(new Set(['firebolt', 'lightning_bolt']));
  });

  it('the Wyrm’s Slow lands on the hero in a played fight', () => {
    const { engine } = arena(def('ancient_wyrm'));
    let turns = 0;
    while (play(engine, 1)[0] !== 'slow' && turns < 60) turns++;
    expect(turns).toBeLessThan(60);
    expect(engine.player.statusManager.hasStatus('slow')).toBe(true);
  });

  const casters = cotwManifest.monsters.filter((m) => m.spells?.length || m.spellPreferences?.length);

  it.each(casters.map((m) => [m.id, m] as const))('%s: prefers only spells it knows, and casts every spell it knows', (_id, m) => {
    const known = m.spells ?? [];
    expect(known).toEqual(expect.arrayContaining(m.spellPreferences?.map((p) => p.spellId) ?? []));
    const hinders = cotwManifest.spells!.filter((s) => known.includes(s.id)).flatMap((s) => s.statusAffliction?.type ?? []);
    const cast = new Set([...picks(m, 100), ...picks(m, 100, hinders)]);
    expect([...cast].sort()).toEqual([...known].sort());
  });

  it('the Warden mixes them between wind-ups in a played fight', () => {
    const { engine } = arena(def('sun_chariot_warden'));
    expect(new Set(play(engine, 80))).toEqual(new Set(['lightning_bolt', 'firebolt', null]));
  });

  const prefers = (...spellPreferences: MonsterSpellPreference[]): MonsterDefinition => ({
    ...def('dark_sorcerer'),
    id: 'test_caster',
    spellPreferences,
  });

  it.each<[string, MonsterSpellPreference[], string[]]>([
    ['three that always apply', [{ spellId: 'slow' }, { spellId: 'firebolt' }, { spellId: 'lightning_bolt' }], ['firebolt', 'lightning_bolt', 'slow']],
    ['a chance listed after one that always applies', [{ spellId: 'firebolt' }, { spellId: 'slow', chance: 0.5 }], ['firebolt', 'slow']],
    ['a condition that holds, first', [{ spellId: 'slow', skipIfTargetHasStatus: 'slow' }, { spellId: 'firebolt' }], ['slow']],
    ['one that names a spell it does not know', [{ spellId: 'cold_ray' }, { spellId: 'firebolt' }], ['firebolt']],
  ])('%s', (_name, preferences, expected) => {
    for (const routine of ROUTINES) {
      const cast = picks({ ...prefers(...preferences), aiType: aiTypeOf(routine) }, 60, [], decide[routine]);
      expect([...new Set(cast)].sort(), routine).toEqual(expected);
    }
  });

  /** A corner where a straight bolt clips a wall and only the bouncing lightning reaches the hero. */
  function atCorner(monsterDef: MonsterDefinition, routine: (typeof ROUTINES)[number] = 'caster') {
    const { engine, monster } = arena({ ...monsterDef, telegraphedAbility: undefined }, 7, aiTypeOf(routine));
    expect(engine.map.moveEntity(monster, 3, 4)).toBe(true);
    expect(engine.map.moveEntity(engine.player, 8, 6)).toBe(true);
    engine.map.setTile(7, 5, TILES.WALL);
    engine.map.setTile(5, 6, TILES.WALL);
    expect(castWouldReach(engine, monster, 'lightning_bolt', engine.player.position)).toBe(true);
    expect(castWouldReach(engine, monster, 'firebolt', engine.player.position)).toBe(false);
    // Past its one Slow: that choice is a chance of its own.
    engine.player.statusManager.applyStatus({ type: 'slow', duration: 5 }, [], engine.player, engine);
    monster.spellCooldown = 0;
    return { engine, monster };
  }

  it.each(
    ['sun_chariot_warden', 'nidhogg', 'miniboss_maw_herald', 'dark_sorcerer', 'ancient_wyrm'].flatMap((id) =>
      ROUTINES.map((routine) => [id, routine] as const)
    )
  )('%s, by the %s routine, casts the one bolt that reaches round a corner, with no roll', (id, routine) => {
    const { engine, monster } = atCorner(def(id), routine);
    const roll = vi.spyOn(engine.prng, 'next');
    for (let turn = 0; turn < 12; turn++) {
      monster.spellCooldown = 0;
      const action = decide[routine](monster, engine);
      expect(action).toBeInstanceOf(CastSpellAction);
      expect((action as CastSpellAction).spellId).toBe('lightning_bolt');
    }
    expect(roll).not.toHaveBeenCalled();
  });

  it.each(
    ['malice_weaver', 'dark_sorcerer', 'ancient_wyrm'].flatMap((id) => ROUTINES.map((routine) => [id, routine] as const))
  )('%s, by the %s routine, rolls no Slow that would not reach round a corner', (id, routine) => {
    const { engine, monster } = atCorner(def(id), routine);
    engine.player.statusManager.removeStatus('slow');
    expect(castWouldReach(engine, monster, 'slow', engine.player.position)).toBe(false);
    // Every chance roll would pick Slow.
    vi.spyOn(engine.prng, 'next').mockReturnValue(0);
    for (let turn = 0; turn < 12; turn++) {
      monster.spellCooldown = 0;
      const action = decide[routine](monster, engine);
      expect(action).toBeInstanceOf(CastSpellAction);
      expect((action as CastSpellAction).spellId).toBe('lightning_bolt');
    }
  });

  it('with neither bolt reaching it holds the cast, starts no wait and rolls nothing', () => {
    const { engine, monster } = atCorner(prefers({ spellId: 'firebolt' }, { spellId: 'cold_ray' }));
    monster.spells = ['firebolt', 'cold_ray'];
    const roll = vi.spyOn(engine.prng, 'next');
    expect(MonsterAI.decideAction(monster, engine)).not.toBeInstanceOf(CastSpellAction);
    expect(monster.spellCooldown).toBe(0);
    expect(roll).not.toHaveBeenCalled();
  });

  it('a list with a single choice rolls nothing, so other casters’ fights are unchanged', () => {
    const only = prefers({ spellId: 'slow', skipIfTargetHasStatus: 'slow' }, { spellId: 'firebolt' });
    // Without its wind-up, which rolls its own chance.
    const { engine, monster } = arena({ ...only, telegraphedAbility: undefined });
    engine.player.statusManager.applyStatus({ type: 'slow', duration: 5 }, [], engine.player, engine);
    monster.spellCooldown = 0;
    const roll = vi.spyOn(engine.prng, 'next');
    expect((MonsterAI.decideAction(monster, engine) as CastSpellAction).spellId).toBe('firebolt');
    expect(roll).not.toHaveBeenCalled();
  });
});
