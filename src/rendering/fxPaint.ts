import type {
  ProjectileEffectDescriptor,
  BurstEffectDescriptor,
  ScreenFlashEffectDescriptor,
  ChainLinkEffectDescriptor,
  FxSurface,
  SpellFxArt,
} from '../engine';
import type { Camera } from './camera';

/**
 * What `CanvasFXRunner` keeps for each playing effect, and how each is painted onto the
 * canvas. Painting reads the effect and the clock it is given; it never advances an effect.
 */

export type Cell = { x: number; y: number };

/** One straight stretch of a flight, between the caster, the wall bounces and the end. */
export interface FlightLeg {
  from: Cell;
  to: Cell;
  /** Path steps it takes: its share of the flight time. */
  steps: number;
}

interface ActiveProjectile {
  type: 'projectile';
  descriptor: ProjectileEffectDescriptor;
  currentStepIndex: number;
  progressInStep: number; // 0..1 for smooth interpolation
  totalSteps: number;
  /** 0..1 over the whole flight, whatever the travel mode. */
  progress: number;
  startTime: number;
  completed: boolean;
  tailHistory: Array<{ x: number; y: number; alpha: number }>;
  art?: SpellFxArt;
  legs: FlightLeg[];
  /** It lands with the art's impact; false when a burst bursts where it lands and draws one there. */
  impact: boolean;
}

export interface ActiveBurst {
  type: 'burst';
  descriptor: BurstEffectDescriptor;
  startTime: number;
  durationMs: number;
  completed: boolean;
  /** The art draws the blast, so only the ring showing its reach is drawn here. */
  drawn: boolean;
  particles: Array<{
    x: number;
    y: number;
    vx: number;
    vy: number;
    color: string;
    size: number;
  }>;
}

interface ActiveScreenFlash {
  type: 'screen_flash';
  descriptor: ScreenFlashEffectDescriptor;
  startTime: number;
  durationMs: number;
  completed: boolean;
}

interface ActiveChainLink {
  type: 'chain_link';
  descriptor: ChainLinkEffectDescriptor;
  startTime: number;
  durationMs: number;
  completed: boolean;
  segments: Array<{ x: number; y: number }>;
  art?: SpellFxArt;
}

/** Pack art playing on its own clock: an impact, a self cast or a melee blow. */
export interface ActiveDrawn {
  type: 'drawn';
  /** Draws at progress p, in world pixels with tiles `cs` wide. */
  draw: (ctx: FxSurface, cs: number, p: number) => void;
  startTime: number;
  durationMs: number;
  completed: boolean;
}

/** Holds a tactical batch while the start of an impact plays on the ambient list. */
interface ActiveHold {
  type: 'hold';
  startTime: number;
  durationMs: number;
  completed: boolean;
}

export type ActiveEffect = ActiveProjectile | ActiveBurst | ActiveScreenFlash | ActiveChainLink | ActiveDrawn | ActiveHold;

/** Where the map sits on the canvas this frame. */
export interface FxView {
  camera: Camera;
  cellSize: number;
  offsetX: number;
  offsetY: number;
}

/** World pixels of a tile's centre. */
export const centre = (cell: Cell, cs: number): [number, number] => [(cell.x + 0.5) * cs, (cell.y + 0.5) * cs];

/** Screen pixels of a point in tile units. */
const toScreen = (view: FxView, x: number, y: number): [number, number] => [
  view.offsetX + (x - view.camera.startX) * view.cellSize,
  view.offsetY + (y - view.camera.startY) * view.cellSize,
];

/** 0..1 through an effect that runs for its own duration. */
const elapsedShare = (ef: { startTime: number; durationMs: number }, now: number): number =>
  Math.min(1, (now - ef.startTime) / ef.durationMs);

/**
 * Paints every unfinished effect, in order. `retro` draws flights tile by tile, as the
 * runner's retro mode does.
 */
export function paintEffects(ctx: CanvasRenderingContext2D, effects: readonly ActiveEffect[], view: FxView, now: number, retro: boolean): void {
  for (const ef of effects) {
    if (!ef.completed) paintEffect(ctx, ef, view, now, retro);
  }
}

