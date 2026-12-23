import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { fixtureManifest } from '../../../tests/fixtures/fixture-pack';
import { GameEngine, GameMap, Monster, Player, ScrollItem, SpellPipeline, TILES, WandItem, type SpellDefinition } from '../../engine';
import { ContextHelp } from '../../ui/help/contextHelp';
import { InputHandler } from '../input-handler';
import { MapPointer, type MapPointerHost } from '../mapPointer';
import { TargetingOverlay, type SpellbookEntry } from '../targeting-overlay';

// A blink aimed at a wall cost nothing, but the aim closed: the player had to open it again to
// pick another spot. A refusal for the aim alone now leaves it up (owner, 16 Dec).
const HERO = { x: 5, y: 5 };
const WALL = { x: 8, y: 5 };
const CLEAR = { x: 7, y: 4 };

const blink = fixtureManifest.spells.find((s) => s.id === 'steered_blink')!;
const reap = {
  ...blink, id: 'reap', name: 'Reap', manaCost: 3, range: 6, targetType: 'ray', targetingMode: 'ray', maxTargetHpPercent: 0.25, effects: [{ type: 'damage', amount: 5, element: 'arcane' }],
} as unknown as SpellDefinition;

const bloodReap: SpellDefinition = { ...reap, id: 'blood_reap', name: 'Blood Reap', manaCost: 0, hpCost: 4 };

const key = (code: string, repeat = false) => ({ code, repeat, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as KeyboardEvent;

type Kind = SpellbookEntry['type'];

function setup(kind: Kind = 'spell', spell: SpellDefinition = blink) {
  const map = new GameMap(20, 12, TILES.WALL);
  for (let y = 1; y < 11; y++) for (let x = 1; x < 19; x++) map.setTile(x, y, TILES.FLOOR);
  map.setTile(1, 1, TILES.STAIRS_UP);
  map.setTile(WALL.x, WALL.y, TILES.WALL);
  const hero = new Player({ position: HERO, spellsKnown: [spell.id] });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, floor: 1, fovRadius: 8, manifest: { ...fixtureManifest, spells: [...fixtureManifest.spells, reap, bloodReap] } });
  hero.restoreMana(hero.maxMana);
  const scroll = new ScrollItem({ id: 'scroll', name: 'Scroll', spellId: spell.id });
  const wand = new WandItem({ id: 'wand', name: 'Wand', spellId: spell.id, charges: 3 });
  for (const item of [scroll, wand]) hero.inventory.primaryPack.addItem(item);
  engine.updateFov();

  const overlay = new TargetingOverlay();
  overlay.onClose = vi.fn();
  const sourceItem = { spell: undefined, scroll, wand }[kind];
  overlay.startTargeting({ key: '1', type: kind, id: spell.id, name: spell.name, sourceItem, spellDef: spell }, engine);
  const press = (code: string, repeat = false) => overlay.handleKeyDown(key(code, repeat), engine);
  const aimKeys = (at: { x: number; y: number }) => {
    while (overlay.reticleX !== at.x) press(at.x > overlay.reticleX ? 'ArrowRight' : 'ArrowLeft');
    while (overlay.reticleY !== at.y) press(at.y > overlay.reticleY ? 'ArrowDown' : 'ArrowUp');
  };
  const spent = () => ({ at: hero.position, hp: hero.hp, mana: hero.mana, energy: hero.energy, turn: engine.turnCount, charges: wand.charges, scrolls: hero.inventory.findItemById('scroll') ? 1 : 0 });
  const said = (message: string) => engine.messages.filter((m) => m === message).length;
  return { engine, hero, map, overlay, press, aimKeys, spent, said };
}

