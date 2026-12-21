import type { Position, VisualEffectDescriptor } from '../types';
import type { GameEngine } from '../engine';
import type { Entity } from '../entities/entity';
import type { ProjectilePathResult, SpellDefinition } from './types';
import { castGeometry, castReaches, targetingModeOf, type CastGeometry } from './castTrace';
import { getAreaOfEffectTiles } from './targeting';
import { sensesThroughWalls } from '../fov/sensing';

/** Where a delayed blast was cast from (`delayedBlast.ts`): its shape and burst cover what they marked then. */
export interface DelayedOrigin {
  x: number;
  y: number;
}

/** One targeted cast: who casts what, from where, at which tile. */
export interface TargetedCast {
  engine: GameEngine;
  spell: SpellDefinition;
  caster: Entity;
  /** Where it is cast from: a delayed blast's own origin, wherever its caster went since. */
  from: Position;
  aim: Position;
  delayed: boolean;
}

/** What a cast reached, before its effects run: the creatures, the tiles, and how it looked and read. */
export interface CastReach {
  targets: Entity[];
  tiles: Position[];
  /** What the cast says of itself, or nothing when it says only that it was cast. */
  description: string;
  effects: VisualEffectDescriptor[];
}

type BurstEffect = Extract<VisualEffectDescriptor, { type: 'burst' }>;

function elementDefaultColor(element?: string): string {
  switch (element) {
    case 'fire':
      return '#f97316';
    case 'cold':
    case 'ice':
      return '#38bdf8';
    case 'lightning':
      return '#facc15';
    case 'healing':
      return '#4ade80';
    case 'arcane':
    default:
      return '#818cf8';
  }
}

/** The colour a spell's effects play in: its own, else its element's (or `element`'s, for a hit of another). */
export function spellColorOf(spell: SpellDefinition, element = spell.element): string {
  return spell.visual?.color ?? elementDefaultColor(element);
}

/** The drawn art a spell's effects play: its own (`visual.fx`), else its element's. */
export function spellFxOf(spell: SpellDefinition): string | undefined {
  return spell.visual?.fx ?? spell.element;
}

/** "catching 3 targets!", or "catching no one." for an empty blast. */
function catching(hit: number): string {
  if (hit === 0) return 'catching no one.';
  return hit === 1 ? 'catching 1 target!' : `catching ${hit} targets!`;
}

/** " after 2 bounces", or nothing for a ray that flew straight. */
function afterBounces(count: number): string {
  if (count <= 0) return '';
  return count === 1 ? ' after 1 bounce' : ` after ${count} bounces`;
}

