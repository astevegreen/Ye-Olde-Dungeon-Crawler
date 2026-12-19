import type { Entity, GameEngine, Item, TileDefinition } from '../engine';
import { Monster, Container, statusDisplayName } from '../engine';
import type { Camera } from './camera';
import type { ThemeTokens } from '../engine';
import { resolveThemeTokens } from './theme';
import { drawAllyBrackets, drawHostileBrackets } from './markers/markers';
import { escapeHtml } from '../ui/html';
import { stackLabel } from '../ui/stackLabel';
import { iconHtml, type UiIconName } from '../ui/icons';
import type { MapCardSpec } from '../ui/mapCards/mapCardLayer';

/**
 * Zero-click inspect: pointing at a tile (the mouse, a sidebar row, or the companion card)
 * brackets a monster on the map and shows its target card, or labels a pile, door or
 * stairs. An ally (the hero's own faction, e.g. the companion) is bracketed and carded as
 * one, not as a target. The brackets are canvas; the card and the labels are DOM cards
 * over the map (card(), below).
 */
export class TacticalTargetOverlay {
  private hoveredWorldX: number | null = null;
  private hoveredWorldY: number | null = null;

  public setHoveredTile(x: number | null, y: number | null): void {
    this.hoveredWorldX = x;
    this.hoveredWorldY = y;
  }

  public clearHover(): void {
    this.hoveredWorldX = null;
    this.hoveredWorldY = null;
  }

  public get hoveredTile(): { x: number; y: number } | null {
    if (this.hoveredWorldX === null || this.hoveredWorldY === null) return null;
    return { x: this.hoveredWorldX, y: this.hoveredWorldY };
  }

  /** The hovered tile when it is on the map and in sight. */
  private visibleHover(engine: GameEngine): { x: number; y: number } | null {
    const t = this.hoveredTile;
    if (!t || !engine.map?.inBounds(t.x, t.y) || !engine.fov.isVisible(t.x, t.y)) return null;
    return t;
  }

  private hoveredMonster(engine: GameEngine, t: { x: number; y: number }): Monster | null {
    const entity = engine.map.getEntityAt(t.x, t.y);
    return entity instanceof Monster && entity.isAlive() ? entity : null;
  }

  /**
   * Brackets the hovered monster: an enemy's angular ones, which move on the draw's clock
   * `now` (0 holds them still), or an ally's still rounded ones. True when the brackets move,
   * so the map keeps redrawing on its idle tick.
   */
  public render(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    camera: Camera,
    cellSize: number,
    offsetX: number,
    offsetY: number,
    _virtualWidth: number,
    _virtualHeight: number,
    themeTokens?: ThemeTokens,
    now = 0
  ): boolean {
    if (this.hoveredWorldX === null || this.hoveredWorldY === null) return false;
    const t = this.visibleHover(engine);
    const monster = t && this.hoveredMonster(engine, t);
    if (!t || !monster) return false;
    const screen = camera.worldToScreen(t.x, t.y, cellSize, offsetX, offsetY);
    if (!screen) return false;
    const theme = resolveThemeTokens(themeTokens);
    if (isAlly(monster)) {
      drawAllyBrackets(ctx, screen.x, screen.y, cellSize, theme);
      return false;
    }
    drawHostileBrackets(ctx, screen.x, screen.y, cellSize, now, theme);
    return true;
  }

  /** The monster's target card, docked top-right, or a label above a pile, door or stairs. */
  public card(engine: GameEngine, camera: Camera, cellSize: number, offsetX: number, offsetY: number): MapCardSpec | null {
    const t = this.visibleHover(engine);
    if (!t) return null;

    const monster = this.hoveredMonster(engine, t);
    if (monster) return { className: 'mc-panel mc-target', place: { dock: 'top-right' }, html: targetCardHtml(monster, engine.manifest) };

    const screen = camera.worldToScreen(t.x, t.y, cellSize, offsetX, offsetY);
    if (!screen) return null;
    const place = { tile: { x: screen.x, y: screen.y, size: cellSize } };

    const items = engine.map.getItemsAt(t.x, t.y);
    if (items && items.length > 0) return { className: 'mc-pill is-loot', place, html: pileLabelHtml(items) };

    const label = fixtureLabel(engine, t.x, t.y);
    return label ? { className: 'mc-pill is-fixture', place, html: `${iconHtml(label.icon)} ${escapeHtml(label.text)}` } : null;
  }
}

