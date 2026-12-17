import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { Player } from '../../entities/player';
import { resolveLastFloor } from '../../actions/stairs';
import { cotwManifest } from '../../../content/cotw';

function setup() {
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 2 } });
  const engine = new GameEngine({ map: GameMap.createBoxRoom(14, 14), player, seed: 11, manifest: cotwManifest, floor: 1 });
  const news = () => engine.discoveryEvents.filter((e) => e.type === 'floor_transition').map((e) => e.text);
  return { engine, player, news };
}

describe('arriving on a floor', () => {
  it('the hero climbs back to the stairs they went down by, and stands below them in town', () => {
    const { engine, player } = setup();
    engine.changeFloor(0);
    engine.changeFloor(2);
    engine.changeFloor(3);
    engine.changeFloor(2);
    expect(engine.map.getTile(player.x, player.y)?.type).toBe('stairs_down');
    engine.changeFloor(0);
    expect(engine.map.getTile(player.x, player.y - 1)?.type).toBe('stairs_down');
    engine.changeFloor(3);
    expect(engine.map.getTile(player.x, player.y)?.type).toBe('stairs_up');
  });

  it('the discovery feed and the log tell of it: home, down, up, and the last floor', () => {
    const { engine, news } = setup();
    const last = resolveLastFloor(engine);
    for (const floor of [0, 2, 1, last]) engine.changeFloor(floor);
    expect(news()).toEqual([
      `Returned to ${cotwManifest.town?.name}.`,
      'Descended into Dungeon Level 2.',
      'Ascended to Dungeon Level 1.',
      `Breached the final lair on Dungeon Level ${last}!`,
    ]);
    expect(engine.messages).toEqual(expect.arrayContaining([
      `You climb up into the light of ${cotwManifest.town?.name}, haven of adventurers.`,
      'You descend into the cold darkness of Floor 2...',
      'You climb back up to Floor 1.',
      cotwManifest.quest?.bossLairTitle,
    ]));
  });
});
