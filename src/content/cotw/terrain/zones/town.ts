import type { SpriteRecipe } from '../../../../engine';
import type { ZoneArt, ZonePalette } from '../kit';
import { type Pen, seeded, rgba, mix, ell, poly, macroQuadrant } from '../pen';

/*
 * Bjarnarhaven: moonlit snow outside, hearth-lit timber inside. Snow caps every roofline,
 * lit windows mark the houses, and the town's things (fountain, statues, carts, stalls)
 * are props over the snow. Building interiors draw only their floors and wall faces; the
 * rest comes from the town (terrain keys fall back from `town_<type>` to `town`).
 */

const SNOW = '#dfe7ee';
const TIMBER = '#4b3322';
const TIMBER_DARK = '#33231a';
const HEARTH = '#e8914a';

const OUTSIDE: ZonePalette = {
  void: '#15181d',
  floorLo: '#2e3742',
  floor: '#343d48',
  floorHi: '#3a4450',
  faceLo: TIMBER_DARK,
  face: TIMBER,
  rim: '#8795a4',
  cap: '#b8c3ce',
  accent: SNOW,
  glow: HEARTH,
  liquid: '#223644',
  liquidHi: '#8fb1c4',
  pitFace: '#1b2129',
};

const TOWN_DOOR = { wood: '#7a502d', woodDark: '#4b2f1a', seam: '#2e1c0f', band: '#2b2c31', bandLight: '#5a5c63', ring: '#b08d4c' };

export const TOWN: ZoneArt = {
  key: 'town',
  pal: OUTSIDE,
  floor: { kind: 'field', tones: 3, details: 2, detailRate: 0.08 },
  floorDetail(pen, p, r, v) {
    if (v.n === 0) {
      // A soft drift catching the moonlight.
      const cx = 10 + r() * 12;
      const cy = 10 + r() * 12;
      const g = pen.createRadialGradient(cx, cy, 0, cx, cy, 10);
      g.addColorStop(0, rgba(p.accent, 0.16));
      g.addColorStop(1, rgba(p.accent, 0));
      pen.fillStyle = g;
      pen.fillRect(cx - 10, cy - 10, 20, 20);
    } else {
      // Dead grass poking through.
      pen.strokeStyle = rgba('#7d7358', 0.6);
      pen.lineWidth = 0.7;
      const cx = 10 + r() * 12;
      const cy = 14 + r() * 10;
      for (let i = 0; i < 5; i++) {
        pen.beginPath();
        pen.moveTo(cx + (i - 2) * 1.4, cy);
        pen.lineTo(cx + (i - 2) * 1.8 + (r() - 0.5) * 2, cy - 2.5 - r() * 2);
        pen.stroke();
      }
    }
  },
  faces: 2,
  // Log walls; the variant has a shuttered window lit from inside.
  face(pen, p, _r, v, top) {
    for (let i = 0; i < 3; i++) {
      const y = top + 1 + i * 6.3;
      pen.fillStyle = mix(p.face, i % 2 ? p.faceLo : p.face, 0.4);
      pen.beginPath();
      pen.roundRect(0, y, 32, 5.6, 2.6);
      pen.fill();
      pen.fillStyle = 'rgba(255,255,255,0.07)';
      pen.fillRect(1, y + 0.6, 30, 1);
      pen.fillStyle = 'rgba(0,0,0,0.35)';
      pen.fillRect(0, y + 5.2, 32, 0.8);
    }
    if (v === 1) {
      pen.fillStyle = '#120d0a';
      pen.fillRect(11, top + 5, 10, 8);
      pen.fillStyle = rgba(HEARTH, 0.85);
      pen.fillRect(12, top + 6, 8, 6);
      pen.fillStyle = '#3a2618';
      pen.fillRect(15.5, top + 5, 1, 8);
      pen.fillRect(11, top + 8.6, 10, 0.9);
    }
  },
  capAccent(pen, p, r, where) {
    pen.fillStyle = rgba(p.accent, 0.95);
    if (where === 'cap') {
      for (let i = 0; i < 4; i++) {
        ell(pen, 3 + r() * 26, 9, 2.5 + r() * 2, 1.2);
        pen.fill();
      }
    } else if (where === 'rimN') {
      pen.fillRect(0, 0, 32, 1.2);
    } else {
      pen.fillRect(where === 'rimW' ? 0 : 30.8, 0, 1.2, 32);
    }
  },
  door: TOWN_DOOR,
  pillar(pen) {
    pen.fillStyle = TIMBER;
    pen.fillRect(12, 5, 8, 23);
    pen.fillStyle = '#6a4a31';
    pen.fillRect(12, 5, 2, 23);
    pen.fillStyle = SNOW;
    pen.fillRect(11, 4, 10, 1.6);
  },
  liquid: 'ice',
  pit: 'void',
};

/** A building interior: its own floor and the wall faces seen from inside. */
function interior(
  key: string,
  pal: Pick<ZonePalette, 'floorLo' | 'floor' | 'floorHi' | 'faceLo' | 'face' | 'cap' | 'accent'>,
  floorEvery: ZoneArt['floorEvery'],
  face: ZoneArt['face']
): ZoneArt {
  return {
    key,
    interior: true,
    pal: { ...OUTSIDE, ...pal },
    floor: { kind: 'field', tones: 3, details: 0 },
    floorEvery,
    faces: 2,
    face,
  };
}

/** Plank or slab seams laid across a 2x2 block: each quadrant draws its share. */
function seams(pen: Pen, q: number, color: string, planks: boolean): void {
  const qx = q & 1;
  const qy = q >> 1;
  pen.fillStyle = color;
  if (planks) {
    // Boards run east-west; their butt joints fall in different places per row.
    for (let i = 1; i < 4; i++) pen.fillRect(0, i * 8, 32, 0.9);
    for (let row = 0; row < 4; row++) pen.fillRect(((row * 11 + qx * 16 + qy * 5) % 32) + 0.5, row * 8, 0.9, 8);
  } else {
    pen.fillRect(qx ? 31 : 0, 0, 1, 32);
    pen.fillRect(0, qy ? 31 : 0, 32, 1);
  }
}

