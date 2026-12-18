import { afterEach, describe, expect, it } from 'vitest';
import { cotwManifest } from '../../../content/cotw';
import { createScaledMonster } from '../../dungeon/spawner';
import { flightRecorder } from '../../debug/flightRecorder';
import { Item } from '../../items/item';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Monster } from '../monster';
import { Player } from '../player';

const sorcerer = cotwManifest.monsters.find((m) => m.id === 'dark_sorcerer')!;

describe('a monster as it starts', () => {
  afterEach(() => flightRecorder.clear());

  it('made from its definition (a vault guard, a summon, a raised foe) waits its spell cooldown as a spawned one does', () => {
    expect(sorcerer.spellCooldown).toBeGreaterThan(0);
    const spawned = createScaledMonster(sorcerer, 'spawned', { x: 1, y: 1 }, 1);
    const engine = new GameEngine({ map: new GameMap(5, 5, TILES.FLOOR), player: new Player({ id: 'hero', name: 'Hero', position: { x: 0, y: 0 } }), manifest: cotwManifest });
    const made = Monster.createFromDefinition(sorcerer.id, 'made', { x: 2, y: 2 }, engine.registries);

    expect(spawned.spellCooldown).toBe(sorcerer.spellCooldown);
    expect(made.spellCooldown).toBe(sorcerer.spellCooldown);
  });

  it('keeps starting loot its pack would refuse, and records the content bug', () => {
    const anvil = new Item({ id: 'anvil-1', name: 'Anvil', category: 'misc', weight: 10_000_000, bulk: 10_000_000 });

    const monster = new Monster({
      id: 'carrier',
      name: 'Carrier',
      position: { x: 1, y: 1 },
      stats: { hp: 10, maxHp: 10, attack: 1, defense: 0 },
      items: [anvil],
    });

    expect(monster.getItems()).toContain(anvil);
    const warnings = flightRecorder.getEvents().filter((e) => e.type === 'warning' && e.summary.includes('anvil-1'));
    expect(warnings).toHaveLength(1);
  });
});
