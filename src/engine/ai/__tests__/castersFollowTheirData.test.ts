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
import { CasterBehavior, MonsterAI } from '../behaviorTree';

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
  const decide = {
    caster: MonsterAI.decideAction,
    immobile_turret: MonsterAI.decideAction,
    'legacy caster': (monster: Monster, engine: GameEngine) => new CasterBehavior().decideAction(monster, engine),
  };

  it.each([
    ['caster', 4, 4],
    ['immobile_turret', 4, 4],
    ['legacy caster', 4, 4],
    ['caster', undefined, 2],
    ['immobile_turret', undefined, 2],
    ['legacy caster', undefined, 2],
  ] as const)('the %s routine, declaring %s, waits %i after a cast, and none after a cast it held back', (routine, declared, expected) => {
    const { engine, monster } = arena(bolt(declared), 7, routine === 'immobile_turret' ? routine : 'caster');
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
  /** The spells it picks over `n` turns on which it is ready to cast. */
  function picks(monsterDef: MonsterDefinition, n: number, seed = 7): string[] {
    const { engine, monster } = arena({ ...monsterDef, telegraphedAbility: undefined }, seed);
    return Array.from({ length: n }, () => {
      monster.spellCooldown = 0;
      return (MonsterAI.decideAction(monster, engine) as CastSpellAction).spellId;
    });
  }

  it.each(['sun_chariot_warden', 'nidhogg', 'miniboss_maw_herald'])('%s casts both its spells, in even shares', (id) => {
    const cast = picks(def(id), 400);
    expect(new Set(cast)).toEqual(new Set(['lightning_bolt', 'firebolt']));
    const bolts = cast.filter((spell) => spell === 'lightning_bolt').length;
    expect(bolts).toBeGreaterThan(150);
    expect(bolts).toBeLessThan(250);
    // Same seed, same fight (§2): a replay sees the same spells.
    expect(picks(def(id), 400)).toEqual(cast);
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
    expect([...new Set(picks(prefers(...preferences), 60))].sort()).toEqual(expected);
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