export const TOWN_SHOP = interior(
  'town_shop',
  { floorLo: '#352416', floor: '#3b2919', floorHi: '#412e1d', face: '#4a3220', faceLo: '#352316', cap: '#6a4a31', accent: '#6f8f8a' },
  (pen, _p, _r, v) => seams(pen, v.q, 'rgba(20,12,6,0.8)', true),
  (pen, p, _r, _v, top) => {
    pen.fillStyle = p.faceLo;
    pen.fillRect(0, top + 9, 32, 2.4);
    pen.fillRect(0, top + 17, 32, 2);
    const goods = ['#6f8f8a', '#a37b3f', '#8a4a3c', '#7f8a5a'];
    for (let i = 0; i < 4; i++) {
      pen.fillStyle = rgba(goods[i], 0.8);
      pen.fillRect(3 + i * 7.5, top + 4.5, 4, 4.5);
      pen.fillStyle = rgba(goods[(i + 2) % 4], 0.7);
      pen.fillRect(5 + i * 7.5, top + 13, 3.5, 4);
    }
  }
);

export const TOWN_SMITHY = interior(
  'town_smithy',
  { floorLo: '#1f1c1a', floor: '#24201d', floorHi: '#2a2521', face: '#2e2a27', faceLo: '#1f1c1a', cap: '#4a4440', accent: '#c46a32' },
  (pen, p, r, v) => {
    seams(pen, v.q, 'rgba(0,0,0,0.4)', false);
    if (r() < 0.3) {
      pen.fillStyle = rgba(p.accent, 0.55);
      pen.fillRect(6 + r() * 20, 6 + r() * 20, 1.1, 1.1);
    }
  },
  (pen, _p, _r, _v, top) => {
    const g = pen.createLinearGradient(0, top, 0, 32);
    g.addColorStop(0, 'rgba(0,0,0,0.4)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    pen.fillStyle = g;
    pen.fillRect(0, top, 32, 32 - top);
    pen.fillStyle = '#5b5f66';
    pen.fillRect(4, top + 5, 24, 1.4);
    for (const x of [8, 16, 24]) {
      pen.fillStyle = '#6b7079';
      pen.fillRect(x, top + 6, 1.2, 5 + (x % 3));
    }
  }
);

export const TOWN_TEMPLE = interior(
  'town_temple',
  { floorLo: '#2e3238', floor: '#33373e', floorHi: '#393e45', face: '#4a4f57', faceLo: '#383c43', cap: '#6e737b', accent: '#b8953f' },
  // Flagstones with a gold ring centred on each 2x2 slab.
  (pen, p, _r, v) => {
    seams(pen, v.q, 'rgba(0,0,0,0.3)', false);
    pen.strokeStyle = rgba(p.accent, 0.5);
    pen.lineWidth = 1.1;
    pen.beginPath();
    pen.arc(v.q & 1 ? 0 : 32, v.q >> 1 ? 0 : 32, 10, 0, Math.PI * 2);
    pen.stroke();
  },
  (pen, p, _r, v, top) => {
    pen.fillStyle = p.faceLo;
    pen.fillRect(0, top + 10, 32, 1);
    for (const x of [10, 22]) pen.fillRect(x, top, 1, 10);
    for (const x of [4, 16, 28]) pen.fillRect(x, top + 11, 1, 9);
    if (v === 1) {
      pen.strokeStyle = rgba(p.accent, 0.8);
      pen.lineWidth = 1.2;
      pen.beginPath();
      pen.moveTo(16, top + 2);
      pen.lineTo(16, top + 9);
      pen.moveTo(12.5, top + 2.5);
      pen.lineTo(19.5, top + 2.5);
      pen.stroke();
    }
  }
);

export const TOWN_BANK = interior(
  'town_bank',
  { floorLo: '#22272e', floor: '#272c33', floorHi: '#2d333b', face: '#353c45', faceLo: '#262c33', cap: '#4f5761', accent: '#8c96a0' },
  (pen, p, _r, v) => {
    seams(pen, v.q, 'rgba(0,0,0,0.32)', false);
    pen.strokeStyle = rgba(p.accent, 0.3);
    pen.lineWidth = 0.8;
    pen.strokeRect(v.q & 1 ? -1 : 6, v.q >> 1 ? -1 : 6, 27, 27);
  },
  (pen, p, _r, _v, top) => {
    pen.fillStyle = p.faceLo;
    pen.fillRect(0, top + 10, 32, 1);
    for (const x of [12, 26]) pen.fillRect(x, top, 1, 10);
    pen.fillStyle = '#4a525c';
    pen.fillRect(0, top + 13, 32, 3);
    pen.fillStyle = '#8c96a0';
    for (const x of [5, 16, 27]) pen.fillRect(x, top + 14, 1.2, 1.2);
  }
);

export const TOWN_HOUSE = interior(
  'town_house',
  { floorLo: '#302116', floor: '#35251a', floorHi: '#3a291d', face: '#46301f', faceLo: '#33231a', cap: '#5a3f2a', accent: '#8a6a44' },
  (pen, _p, _r, v) => seams(pen, v.q, 'rgba(20,12,6,0.75)', true),
  (pen, p, _r, v, top) => {
    for (let i = 0; i < 3; i++) {
      pen.fillStyle = mix(p.face, p.faceLo, (i % 2) * 0.5);
      pen.fillRect(0, top + 1 + i * 6.3, 32, 5.6);
    }
    if (v === 1) {
      // A hanging shield and axe.
      pen.fillStyle = '#6a3a24';
      ell(pen, 11, top + 8, 4, 4);
      pen.fill();
      pen.fillStyle = '#a58a52';
      ell(pen, 11, top + 8, 1.2, 1.2);
      pen.fill();
      pen.fillStyle = '#7d8590';
      poly(pen, [[20, top + 4], [25, top + 5], [23, top + 9]]);
      pen.fill();
    }
  }
);

// ───────────────────────── the town's things ─────────────────────────

/** Cobbles on a staggered grid, with snow lodged in the joints; seamless over 64 units. */
function cobbles(pen: Pen): void {
  pen.fillStyle = '#2a2b2e';
  pen.fillRect(0, 0, 64, 64);
  const r = seeded('town-cobbles');
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const x = col * 8 + (row % 2) * 4 + (r() - 0.5);
      const y = row * 8 + (r() - 0.5);
      const shade = r();
      pen.fillStyle = mix('#3b3c40', '#4a4a4c', shade);
      pen.beginPath();
      pen.roundRect(x + 0.7, y + 0.7, 6.6, 6.4, 2.2);
      pen.fill();
      pen.fillStyle = 'rgba(255,255,255,0.08)';
      pen.fillRect(x + 1.6, y + 1.2, 4.6, 0.8);
    }
  }
  for (let i = 0; i < 10; i++) {
    pen.fillStyle = rgba(SNOW, 0.18);
    ell(pen, r() * 64, r() * 64, 3 + r() * 5, 1.2 + r() * 1.5, r() * 3);
    pen.fill();
  }
}

