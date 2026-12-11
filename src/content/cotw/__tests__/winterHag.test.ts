import { describe, it, expect } from 'vitest';
import { CastSpellAction, GameEngine, GameMap, Player, TILES, createScaledMonster } from '../../../engine';
import { COTW_SPELLS } from '../spells';
import { RIME_HOLLOWS_MONSTERS } from '../monsters';
import { cotwManifest } from '../index';

/** Owner, 10 Dec: "Hag-only ray at 8": the Winter Hag's Cold Ray hits for 8, the hero's still for 14. */
describe('the Winter Hag’s Cold Ray', () => {
  const hagDef = RIME_HOLLOWS_MONSTERS.find((m) => m.id === 'winter_hag')!;

  it('is her own spell, and the hero’s Cold Ray keeps its 14', () => {
    expect(hagDef.spells).toEqual(['slow', 'hag_cold_ray']);
    expect(hagDef.spellPreferences?.map((p) => p.spellId)).toEqual(['slow', 'hag_cold_ray']);
    const amount = (id: string) => COTW_SPELLS.find((s) => s.id === id)!.effects![0];
    expect(amount('hag_cold_ray')).toMatchObject({ type: 'damage', amount: 8, element: 'cold' });
    expect(amount('cold_ray')).toMatchObject({ type: 'damage', amount: 14, element: 'cold' });
  });

  it('takes 8 from the hero on floor 10, whatever the hero’s defence', () => {
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 5 }, stats: { hp: 100, maxHp: 100, attack: 10, defense: 40 } });
    const engine = new GameEngine({ map: new GameMap(12, 12, TILES.FLOOR), player: hero, floor: 10, manifest: cotwManifest });
    const hag = createScaledMonster(hagDef, 'hag-1', { x: 6, y: 5 }, 10);
    engine.map.addEntity(hag);
    new CastSpellAction(hag, 'hag_cold_ray', hero.x, hero.y, undefined, false).perform(engine);
    expect(hero.hp).toBe(92);
  });
});
