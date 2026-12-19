import { CloseDoorAction, Container, type GameEngine } from '../engine';
import type { Camera } from './camera';
import type { InspectOverlay } from './inspect-overlay';
import type { MapOverlay } from './map-overlay';
import type { MouseVectorOverlay } from './mouseVectorOverlay';
import type { TacticalTargetOverlay } from './tacticalTargetOverlay';
import type { TargetingOverlay } from './targeting-overlay';
import type { ViewportManager } from './viewport';
import type { ShopDialog } from '../ui/shop/shopDialog';
import type { NavigationController } from '../ui/navigation';

type Tile = { x: number; y: number };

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
 * a container beside the hero or picks up what lies underfoot.
 */
export class MapPointer {
  private readonly onClick = (e: MouseEvent): void => this.click(e);
  private readonly onMouseMove = (e: MouseEvent): void => this.move(e);
  private readonly onMouseLeave = (): void => this.leave();
  private readonly onDoubleClick = (e: MouseEvent): void => this.doubleClick(e);

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: MapPointerHost
  ) {
    canvas.addEventListener('click', this.onClick);
    canvas.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('mouseleave', this.onMouseLeave);
    canvas.addEventListener('dblclick', this.onDoubleClick);
  }

  detach(): void {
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
    if (host.canAct && !host.canAct()) return;
    // The camera recentres on the hero as they move, so the card's old tile is no longer under
    // the pointer: it waits for the next mouse move (AI playtest round 1).
    host.tacticalTargetOverlay.clearHover();
    const engine = host.engine;
    const p = engine.player;
    const isAdjacent =
      Math.abs(worldCoords.x - p.x) <= 1 &&
      Math.abs(worldCoords.y - p.y) <= 1 &&
      (worldCoords.x !== p.x || worldCoords.y !== p.y);

    // If adjacent open door, smart-close it
    if (isAdjacent) {
      const clickedTile = engine.map.getTile(worldCoords.x, worldCoords.y);
      if (clickedTile && (clickedTile.isOpenDoor || clickedTile.type === 'door_open')) {
        engine.handlePlayerAction(new CloseDoorAction(p, worldCoords.x, worldCoords.y));
        host.afterAction();
        return;
      }
    }

    // Direct Canvas Mouse Vectoring: immediate single step or melee strike
    const { camera, cellSize, offsetX, offsetY } = host.frame;
    const vectorResult = host.mouseVectorOverlay.handleClick(
      clickX,
      clickY,
      engine,
      camera,
      cellSize,
      offsetX,
      offsetY,
      host.mouseVectoringEnabled
    );
    if (vectorResult.handled && vectorResult.action) {
      engine.handlePlayerAction(vectorResult.action);
      host.afterAction();
      return;
    }

    // Distant Click Navigation: automated pathfinding
    host.navigationController?.navigatePlayerTo(worldCoords.x, worldCoords.y, {
      onStep: () => host.afterAction(),
      onComplete: () => host.afterAction(),
      onCancel: () => host.afterAction(),
    });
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
