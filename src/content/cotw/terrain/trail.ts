import type { SpriteRecipe } from '../../../engine';
import { type Pen, ell, rgba } from './pen';
import { prop } from './zones/town';

/** The props of floor 1's trail (trailOfTheTaken.ts): the drag marks, and what was let fall in them. */

/** One heel-line's stroke: the rime pushed up pale at its sides, the score itself dark between. */
function score(pen: Pen, line: (offset: number) => void): void {
  for (const [offset, width, color] of [[-1.5, 1.3, rgba('#dcecf6', 0.2)], [1.6, 1, rgba('#dcecf6', 0.12)], [0, 2.4, rgba('#05080d', 0.5)]] as const) {
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.beginPath();
    line(offset);
    pen.stroke();
  }
}

/** Rime kicked up loose beside the marks. */
function crumbs(pen: Pen, at: ReadonlyArray<readonly [number, number, number]>): void {
  pen.fillStyle = rgba('#dcecf6', 0.24);
  for (const [x, y, r] of at) {
    ell(pen, x, y, r, r * 0.7, 0);
    pen.fill();
  }
}

/** Where the two heels cross a cell's edge, either side of its middle: every piece meets there. */
const HEELS = [-4, 4] as const;

/** The marks straight across the cell, wandering between its edges, one heel lifting for a moment. */
function straightMarks(turns: number): SpriteRecipe {
  return prop((pen) => {
    pen.save();
    pen.translate(16, 16);
    pen.rotate((turns * Math.PI) / 2);
    score(pen, (d) => {
      pen.moveTo(-16, HEELS[0] + d);
      pen.bezierCurveTo(-9, HEELS[0] + d, -7, HEELS[0] + d - 2.6, -1, HEELS[0] + d - 1.8);
      pen.moveTo(4, HEELS[0] + d - 0.6);
      pen.bezierCurveTo(8, HEELS[0] + d + 0.8, 11, HEELS[0] + d, 16, HEELS[0] + d);
      pen.moveTo(-16, HEELS[1] + d);
      pen.bezierCurveTo(-6, HEELS[1] + d, -3, HEELS[1] + d + 2.8, 3, HEELS[1] + d + 1.6);
      pen.bezierCurveTo(9, HEELS[1] + d + 0.4, 10, HEELS[1] + d, 16, HEELS[1] + d);
    });
    crumbs(pen, [[-10, -8, 1], [1.5, -6, 1.3], [8, 8.4, 1.1], [-4, 9.6, 0.8]]);
    pen.restore();
  });
}

/** The marks round a corner, from the cell's south edge to its east, then turned by quarters. */
function cornerMarks(turns: number): SpriteRecipe {
  return prop((pen) => {
    pen.save();
    pen.translate(16, 16);
    pen.rotate((turns * Math.PI) / 2);
    score(pen, (d) => {
      for (const heel of HEELS) {
        const r = 16 + heel + d;
        pen.moveTo(16 - r, 16);
        pen.bezierCurveTo(16 - r, 16 - r * 0.55, 16 - r * 0.55, 16 - r, 16, 16 - r);
      }
    });
    crumbs(pen, [[-8, -6, 1.3], [7, 9, 1], [-2, -9, 0.9]]);
    pen.restore();
  });
}

/** A token lies in scuffed ground, whichever way the trail runs through it. */
function scuffed(draw: (pen: Pen) => void): SpriteRecipe {
  return prop((pen) => {
    pen.fillStyle = rgba('#05080d', 0.42);
    ell(pen, 16, 18, 13, 9, -0.1);
    pen.fill();
    pen.fillStyle = rgba('#dcecf6', 0.12);
    ell(pen, 14, 15, 9, 5, 0.2);
    pen.fill();
    draw(pen);
  });
}

function shape(pen: Pen, color: string, points: readonly number[], ink = '#0b0a0c'): void {
  pen.beginPath();
  pen.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) pen.lineTo(points[i], points[i + 1]);
  pen.closePath();
  pen.fillStyle = color;
  pen.fill();
  pen.strokeStyle = ink;
  pen.lineWidth = 1;
  pen.lineJoin = 'round';
  pen.stroke();
}

/** A white candle in two pieces, held by its wick. */
function candle(pen: Pen): void {
  shape(pen, '#ece4cf', [6, 17, 15, 13, 17, 17, 8, 21]);
  shape(pen, '#ece4cf', [18, 18, 26, 21, 25, 25, 17, 22]);
  pen.strokeStyle = '#4a3a2a';
  pen.lineWidth = 1;
  pen.beginPath();
  pen.moveTo(16, 15.5);
  pen.quadraticCurveTo(18.5, 16, 18, 20);
  pen.moveTo(7, 19);
  pen.lineTo(4, 20);
  pen.stroke();
}

/** A red ribbon knotted round a stone, its ends trailing. */
function ribbon(pen: Pen): void {
  pen.strokeStyle = '#b8322c';
  pen.lineWidth = 2.4;
  pen.beginPath();
  pen.moveTo(19, 17);
  pen.quadraticCurveTo(26, 15, 28, 20);
  pen.moveTo(18, 20);
  pen.quadraticCurveTo(22, 25, 27, 25);
  pen.stroke();
  shape(pen, '#5b6472', [7, 20, 9, 13, 15, 11, 20, 14, 21, 20, 16, 24, 10, 24]);
  shape(pen, '#d0443a', [13, 11.5, 16, 11.5, 17, 24, 13.5, 24], '#5a1612');
}

/** A leather forge glove, its fingertips burnt black. */
function glove(pen: Pen): void {
  const leather = '#8a5a34';
  for (const [x, y] of [[20, 11], [23, 14], [24, 18]]) {
    shape(pen, leather, [14, y + 1, x, y - 1.6, x + 2, y + 1.2, 15, y + 5]);
    shape(pen, '#1d1613', [x - 1.4, y - 1.2, x, y - 1.6, x + 2, y + 1.2, x - 0.4, y + 1.8]);
  }
  shape(pen, leather, [6, 15, 15, 11, 19, 16, 18, 22, 9, 24]);
  shape(pen, '#b98a5c', [4, 15, 8, 14, 11, 24, 7, 25]);
}

/** A child's mitten of grey wool, a pale band at its cuff. */
function mitten(pen: Pen): void {
  shape(pen, '#9aa3ad', [13, 14, 12, 9, 15.5, 8.5, 18, 14]);
  shape(pen, '#9aa3ad', [10, 14, 17, 12, 24, 14, 25, 19, 21, 22, 11, 22]);
  shape(pen, '#e6e1d4', [7, 14, 11, 13.6, 12, 22, 8, 22.6]);
  pen.strokeStyle = rgba('#59616b', 0.8);
  pen.lineWidth = 0.8;
  pen.beginPath();
  for (const x of [15, 18, 21]) {
    pen.moveTo(x, 14.5);
    pen.lineTo(x + 0.6, 21);
  }
  pen.stroke();
}

export const TRAIL_RECIPES: Record<string, SpriteRecipe> = {
  'drag_marks_ew~prop': straightMarks(0),
  'drag_marks_ns~prop': straightMarks(1),
  'drag_marks_se~prop': cornerMarks(0),
  'drag_marks_sw~prop': cornerMarks(1),
  'drag_marks_nw~prop': cornerMarks(2),
  'drag_marks_ne~prop': cornerMarks(3),
  'trail_candle~prop': scuffed(candle),
  'trail_ribbon~prop': scuffed(ribbon),
  'trail_glove~prop': scuffed(glove),
  'trail_mitten~prop': scuffed(mitten),
};
