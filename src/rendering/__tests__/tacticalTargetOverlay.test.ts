import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fixtureLabel } from '../../ui/fixtureLabel';
import { TacticalTargetOverlay, pileLabelHtml, targetCardHtml, townSigns } from '../tacticalTargetOverlay';
import { Camera } from '../camera';
import { GameEngine, Item, Monster } from '../../engine';

describe('TacticalTargetOverlay', () => {
  let overlay: TacticalTargetOverlay;

  beforeEach(() => {
    overlay = new TacticalTargetOverlay();
  });

  it('tracks hovered coordinates and clears hover', () => {
    expect(overlay.hoveredTile).toBeNull();

    overlay.setHoveredTile(10, 15);
    expect(overlay.hoveredTile).toEqual({ x: 10, y: 15 });

    overlay.clearHover();
    expect(overlay.hoveredTile).toBeNull();
  });

  it('renders safely when no tile is hovered', () => {
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      strokeRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const camera = new Camera(20, 15);
    expect(() => {
      overlay.render(mockCtx, {} as GameEngine, camera, 32, 0, 0, 960, 600);
    }).not.toThrow();
  });

  it('brackets an ally with still rounded corners in the ally color, and an enemy with angular ones in the hostile color', () => {
    // Each stroke and fill records its color and whether its path was an arc or straight lines.
    const marks: string[] = [];
    let shape = '';
    const ctx = {
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 0,
      lineCap: '',
      lineJoin: '',
      miterLimit: 0,
      globalAlpha: 1,
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: () => (shape = ''),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: () => (shape = 'lines'),
      arc: () => (shape = 'arc'),
      stroke: () => marks.push(`stroke ${ctx.strokeStyle} ${shape}`),
      fill: () => marks.push(`fill ${ctx.fillStyle} ${shape}`),
    };
    const at = (m: Monster) => ({ map: { inBounds: () => true, getEntityAt: () => m }, fov: { isVisible: () => true } }) as unknown as GameEngine;
    const theme = { ally: 'ally-color', hostile: 'hostile-color', markerInk: 'ink-color' };
    const stats = { hp: 10, maxHp: 20, attack: 3, defense: 1 };
    overlay.setHoveredTile(2, 2);

    // The ally's: a dark keyline under four gold arcs, and still (no idle redraw asked for).
    const hound = new Monster({ id: 'h', name: 'Hound', position: { x: 2, y: 2 }, stats, faction: 'player' });
    const allyMoves = overlay.render(ctx as unknown as CanvasRenderingContext2D, at(hound), new Camera(20, 15), 32, 0, 0, 960, 600, theme, 1000);
    expect(marks).toEqual([...Array(4).fill('stroke ink-color arc'), ...Array(4).fill('stroke ally-color arc')]);
    expect(allyMoves).toBe(false);

    // The enemy's: four corners and two side ticks, each a keyed polygon, never an arc; it moves.
    marks.length = 0;
    const ogre = new Monster({ id: 'o', name: 'Ogre', position: { x: 2, y: 2 }, stats });
    const enemyMoves = overlay.render(ctx as unknown as CanvasRenderingContext2D, at(ogre), new Camera(20, 15), 32, 0, 0, 960, 600, theme, 1000);
    expect(marks).toEqual(Array(6).fill(['stroke ink-color lines', 'fill hostile-color lines']).flat());
    expect(enemyMoves).toBe(true);
  });

  it('has no card while nothing is hovered', () => {
    expect(overlay.card({} as GameEngine, new Camera(20, 15), 32, 0, 0)).toBeNull();
  });

  it('builds the target card from the monster, escaped, with a wind-up warning', () => {
    const ogre = new Monster({ id: 'o', name: '<Ogre>', position: { x: 1, y: 1 }, stats: { hp: 25, maxHp: 50, attack: 5, defense: 1 } });
    let html = targetCardHtml(ogre);
    expect(html).toContain('&lt;Ogre&gt;');
    expect(html).toContain('25 / 50');
    expect(html).toContain('width: 50%');
    expect(html).not.toContain('Winding up');
    ogre.intent = { type: 'windup', abilityName: 'Smash' } as Monster['intent'];
    html = targetCardHtml(ogre);
    expect(html).toContain('Winding up an attack');
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(/i);
  });

  it("names the monster's conditions as the pack does, not by id", () => {
    const ogre = new Monster({ id: 'o', name: 'Ogre', position: { x: 1, y: 1 }, stats: { hp: 25, maxHp: 50, attack: 5, defense: 1 } });
    ogre.statusManager.applyStatus('giant_blood', 5);
    ogre.statusManager.applyStatus('sensory_masked', 5);
    const html = targetCardHtml(ogre, { statusEffects: [{ id: 'giant_blood', name: "Giant's Blood" }] } as GameEngine['manifest']);
    expect(html).toContain("Giant's Blood, Sensory masked");
    expect(html).not.toContain('giant_blood');
  });

  it('cards an ally as one: the shield, not the attack icon, and no wind-up warning', () => {
    const hound = new Monster({ id: 'h', name: 'Hound', position: { x: 1, y: 1 }, stats: { hp: 10, maxHp: 20, attack: 3, defense: 1 }, faction: 'player' });
    hound.intent = { type: 'windup', abilityName: 'Lunge' } as Monster['intent'];
    const html = targetCardHtml(hound);
    expect(html).toContain('At your side');
    expect(html).not.toContain('Winding up');
    expect(html).toContain('data-icon="shield"');
    expect(html).not.toContain('data-icon="attack"');

    const ogre = new Monster({ id: 'o', name: 'Ogre', position: { x: 1, y: 1 }, stats: { hp: 10, maxHp: 20, attack: 3, defense: 1 } });
    expect(targetCardHtml(ogre)).toContain('data-icon="attack"');
    expect(targetCardHtml(ogre)).not.toContain('At your side');
  });

  it('cards a neutral monster as standing aside, without the attack icon', () => {
    const wight = new Monster({ id: 'w', name: 'Wight', position: { x: 1, y: 1 }, stats: { hp: 10, maxHp: 10, attack: 3, defense: 1 } });
    wight.setFaction('neutral');
    const html = targetCardHtml(wight);
    expect(html).toContain('Stands aside');
    expect(html).not.toContain('data-icon="attack"');
  });

  it('labels a pile by its top item and how many more lie under it', () => {
    const ware = (id: string, name: string) => new Item({ id, name, category: 'misc', weight: 100, bulk: 100, quality: 'normal', identified: true, value: 1 });
    expect(pileLabelHtml([ware('a', 'Rock')])).toMatch(/Rock$/);
    expect(pileLabelHtml([ware('a', 'Rock'), ware('b', 'Stick'), ware('c', 'Bone')])).toContain('Rock (+2 more)');
  });
  it('counts a stacked pile as "Name ×N"', () => {
    const stack = new Item({ id: 't', name: 'Torch', category: 'misc', weight: 100, bulk: 50, quantity: 5, identified: true });
    expect(pileLabelHtml([stack])).toMatch(/Torch ×5$/);
  });


  // AI playtest round 2: the map carries no shop signs.
  it("names a town building on its door, and only its door, only in town", () => {
    const tiles: Record<string, string> = { '12,11': 'door_closed', '28,26': 'door_open', '30,30': 'door_closed' };
    const engine = (floor: number) =>
      ({
        currentFloor: floor,
        map: { getTile: (x: number, y: number) => ({ type: tiles[`${x},${y}`] ?? 'floor' }) },
        manifest: {
          town: {
            buildings: [
              { name: "Olaf's Store", bounds: { x1: 6, y1: 5, x2: 17, y2: 11 }, door: { x: 12, y: 11 } },
              { name: 'Temple', bounds: { x1: 23, y1: 26, x2: 33, y2: 33 }, door: { x: 28, y: 26, isOpen: true } },
            ],
          },
        },
      }) as unknown as GameEngine;
    expect(fixtureLabel(engine(0), 12, 11)).toEqual({ icon: 'door', text: "Olaf's Store" });
    expect(fixtureLabel(engine(0), 28, 26)).toEqual({ icon: 'door', text: 'Temple' });
    expect(fixtureLabel(engine(0), 30, 30)).toEqual({ icon: 'door', text: 'Closed door' });
    expect(fixtureLabel(engine(0), 12, 10)).toBeNull();
    expect(fixtureLabel(engine(3), 12, 11)).toEqual({ icon: 'door', text: 'Closed door' });
  });

  // AI playtest round 5: all four testers looked for the shops and found only the plaza's stalls.
  it('signs each town building whose door the hero has seen, on the street side, in town only', () => {
    const seen = new Set(['12,11', '28,26']);
    const engine = (floor: number) =>
      ({
        currentFloor: floor,
        getFloorFov: (f: number) => (f === 0 ? { isExplored: (x: number, y: number) => seen.has(`${x},${y}`) } : undefined),
        manifest: {
          town: {
            buildings: [
              { name: "Olaf's Store", bounds: { x1: 6, y1: 5, x2: 17, y2: 11 }, door: { x: 12, y: 11 } },
              { name: 'Temple', bounds: { x1: 23, y1: 26, x2: 33, y2: 33 }, door: { x: 28, y: 26 } },
              { name: 'Unseen Hall', bounds: { x1: 39, y1: 22, x2: 50, y2: 29 }, door: { x: 44, y: 22 } },
            ],
          },
        },
      }) as unknown as GameEngine;
    expect(townSigns(engine(0))).toEqual([
      { x: 12, y: 11, name: "Olaf's Store", streetBelow: true },
      { x: 28, y: 26, name: 'Temple', streetBelow: false },
    ]);
    expect(townSigns(engine(2))).toEqual([]);
    // The map viewer paging to the town from a dungeon floor still gets them.
    expect(townSigns(engine(2), 0)).toHaveLength(2);
  });
});
