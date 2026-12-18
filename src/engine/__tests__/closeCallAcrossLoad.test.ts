import { describe, it, expect } from 'vitest';
import { GameMap } from '../grid/map';
import { TILES } from '../grid/tile';
import { Player } from '../entities/player';
import { GameEngine } from '../engine';
import { WaitAction } from '../actions/wait';
import { serializeGame, deserializeGame } from '../storage/serializer';

const closeCalls = (engine: GameEngine) => engine.discoveryEvents.filter((e) => e.type === 'close_call').length;

describe('close-call discovery across a load', () => {
  it('a load inside the 10-turn cooldown logs no second close call', () => {
    const map = new GameMap(10, 10, TILES.FLOOR);
    const player = new Player({ id: 'hero-cc', name: 'Hero', position: { x: 2, y: 2 }, stats: { hp: 2, maxHp: 40, attack: 3, defense: 1 } });
    const engine = new GameEngine({ map, player });

    engine.handlePlayerAction(new WaitAction(engine.player));
    expect(closeCalls(engine)).toBe(1);

    const loaded = deserializeGame(serializeGame(engine)).engine;
    loaded.player.hp = 2;
    loaded.handlePlayerAction(new WaitAction(loaded.player));
    expect(closeCalls(loaded)).toBe(1);

    // Past the cooldown, the next close call is logged again.
    for (let i = 0; i < 11; i++) {
      loaded.player.hp = 2;
      loaded.handlePlayerAction(new WaitAction(loaded.player));
    }
    expect(closeCalls(loaded)).toBe(2);
  });
});