function paintEffect(ctx: CanvasRenderingContext2D, ef: ActiveEffect, view: FxView, now: number, retro: boolean): void {
  switch (ef.type) {
    case 'projectile':
      if (ef.art?.bolt) paintBolt(ctx, ef, ef.art.bolt, view);
      else paintProjectile(ctx, ef, view, retro);
      return;
    case 'burst':
      paintBurst(ctx, ef, view, now);
      return;
    case 'chain_link':
      if (ef.art?.bolt) paintArtChain(ctx, ef, ef.art.bolt, view, now);
      else paintChainLink(ctx, ef, view, now);
      return;
    case 'screen_flash':
      paintScreenFlash(ctx, ef, now);
      return;
    case 'drawn': {
      const p = elapsedShare(ef, now);
      drawArt(ctx, view, (s) => ef.draw(s, view.cellSize, p));
      return;
    }
    case 'hold':
      return;
  }
}

/**
 * Runs pack art with the context translated to world pixels: the art seeds and snaps on
 * absolute positions, so in screen pixels it would shimmer as the camera scrolls.
 */
function drawArt(ctx: CanvasRenderingContext2D, view: FxView, draw: (surface: FxSurface) => void): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.translate(view.offsetX - view.camera.startX * view.cellSize, view.offsetY - view.camera.startY * view.cellSize);
  draw(ctx);
  ctx.restore();
}

type Bolt = NonNullable<SpellFxArt['bolt']>;

/** The art's bolt from one tile to another, at progress p. */
function drawBolt(ctx: CanvasRenderingContext2D, view: FxView, bolt: Bolt, from: Cell, to: Cell, p: number): void {
  drawArt(ctx, view, (s) => {
    const [x0, y0] = centre(from, view.cellSize);
    const [x1, y1] = centre(to, view.cellSize);
    bolt(s, x0, y0, x1, y1, p, view.cellSize);
  });
}

/** The art's bolt along the leg of the flight it is on. */
function paintBolt(ctx: CanvasRenderingContext2D, ef: ActiveProjectile, bolt: Bolt, view: FxView): void {
  const total = ef.legs.reduce((sum, leg) => sum + leg.steps, 0);
  if (total === 0) return;
  let at = ef.progress * total;
  let leg = ef.legs[ef.legs.length - 1];
  for (const l of ef.legs) {
    if (at <= l.steps) {
      leg = l;
      break;
    }
    at -= l.steps;
  }
  const p = Math.max(0, Math.min(1, at / leg.steps));
  drawBolt(ctx, view, bolt, leg.from, leg.to, p);
}

function paintArtChain(ctx: CanvasRenderingContext2D, ef: ActiveChainLink, bolt: Bolt, view: FxView, now: number): void {
  drawBolt(ctx, view, bolt, ef.descriptor.from, ef.descriptor.to, elapsedShare(ef, now));
}

const isPoint = (pt: { x?: unknown; y?: unknown } | undefined): pt is Cell =>
  !!pt && typeof pt.x === 'number' && typeof pt.y === 'number';

/** The flight's position in tile units, or null when its path has no usable point. */
function projectilePosition(ef: ActiveProjectile, stepped: boolean): [number, number] | null {
  const path = ef.descriptor.path;
  const p1 = path[ef.currentStepIndex] || path[path.length - 1];
  if (!isPoint(p1)) return null;
  if (stepped) return [p1.x + 0.5, p1.y + 0.5];
  const p2 = path[Math.min(path.length - 1, ef.currentStepIndex + 1)] || p1;
  const p2x = typeof p2.x === 'number' ? p2.x : p1.x;
  const p2y = typeof p2.y === 'number' ? p2.y : p1.y;
  return [p1.x + (p2x - p1.x) * ef.progressInStep + 0.5, p1.y + (p2y - p1.y) * ef.progressInStep + 0.5];
}

