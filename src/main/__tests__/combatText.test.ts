import { describe, it, expect, vi } from 'vitest';
import { Monster, type GameEngine } from '../../engine';
import { CombatTextTracker } from '../combatText';

const monster = (id: string, hp: number, x = 3, y = 4): Monster =>
  new Monster({ id, name: id, position: { x, y }, stats: { hp, maxHp: 100, attack: 0, defense: 0 } });

function fakeEngine(playerHp: number, monsters: Monster[]) {
  const player = { id: 'hero', hp: playerHp, x: 1, y: 2 };
  const engine = { player, map: { getAllEntities: () => [player, ...monsters] } };
  return { engine: engine as unknown as GameEngine, player, monsters };
}

const sink = () => ({ spawnDamage: vi.fn(), spawnHeal: vi.fn() });

describe('CombatTextTracker', () => {
  it('draws nothing for what was already on the map when the run started', () => {
    const { engine } = fakeEngine(20, [monster('wolf', 10)]);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    const out = sink();
    tracker.update(engine, out);
    expect(out.spawnDamage).not.toHaveBeenCalled();
    expect(out.spawnHeal).not.toHaveBeenCalled();
  });

  it("shows the hero's damage, marked critical when a crit landed, and healing", () => {
    const { engine, player } = fakeEngine(20, []);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    const out = sink();
    player.hp = 15;
    tracker.markCritical('hero');
    tracker.update(engine, out);
    expect(out.spawnDamage).toHaveBeenCalledWith(1, 2, 5, { isPlayer: true, isCrit: true });
    player.hp = 18;
    tracker.update(engine, out);
    expect(out.spawnHeal).toHaveBeenCalledWith(1, 2, 3);
  });

  it('forgets critical marks after a pass', () => {
    const wolf = monster('wolf', 10);
    const { engine } = fakeEngine(20, [wolf]);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    tracker.markCritical('wolf');
    tracker.update(engine, sink());
    wolf.hp = 6;
    const out = sink();
    tracker.update(engine, out);
    expect(out.spawnDamage).toHaveBeenCalledWith(3, 4, 4, { isPlayer: false, isCrit: false });
  });

  it('forgets a critical marked before a new run, so a reused id draws plain', () => {
    const wolf = monster('wolf', 10);
    const { engine } = fakeEngine(20, [wolf]);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    tracker.markCritical('wolf');
    tracker.reset(engine);
    wolf.hp = 6;
    const out = sink();
    tracker.update(engine, out);
    expect(out.spawnDamage).toHaveBeenCalledWith(3, 4, 4, { isPlayer: false, isCrit: false });
  });

  it('shows a killing blow at the tile the monster was last seen, once', () => {
    const wolf = monster('wolf', 7, 5, 6);
    const { engine } = fakeEngine(20, [wolf]);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    tracker.markCritical('wolf');
    const out = sink();
    tracker.showKill('wolf', out);
    tracker.showKill('wolf', out);
    expect(out.spawnDamage).toHaveBeenCalledTimes(1);
    expect(out.spawnDamage).toHaveBeenCalledWith(5, 6, 7, { killed: true, isCrit: true });
  });

  it('forgets a monster no longer on the map', () => {
    const wolf = monster('wolf', 7);
    const monsters = [wolf];
    const { engine } = fakeEngine(20, monsters);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    monsters.length = 0;
    tracker.update(engine, sink());
    const out = sink();
    tracker.showKill('wolf', out);
    expect(out.spawnDamage).not.toHaveBeenCalled();
  });

  it('shows a blow on a monster it has not seen yet, and leaves a known one to update()', () => {
    const wolf = monster('wolf', 10);
    const { engine } = fakeEngine(20, [wolf]);
    const tracker = new CombatTextTracker();
    tracker.reset(engine);
    const out = sink();
    tracker.showUnseenBlow({ id: 'wolf', x: 3, y: 4 }, 4, false, out);
    expect(out.spawnDamage).not.toHaveBeenCalled();

    tracker.markCritical('newcomer');
    tracker.showUnseenBlow({ id: 'newcomer', x: 7, y: 8 }, 6, true, out);
    expect(out.spawnDamage).toHaveBeenCalledWith(7, 8, 6, { isPlayer: false, killed: true, isCrit: true });
  });
});
