import { describe, it, expect } from 'vitest';
import { cotwManifest } from '../index';
import { COTW_TILES } from '../tiles';

/** A pen that records the fill colours set and the rounded rectangles drawn. */
function recordingPen(): { pen: CanvasRenderingContext2D; fills: unknown[]; roundRects: number[][] } {
  const fills: unknown[] = [];
  const roundRects: number[][] = [];
  const gradient = { addColorStop: () => undefined };
  const pen = new Proxy({} as Record<string | symbol, unknown>, {
    get(_t, prop) {
      if (prop === 'roundRect') return (...args: number[]) => { roundRects.push(args); };
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => gradient;
      return () => undefined;
    },
    set(_t, prop, value) {
      if (prop === 'fillStyle') fills.push(value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { pen, fills, roundRects };
}

const FOOTING = 'rgba(6,8,12,0.55)';
const recipes = cotwManifest.spriteRecipes ?? {};

/** Owner, 19 Dec 2026 (AI playtest round 1, question 4): blocking village props read as solid. */
describe('town prop footings', () => {
  const props = COTW_TILES.filter((t) => typeof recipes[`${t.type}~prop`] === 'function');

  it('every prop the hero cannot walk through stands on a dark footing', () => {
    const blocking = props.filter((t) => !t.passable);
    expect(blocking.length).toBeGreaterThan(20);
    for (const t of blocking) {
      const { pen, fills } = recordingPen();
      recipes[`${t.type}~prop`](pen, 0, 0, 32);
      expect(fills[0], t.type).toBe(FOOTING);
    }
  });

  it('nothing the hero walks over gets one', () => {
    const passable = props.filter((t) => t.passable);
    expect(passable.map((t) => t.type)).toEqual(expect.arrayContaining(['town_tremor_crack', 'town_black_sap']));
    for (const t of passable) {
      const { pen, fills } = recordingPen();
      recipes[`${t.type}~prop`](pen, 0, 0, 32);
      expect(fills, t.type).not.toContain(FOOTING);
    }
  });

  it('each fountain stands on one dark plinth across its whole 2x2', () => {
    for (const type of ['town_fountain', 'town_fountain_thawed', 'town_fountain_sapped']) {
      for (let q = 0; q < 4; q++) {
        const { pen, roundRects } = recordingPen();
        recipes[`${type}~q${q}`](pen, 0, 0, 32);
        expect(roundRects, `${type} q${q}`).toContainEqual([1.5, 1.5, 61, 61, 12]);
      }
    }
  });
});