describe('a cast refused for free, for where it was aimed', () => {
  it.each<Kind>(['spell', 'scroll', 'wand'])('keeps the aim of a %s up with the cursor where it was, and the next confirm on a good tile casts once', (kind) => {
    const { engine, hero, overlay, press, aimKeys, spent, said } = setup(kind);
    const dispatch = vi.spyOn(engine.commandBus, 'dispatch');
    const before = spent();
    aimKeys(WALL);
    for (let tries = 1; tries <= 3; tries++) {
      press('Enter');
      expect(overlay.isOpen).toBe(true);
      expect([overlay.reticleX, overlay.reticleY]).toEqual([WALL.x, WALL.y]);
      expect(said(SpellPipeline.NO_FOOTING), 'the reason is shown each time').toBe(tries);
      expect(engine.messages.at(-1)).toBe(SpellPipeline.NO_FOOTING);
    }
    expect(overlay.onClose).not.toHaveBeenCalled();
    expect(overlay.lastFired, 'nothing flew').toBeUndefined();
    expect(spent()).toEqual(before);

    dispatch.mockClear();
    aimKeys(CLEAR);
    press('Enter');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(hero.position).toEqual(CLEAR);
    expect(engine.turnCount).toBe(before.turn + 1);
    expect(overlay.isOpen).toBe(false);
    expect(overlay.onClose).toHaveBeenCalledTimes(1);
  });

  it('is cancelled by Escape as ever, with nothing spent', () => {
    const { overlay, press, aimKeys, spent } = setup();
    const before = spent();
    aimKeys(WALL);
    press('Enter');
    expect(overlay.isOpen).toBe(true);
    press('Escape');
    expect(overlay.isOpen).toBe(false);
    expect(overlay.onClose).toHaveBeenCalledTimes(1);
    expect(spent()).toEqual(before);
  });

  it('is not tried again by a key still held down', () => {
    const { press, aimKeys, said, overlay } = setup();
    aimKeys(WALL);
    press('Enter');
    for (let i = 0; i < 5; i++) press('Enter', true);
    expect(said(SpellPipeline.NO_FOOTING)).toBe(1);
    expect(overlay.isOpen).toBe(true);
  });

  it('by a mouse click keeps the aim up, and a click on a good tile casts', () => {
    const { engine, hero, overlay, spent, said } = setup();
    const listeners = new Map<string, (e: unknown) => void>();
    const canvas = { addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn), removeEventListener: vi.fn() };
    const host = {
      engine,
      targetingOverlay: overlay,
      viewport: { clientToVirtual: (x: number, y: number) => ({ x, y }) },
      mouseAimEnabled: true,
      mapTileAt: (x: number, y: number) => ({ x, y }),
      onAimFire: () => overlay.confirmClick(engine),
    };
    const pointer = new MapPointer(canvas as unknown as HTMLCanvasElement, host as unknown as MapPointerHost);
    const click = (at: { x: number; y: number }) => listeners.get('click')!({ clientX: at.x, clientY: at.y });

    const before = spent();
    click(WALL);
    expect(overlay.isOpen).toBe(true);
    expect([overlay.reticleX, overlay.reticleY]).toEqual([WALL.x, WALL.y]);
    expect(said(SpellPipeline.NO_FOOTING)).toBe(1);
    expect(spent()).toEqual(before);
    click(CLEAR);
    expect(hero.position).toEqual(CLEAR);
    expect(overlay.isOpen).toBe(false);
    pointer.detach();
  });

  it('covers a bolt aimed at oneself, a foe too healthy to reap, and a landing that would maroon the hero', () => {
    const bolt = setup('spell', reap);
    bolt.overlay.aimAt(HERO.x, HERO.y, bolt.engine);
    bolt.press('Enter');
    expect(bolt.engine.messages.at(-1)).toContain('needs a direction');
    expect(bolt.overlay.isOpen).toBe(true);

    bolt.map.addEntity(new Monster({ id: 'foe', name: 'Foe', position: { x: 5, y: 3 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 } }));
    bolt.overlay.aimAt(5, 3, bolt.engine);
    bolt.press('Enter');
    expect(bolt.engine.messages.at(-1)).toContain('too healthy');
    expect(bolt.overlay.isOpen).toBe(true);

    const isle = setup();
    for (let y = 3; y <= 5; y++) for (let x = 6; x <= 8; x++) if (x !== CLEAR.x || y !== CLEAR.y) isle.map.setTile(x, y, TILES.CHASM);
    isle.engine.updateFov();
    isle.aimKeys(CLEAR);
    isle.press('Enter');
    expect(isle.engine.messages.at(-1)).toBe(SpellPipeline.WOULD_STRAND);
    expect(isle.overlay.isOpen).toBe(true);
  });
});

