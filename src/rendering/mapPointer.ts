import { CloseDoorAction, Container, type GameEngine } from '../engine';
import { HeroDrag } from './heroDrag';
import type { Camera } from './camera';
import type { InspectOverlay } from './inspect-overlay';
import type { MapOverlay } from './map-overlay';
import type { MouseVectorOverlay } from './mouseVectorOverlay';
import type { TacticalTargetOverlay } from './tacticalTargetOverlay';
import type { TargetingOverlay } from './targeting-overlay';
import type { ViewportManager } from './viewport';
import type { ShopDialog } from '../ui/shop/shopDialog';
import { awakeFoesInSight, type NavigationController } from '../ui/navigation';

type Tile = { x: number; y: number };

/**
 * How long a drag steps no further after a foe came into sight or the hero was hurt: the rest of
 * a fast flick was drawn before the player could have seen it.
 */
const STARTLED_MS = 250;

/** A drag under way: the pointer that pressed on the hero, and the spaces it crosses. */
type Drag = { readonly pointerId: number; readonly path: HeroDrag; stepped: boolean; stillUntil: number; foes: ReadonlySet<string>; hp: number };

/** Where the map sits on the virtual canvas this frame (`CanvasRenderer.layoutGrid`). */
export interface MapFrame {
  camera: Camera;
  cellSize: number;
  offsetX: number;
  offsetY: number;
  /** The map's band runs from here to the bottom of the virtual canvas. */
  topBarHeight: number;
}

/** What the pointer reads and drives on the renderer that owns it. */
export interface MapPointerHost {
  readonly engine: GameEngine;
  readonly viewport: ViewportManager;
  readonly frame: MapFrame;
  readonly targetingOverlay: TargetingOverlay;
  readonly inspectOverlay: InspectOverlay;
  readonly shopOverlay: ShopDialog;
  readonly mapOverlay: MapOverlay;
  readonly mouseVectorOverlay: MouseVectorOverlay;
  readonly tacticalTargetOverlay: TacticalTargetOverlay;
  readonly mouseAimEnabled: boolean;
  readonly mouseVectoringEnabled: boolean;
  readonly navigationController?: NavigationController;
  readonly canAct?: () => boolean;
  /** One space of a drag from the hero: the same as one tap of a movement key (`InputHandler.tapStep`). */
  readonly onDragStep?: (dx: number, dy: number) => 'taken' | 'kept' | 'refused';
  /** A click that can't act yet, for effects are playing: `play` does it when they end (`InputHandler.keepClick`). */
  readonly onClickHeld?: (play: () => void) => void;
  readonly onAimFire?: () => void;
  readonly onOpenContainer?: (container: Container) => void;
  /** The map tile under a virtual-canvas point, or null off the map. */
  mapTileAt(vx: number, vy: number): Tile | null;
  render(): void;
  /** A mouse-issued action ran: refresh as after a key. */
  afterAction(): void;
}

/**
 * The mouse on the map canvas: a click aims, closes an adjacent open door, steps or strikes,
 * or travels; the pointer drives the hover card and the vectoring arrow; a double-click opens
 * a container beside the hero or picks up what lies underfoot. Pressed on the hero and dragged
 * (mouse, pen or finger), each space the pointer crosses is one step.
 */
