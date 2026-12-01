import { describe, it, expect } from 'vitest';
import { paintEffects } from '../fxPaint';
import type { ActiveEffect, FxView } from '../fxPaint';
import type { Camera } from '../camera';

type Call = { name: string; args: unknown[] };

/** A canvas context that records each call and each property set, in order. */
function recordingContext(): { ctx: CanvasRenderingContext2D; calls: Call[] } {
  const calls: Call[] = [];
  const props: Record<string, unknown> = { canvas: { width: 640, height: 480 } };
  const ctx = new Proxy(props, {
    get: (target, key: string) =>
      key in target ? target[key] : (...args: unknown[]) => { calls.push({ name: key, args }); },
    set: (target, key: string, value) => {
      target[key] = value;
      calls.push({ name: `=${key}`, args: [value] });
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const view: FxView = { camera: { startX: 2, startY: 3 } as Camera, cellSize: 10, offsetX: 5, offsetY: 7 };

function projectile(overrides: Partial<Extract<ActiveEffect, { type: 'projectile' }>> = {}): ActiveEffect {
  return {
    type: 'projectile',
    descriptor: {
      type: 'projectile',
      color: 'red',
      path: [{ x: 4, y: 5 }, { x: 6, y: 5 }],
    } as Extract<ActiveEffect, { type: 'projectile' }>['descriptor'],
    currentStepIndex: 0,
    progressInStep: 0.5,
    totalSteps: 2,
    progress: 0.25,
    startTime: 0,
    completed: false,
    tailHistory: [],
    legs: [],
    impact: true,
    ...overrides,
  };
}

const arcCentres = (calls: Call[]): Array<[unknown, unknown]> =>
  calls.filter((c) => c.name === 'arc').map((c) => [c.args[0], c.args[1]]);

describe('paintEffects', () => {
  it('paints nothing for finished effects or input holds', () => {
    const { ctx, calls } = recordingContext();
    paintEffects(ctx, [
      projectile({ completed: true }),
      { type: 'hold', startTime: 0, durationMs: 100, completed: false },
    ], view, 50, false);
    expect(calls).toEqual([]);
  });

  it('a smooth flight sits between its tiles; retro mode snaps it to the current tile', () => {
    const smooth = recordingContext();
    paintEffects(smooth.ctx, [projectile()], view, 0, false);
    // Halfway from x 4 to 6 is 5, +0.5 to the tile centre, less the camera's 2, times 10, plus the 5 offset.
    expect(arcCentres(smooth.calls)[0]).toEqual([5 + (5.5 - 2) * 10, 7 + (5.5 - 3) * 10]);

    const retro = recordingContext();
    paintEffects(retro.ctx, [projectile()], view, 0, true);
    expect(arcCentres(retro.calls)[0]).toEqual([5 + (4.5 - 2) * 10, 7 + (5.5 - 3) * 10]);
  });

  it('a stepped flight snaps to its tile even outside retro mode, and draws no trail', () => {
    const { ctx, calls } = recordingContext();
    const ef = projectile({ tailHistory: [{ x: 3, y: 5, alpha: 1 }] });
    (ef as Extract<ActiveEffect, { type: 'projectile' }>).descriptor.travelMode = 'stepped';
    paintEffects(ctx, [ef], view, 0, false);
    // The glow and the core only: no trail dot.
    expect(arcCentres(calls)).toEqual([
      [5 + (4.5 - 2) * 10, 7 + (5.5 - 3) * 10],
      [5 + (4.5 - 2) * 10, 7 + (5.5 - 3) * 10],
    ]);
  });

  it('a flight on a wall bounce adds a spark ring', () => {
    const { ctx, calls } = recordingContext();
    const ef = projectile();
    (ef as Extract<ActiveEffect, { type: 'projectile' }>).descriptor.path[0].isReflection = true;
    paintEffects(ctx, [ef], view, 0, true);
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(3);
    expect(calls.filter((c) => c.name === 'stroke')).toHaveLength(1);
  });

  it('an art-less burst draws its ring, an early core flash and each particle', () => {
    const { ctx, calls } = recordingContext();
    paintEffects(ctx, [{
      type: 'burst',
      descriptor: { type: 'burst', color: 'gold', epicenter: { x: 3, y: 3 }, radius: 1, style: 'flame' } as Extract<ActiveEffect, { type: 'burst' }>['descriptor'],
      startTime: 0,
      durationMs: 100,
      completed: false,
      drawn: false,
      particles: [
        { x: 3, y: 3, vx: 1, vy: 0, color: 'orange', size: 2 },
        { x: 3, y: 3, vx: 0, vy: 1, color: 'orange', size: 2 },
      ],
    }], view, 20, false);
    // Ring, core, two particles.
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(4);
    expect(calls.filter((c) => c.name === 'stroke')).toHaveLength(1);
    expect(calls.filter((c) => c.name === 'fill')).toHaveLength(3);
  });

  it('a plain chain link strokes its segments twice: the coloured arc, then the white core', () => {
    const { ctx, calls } = recordingContext();
    paintEffects(ctx, [{
      type: 'chain_link',
      descriptor: { type: 'chain_link', color: 'cyan', from: { x: 2, y: 3 }, to: { x: 4, y: 3 } } as Extract<ActiveEffect, { type: 'chain_link' }>['descriptor'],
      startTime: 0,
      durationMs: 100,
      completed: false,
      segments: [{ x: 2, y: 3 }, { x: 3, y: 4 }, { x: 4, y: 3 }],
    }], view, 50, false);
    expect(calls.filter((c) => c.name === 'moveTo').map((c) => c.args)).toEqual([[5, 7], [5, 7]]);
    expect(calls.filter((c) => c.name === 'lineTo')).toHaveLength(4);
    expect(calls.filter((c) => c.name === 'stroke')).toHaveLength(2);
    expect(calls.filter((c) => c.name === '=strokeStyle').map((c) => c.args[0])).toEqual(['cyan', '#ffffff']);
  });

  it('a screen flash fades from 0.4 over its duration across the whole canvas', () => {
    const { ctx, calls } = recordingContext();
    paintEffects(ctx, [{
      type: 'screen_flash',
      descriptor: { type: 'screen_flash', color: 'white' } as Extract<ActiveEffect, { type: 'screen_flash' }>['descriptor'],
      startTime: 100,
      durationMs: 200,
      completed: false,
    }], view, 200, false);
    expect(calls.find((c) => c.name === '=globalAlpha')?.args[0]).toBeCloseTo(0.2);
    expect(calls.find((c) => c.name === 'fillRect')?.args).toEqual([0, 0, 640, 480]);
  });

  it('a self cast drawn by pack art adds no burst of its own', () => {
    const { ctx, calls } = recordingContext();
    paintEffects(ctx, [{
      type: 'burst',
      descriptor: { type: 'burst', color: 'gold', epicenter: { x: 3, y: 3 }, radius: 0, style: 'aura' } as Extract<ActiveEffect, { type: 'burst' }>['descriptor'],
      startTime: 0,
      durationMs: 100,
      completed: false,
      drawn: true,
      particles: [],
    }], view, 10, false);
    expect(calls).toEqual([]);
  });

  it('pack art draws in world pixels, translated by the camera and offsets', () => {
    const { ctx, calls } = recordingContext();
    const seen: number[] = [];
    paintEffects(ctx, [{
      type: 'drawn',
      draw: (_s, cs, p) => { seen.push(cs, p); },
      startTime: 0,
      durationMs: 100,
      completed: false,
    }], view, 25, false);
    expect(seen).toEqual([10, 0.25]);
    expect(calls.find((c) => c.name === 'translate')?.args).toEqual([5 - 2 * 10, 7 - 3 * 10]);
  });
});