function roadEdge(pen: Pen, side: 'N' | 'E' | 'S' | 'W'): void {
  const r = seeded(`town-road-edge-${side}`);
  pen.fillStyle = rgba(SNOW, 0.35);
  for (let t = 0; t < 32; t += 3) {
    const depth = 1.2 + r() * 2.2;
    if (side === 'N') pen.fillRect(t, 0, 3.2, depth);
    else if (side === 'S') pen.fillRect(t, 32 - depth, 3.2, depth);
    else if (side === 'W') pen.fillRect(0, t, depth, 3.2);
    else pen.fillRect(32 - depth, t, depth, 3.2);
  }
}

/**
 * The plaza fountain, 64x64 over a 2x2 block: basin, spout pillar and raven. Frozen with
 * icicles until the Thaw; then running, with water from the raven's beak; then fouled with
 * black sap once the roots come up (townStages.ts).
 */
function fountain(pen: Pen, state: 'frozen' | 'running' | 'sapped'): void {
  const frozen = state === 'frozen';
  cobbles(pen);
  // A dark plinth over the whole 2x2 footprint: solid stone, not plaza (owner, 19 Dec 2026; see `blocker`).
  pen.fillStyle = 'rgba(6,8,12,0.6)';
  pen.beginPath();
  pen.roundRect(1.5, 1.5, 61, 61, 12);
  pen.fill();
  pen.strokeStyle = 'rgba(0,0,0,0.85)';
  pen.lineWidth = 1.6;
  pen.stroke();
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 33, 36, 27, 21);
  pen.fill();
  pen.fillStyle = '#6e737b';
  ell(pen, 32, 33, 27, 21);
  pen.fill();
  pen.fillStyle = '#8a9099';
  ell(pen, 32, 31.5, 27, 20);
  pen.fill();
  if (frozen) {
    pen.fillStyle = rgba(SNOW, 0.85);
    ell(pen, 32, 14, 17, 3.2);
    pen.fill();
  }
  pen.fillStyle = { frozen: '#4b6f86', running: '#2f6a8a', sapped: '#24302c' }[state];
  ell(pen, 32, 33, 21, 15);
  pen.fill();
  if (frozen) {
    pen.fillStyle = rgba('#a9cadb', 0.45);
    ell(pen, 26, 29, 10, 5, -0.3);
    pen.fill();
    pen.strokeStyle = rgba('#dff1fa', 0.55);
    pen.lineWidth = 0.8;
    pen.beginPath();
    pen.moveTo(18, 38);
    pen.lineTo(27, 35);
    pen.lineTo(34, 40);
    pen.lineTo(45, 36);
    pen.stroke();
  } else {
    // Rings spreading from where the stream falls.
    pen.strokeStyle = state === 'running' ? rgba('#bfe3f2', 0.5) : rgba('#6f7a52', 0.45);
    pen.lineWidth = 0.8;
    for (const [rx, ry] of [[5, 2.4], [10, 4.6], [15, 7]]) {
      ell(pen, 32, 37, rx, ry);
      pen.stroke();
    }
  }
  if (state === 'sapped') {
    // Black sap threading the water and staining the rim.
    pen.strokeStyle = rgba('#0b0d0a', 0.85);
    pen.lineWidth = 1.6;
    pen.beginPath();
    pen.moveTo(16, 31);
    pen.quadraticCurveTo(24, 36, 30, 33);
    pen.moveTo(36, 40);
    pen.quadraticCurveTo(42, 36, 49, 38);
    pen.moveTo(22, 42);
    pen.quadraticCurveTo(28, 44, 34, 45);
    pen.stroke();
    pen.fillStyle = rgba('#0b0d0a', 0.7);
    for (const [x, y] of [[12, 40], [52, 34], [44, 48]]) {
      ell(pen, x, y, 3, 1.6);
      pen.fill();
      pen.fillRect(x - 0.6, y, 1.2, 4);
    }
  }
  // The spout: a carved post with a raven on top.
  pen.fillStyle = '#5d636b';
  pen.fillRect(29, 18, 6, 17);
  pen.fillStyle = '#8a9099';
  pen.fillRect(29, 18, 2, 17);
  pen.fillStyle = '#6e737b';
  pen.fillRect(27, 16, 10, 3);
  pen.fillStyle = '#1e2126';
  poly(pen, [[29, 16], [35, 16], [37, 12], [33, 10], [31, 11]]);
  pen.fill();
  if (frozen) {
    pen.fillStyle = rgba(SNOW, 0.9);
    pen.fillRect(27, 15.4, 10, 1.2);
    pen.fillStyle = rgba('#dff1fa', 0.8);
    for (const x of [19, 24, 40, 45]) poly(pen, [[x - 1, 45], [x + 1, 45], [x, 49]]), pen.fill();
    return;
  }
  // The stream from the raven's beak, and steam off the warm water.
  pen.strokeStyle = state === 'running' ? rgba('#cfeaf6', 0.85) : rgba('#4a5a40', 0.85);
  pen.lineWidth = 1.4;
  pen.beginPath();
  pen.moveTo(37, 12.5);
  pen.quadraticCurveTo(41, 18, 34, 37);
  pen.stroke();
  pen.fillStyle = rgba('#e8eef2', 0.18);
  for (const [x, y, r] of [[22, 24, 5], [42, 26, 4], [30, 22, 3.5]]) {
    ell(pen, x, y, r, r * 0.7);
    pen.fill();
  }
}

