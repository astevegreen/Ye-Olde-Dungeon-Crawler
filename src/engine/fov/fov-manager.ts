import type { GameMap } from '../grid/map';
import { Visibility } from './types';
import { computeFov } from './shadowcasting';

export class FovManager {
  public readonly width: number;
  public readonly height: number;
  private visibility: Visibility[][];
  /**
   * Packed `y * width + x` of every tile currently marked visible, so a turn demotes only
   * what it lit rather than sweeping the whole map (ARCHITECTURE.md §6).
   */
  private visibleTiles: number[] = [];
  /**
   * Set when something marks visibility in bulk (`revealAll`), where tracking every index
   * would cost more than the sweep it saves. The next update falls back to a full pass.
   */
  private bulkVisible = false;
  /** Tiles demoted by the last update. Diagnostics only; proves the pass stays bounded. */
  public lastDemotedTiles = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.visibility = Array.from({ length: height }, () =>
      Array.from({ length: width }, () => Visibility.Unexplored)
    );
  }

  public getVisibility(x: number, y: number): Visibility {
    if (typeof x !== 'number' || typeof y !== 'number' || Number.isNaN(x) || Number.isNaN(y)) {
      return Visibility.Unexplored;
    }
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) {
      return Visibility.Unexplored;
    }
    return this.visibility[y]?.[x] ?? Visibility.Unexplored;
  }

  public setVisibility(x: number, y: number, visibility: Visibility): void {
    if (typeof x !== 'number' || typeof y !== 'number' || Number.isNaN(x) || Number.isNaN(y)) {
      return;
    }
    if (x >= 0 && x < this.width && y >= 0 && y < this.height) {
      if (this.visibility[y]) {
        this.visibility[y][x] = visibility;
        // Anything marked visible outside computeFov must still be demotable next turn.
        if (visibility === Visibility.Visible) {
          this.visibleTiles.push(y * this.width + x);
        }
      }
    }
  }

  public isVisible(x: number, y: number): boolean {
    return this.getVisibility(x, y) === Visibility.Visible;
  }

  public isExplored(x: number, y: number): boolean {
    const v = this.getVisibility(x, y);
    return v === Visibility.Explored || v === Visibility.Visible;
  }

  /**
   * Recomputes sight from the origin. On a lit map (`GameMap.lit`) it reaches as far as line
   * of sight goes; a radius under 2 is a limit on the senses (blindness), which daylight
   * doesn't lift, and is kept. The hero's own sight radius is never under 2.
   */
  public update(map: GameMap, originX: number, originY: number, radius = 8): void {
    // 1. Demote what was visible to explored (Fog of War). Only the tiles the previous
    //    pass lit are touched, so the cost tracks the FOV area, not the map area (§6).
    if (this.bulkVisible) {
      this.lastDemotedTiles = this.demoteWholeMap();
      this.bulkVisible = false;
    } else {
      this.lastDemotedTiles = this.demoteTrackedTiles();
    }
    this.visibleTiles = [];

    // 2. Compute newly visible tiles using recursive shadowcasting
    const reach = map.lit && radius >= 2 ? Math.max(this.width, this.height) : radius;
    computeFov(originX, originY, reach, map, (x, y) => {
      if (x >= 0 && x < this.width && y >= 0 && y < this.height) {
        this.visibility[y][x] = Visibility.Visible;
        this.visibleTiles.push(y * this.width + x);
      }
    });
  }

  /** Demotes every visible tile to explored after a `revealAll`; returns how many it demoted. */
  private demoteWholeMap(): number {
    let demoted = 0;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.visibility[y][x] === Visibility.Visible) {
          this.visibility[y][x] = Visibility.Explored;
          demoted++;
        }
      }
    }
    return demoted;
  }

  /** Demotes the tiles the previous pass lit to explored; returns how many it demoted. */
  private demoteTrackedTiles(): number {
    let demoted = 0;
    for (const packed of this.visibleTiles) {
      const y = Math.floor(packed / this.width);
      const x = packed - y * this.width;
      if (this.visibility[y]?.[x] === Visibility.Visible) {
        this.visibility[y][x] = Visibility.Explored;
        demoted++;
      }
    }
    return demoted;
  }

  public revealTile(x: number, y: number): void {
    if (this.getVisibility(x, y) === Visibility.Unexplored) {
      this.setVisibility(x, y, Visibility.Explored);
    }
  }

  public revealAll(): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        this.visibility[y][x] = Visibility.Visible;
      }
    }
    // Tracking every index here would cost more than the sweep it saves.
    this.bulkVisible = true;
  }

  /**
   * Explores all tiles on the map (a whole-floor map reveal).
   * Unexplored tiles become Explored (Fog of War) without revealing entities.
   */
  public revealAllTiles(): void {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.visibility[y][x] === Visibility.Unexplored) {
          this.visibility[y][x] = Visibility.Explored;
        }
      }
    }
  }
}