/**
 * On the hero's side: the companion, or anything else of the player's faction. The map
 * marks it as one (gold brackets, a ring underfoot, a rounded health bar), never as a target.
 */
export function isAlly(entity: Entity): boolean {
  return entity.type !== 'player' && entity.faction === 'player';
}

/**
 * The target card: name, health, and a wind-up warning or the monster's conditions. An
 * ally's card has the shield, not the attack icon, says it is at your side, and never
 * warns of its wind-ups; a neutral monster's says it stands aside.
 */
export function targetCardHtml(monster: Monster, manifest?: GameEngine['manifest']): string {
  const ally = isAlly(monster);
  const pct = monster.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((monster.hp / monster.maxHp) * 100))) : 0;
  const neutral = monster.faction === 'neutral';
  let note = ally ? `<div class="mc-intent is-good">At your side</div>` : neutral ? `<div class="mc-intent is-info">Stands aside</div>` : '';
  if (!ally && !neutral && monster.intent?.type === 'windup') {
    note = `<div class="mc-intent is-warn">${iconHtml('warning')} Winding up an attack</div>`;
  } else {
    const statuses = monster.statusManager?.getAll() ?? [];
    if (statuses.length > 0) note += `<div class="mc-line mc-status"><span>${escapeHtml(statuses.map((s) => statusDisplayName(manifest, s.type)).join(', '))}</span></div>`;
  }
  return `
    <div class="mc-head"><span class="mc-title">${iconHtml(ally ? 'shield' : neutral ? 'info' : 'attack')} <span>${escapeHtml(monster.name)}</span></span><span class="mc-tag ui-num">${monster.hp} / ${monster.maxHp}</span></div>
    <div class="mc-body"><div class="ui-bar mc-hp"><i style="width: ${pct}%"></i></div>${note}</div>`;
}

/** A pile's label: the container, or the top item and how many more lie under it. */
export function pileLabelHtml(items: readonly Item[]): string {
  const first = items[0];
  if (first instanceof Container) {
    return `${iconHtml('chest')} ${escapeHtml(stackLabel(first))}${first.wasOpened ? '' : ' (unopened)'}`;
  }
  const more = items.length > 1 ? ` (+${items.length - 1} more)` : '';
  return `${iconHtml('loot')} ${escapeHtml(stackLabel(first))}${more}`;
}

/** A town building's sign: its name at its door, on the street side (below a door in the building's south wall). */
export interface TownSign {
  x: number;
  y: number;
  name: string;
  streetBelow: boolean;
}

/**
 * The signs of the town's buildings whose doors the hero has seen, for the town (floor 0) only.
 * A name on the hovered door alone wasn't enough: in AI playtest round 5 all four testers looked
 * for the shops, and found only the plaza's market stalls, which are scenery.
 */
export function townSigns(engine: GameEngine, floor: number = engine.currentFloor): TownSign[] {
  if (floor !== 0) return [];
  const sight = engine.getFloorFov(0);
  if (!sight) return [];
  return (engine.manifest?.town?.buildings ?? [])
    .filter((b) => sight.isExplored(b.door.x, b.door.y))
    .map((b) => ({ x: b.door.x, y: b.door.y, name: b.name, streetBelow: b.door.y >= b.bounds.y2 }));
}

/**
 * A fixture's label: stairs, or a door, which names its town building (the map carries no shop signs, so
 * testers never found the shops by name, AI playtest round 2).
 */
export function fixtureLabel(engine: GameEngine, x: number, y: number): { icon: UiIconName; text: string } | null {
  const tile: TileDefinition | null | undefined = engine.map.getTile(x, y);
  const isDoor = tile?.type === 'door_closed' || tile?.type === 'door_open';
  const building = isDoor && engine.currentFloor === 0 ? engine.manifest?.town?.buildings.find((b) => b.door.x === x && b.door.y === y) : undefined;
  if (building) return { icon: 'door', text: building.name };
  switch (tile?.type) {
    case 'stairs_down':
      return { icon: 'stairs', text: 'Stairs down' };
    case 'stairs_up':
      return { icon: 'stairs', text: 'Stairs up' };
    case 'door_closed':
      return { icon: 'door', text: 'Closed door' };
    case 'door_open':
      return { icon: 'door', text: 'Open doorway' };
    default:
      return null;
  }
}