/** The centre and reach of a burst drawn over `tiles` (a shape's), so its playback covers them. */
function boundsOf(tiles: Position[]): { epicenter: Position; radius: number } {
  const xs = tiles.map((t) => t.x);
  const ys = tiles.map((t) => t.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const epicenter = { x: Math.round((minX + maxX) / 2), y: Math.round((minY + maxY) / 2) };
  return { epicenter, radius: Math.max(maxX - epicenter.x, epicenter.x - minX, maxY - epicenter.y, epicenter.y - minY) };
}

/** The living creatures on `tiles`, the caster among them. */
function livingOn(engine: GameEngine, tiles: Position[]): Entity[] {
  return tiles.map((t) => engine.map.getEntityAt(t.x, t.y)).filter((e): e is Entity => !!e && e.isAlive());
}

/** The living creatures on `tiles` a shape or a flight strikes: never its own caster. */
export function othersOn({ engine, caster }: Pick<TargetedCast, 'engine' | 'caster'>, tiles: Position[]): Entity[] {
  return livingOn(engine, tiles).filter((e) => e !== caster);
}

function burstStyle(element?: string): BurstEffect['style'] {
  if (element === 'fire') return 'flame';
  return element === 'lightning' ? 'spark' : 'shockwave';
}

function burstOver({ spell }: TargetedCast, epicenter: Position, radius: number): VisualEffectDescriptor {
  return {
    type: 'burst',
    epicenter: { x: epicenter.x, y: epicenter.y },
    radius,
    color: spellColorOf(spell),
    fx: spellFxOf(spell),
    durationMs: spell.visual?.durationMs ?? 250,
    style: burstStyle(spell.element),
  };
}

/** The flight along `path`; one that bounces off walls steps from tile to tile. */
function flightAlong({ spell }: TargetedCast, path: ProjectilePathResult['path'], origin: Position, reflects = false): VisualEffectDescriptor {
  return {
    type: 'projectile',
    path,
    origin,
    color: spellColorOf(spell),
    fx: spellFxOf(spell),
    spriteId: spell.visual?.spriteId,
    stepDelayMs: spell.visual?.stepDelayMs ?? (reflects ? 20 : 25),
    travelMode: spell.visual?.travelMode ?? (reflects ? 'stepped' : 'smooth'),
  };
}

const plainPath = (path: Position[]) => path.map(({ x, y }) => ({ x, y }));
const bouncedPath = (ray: ProjectilePathResult) => ray.path.map((p) => ({ x: p.x, y: p.y, isReflection: p.isReflection }));

/** Where the cast goes, as the aim preview draws it. A delayed burst flew when it was cast: it lands on the tile it marked. */
export function geometryOf({ engine, spell, caster, from, aim, delayed }: TargetedCast): CastGeometry {
  const geo = castGeometry(engine, spell, { id: caster.id, ...from }, aim);
  if (!delayed || !geo.burst) return geo;
  return { reflects: false, burst: { epicenter: { x: aim.x, y: aim.y }, radius: geo.burst.radius } };
}

/**
 * Why the hero's ray aimed at a creature would be wasted, or null when it is worth its cost: it
 * reaches that creature, or strikes something else on its way (another creature, a temporary
 * wall, water a lightning bolt shocks). A tile with no creature the hero knows of is never
 * refused, or aiming would feel out the dark; nor is a burst, whose ground is struck wherever it
 * lands, nor a delayed ray, whose mark a creature may yet walk into.
 */
export function rayRefusal(engine: GameEngine, hero: Entity, spell: SpellDefinition, aim: Position): string | null {
  const target = engine.map.getEntityAt(aim.x, aim.y);
  if (!target?.isAlive() || target === hero || spell.delay) return null;
  if (!engine.fov.isVisible(aim.x, aim.y) && !sensesThroughWalls(engine, target)) return null;
  const { ray, burst, back } = castGeometry(engine, spell, hero, aim);
  if (!ray || burst || castReaches(engine, spell, hero, aim)) return null;
  const strikesAnother = othersOn({ engine, caster: hero }, ray.path).length > 0;
  const strikesWall = ray.wallTile !== undefined && engine.map.tempWalls.has(ray.wallTile.x, ray.wallTile.y);
  const shocksWater = !back && spell.element === 'lightning' && waterAlong(engine, ray) !== undefined;
  if (strikesAnother || strikesWall || shocksWater) return null;
  return ray.hitWall || ray.reflectionsCount > 0
    ? `No clear line to ${target.name}: something solid is in the way.`
    : `Too far: ${target.name} is out of range.`;
}

/** Resolves what `cast` reaches along `geo`, logging it as it goes; its spell's effects have yet to run. */
export function reachOf(cast: TargetedCast, geo: CastGeometry): CastReach {
  const mode = targetingModeOf(cast.spell);
  if (geo.back && geo.ray) return reachOutAndBack(cast, geo.ray, geo.back);
  if (geo.area) return reachArea(cast, geo.area);
  if ((mode === 'ray' || mode === 'bounce_ray') && geo.ray) return reachAlongRay(cast, geo, geo.ray);
  if (geo.burst) return reachThrownBurst(cast, geo.burst, geo.ray);
  return reachTile(cast);
}

/** Out and back: everything on its flight now; its return strikes after its effects (`SpellPipeline`). */
function reachOutAndBack(cast: TargetedCast, ray: ProjectilePathResult, back: Position[]): CastReach {
  const tiles = plainPath(ray.path);
  const targets = othersOn(cast, tiles);
  const description = `${cast.caster.name} hurls ${cast.spell.name}, striking ${targets.length} target(s) on its way out!`;
  cast.engine.log(description);
  const effects = [flightAlong(cast, plainPath(ray.path), cast.from), flightAlong(cast, plainPath(back), ray.impactTile)];
  return { targets, tiles, description, effects };
}

function reachArea(cast: TargetedCast, tiles: Position[]): CastReach {
  const { engine, spell, caster, from, delayed } = cast;
  const targets = othersOn(cast, tiles);
  const { epicenter, radius } = boundsOf(tiles.length > 0 ? tiles : [from]);
  const opening = delayed ? `${caster.name}'s ${spell.name} strikes` : `${caster.name} casts ${spell.name}`;
  const description = `${opening}, ${catching(targets.length)}`;
  engine.log(description);
  return { targets, tiles, description, effects: [burstOver(cast, epicenter, radius)] };
}

function reachAlongRay(cast: TargetedCast, geo: CastGeometry, ray: ProjectilePathResult): CastReach {
  const { engine, spell, caster } = cast;
  const effects = ray.path.length > 0 ? [flightAlong(cast, bouncedPath(ray), { x: caster.x, y: caster.y }, geo.reflects)] : [];
  const landed = geo.burst ? burstAt(cast, ray.impactTile, geo.burst.radius) : rayStrike(cast, ray);
  if (spell.element === 'lightning') shockWaterAlong(engine, spell, ray);
  return { ...landed, effects: [...effects, ...landed.effects] };
}

/** What a ray that doesn't burst struck where it stopped: a creature, a wall, or nothing. */
function rayStrike({ engine, spell, caster }: TargetedCast, ray: ProjectilePathResult): CastReach {
  const reach: CastReach = { targets: [], tiles: [ray.impactTile], description: '', effects: [] };
  const bounceNote = afterBounces(ray.reflectionsCount);
  if (!ray.hitEntityId) {
    reach.description = ray.hitWall
      ? `${caster.name} casts ${spell.name}, impacting a wall${bounceNote}.`
      : `${caster.name} casts ${spell.name}, but it strikes nothing and fades${bounceNote}.`;
    engine.log(reach.description);
    return reach;
  }
  const struck = engine.map.getEntityById(ray.hitEntityId);
  if (!struck?.isAlive()) return reach;
  reach.targets.push(struck);
  if (ray.reflectionsCount > 0) engine.log(`${caster.name}'s ${spell.name} ricochets${bounceNote}!`);
  reach.description = `${caster.name} casts ${spell.name} at ${struck.name}.`;
  return reach;
}

/** A thrown burst flies to the tile aimed at and bursts where it stops. */
function reachThrownBurst(cast: TargetedCast, burst: NonNullable<CastGeometry['burst']>, ray?: ProjectilePathResult): CastReach {
  const flight = ray ? [flightAlong(cast, bouncedPath(ray), { x: cast.caster.x, y: cast.caster.y })] : [];
  const landed = burstAt(cast, burst.epicenter, burst.radius);
  return { ...landed, effects: [...flight, ...landed.effects] };
}

/** A blast at `epicenter`: it catches everyone in reach, its own caster too. */
function burstAt(cast: TargetedCast, epicenter: Position, radius: number): CastReach {
  const { engine, spell, caster, delayed } = cast;
  const tiles = getAreaOfEffectTiles(engine.map, epicenter.x, epicenter.y, radius);
  const targets = livingOn(engine, tiles);
  const opening = delayed ? `${caster.name}'s ${spell.name} strikes` : `${caster.name} casts ${spell.name}! An explosive blast erupts`;
  const description = `${opening}, ${catching(targets.length)}`;
  engine.log(description);
  return { targets, tiles, description, effects: [burstOver(cast, epicenter, radius)] };
}

/** A spell aimed straight at a creature or a tile. */
function reachTile({ engine, spell, caster, aim }: TargetedCast): CastReach {
  const tiles = [{ x: aim.x, y: aim.y }];
  const [struck] = livingOn(engine, tiles);
  if (struck) return { targets: [struck], tiles, description: `${caster.name} casts ${spell.name} at ${struck.name}.`, effects: [] };
  const description = `${caster.name} casts ${spell.name}.`;
  engine.log(description);
  return { targets: [], tiles, description, effects: [] };
}

/** The first water a ray crosses: laid or shallow, as the pool's own flood-fill counts it. */
function waterAlong(engine: GameEngine, ray: ProjectilePathResult): Position | undefined {
  return ray.path.find((p) => engine.surfaces?.terrainAt(engine, p.x, p.y) === 'shallow_water');
}

/** Lightning that crosses water shocks the pool it crossed. */
function shockWaterAlong(engine: GameEngine, spell: SpellDefinition, ray: ProjectilePathResult): void {
  if (!engine.surfaces) return;

  // If the ray's own impact hit an entity standing in water, applyDamageEffect's
  // call to triggerElementalReaction will already flood-fill and shock the whole
  // pool at the correct 200% rate — firing again here would double-damage everyone
  // in that pool. Only self-trigger when that won't happen (miss, or hit entity
  // standing on dry land while the ray still crossed water).
  const struck = ray.hitEntityId ? engine.map.getEntityById(ray.hitEntityId) : undefined;
  if (struck) {
    const tile = engine.map.getTile(struck.x, struck.y);
    const cell = engine.surfaces.getCell(struck.x, struck.y);
    if (cell?.surface?.type === 'water' || tile?.type === 'shallow_water') return;
  }

  const waterSeed = waterAlong(engine, ray);
  if (!waterSeed) return;
  engine.surfaces.triggerElementalReaction(waterSeed.x, waterSeed.y, spell.element || 'lightning', spell.basePower || 16, engine);
}
