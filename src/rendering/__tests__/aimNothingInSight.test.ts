import { describe, it, expect, vi } from 'vitest';
import { GameEngine, GameMap, Monster, Player, type SpellDefinition } from '../../engine';
import { TargetingOverlay, type SpellbookEntry } from '../targeting-overlay';

// With no foe in sight the aim opened one tile east, and Enter spent the mana and the turn on
// empty floor (playtest, 16 Dec). The first confirm now says so and costs nothing; the second casts.
const WARNING = 'Nothing in sight. Enter again to cast anyway';

const spellOf = (id: string, effects: Array<{ type: string }>, extra: Partial<SpellDefinition> = {}) =>
  ({ id, name: id, school: 'Combat', element: 'fire', manaCost: 3, range: 6, basePower: 8, reflects: false, targetType: 'ray', targetingMode: 'ray', areaOfEffect: 0, description: '', effects, ...extra }) as unknown as SpellDefinition;

const entryOf = (spellDef: SpellDefinition, type: SpellbookEntry['type'] = 'spell'): SpellbookEntry => ({ key: '1', type, id: spellDef.id, name: spellDef.name, spellDef });

const key = (code: string, repeat = false) => ({ code, repeat, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as KeyboardEvent;

function setup(spellDef: SpellDefinition, withFoe = false) {
  const map = GameMap.createBoxRoom(14, 14);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 4, y: 4 } });
  player.mana = 20;
  player.maxMana = 20;
  const engine = new GameEngine({ map, player, floor: 1 });
  if (withFoe) map.addEntity(new Monster({ id: 'rat', name: 'Rat', position: { x: 8, y: 4 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 0 } }));
  engine.updateFov();
  const dispatch = vi.spyOn(engine.commandBus, 'dispatch').mockReturnValue({ success: true, message: '', data: { cost: 100 } } as never);
  const overlay = new TargetingOverlay();
  overlay.startTargeting(entryOf(spellDef), engine);
  return { engine, overlay, dispatch };
}

const bolt = spellOf('bolt', [{ type: 'damage' }]);