function pine(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 17, 29, 10, 3);
  pen.fill();
  pen.fillStyle = '#3a2618';
  pen.fillRect(15, 24, 3, 6);
  const tiers: Array<[number, number, number]> = [[26, 12, 8], [19, 10, 7], [12, 7, 7]];
  for (const [base, half, h] of tiers) {
    pen.fillStyle = '#1b3328';
    poly(pen, [[16.5 - half, base], [16.5 + half, base], [16.5, base - h - 3]]);
    pen.fill();
    pen.fillStyle = '#26473a';
    poly(pen, [[16.5 - half, base], [16.5, base], [16.5, base - h - 3]]);
    pen.fill();
    pen.fillStyle = rgba(SNOW, 0.85);
    poly(pen, [[16.5 - half * 0.7, base - h * 0.35], [16.5, base - h - 2], [16.5 + half * 0.2, base - h * 0.6]]);
    pen.fill();
  }
}

function statue(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 17, 29, 10, 3);
  pen.fill();
  pen.fillStyle = '#5d636b';
  pen.fillRect(8, 22, 17, 7);
  pen.fillStyle = '#7a8089';
  pen.fillRect(8, 22, 17, 1.6);
  // A warrior with a raised hammer.
  pen.fillStyle = '#80868f';
  pen.fillRect(13, 12, 7, 10);
  ell(pen, 16.5, 9.5, 3, 3);
  pen.fill();
  pen.fillRect(19, 5, 1.6, 9);
  pen.fillRect(17.5, 3.5, 5, 3);
  pen.fillStyle = '#9aa0a8';
  pen.fillRect(13, 12, 2, 10);
  pen.fillStyle = rgba(SNOW, 0.9);
  ell(pen, 16.5, 7.4, 3, 1.1);
  pen.fill();
  pen.fillRect(12.6, 11.4, 7.8, 1.2);
  pen.fillRect(17.5, 3, 5, 0.9);
}

function cart(pen: Pen, load: (pen: Pen) => void): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 17, 28.5, 13, 3);
  pen.fill();
  load(pen);
  pen.fillStyle = '#6b4a2e';
  pen.fillRect(4, 18, 24, 6);
  pen.fillStyle = '#8a6440';
  pen.fillRect(4, 18, 24, 1.4);
  pen.fillStyle = '#4b2f1a';
  pen.fillRect(26, 21, 5, 1.6);
  for (const x of [9, 22]) {
    pen.fillStyle = '#2e1c0f';
    ell(pen, x, 25.5, 3.6, 3.6);
    pen.fill();
    pen.fillStyle = '#7a5530';
    ell(pen, x, 25.5, 2.6, 2.6);
    pen.fill();
    pen.fillStyle = '#2e1c0f';
    ell(pen, x, 25.5, 0.9, 0.9);
    pen.fill();
  }
}

function hay(pen: Pen): void {
  pen.fillStyle = '#b8913e';
  ell(pen, 16, 15, 12, 6);
  pen.fill();
  pen.fillStyle = '#d4ae5a';
  ell(pen, 14, 13, 8, 3.5);
  pen.fill();
  pen.strokeStyle = 'rgba(120,85,30,0.8)';
  pen.lineWidth = 0.6;
  for (let i = 0; i < 6; i++) {
    pen.beginPath();
    pen.moveTo(7 + i * 3.5, 17);
    pen.lineTo(9 + i * 3.2, 11);
    pen.stroke();
  }
  pen.fillStyle = rgba(SNOW, 0.7);
  ell(pen, 15, 10.4, 6, 1.4);
  pen.fill();
}

function goods(pen: Pen): void {
  const crate = (x: number, y: number, w: number, h: number, c: string) => {
    pen.fillStyle = c;
    pen.fillRect(x, y, w, h);
    pen.fillStyle = 'rgba(0,0,0,0.35)';
    pen.fillRect(x, y + h - 1, w, 1);
    pen.fillRect(x + w / 2 - 0.4, y, 0.8, h);
    pen.fillStyle = 'rgba(255,255,255,0.12)';
    pen.fillRect(x, y, w, 0.8);
  };
  crate(6, 11, 8, 7, '#7a5a36');
  crate(15, 13, 7, 5, '#6a4a2c');
  pen.fillStyle = '#8f7f5e';
  ell(pen, 24, 15, 3.6, 3);
  pen.fill();
  pen.fillStyle = rgba(SNOW, 0.8);
  pen.fillRect(6, 10.4, 8, 1.1);
  pen.fillRect(15, 12.4, 7, 1);
}

function barrels(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 16, 28, 12, 3);
  pen.fill();
  for (const [x, y] of [[10, 17], [22, 17], [16, 11]]) {
    pen.fillStyle = '#6b4a2e';
    pen.beginPath();
    pen.roundRect(x - 5, y - 1, 10, 12, 3);
    pen.fill();
    pen.fillStyle = '#2b2c31';
    pen.fillRect(x - 5, y + 2, 10, 1.2);
    pen.fillRect(x - 5, y + 7, 10, 1.2);
    pen.fillStyle = '#8a6440';
    pen.fillRect(x - 5, y - 1, 2, 12);
    pen.fillStyle = rgba(SNOW, 0.85);
    ell(pen, x, y - 0.6, 4.4, 1.2);
    pen.fill();
  }
}

function woodpile(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 16, 28, 13, 3);
  pen.fill();
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 4 - row; i++) {
      const x = 7 + i * 6 + row * 3;
      const y = 24 - row * 5;
      pen.fillStyle = '#5a3a22';
      ell(pen, x, y, 3, 2.6);
      pen.fill();
      pen.fillStyle = '#b08a5a';
      ell(pen, x, y, 2, 1.7);
      pen.fill();
      pen.strokeStyle = 'rgba(90,58,34,0.8)';
      pen.lineWidth = 0.5;
      ell(pen, x, y, 1, 0.8);
      pen.stroke();
    }
  }
  pen.fillStyle = rgba(SNOW, 0.85);
  ell(pen, 16, 13.6, 4, 1.1);
  pen.fill();
}