function paintTrail(ctx: CanvasRenderingContext2D, ef: ActiveProjectile, view: FxView): void {
  for (let i = 0; i < ef.tailHistory.length; i++) {
    const t = ef.tailHistory[i];
    const [tx, ty] = toScreen(view, t.x + 0.5, t.y + 0.5);
    const trailRadius = Math.max(1.5, view.cellSize * 0.18 * (1 - i / ef.tailHistory.length));
    ctx.fillStyle = ef.descriptor.color;
    ctx.globalAlpha = Math.max(0, t.alpha * 0.6);
    ctx.beginPath();
    ctx.arc(tx, ty, trailRadius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintProjectile(ctx: CanvasRenderingContext2D, ef: ActiveProjectile, view: FxView, retro: boolean): void {
  const path = ef.descriptor.path;
  if (!path || path.length === 0) return;

  const stepped = retro || ef.descriptor.travelMode === 'stepped';
  const at = projectilePosition(ef, stepped);
  if (!at) return;
  if (!stepped) paintTrail(ctx, ef, view);

  const [screenX, screenY] = toScreen(view, at[0], at[1]);

  // Draw core projectile glow & orb
  ctx.globalAlpha = 1.0;
  const radius = view.cellSize * 0.26;

  // Outer glow
  ctx.fillStyle = ef.descriptor.color;
  ctx.shadowColor = ef.descriptor.color;
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(screenX, screenY, radius * 1.3, 0, Math.PI * 2);
  ctx.fill();

  // Inner bright core
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(screenX, screenY, radius * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // If current tile is a wall ricochet reflection, draw energetic spark ring
  const currentPt = path[ef.currentStepIndex];
  if (currentPt?.isReflection) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(screenX, screenY, radius * 1.8, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function paintBurst(ctx: CanvasRenderingContext2D, ef: ActiveBurst, view: FxView, now: number): void {
  const progress = elapsedShare(ef, now);
  const alpha = Math.max(0, 1 - progress);
  const { epicenter, radius, style, color } = ef.descriptor;

  if (!isPoint(epicenter)) return;
  // With art, a self cast draws nothing more, and a blast only the ring that shows its reach.
  if (ef.drawn && (style === 'aura' || radius <= 0)) return;

  const [epicenterX, epicenterY] = toScreen(view, epicenter.x + 0.5, epicenter.y + 0.5);
  const reach = radius + 0.5;
  const currentRadiusPx = reach * view.cellSize * Math.sin(progress * Math.PI * 0.5);

  // Shockwave expansion ring
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 4 * alpha);
  ctx.globalAlpha = alpha * 0.9;
  ctx.beginPath();
  ctx.arc(epicenterX, epicenterY, currentRadiusPx, 0, Math.PI * 2);
  ctx.stroke();
  if (ef.drawn) return;

  // Inner fiery / energetic core flash
  if (progress < 0.6) {
    const coreAlpha = (0.6 - progress) / 0.6;
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = coreAlpha * 0.8;
    ctx.beginPath();
    ctx.arc(epicenterX, epicenterY, currentRadiusPx * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  // Radiating particles
  for (const p of ef.particles) {
    const [px, py] = toScreen(view, p.x + p.vx * progress * reach, p.y + p.vy * progress * reach);
    ctx.fillStyle = p.color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(px, py, p.size * alpha, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintChainLink(ctx: CanvasRenderingContext2D, ef: ActiveChainLink, view: FxView, now: number): void {
  const progress = elapsedShare(ef, now);
  const alpha = Math.max(0, 1 - progress);

  if (ef.segments.length < 2) return;

  ctx.strokeStyle = ef.descriptor.color;
  ctx.lineWidth = Math.max(1, 3 * alpha);
  ctx.shadowColor = ef.descriptor.color;
  ctx.shadowBlur = 8;
  ctx.globalAlpha = alpha;

  ctx.beginPath();
  const first = ef.segments[0];
  if (!isPoint(first)) return;
  const [sx, sy] = toScreen(view, first.x, first.y);
  ctx.moveTo(sx, sy);

  for (let i = 1; i < ef.segments.length; i++) {
    const seg = ef.segments[i];
    if (!isPoint(seg)) continue;
    const [px, py] = toScreen(view, seg.x, seg.y);
    ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  // White electric core highlight
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, 1.5 * alpha);
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  for (let i = 1; i < ef.segments.length; i++) {
    const seg = ef.segments[i];
    const [px, py] = toScreen(view, seg.x, seg.y);
    ctx.lineTo(px, py);
  }
  ctx.stroke();
}

function paintScreenFlash(ctx: CanvasRenderingContext2D, ef: ActiveScreenFlash, now: number): void {
  const alpha = Math.max(0, 0.4 * (1 - elapsedShare(ef, now)));
  ctx.fillStyle = ef.descriptor.color;
  ctx.globalAlpha = alpha;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}
