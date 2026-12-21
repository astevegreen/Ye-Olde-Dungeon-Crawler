import { describe, it, expect } from 'vitest';
import { GameEngine, GameMap, Monster, Player, TILES, type SpellDefinition } from '../../engine';
import { TargetingOverlay, aimCardHtml, type SpellbookEntry } from '../targeting-overlay';

// The aim opened on whichever foe the floor listed first, often one across the room, while a
// wolf stood two steps away (playtest, 18 Oct). It opens on the nearest foe in sight.
describe('the aim reticle as it opens', () => {
  const spell = { id: 'bolt', name: 'Bolt', element: 'fire', manaCost: 3, range: 6, reflects: false, targetType: 'ray', targetingMode: 'ray', areaOfEffect: 0, effects: [] } as unknown as SpellDefinition;
  const entry: SpellbookEntry = { key: '1', type: 'spell', id: 'bolt', name: 'Bolt', spellDef: spell };
  const foe = (id: string, x: number, y: number) =>
    new Monster({ id, name: id, position: { x, y }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 0 } });

  it('sits on the nearest foe in sight, not the first one listed', () => {
    const map = GameMap.createBoxRoom(14, 14);
    const engine = new GameEngine({ map, player: new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 2 } }), floor: 1 });
    map.addEntity(foe('far', 6, 2));
    map.addEntity(foe('near', 4, 3));
    engine.updateFov();

    const overlay = new TargetingOverlay();
    overlay.startTargeting(entry, engine);
    expect([overlay.reticleX, overlay.reticleY]).toEqual([4, 3]);
  });

  function opensAt(foes: Array<[number, number]>, fountains: Array<[number, number]> = []) {
    const map = GameMap.createBoxRoom(20, 20);
    for (const [x, y] of fountains) map.setTile(x, y, { ...TILES.WALL, type: 'fountain', transparent: true });
    const engine = new GameEngine({ map, player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }), floor: 1, fovRadius: 12 });
    foes.forEach(([x, y], i) => map.addEntity(foe(`foe${i}`, x, y)));
    engine.updateFov();
    for (const [x, y] of foes) expect(engine.fov.isVisible(x, y), `the foe at ${x},${y} is in sight`).toBe(true);
    const overlay = new TargetingOverlay();
    overlay.startTargeting(entry, engine);
    return { overlay, engine, at: [overlay.reticleX, overlay.reticleY] };
  }

  // Enter sent the arrow into the fountain or corner before the nearest foe (AI playtest rounds 7-8).
  it('passes over a nearer foe behind a fountain for one the bolt reaches', () => {
    expect(opensAt([[8, 5], [5, 10]], [[7, 5]]).at).toEqual([5, 10]);
  });

  it('opens on the nearest when it reaches none, and the card says why', () => {
    const { overlay, engine, at } = opensAt([[13, 5], [5, 14]]);
    expect(at).toEqual([13, 5]);
    expect(aimCardHtml(engine, entry, 13, 5)).toContain('Falls short: out of range');
    overlay.close();
  });
});