function stall(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 16, 28.5, 14, 3);
  pen.fill();
  pen.fillStyle = '#4b2f1a';
  pen.fillRect(4, 8, 2, 20);
  pen.fillRect(26, 8, 2, 20);
  pen.fillStyle = '#6b4a2e';
  pen.fillRect(3, 19, 26, 7);
  pen.fillStyle = '#8a6440';
  pen.fillRect(3, 19, 26, 1.4);
  for (let i = 0; i < 4; i++) {
    pen.fillStyle = ['#8a4a3c', '#a37b3f', '#6f8f8a', '#7f8a5a'][i];
    ell(pen, 7 + i * 6, 17.5, 2.2, 1.6);
    pen.fill();
  }
  // A faded striped awning.
  for (let i = 0; i < 7; i++) {
    pen.fillStyle = i % 2 ? '#d8cdb4' : '#8a3a30';
    poly(pen, [[2 + i * 4, 5], [6 + i * 4, 5], [6.8 + i * 4, 11], [2.8 + i * 4, 11]]);
    pen.fill();
  }
  pen.fillStyle = rgba(SNOW, 0.9);
  pen.fillRect(2, 4.2, 28, 1.4);
}

/* The service furnishings (N14, tracker 4.9): one tell inside each shop, beside its keeper. */

function shadow(pen: Pen, w = 12): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 16, 28, w, 3);
  pen.fill();
}

function crates(pen: Pen): void {
  shadow(pen, 13);
  for (const [x, y, w, h, c] of [[4, 16, 12, 12, '#7a5a36'], [16, 18, 12, 10, '#6a4a2c'], [8, 6, 11, 10, '#8a6a40']] as const) {
    pen.fillStyle = c;
    pen.fillRect(x, y, w, h);
    pen.fillStyle = 'rgba(0,0,0,0.3)';
    pen.fillRect(x, y + h - 1, w, 1);
    pen.fillRect(x + w / 2 - 0.4, y, 0.8, h);
    pen.fillStyle = 'rgba(255,255,255,0.14)';
    pen.fillRect(x, y, w, 0.8);
  }
  pen.fillStyle = '#e8e2d0'; // a chalked price
  pen.fillRect(10, 20, 3, 1);
}

function anvil(pen: Pen): void {
  shadow(pen);
  pen.fillStyle = '#4a3020'; // the stump
  pen.fillRect(11, 19, 10, 9);
  pen.fillStyle = '#3a3d44';
  poly(pen, [[5, 12], [25, 12], [27, 14], [21, 15], [20, 19], [12, 19], [11, 15], [5, 14]]);
  pen.fill();
  pen.fillStyle = '#7d8590';
  pen.fillRect(6, 12, 19, 1.2);
  pen.fillStyle = HEARTH; // a cooling blade, still glowing
  pen.fillRect(9, 10.6, 12, 1.2);
}

function runeStone(pen: Pen): void {
  shadow(pen, 9);
  pen.fillStyle = '#5b6068';
  pen.beginPath();
  pen.roundRect(10, 5, 12, 23, 5);
  pen.fill();
  pen.strokeStyle = '#c9a25a';
  pen.lineWidth = 1.2;
  pen.beginPath();
  for (const [[ax, ay], [bx, by]] of [[[14, 9], [14, 24]], [[14, 11], [18, 14]], [[14, 16], [18, 19]]] as const) {
    pen.moveTo(ax, ay);
    pen.lineTo(bx, by);
  }
  pen.stroke();
}

function cauldron(pen: Pen): void {
  shadow(pen);
  pen.fillStyle = HEARTH; // the peat fire
  ell(pen, 16, 26, 7, 2.2);
  pen.fill();
  pen.fillStyle = '#25272c';
  ell(pen, 16, 19, 10, 8);
  pen.fill();
  pen.fillStyle = '#5fbf6a'; // the brew
  ell(pen, 16, 13.5, 8, 2.2);
  pen.fill();
  pen.fillStyle = 'rgba(190,240,190,0.5)';
  ell(pen, 13, 9, 2, 2);
  pen.fill();
  ell(pen, 19, 6, 1.5, 1.5);
  pen.fill();
}

function shrine(pen: Pen): void {
  shadow(pen, 13);
  pen.fillStyle = '#6f6a62';
  pen.fillRect(5, 16, 22, 12);
  pen.fillStyle = '#8c867c';
  pen.fillRect(4, 14, 24, 3);
  pen.fillStyle = '#d6a542'; // Thor's hammer
  pen.fillRect(10, 5, 12, 5);
  pen.fillRect(15, 10, 2, 5);
  pen.fillStyle = HEARTH; // two candles
  pen.fillRect(6, 11, 1.5, 3);
  pen.fillRect(24.5, 11, 1.5, 3);
}

function lectern(pen: Pen): void {
  shadow(pen, 10);
  pen.fillStyle = '#4b3322';
  pen.fillRect(14, 15, 4, 13);
  pen.fillRect(10, 26, 12, 2);
  pen.fillStyle = '#5a3d27';
  poly(pen, [[7, 10], [25, 10], [23, 16], [9, 16]]);
  pen.fill();
  pen.fillStyle = '#e8dcbc'; // the open tome
  poly(pen, [[9, 8], [16, 9], [16, 14], [10, 13]]);
  pen.fill();
  poly(pen, [[16, 9], [23, 8], [22, 13], [16, 14]]);
  pen.fill();
  pen.fillStyle = '#6f2e2e'; // a stack of shut ones
  pen.fillRect(21, 19, 7, 3);
  pen.fillStyle = '#2e4b6f';
  pen.fillRect(22, 16, 6, 3);
}

function strongbox(pen: Pen): void {
  shadow(pen, 12);
  pen.fillStyle = '#5a3d27';
  pen.fillRect(6, 13, 20, 14);
  pen.fillStyle = '#3a3d44'; // iron bands
  for (const x of [6, 15, 24]) pen.fillRect(x, 13, 2, 14);
  pen.fillRect(6, 13, 20, 2);
  pen.fillStyle = '#d6a542'; // the lock, and coin
  pen.fillRect(15, 18, 2, 3);
  ell(pen, 10, 11.5, 2, 1);
  pen.fill();
  ell(pen, 13, 11, 2, 1);
  pen.fill();
}

