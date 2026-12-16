import { describe, it, expect, vi } from 'vitest';
import { GameEngine, GameMap, MemoryStorage, MovementAction, Player, TILES } from '../../engine';
import { InputHandler } from '../../rendering/input-handler';
import { SettingsManager } from '../settings/settingsManager';
import { formatGroundStatus } from '../sidebar/sidebarModel';

// The sidebar tells a hero on stairs which keys climb; each key it names must really do it,
// up stairs and down (an "up" hint once named `<`, which is Quick-Loot).

/** The key events for a name in a hint such as "[>]" or "[Enter]". */
function eventFor(name: string): { code: string; key: string; shiftKey: boolean } {
  if (name === '>') return { code: 'Period', key: '>', shiftKey: true };
  if (name === 'Enter') return { code: 'Enter', key: 'Enter', shiftKey: false };
  throw new Error(`the stairs hint names [${name}], which this test cannot press`);
}

it("the message on stepping onto up stairs names '>' (not '<', which quick-loots)", () => {
  const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 4 } }), floor: 2 });
  engine.map.setTile(5, 5, TILES.STAIRS_UP);
  new MovementAction(engine.player, 0, 1).perform(engine);
  expect(engine.messages.some((m) => m.includes("Press '>' or [Enter] to ascend"))).toBe(true);
});

describe.each([
  ['down', TILES.STAIRS_DOWN, 2, 3],
  ['up', TILES.STAIRS_UP, 2, 1],
])('the %s stairs hint', (_dir, tile, startFloor, endFloor) => {
  const keysNamed = (): string[] => {
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }), floor: startFloor });
    engine.map.setTile(5, 5, tile);
    const hint = formatGroundStatus(engine, 5, 5).promptText;
    return hint.split('[').slice(1).map((part) => part.slice(0, part.indexOf(']')));
  };

  it('names keys', () => {
    expect(keysNamed().length).toBeGreaterThanOrEqual(2);
  });

  it.each(keysNamed())('[%s] changes the floor in the real input handler', (name) => {
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }), floor: startFloor });
    engine.map.setTile(5, 5, tile);
    const input = new InputHandler(engine, vi.fn(), vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, new SettingsManager(new MemoryStorage()));
    input.enabled = true;
    const ev = eventFor(name);
    input.handleKeyDown({ ...ev, repeat: false, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as KeyboardEvent);
    expect(engine.currentFloor).toBe(endFloor);
    input.destroy();
  });
});