export class MapPointer {
  private drag: Drag | null = null;
  /** The press ended as a drag, or a window took it over: its click and double-click mean nothing. */
  private swallowClick = false;
  private readonly onPointerDown = (e: PointerEvent): void => this.press(e);
  private readonly onPointerMove = (e: PointerEvent): void => this.dragTo(e);
  private readonly onPointerUp = (e: PointerEvent): void => this.release(e);
  private readonly onPointerLost = (): void => this.endDrag();
  private readonly onClick = (e: MouseEvent): void => {
    if (!this.swallowClick) this.click(e);
  };
  private readonly onMouseMove = (e: MouseEvent): void => this.move(e);
  private readonly onMouseLeave = (): void => this.leave();
  private readonly onDoubleClick = (e: MouseEvent): void => {
    if (!this.swallowClick) this.doubleClick(e);
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: MapPointerHost
  ) {
    canvas.addEventListener('click', this.onClick);
    canvas.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('mouseleave', this.onMouseLeave);
    canvas.addEventListener('dblclick', this.onDoubleClick);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerLost);
    // A finger dragged on the map steps the hero; the page never scrolls, and a pinch still zooms it.
    if (canvas.style) canvas.style.touchAction = 'pinch-zoom';
  }

  detach(): void {
    this.drag = null;
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerLost);
    this.canvas.removeEventListener('click', this.onClick);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    this.canvas.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mouseleave', this.onMouseLeave);
  }

  private inMapBand(vy: number): boolean {
    return vy >= this.host.frame.topBarHeight && vy < this.host.viewport.virtualHeight;
  }

  private worldAt(vx: number, vy: number): Tile | null {
    const { camera, cellSize, offsetX, offsetY } = this.host.frame;
    return camera.screenToWorld(vx, vy, cellSize, offsetX, offsetY);
  }

  /** A window, the aim, Look or the map is up: the pointer no longer moves the hero. */
  private get mapIsCovered(): boolean {
    const { engine, targetingOverlay, inspectOverlay, shopOverlay, mapOverlay } = this.host;
    return engine.isPaused || targetingOverlay.isOpen || inspectOverlay.isOpen || shopOverlay.isOpen || mapOverlay.isOpen;
  }

  /** Where the pointer is on the frame's grid of tiles, in tiles and parts of one. */
  private onGrid(e: MouseEvent): Tile {
    const { cellSize, offsetX, offsetY } = this.host.frame;
    const at = this.host.viewport.clientToVirtual(e.clientX, e.clientY);
    return { x: (at.x - offsetX) / cellSize, y: (at.y - offsetY) / cellSize };
  }

  /** Where that grid lies on the page: when it moves (a resize, a smaller floor), a still pointer has not. */
  private get gridPlace(): string {
    const { cellSize, offsetX, offsetY } = this.host.frame;
    const [a, b] = [this.host.viewport.clientToVirtual(0, 0), this.host.viewport.clientToVirtual(1000, 1000)];
    return [cellSize, offsetX, offsetY, a.x, a.y, b.x, b.y].map((n) => n.toFixed(2)).join();
  }

  private press(e: PointerEvent): void {
    if (!e.isPrimary) return this.endDrag(); // a second finger: a pinch, not a drag
    this.endDrag();
    this.swallowClick = false;
    const { engine, viewport } = this.host;
    if (e.button !== 0 || !this.host.onDragStep || this.mapIsCovered || !engine.player.isAlive()) return;
    const at = viewport.clientToVirtual(e.clientX, e.clientY);
    const tile = this.inMapBand(at.y) ? this.worldAt(at.x, at.y) : null;
    if (tile?.x !== engine.player.x || tile.y !== engine.player.y) return;
    this.drag = { pointerId: e.pointerId, path: new HeroDrag(this.onGrid(e), this.gridPlace), stepped: false, stillUntil: 0, foes: this.awakeFoes(), hp: engine.player.hp };
    // Off the canvas's edge the drag goes on, and its release is still heard.
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already up.
    }
  }

  private dragTo(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    if ((e.buttons & 1) === 0 || this.mapIsCovered) return this.endDrag();
    for (const [dx, dy] of drag.path.moveTo(this.onGrid(e), this.gridPlace)) {
      // Asked before the step too: a kept one played since the last move, and may have shown a foe.
      if (this.startled(drag) || !this.dragStep(drag, dx, dy)) return;
    }
  }

  private awakeFoes(): Set<string> {
    return new Set(awakeFoesInSight(this.host.engine).map((foe) => foe.id));
  }

  /** Whether the drag stands still: an awake foe came into sight, or the hero was hurt, a moment ago. */
  private startled(drag: Drag): boolean {
    const foes = this.awakeFoes();
    const { hp } = this.host.engine.player;
    if (hp < drag.hp || [...foes].some((id) => !drag.foes.has(id))) drag.stillUntil = performance.now() + STARTLED_MS;
    drag.foes = foes;
    drag.hp = hp;
    return performance.now() < drag.stillUntil;
  }

  /** Takes one space of the drag; false when the rest of what this move of the pointer crossed is dropped. */
  private dragStep(drag: Drag, dx: number, dy: number): boolean {
    const { engine } = this.host;
    const { x, y } = engine.player;
    drag.stepped = true;
    this.host.tacticalTargetOverlay.clearHover();
    const step = this.host.onDragStep?.(dx, dy) ?? 'refused';
    if (step === 'refused') this.endDrag();
    if (this.drag !== drag) return false; // refused, or the step opened a window
    if (step === 'kept') return true;
    if (this.startled(drag)) return false;
    // At a foe struck, a wall or a door the hero stands still, and the spaces past it are dropped.
    return engine.player.x === x + dx && engine.player.y === y + dy;
  }

  private release(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    this.swallowClick = drag.stepped || !drag.path.isAtStart(this.onGrid(e));
  }

  /** Ends a drag before its release (a window opened, the pointer was lost); the click after it is dropped too. */
  public endDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.swallowClick = true;
  }

  /** After each draw: Look, the aim and the map, opened over a drag, end it. */
  public afterRender(): void {
    if (this.drag && this.mapIsCovered) this.endDrag();
  }

  private click(e: MouseEvent): void {
    const host = this.host;
    const { x: clickX, y: clickY } = host.viewport.clientToVirtual(e.clientX, e.clientY);

    // Mouse aiming: a click on the map fires at the tile clicked.
    if (host.targetingOverlay.mode === 'reticle') {
      const aimed = host.mouseAimEnabled ? host.mapTileAt(clickX, clickY) : null;
      if (aimed) {
        host.targetingOverlay.aimAt(aimed.x, aimed.y, host.engine);
        host.onAimFire?.();
      }
      return;
    }

    // Direct Canvas Mouse Vectoring or Click-to-Move Pathfinding on dungeon floor
    if (!this.inMapBand(clickY) || host.inspectOverlay.isOpen || host.targetingOverlay.isOpen) return;
    const worldCoords = this.worldAt(clickX, clickY);
    if (!worldCoords) return;
    this.clickTile(worldCoords);
  }

  /** A click on a tile of the map: closes a door, steps, strikes or walks there. */
  private clickTile(worldCoords: Tile): void {
    const host = this.host;
    if (host.canAct && !host.canAct()) {
      host.onClickHeld?.(() => this.clickTile(worldCoords));
      return;
    }
    // The camera recentres on the hero as they move, so the card's old tile is no longer under
    // the pointer: it waits for the next mouse move (AI playtest round 1).
    host.tacticalTargetOverlay.clearHover();
    const engine = host.engine;
    const p = engine.player;
    const isAdjacent =
      Math.abs(worldCoords.x - p.x) <= 1 &&
      Math.abs(worldCoords.y - p.y) <= 1 &&
      (worldCoords.x !== p.x || worldCoords.y !== p.y);

    // If adjacent open door, smart-close it; one with a foe standing in it is a foe to strike
    if (isAdjacent && !engine.map.getEntityAt(worldCoords.x, worldCoords.y)) {
      const clickedTile = engine.map.getTile(worldCoords.x, worldCoords.y);
      if (clickedTile && (clickedTile.isOpenDoor || clickedTile.type === 'door_open')) {
        host.navigationController?.cancel(); // a walk under way ends, as for any other act
        engine.handlePlayerAction(new CloseDoorAction(p, worldCoords.x, worldCoords.y));
        host.afterAction();
        return;
      }
    }

    // Direct Canvas Mouse Vectoring: immediate single step or melee strike
    const vectorResult = host.mouseVectorOverlay.handleClick(worldCoords, engine, host.mouseVectoringEnabled);
    if (vectorResult.handled && vectorResult.action) {
      host.navigationController?.cancel();
      engine.handlePlayerAction(vectorResult.action);
      host.afterAction();
      return;
    }

    // Distant Click Navigation: automated pathfinding
    const wentNowhere =
      host.navigationController?.navigatePlayerTo(worldCoords.x, worldCoords.y, {
        onStep: () => host.afterAction(),
        onComplete: () => host.afterAction(),
        onCancel: () => host.afterAction(),
      }) === false;
    if (wentNowhere) host.afterAction(); // its reason is in the log
  }

  private move(e: MouseEvent): void {
    const host = this.host;
    const { x: mouseX, y: mouseY } = host.viewport.clientToVirtual(e.clientX, e.clientY);

    // Mouse aiming: the reticle follows the pointer over the map.
    if (host.targetingOverlay.mode === 'reticle' && host.mouseAimEnabled) {
      const aimed = host.mapTileAt(mouseX, mouseY);
      if (aimed && host.targetingOverlay.aimAt(aimed.x, aimed.y, host.engine)) host.render();
    }

    const worldCoords = this.worldAt(mouseX, mouseY);
    const hoverBefore = host.tacticalTargetOverlay.hoveredTile;
    if (
      !host.shopOverlay.isOpen &&
      !host.inspectOverlay.isOpen &&
      !host.targetingOverlay.isOpen &&
      !host.mapOverlay.isOpen &&
      this.inMapBand(mouseY) &&
      worldCoords
    ) {
      host.tacticalTargetOverlay.setHoveredTile(worldCoords.x, worldCoords.y);
    } else {
      host.tacticalTargetOverlay.clearHover();
    }
    // The hover card, brackets and sidebar highlight are drawn by `render()`: redraw when
    // the pointer reaches another tile, whether or not vectoring is on (R-rend-6).
    const hoverAfter = host.tacticalTargetOverlay.hoveredTile;
    const hoverMoved = hoverBefore?.x !== hoverAfter?.x || hoverBefore?.y !== hoverAfter?.y;

    if (
      host.mouseVectoringEnabled &&
      !host.shopOverlay.isOpen &&
      !host.inspectOverlay.isOpen &&
      !host.targetingOverlay.isOpen &&
      this.inMapBand(mouseY)
    ) {
      const { camera, cellSize, offsetX, offsetY } = host.frame;
      host.mouseVectorOverlay.handleMouseMove(mouseX, mouseY, host.engine, camera, cellSize, offsetX, offsetY);
      host.render();
    } else {
      host.mouseVectorOverlay.handleMouseLeave();
      if (hoverMoved) host.render();
    }
  }

  private leave(): void {
    this.host.mouseVectorOverlay.handleMouseLeave();
    this.host.tacticalTargetOverlay.clearHover();
    this.host.render();
  }

  private doubleClick(e: MouseEvent): void {
    const host = this.host;
    const { x: clickX, y: clickY } = host.viewport.clientToVirtual(e.clientX, e.clientY);

    // Universal double-click on canvas floor: ground loot pick-up
    if (!this.inMapBand(clickY) || host.inspectOverlay.isOpen || host.targetingOverlay.isOpen) return;
    const worldCoords = this.worldAt(clickX, clickY);
    if (!worldCoords) return;
    const engine = host.engine;
    const p = engine.player;
    const isCurrent = worldCoords.x === p.x && worldCoords.y === p.y;
    const isAdjacent = Math.abs(worldCoords.x - p.x) <= 1 && Math.abs(worldCoords.y - p.y) <= 1;

    // Double-clicking an adjacent or current tile with a container opens it directly
    if (isAdjacent || isCurrent) {
      const tileItems = engine.map.getItemsAt(worldCoords.x, worldCoords.y);
      const container = tileItems.find((it) => it instanceof Container) as Container | undefined;
      if (container && host.onOpenContainer) {
        host.onOpenContainer(container);
        host.render();
        return;
      }
    }

    if (isCurrent && (!host.canAct || host.canAct())) {
      const groundItems = engine.map.getItemsAt(p.x, p.y);
      if (groundItems.length > 0) {
        const itemToPick = groundItems.at(-1)!;
        const res = engine.commandBus.dispatch({ type: 'pickup_item', payload: { itemId: itemToPick.id } });
        if (res.success) host.afterAction();
      }
    }
  }
}