function kennel(pen: Pen): void {
  shadow(pen, 14);
  pen.fillStyle = TIMBER;
  pen.fillRect(4, 13, 24, 15);
  pen.fillStyle = TIMBER_DARK;
  poly(pen, [[2, 14], [16, 4], [30, 14]]);
  pen.fill();
  pen.fillStyle = '#15181d'; // the doorway
  pen.beginPath();
  pen.roundRect(11, 17, 10, 11, 4);
  pen.fill();
  pen.fillStyle = '#9a9a96'; // a hound's grey muzzle
  ell(pen, 16, 25, 3, 2);
  pen.fill();
  pen.fillStyle = rgba(SNOW, 0.9);
  poly(pen, [[3, 13.4], [16, 4.2], [29, 13.4], [16, 5.8]]);
  pen.fill();
}

/* The town as Act 2 changes it (townStages.ts). */

/** The market stall with its board laid: a fresh awning, fish, wool and apples. */
function openStall(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 16, 28.5, 14, 3);
  pen.fill();
  pen.fillStyle = '#4b2f1a';
  pen.fillRect(4, 8, 2, 20);
  pen.fillRect(26, 8, 2, 20);
  pen.fillStyle = '#6b4a2e';
  pen.fillRect(3, 19, 26, 7);
  pen.fillStyle = '#8a6440';
  pen.fillRect(3, 19, 26, 1.4);
  pen.fillStyle = '#9fb0b8'; // salt fish, laid head to tail
  for (const x of [5, 10]) {
    ell(pen, x + 2, 17.6, 2.6, 0.9);
    pen.fill();
    poly(pen, [[x - 1, 17.6], [x - 2.2, 16.4], [x - 2.2, 18.8]]);
    pen.fill();
  }
  pen.fillStyle = '#c9b48a'; // a bale of fjord-wool
  pen.beginPath();
  pen.roundRect(14, 14.5, 6, 4.5, 1.5);
  pen.fill();
  pen.fillStyle = '#b5452f'; // dried apples
  for (const [x, y] of [[23, 18], [25.4, 18], [24.2, 16.4]]) {
    ell(pen, x, y, 1.3, 1.2);
    pen.fill();
  }
  for (let i = 0; i < 7; i++) {
    pen.fillStyle = i % 2 ? '#efe6cf' : '#2f6a8a';
    poly(pen, [[2 + i * 4, 5], [6 + i * 4, 5], [6.8 + i * 4, 11], [2.8 + i * 4, 11]]);
    pen.fill();
  }
}

/** The hay cart on its side, a wheel in the air and the hay spilled. */
function toppledCart(pen: Pen): void {
  pen.fillStyle = 'rgba(0,0,0,0.4)';
  ell(pen, 16, 27.5, 14, 3);
  pen.fill();
  pen.fillStyle = '#b8913e'; // the spilled load
  ell(pen, 9, 25, 8, 3.2);
  pen.fill();
  pen.fillStyle = rgba('#d4ae5a', 0.8);
  ell(pen, 6, 24, 4, 1.6);
  pen.fill();
  pen.fillStyle = '#6b4a2e'; // the bed, stood on edge
  poly(pen, [[11, 10], [27, 13], [27, 26], [11, 23]]);
  pen.fill();
  pen.fillStyle = '#8a6440';
  poly(pen, [[11, 10], [27, 13], [27, 14.4], [11, 11.4]]);
  pen.fill();
  pen.fillStyle = '#4b2f1a'; // the shaft, pointing at the sky
  poly(pen, [[24, 12], [30, 3], [31.4, 4], [25.6, 13]]);
  pen.fill();
  pen.fillStyle = '#2e1c0f'; // a wheel up, a wheel down
  ell(pen, 19, 8.5, 3.6, 2);
  pen.fill();
  pen.fillStyle = '#7a5530';
  ell(pen, 19, 8.5, 2.6, 1.3);
  pen.fill();
  pen.fillStyle = '#2e1c0f';
  ell(pen, 19, 25.5, 3.6, 2);
  pen.fill();
}

/** Black roots heaved up through the cobbles, a loop and two broken ends. */
function worldRoots(pen: Pen): void {
  cobbles(pen); // they stand in the plaza, so the lane runs under them
  pen.fillStyle = '#1f1a15'; // the earth they broke through
  ell(pen, 15, 22, 14, 7);
  pen.fill();
  pen.fillStyle = 'rgba(0,0,0,0.45)';
  ell(pen, 16, 26, 14, 4);
  pen.fill();
  pen.fillStyle = '#3b3c40'; // cobbles thrown up round the break
  for (const [x, y, a] of [[5, 24, 0.4], [26, 25, -0.5], [12, 28, 0.2], [22, 21, 0.8]]) {
    pen.save();
    pen.translate(x, y);
    pen.rotate(a);
    pen.fillRect(-2.6, -2, 5.2, 4);
    pen.restore();
  }
  pen.lineCap = 'round';
  for (const [w, c] of [[5.2, '#14110f'], [3.4, '#2a221c']] as const) {
    pen.strokeStyle = c;
    pen.lineWidth = w;
    pen.beginPath();
    pen.moveTo(3, 25);
    pen.bezierCurveTo(8, 6, 20, 6, 24, 24);
    pen.moveTo(18, 26);
    pen.quadraticCurveTo(24, 14, 29, 12);
    pen.stroke();
  }
  pen.lineCap = 'butt';
  pen.fillStyle = rgba('#0b0d0a', 0.8); // sap weeping from the bark
  ell(pen, 13, 12, 1, 1.6);
  pen.fill();
  ell(pen, 26, 17, 0.9, 1.4);
  pen.fill();
  pen.fillStyle = rgba(SNOW, 0.6);
  ell(pen, 13, 9.4, 3, 0.8);
  pen.fill();
}