describe('a cast that closes the aim', () => {
  it.each([
    ['a tile it could reach', CLEAR],
    ['a wall, where the aim is wrong too', WALL],
  ])('one the hero has not the mana for, aimed at %s', (_, at) => {
    const { engine, hero, overlay, press, aimKeys } = setup();
    hero.consumeMana(hero.mana);
    aimKeys(at);
    press('Enter');
    expect(engine.messages.at(-1)).toContain('Not enough');
    expect(overlay.isOpen).toBe(false);
  });

  it('one the hero is too hurt to pay for in blood, aimed at no one', () => {
    const { engine, hero, overlay, press, aimKeys } = setup('spell', bloodReap);
    hero.hp = 4;
    aimKeys(WALL);
    press('Enter');
    expect(engine.messages.at(-1)).toContain('Not enough life');
    expect(overlay.isOpen).toBe(false);
  });

  it('one refused once the floor has changed under the aim', () => {
    const { engine, overlay, press, aimKeys, hero } = setup();
    aimKeys(WALL);
    const below = new GameMap(20, 12, TILES.WALL);
    below.setTile(HERO.x, HERO.y, TILES.FLOOR);
    below.addEntity(hero);
    engine.map = below;
    engine.updateFov();
    press('Enter');
    expect(overlay.isOpen).toBe(false);
  });

  it('one refused because the hero is dead', () => {
    const { overlay, press, aimKeys, hero } = setup();
    aimKeys(WALL);
    hero.hp = 0;
    press('Enter');
    expect(overlay.isOpen).toBe(false);
  });
});

describe('through the keyboard handler and the modal stack', () => {
  let input: InputHandler;

  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    input.destroy();
    removeDom();
  });

  /** The aim on the stack as the composition root puts it there. */
  function aiming() {
    const s = setup();
    const { engine, overlay } = s;
    const help = new ContextHelp();
    input = new InputHandler(engine, vi.fn(), undefined, overlay, undefined, undefined, undefined, help);
    overlay.onClose = () => input.modalStack.remove('targeting');
    input.modalStack.push({
      id: 'targeting',
      get isOpen() { return overlay.isOpen; },
      set isOpen(val: boolean) { if (!val) overlay.close(); },
      handleKeyDown: (e) => overlay.handleKeyDown(e, engine),
      close: () => overlay.close(),
    });
    const send = (code: string) => input.handleKeyDown(new KeyboardEvent('keydown', { code, key: code, cancelable: true }));
    const cursor = () => [overlay.reticleX, overlay.reticleY];
    return { ...s, help, send, cursor };
  }

  it('a refused cast leaves the aim on the stack and the game paused, and the next arrow moves the cursor', () => {
    const { engine, hero, overlay, send, cursor, spent, said } = aiming();
    const before = spent();
    overlay.aimAt(WALL.x, WALL.y, engine);
    send('Enter');
    expect(said(SpellPipeline.NO_FOOTING)).toBe(1);
    expect(input.modalStack.getStackIds()).toEqual(['targeting']);
    expect(engine.isPaused).toBe(true);

    send('ArrowUp');
    expect(cursor()).toEqual([WALL.x, WALL.y - 1]);
    expect(spent()).toEqual(before);

    overlay.aimAt(CLEAR.x, CLEAR.y, engine);
    send('Enter');
    expect(hero.position).toEqual(CLEAR);
    expect(input.modalStack.isEmpty()).toBe(true);
    expect(engine.isPaused).toBe(false);
  });

  it('F1 help opened and closed over the aim gives the keys back to it', () => {
    const { engine, overlay, help, send, cursor, spent } = aiming();
    const before = spent();
    overlay.aimAt(WALL.x, WALL.y, engine);
    send('Enter');
    send('F1');
    expect(help.isOpen).toBe(true);
    expect(input.modalStack.getStackIds()).toEqual(['targeting', 'context_help']);
    send('ArrowUp');
    expect(cursor(), 'the card has the keys').toEqual([WALL.x, WALL.y]);

    send('F1');
    expect(help.isOpen).toBe(false);
    expect(input.modalStack.getStackIds()).toEqual(['targeting']);
    expect(engine.isPaused).toBe(true);
    send('ArrowUp');
    expect(cursor()).toEqual([WALL.x, WALL.y - 1]);
    expect(spent()).toEqual(before);
  });
});

describe("the number pad's Enter", () => {
  it('confirms an aim as Enter does', () => {
    const { hero, overlay, press, aimKeys } = setup();
    aimKeys(CLEAR);
    press('NumpadEnter');
    expect(overlay.isOpen).toBe(false);
    expect(hero.position).toEqual(CLEAR);
  });
});