describe('the first confirm with no foe in sight', () => {
  it.each(['Enter', 'Space', 'KeyF'])('%s warns once, free, and leaves the aim open; the next press casts', (code) => {
    const { engine, overlay, dispatch } = setup(bolt);
    const turn = engine.turnCount;

    expect(overlay.handleKeyDown(key(code), engine)).toBe(true);
    expect(engine.messages.at(-1)).toBe(WARNING);
    expect(dispatch).not.toHaveBeenCalled();
    expect(engine.player.mana).toBe(20);
    expect(engine.turnCount).toBe(turn);
    expect(overlay.isOpen).toBe(true);

    overlay.handleKeyDown(key(code), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(overlay.isOpen).toBe(false);
  });

  it('is not repeated, and a held key runs through neither the warning nor the cast', () => {
    const { engine, overlay, dispatch } = setup(bolt);
    const logged = engine.messages.length;
    overlay.handleKeyDown(key('Enter'), engine);
    for (let i = 0; i < 5; i++) overlay.handleKeyDown(key('Enter', true), engine);
    expect(dispatch).not.toHaveBeenCalled();
    expect(engine.messages).toHaveLength(logged + 1);
    expect(overlay.isOpen).toBe(true);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('a repeat before any warning neither warns nor casts', () => {
    const { engine, overlay, dispatch } = setup(bolt);
    const logged = engine.messages.length;
    overlay.handleKeyDown(key('Enter', true), engine);
    expect(dispatch).not.toHaveBeenCalled();
    expect(engine.messages).toHaveLength(logged);
  });

  it('a moved reticle is forgotten when the aim closes: the next aim warns again', () => {
    const { engine, overlay, dispatch } = setup(bolt);
    overlay.handleKeyDown(key('ArrowRight'), engine);
    overlay.close();
    overlay.startTargeting(entryOf(bolt), engine);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).not.toHaveBeenCalled();
    expect(engine.messages.at(-1)).toBe(WARNING);
  });

  it('forgets the warning when the aim closes', () => {
    const { engine, overlay, dispatch } = setup(bolt);
    overlay.handleKeyDown(key('Enter'), engine);
    overlay.close();
    overlay.startTargeting(entryOf(bolt), engine);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).not.toHaveBeenCalled();
    expect(overlay.isOpen).toBe(true);
  });
});

describe('a chosen spot casts at once', () => {
  it('after the reticle is moved by key', () => {
    const { engine, overlay, dispatch } = setup(bolt);
    overlay.handleKeyDown(key('ArrowRight'), engine);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('after the mouse points at another tile', () => {
    const { engine, overlay, dispatch } = setup(bolt);
    overlay.aimAt(7, 6, engine);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('where nothing changes', () => {
  it('a foe in sight: Enter casts at once', () => {
    const { engine, overlay, dispatch } = setup(bolt, true);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(engine.messages).not.toContain(WARNING);
  });

  it('a foe in sight: a held Enter (a repeat as the only press) casts at once', () => {
    const { engine, overlay, dispatch } = setup(bolt, true);
    overlay.handleKeyDown(key('Enter', true), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a wall', [{ type: 'raise_wall' }], 'tile'],
    ['ground left laid', [{ type: 'lay' }], 'tile'],
    ['a blink', [{ type: 'teleport' }], 'tile'],
    ['a summon', [{ type: 'summon' }], 'tile'],
    ['a reveal', [{ type: 'reveal' }], 'tile'],
    ['a heal', [{ type: 'heal' }], 'ray'],
  ])('%s is not meant to hit a foe: Enter casts at once', (_n, effects, targetType) => {
    const { engine, overlay, dispatch } = setup(spellOf('s', effects, { targetType } as Partial<SpellDefinition>));
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(engine.messages).not.toContain(WARNING);
  });

  it.each([
    ['a status', [{ type: 'applyStatus' }]],
    ['a push', [{ type: 'push' }]],
    ['a swap', [{ type: 'swap' }]],
    ['damage with a lay', [{ type: 'damage' }, { type: 'lay' }]],
  ])('%s is meant to hit a foe: the first Enter warns', (_n, effects) => {
    const { engine, overlay, dispatch } = setup(spellOf('s', effects));
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).not.toHaveBeenCalled();
    expect(engine.messages.at(-1)).toBe(WARNING);
  });

  it('a swap onto a creature under the reticle casts at once', () => {
    const swap = setup(spellOf('s', [{ type: 'swap' }]));
    swap.engine.map.addEntity(new Monster({ id: 'pal', name: 'Pal', position: { x: 5, y: 4 }, faction: 'player', stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    swap.overlay.handleKeyDown(key('Enter'), swap.engine);
    expect(swap.dispatch).toHaveBeenCalledTimes(1);
  });

  it('a swap with nothing under the reticle still warns', () => {
    const { engine, overlay, dispatch } = setup(spellOf('s', [{ type: 'swap' }]));
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('a wand aimed at nothing warns too, and spends no charge', () => {
    const map = GameMap.createBoxRoom(10, 10);
    const engine = new GameEngine({ map, player: new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 } }), floor: 1 });
    engine.updateFov();
    const dispatch = vi.spyOn(engine.commandBus, 'dispatch');
    const overlay = new TargetingOverlay();
    overlay.startTargeting(entryOf(bolt, 'wand'), engine);
    overlay.handleKeyDown(key('Enter'), engine);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

// AI playtest round 12: clicks meant as walks, made with a spell still aimed, cast it at bare floor.
describe('a click with no foe in sight', () => {
  const WARNING_CLICK = 'Nothing in sight. Click there again to cast anyway, or press Esc to put the spell away.';
  const click = (s: ReturnType<typeof setup>, x: number, y: number) => {
    s.overlay.aimAt(x, y, s.engine);
    s.overlay.confirmClick(s.engine);
  };

  it('is held, free, on each new tile; the second on one tile casts', () => {
    const s = setup(bolt);
    const turn = s.engine.turnCount;
    click(s, 7, 4);
    expect(s.engine.messages.at(-1)).toBe(WARNING_CLICK);
    click(s, 7, 7);
    expect(s.dispatch).not.toHaveBeenCalled();
    expect(s.engine.turnCount).toBe(turn);
    expect(s.overlay.isOpen).toBe(true);
    click(s, 7, 7);
    expect(s.dispatch).toHaveBeenCalledTimes(1);
  });

  it('casts at once with a foe in sight, or for a spell that is not aimed at foes', () => {
    const foe = setup(bolt, true);
    click(foe, 8, 4);
    expect(foe.dispatch).toHaveBeenCalledTimes(1);
    const blink = setup(spellOf('blink', [{ type: 'teleport' }]));
    click(blink, 6, 4);
    expect(blink.dispatch).toHaveBeenCalledTimes(1);
  });
});