/** A cart packed for the road: a chest, rolled bedding and a spinning wheel lashed on. */
function ladenLoad(pen: Pen): void {
  pen.fillStyle = '#5a3d27'; // the chest
  pen.fillRect(6, 10, 10, 8);
  pen.fillStyle = '#3a3d44';
  pen.fillRect(6, 12, 10, 1);
  pen.fillRect(10.5, 10, 1, 8);
  pen.fillStyle = '#8a7a62'; // rolled bedding
  ell(pen, 21, 15.5, 5.5, 2.6);
  pen.fill();
  pen.fillStyle = '#6f5f48';
  ell(pen, 16.4, 15.5, 1.2, 2.6);
  pen.fill();
  pen.strokeStyle = '#7a5530'; // the spinning wheel on top
  pen.lineWidth = 1;
  ell(pen, 20, 8, 4.4, 4.4);
  pen.stroke();
  pen.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    pen.moveTo(20 - Math.cos(a) * 4.4, 8 - Math.sin(a) * 4.4);
    pen.lineTo(20 + Math.cos(a) * 4.4, 8 + Math.sin(a) * 4.4);
  }
  pen.stroke();
  pen.strokeStyle = '#2e1c0f'; // the lashing rope
  pen.lineWidth = 0.6;
  pen.beginPath();
  pen.moveTo(5, 18);
  pen.lineTo(27, 11);
  pen.stroke();
}

/** One of Torvald's ward-stones: a squat stone with Thor's hammer cut in, oil-dark at the foot. */
function wardStone(pen: Pen): void {
  shadow(pen, 9);
  pen.fillStyle = '#6a6f78';
  pen.beginPath();
  pen.roundRect(9, 9, 14, 19, 6);
  pen.fill();
  pen.fillStyle = '#868c95';
  pen.fillRect(10, 11, 2, 15);
  pen.fillStyle = '#e0b552'; // the hammer, picked out in gold
  pen.fillRect(12, 13, 8, 3.4);
  pen.fillRect(15, 16, 2, 7);
  pen.fillStyle = rgba('#e0b552', 0.35); // holy oil
  ell(pen, 16, 27.5, 7, 1.6);
  pen.fill();
  pen.fillStyle = rgba(SNOW, 0.9);
  ell(pen, 16, 9.6, 5, 1.2);
  pen.fill();
}

/** A muster rack: a timber frame with spears upright and an axe hung on the end. */
function weaponRack(pen: Pen): void {
  shadow(pen, 13);
  pen.fillStyle = TIMBER;
  pen.fillRect(4, 14, 2, 14);
  pen.fillRect(26, 14, 2, 14);
  pen.fillRect(3, 14, 26, 2);
  pen.fillRect(3, 23, 26, 2);
  for (const x of [8, 12, 16, 20]) {
    pen.fillStyle = '#7a5530';
    pen.fillRect(x, 6, 1.2, 21);
    pen.fillStyle = '#a9b0b8';
    poly(pen, [[x - 0.8, 6.4], [x + 2, 6.4], [x + 0.6, 1.5]]);
    pen.fill();
  }
  pen.fillStyle = '#7a5530'; // the axe
  pen.fillRect(24, 8, 1.2, 15);
  pen.fillStyle = '#a9b0b8';
  poly(pen, [[25, 8.5], [29, 7], [29, 13], [25, 11.5]]);
  pen.fill();
  pen.fillStyle = rgba(SNOW, 0.85);
  pen.fillRect(3, 13.4, 26, 0.9);
}

/** A small standing stone for one lost at the altar, a candle at its foot. */
function memorialStone(pen: Pen): void {
  shadow(pen, 8);
  pen.fillStyle = '#5d636b';
  pen.beginPath();
  pen.roundRect(11, 8, 10, 20, 4);
  pen.fill();
  pen.fillStyle = '#767c85';
  pen.fillRect(12, 10, 1.6, 17);
  pen.strokeStyle = '#2b2d31'; // the cut name
  pen.lineWidth = 0.8;
  pen.beginPath();
  for (const y of [13, 16, 19]) {
    pen.moveTo(14, y);
    pen.lineTo(18.5, y - 0.6);
  }
  pen.stroke();
  pen.fillStyle = '#e8e2d0'; // the candle and its flame
  pen.fillRect(22, 24, 1.6, 4);
  pen.fillStyle = HEARTH;
  ell(pen, 22.8, 23, 0.8, 1.3);
  pen.fill();
  pen.fillStyle = rgba(SNOW, 0.85);
  ell(pen, 16, 8.6, 4, 1);
  pen.fill();
}

/** Sól's brazier: an iron bowl on three legs, burning high. */
function solBrazier(pen: Pen): void {
  shadow(pen, 10);
  pen.strokeStyle = '#2b2c31';
  pen.lineWidth = 1.4;
  pen.beginPath();
  for (const [ax, bx] of [[12, 8], [16, 16], [20, 24]]) {
    pen.moveTo(ax, 17);
    pen.lineTo(bx, 28);
  }
  pen.stroke();
  pen.fillStyle = '#3a3d44';
  poly(pen, [[7, 13], [25, 13], [21, 19], [11, 19]]);
  pen.fill();
  pen.fillStyle = '#d6a542'; // a sun-disc on the bowl
  ell(pen, 16, 16, 2, 2);
  pen.fill();
  pen.fillStyle = '#f97316'; // the fire
  poly(pen, [[8, 13], [11, 6], [13, 10], [16, 2], [19, 9], [21, 5], [24, 13]]);
  pen.fill();
  pen.fillStyle = '#fbbf24';
  poly(pen, [[11, 13], [14, 7], [16, 10], [18, 6], [21, 13]]);
  pen.fill();
}

/** Thrym's frost-shrine: a cairn rimed white, an icicle crown and a ring of frost on the ground. */
function thrymShrine(pen: Pen): void {
  pen.fillStyle = rgba('#cfe6f2', 0.35);
  ell(pen, 16, 27, 13, 4);
  pen.fill();
  for (const [x, y, rx, ry, c] of [[16, 24, 9, 4.5, '#5b6470'], [16, 18, 7, 3.8, '#66707c'], [16, 12.5, 5, 3.2, '#727c88'], [16, 8, 3.4, 2.4, '#7d8894']] as const) {
    pen.fillStyle = c;
    ell(pen, x, y, rx, ry);
    pen.fill();
    pen.fillStyle = rgba('#e6f3fa', 0.75);
    ell(pen, x - 1, y - ry * 0.6, rx * 0.7, ry * 0.35);
    pen.fill();
  }
  pen.fillStyle = rgba('#dff1fa', 0.9); // the icicle crown
  for (const x of [13, 16, 19]) poly(pen, [[x - 1, 6.4], [x + 1, 6.4], [x, 1.5]]), pen.fill();
}

/** The ground split by a tremor, warm air misting out of the crack. */
function tremorCrack(pen: Pen): void {
  pen.fillStyle = rgba('#14171c', 0.35); // heaved, darkened ground along the split
  ell(pen, 16, 16, 14, 7, 0.55);
  pen.fill();
  pen.strokeStyle = '#0b0d10';
  pen.lineWidth = 3;
  pen.lineJoin = 'round';
  pen.beginPath();
  pen.moveTo(2, 10);
  pen.lineTo(9, 14);
  pen.lineTo(13, 12);
  pen.lineTo(19, 18);
  pen.lineTo(24, 17);
  pen.lineTo(30, 23);
  pen.moveTo(13, 12);
  pen.lineTo(14, 6);
  pen.moveTo(19, 18);
  pen.lineTo(17, 26);
  pen.stroke();
  pen.strokeStyle = rgba(SNOW, 0.35);
  pen.lineWidth = 0.7;
  pen.beginPath();
  pen.moveTo(2, 11.4);
  pen.lineTo(9, 15.4);
  pen.lineTo(13, 13.4);
  pen.lineTo(19, 19.4);
  pen.stroke();
  pen.lineJoin = 'miter';
  pen.fillStyle = rgba('#e8eef2', 0.14);
  ell(pen, 15, 13, 7, 4);
  pen.fill();
}

/** Black sap welled up in a glossy pool, with a few beads still rising. */
function blackSap(pen: Pen): void {
  pen.fillStyle = '#0b0d0a';
  pen.beginPath();
  pen.moveTo(6, 20);
  pen.bezierCurveTo(4, 13, 14, 11, 18, 14);
  pen.bezierCurveTo(24, 10, 30, 17, 26, 22);
  pen.bezierCurveTo(23, 27, 10, 27, 6, 20);
  pen.fill();
  pen.fillStyle = rgba('#5a6a3c', 0.35); // a sick sheen
  ell(pen, 14, 16.5, 4, 1.4, -0.2);
  pen.fill();
  pen.fillStyle = '#1a1d16';
  for (const [x, y, r] of [[21, 18, 1.4], [11, 21, 1], [17, 22, 0.8]]) {
    ell(pen, x, y, r, r);
    pen.fill();
  }
}

export function prop(draw: (pen: Pen) => void): SpriteRecipe {
  return (ctx: Pen, ox: number, oy: number) => {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.beginPath();
    ctx.rect(0, 0, 32, 32);
    ctx.clip();
    draw(ctx);
    ctx.restore();
  };
}

/**
 * A prop the hero can't walk through, on a dark footing with a crisp rim, so it reads as solid
 * from a distance (owner, 19 Dec 2026: AI playtesters took statues and the fountain for walkable).
 */
function blocker(draw: (pen: Pen) => void): SpriteRecipe {
  return prop((pen) => {
    pen.fillStyle = 'rgba(6,8,12,0.55)';
    ell(pen, 16, 27.5, 14, 4.5);
    pen.fill();
    pen.strokeStyle = 'rgba(0,0,0,0.8)';
    pen.lineWidth = 1.2;
    pen.stroke();
    draw(pen);
  });
}

/** Recipes for the town's pack tiles (tiles.ts): the lanes and fountain as areas, the rest as props. */
export function townThingRecipes(): Record<string, SpriteRecipe> {
  const out: Record<string, SpriteRecipe> = {};
  for (let q = 0; q < 4; q++) {
    out[`town_road~q${q}`] = prop((pen) => macroQuadrant(pen, q, cobbles));
    for (const [type, state] of [['town_fountain', 'frozen'], ['town_fountain_thawed', 'running'], ['town_fountain_sapped', 'sapped']] as const) {
      out[`${type}~q${q}`] = prop((pen) => {
        // Not seamless: one fountain per 2x2 block, so draw it once rather than wrapped.
        pen.save();
        pen.translate(-(q & 1) * 32, -(q >> 1) * 32);
        fountain(pen, state);
        pen.restore();
      });
    }
  }
  for (const side of ['N', 'E', 'S', 'W'] as const) out[`town_road~edge${side}`] = prop((pen) => roadEdge(pen, side));
  out['town_pine~prop'] = blocker(pine);
  out['town_statue~prop'] = blocker(statue);
  out['town_hay_cart~prop'] = blocker((pen) => cart(pen, hay));
  out['town_goods_cart~prop'] = blocker((pen) => cart(pen, goods));
  out['town_barrels~prop'] = blocker(barrels);
  out['town_woodpile~prop'] = blocker(woodpile);
  out['town_market_stall~prop'] = blocker(stall);
  out['town_crates~prop'] = blocker(crates);
  out['town_anvil~prop'] = blocker(anvil);
  out['town_rune_stone~prop'] = blocker(runeStone);
  out['town_cauldron~prop'] = blocker(cauldron);
  out['town_shrine~prop'] = blocker(shrine);
  out['town_lectern~prop'] = blocker(lectern);
  out['town_strongbox~prop'] = blocker(strongbox);
  out['town_kennel~prop'] = blocker(kennel);
  out['town_stall_open~prop'] = blocker(openStall);
  out['town_toppled_cart~prop'] = blocker(toppledCart);
  out['town_world_roots~prop'] = blocker(worldRoots);
  out['town_laden_cart~prop'] = blocker((pen) => cart(pen, ladenLoad));
  out['town_ward_stone~prop'] = blocker(wardStone);
  out['town_weapon_rack~prop'] = blocker(weaponRack);
  out['town_memorial_stone~prop'] = blocker(memorialStone);
  out['town_sol_brazier~prop'] = blocker(solBrazier);
  out['town_thrym_shrine~prop'] = blocker(thrymShrine);
  out['town_tremor_crack~prop'] = prop(tremorCrack);
  out['town_black_sap~prop'] = prop(blackSap);
  return out;
}
