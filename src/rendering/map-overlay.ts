import { TileInspector, getCurrentObjective, type GameEngine } from '../engine';
import { resolveThemeTokens } from './theme';
import { floorTileAt } from './floorLayout';
import { drawFloorMap } from './floorMap';
import { townSigns } from './tacticalTargetOverlay';
import { createDialogScrim, dialogButton, dialogHtml } from '../ui/dialog';
import { escapeHtml } from '../ui/html';
import { replaceToasts } from '../ui/toast';
import { cycleFocusWithin } from '../ui/modalStack';
import { focusedButton, pressFocusedButton } from '../ui/pressFocused';

/** The largest block a tile is drawn as, in CSS pixels. */
const MAX_CELL = 48;

/** Only the hero's own floor can be walked to from the map. */
const travelHint = (here: boolean) => (here ? [{ keys: ['Click'], label: 'walk there' }] : []);
const canvasClass = (here: boolean) => (here ? ' is-here' : '');

/** Floor 0 is the pack's town, named as the sidebar names it. */
const floorName = (engine: GameEngine, f: number): string => (f === 0 ? engine.manifest?.town?.name ?? 'Town' : `Floor ${f}`);

/**
 * Where the current objective's creatures (`pointTo`) stand on the hero's floor, and what the
 * objective calls them: a raid's held villagers until each is freed (AI playtest round 1; owner,
 * 19 Dec 2026). A creature gone from the floor is no longer marked.
 */
export function objectiveMarks(engine: GameEngine): { label: string; at: { x: number; y: number }[] } | undefined {
  const pointTo = getCurrentObjective(engine)?.pointTo;
  if (!pointTo) return undefined;
  const at = pointTo.entityIds.flatMap((id) => {
    const e = engine.map.getEntityById(id);
    return e ? [{ x: e.x, y: e.y }] : [];
  });
  return at.length > 0 ? { label: pointTo.label, at } : undefined;
}

/**
 * The map viewer (M): every floor the hero has explored, one at a time, in the one dialog
 * frame (ADR-0011, Phase 7). The floor is drawn into a canvas inside the dialog by
 * drawFloorMap, the minimap's drawer. While it is open it owns the keyboard: InputHandler
 * hands it every key (handleKeyDown), so nothing reaches the simulation.
 */
export class MapOverlay {
  public isOpen = false;
  public viewedFloor = 1;
  /** Walks the hero to a tile clicked on their own floor, the viewer closed first; wired from main.ts. */
  public onTravel?: (x: number, y: number) => void;
  private onStateChanged?: () => void;
  private engine?: GameEngine;
  private scrim: HTMLElement | null = null;
  /** What had focus when the viewer opened; it gets focus back when the viewer closes. */
  private returnFocus: HTMLElement | null = null;
  /** Watches the open floor's canvas for size changes. */
  private resizeWatch?: ResizeObserver;

  constructor(onStateChanged?: () => void) {
    this.onStateChanged = onStateChanged;
  }

  public open(engine: GameEngine): void {
    if (!this.isOpen && typeof document !== 'undefined') this.returnFocus = document.activeElement as HTMLElement | null;
    this.engine = engine;
    this.isOpen = true;
    this.viewedFloor = engine.currentFloor;
    this.notifyStateChanged();
  }

  public close(): void {
    const wasOpen = this.isOpen;
    this.isOpen = false;
    this.notifyStateChanged();
    if (wasOpen) this.restoreFocus();
  }

  /** Focus goes back to what had it before the viewer opened, once the viewer's own element is hidden. */
  private restoreFocus(): void {
    const back = this.returnFocus;
    this.returnFocus = null;
    if (typeof document === 'undefined') return;
    const active = document.activeElement as HTMLElement | null;
    const lost = !active || active === document.body || !active.isConnected || Boolean(this.scrim?.contains(active));
    if (lost && back && back !== document.body && back.isConnected) back.focus({ preventScroll: true });
    // Focus must not stay on a hidden viewer control, whether or not the line above found a place for it.
    if (active && this.scrim?.contains(active) && document.activeElement === active) active.blur();
  }

  public toggle(engine: GameEngine): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open(engine);
    }
  }

  public prevFloor(engine: GameEngine): void {
    const visited = engine.getVisitedFloors();
    const idx = visited.indexOf(this.viewedFloor);
    if (idx > 0) {
      this.viewedFloor = visited[idx - 1];
    } else if (this.viewedFloor > 0) {
      this.viewedFloor -= 1;
    }
    this.notifyStateChanged();
  }

  public nextFloor(engine: GameEngine): void {
    const visited = engine.getVisitedFloors();
    const idx = visited.indexOf(this.viewedFloor);
    if (idx >= 0 && idx < visited.length - 1) {
      this.viewedFloor = visited[idx + 1];
    } else {
      const maxVisited = Math.max(...visited);
      if (this.viewedFloor < maxVisited) {
        this.viewedFloor += 1;
      }
    }
    this.notifyStateChanged();
  }

  public handleKeyDown(e: KeyboardEvent, engine: GameEngine): boolean {
    if (!this.isOpen) return false;

    const code = e.code;
    const key = e.key;

    // Tab stays inside the viewer (§6), never out onto the HUD behind the scrim.
    if (key === 'Tab') {
      e.preventDefault();
      cycleFocusWithin(this.scrim, e.shiftKey);
      return true;
    }

    // A viewer button with focus takes Enter and Space. With none, Enter and R stay absorbed
    // and Space closes, as built.
    if ((key === 'Enter' || key === ' ') && focusedButton(this.scrim)) {
      pressFocusedButton(e, this.scrim);
      return true;
    }

    if (code === 'KeyM' || key === 'Escape' || code === 'Space') {
      this.close();
      return true;
    }

    if (key === 'PageUp' || key === '<' || key === ',' || key === 'ArrowUp') {
      this.prevFloor(engine);
      return true;
    }

    if (key === 'PageDown' || key === '>' || key === '.' || key === 'ArrowDown') {
      this.nextFloor(engine);
      return true;
    }

    // Absorb other keystrokes while map viewer is open
    return true;
  }

  private notifyStateChanged(): void {
    this.sync();
    if (this.onStateChanged) {
      this.onStateChanged();
    }
  }

  /** Shows the dialog for the floor on view, or hides it when the map is closed. */
  private sync(): void {
    if (typeof document === 'undefined') return;
    if (!this.isOpen || !this.engine) {
      this.resizeWatch?.disconnect();
      this.resizeWatch = undefined;
      if (this.scrim) this.scrim.style.display = 'none';
      replaceToasts(); // a toast the viewer pushed down goes back up
      return;
    }
    this.scrim ??= createDialogScrim('map-viewer');
    // The viewer is not on the modal stack, so a toast already showing is moved clear of it here.
    replaceToasts();
    const scrim = this.scrim;
    if (!scrim) return;
    const engine = this.engine;
    const visited = engine.getVisitedFloors();
    const idx = visited.indexOf(this.viewedFloor);
    const canGoUp = idx > 0 || this.viewedFloor > 0;
    const canGoDown = (idx >= 0 && idx < visited.length - 1) || this.viewedFloor < Math.max(...visited);
    const here = this.viewedFloor === engine.currentFloor;
    const map = engine.getFloorMap(this.viewedFloor);
    const landmarks = TileInspector.floorLandmarks(engine, this.viewedFloor);
    const goal = here ? objectiveMarks(engine) : undefined;
    const goalLabel = goal ? goal.label.charAt(0).toUpperCase() + goal.label.slice(1) : '';
    const focusKey = this.focusKey(scrim);

    const chips = visited
      .map((f) => `<button type="button" class="st-subtab" data-floor="${f}" aria-selected="${f === this.viewedFloor}">${f === 0 ? escapeHtml(floorName(engine, 0)) : f}</button>`)
      .join('');
    scrim.innerHTML = dialogHtml({
      title: floorName(engine, this.viewedFloor),
      kicker: here ? 'Map · you are here' : `Map · you are on ${floorName(engine, engine.currentFloor)}`,
      icon: 'map',
      closeId: 'btn-map-close',
      closeTitle: 'Close (M or Esc)',
      size: 'full',
      body: `
        <div class="mv-nav">
          ${dialogButton('btn-map-up', 'Up', { key: '<', disabled: !canGoUp })}
          <div class="st-subtabs mv-floors" role="tablist" aria-label="Visited floors">${chips}</div>
          ${dialogButton('btn-map-down', 'Down', { key: '>', disabled: !canGoDown })}
        </div>
        <canvas id="map-viewer-canvas" class="mv-canvas ui-inset${canvasClass(here)}"></canvas>
        ${map ? '' : '<div class="ui-note mv-unvisited">This floor has not been visited yet.</div>'}
        <div class="mv-legend">
          <span><i class="mv-sw is-floor"></i>Floor</span><span><i class="mv-sw is-wall"></i>Wall</span>
          <span><i class="mv-sw is-stairs"></i>Stairs</span><span><i class="mv-sw is-door"></i>Door</span>
          <span><i class="mv-sw is-danger"></i>Trap${here ? ', monster' : ''}</span><span><i class="mv-sw is-you"></i>You</span>
          ${goal ? `<span><i class="mv-sw is-goal"></i>${escapeHtml(goalLabel)}</span>` : ''}
        </div>
        ${landmarks.length > 0 ? `<div class="ui-note mv-landmarks"><b>Landmarks</b> ${landmarks.map((l) => escapeHtml(l.label)).join(' · ')}</div>` : ''}`,
      hints: [
        ...travelHint(here),
        { keys: ['<', '>'], label: 'change floor' },
        { keys: ['M', 'Esc'], label: 'close' },
      ],
    });
    scrim.style.display = 'flex';
    this.claimFocus(scrim, focusKey);

    scrim.querySelector('#btn-map-close')?.addEventListener('click', () => this.close());
    scrim.querySelector('#btn-map-up')?.addEventListener('click', () => this.prevFloor(engine));
    scrim.querySelector('#btn-map-down')?.addEventListener('click', () => this.nextFloor(engine));
    scrim.querySelectorAll<HTMLElement>('[data-floor]').forEach((chip) =>
      chip.addEventListener('click', () => {
        this.viewedFloor = Number(chip.dataset.floor);
        this.notifyStateChanged();
      })
    );

    const canvas = scrim.querySelector<HTMLCanvasElement>('#map-viewer-canvas');
    this.resizeWatch?.disconnect();
    this.resizeWatch = undefined;
    if (!canvas) return;
    this.drawFloor(canvas);
    canvas.addEventListener('click', (e) => this.travel(canvas, e));
    // A GPU reset blanks it; the listener goes with the canvas when the next sync replaces it.
    canvas.addEventListener('contextrestored', () => this.drawFloor(canvas));
    // The canvas's CSS box follows the window (dialog.css); redraw when it changes, or the
    // floor stays squashed until the map is reopened. Its CSS sets its width and a zero flex
    // basis, so the backing store this writes can't resize the box and loop.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeWatch = new ResizeObserver(() => this.drawFloor(canvas));
      this.resizeWatch.observe(canvas);
    }
  }

  /** A click on explored ground of the hero's own floor walks there; anywhere else it does nothing. */
  private travel(canvas: HTMLCanvasElement, e: MouseEvent): void {
    const engine = this.engine;
    if (!engine || this.viewedFloor !== engine.currentFloor || !this.onTravel) return;
    const box = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    // Through the box's share, since the dialog's CSS zoom scales the box but not the layout sizes.
    const px = (((e.clientX - box.left) / box.width) * canvas.offsetWidth - canvas.clientLeft) * (canvas.width / canvas.clientWidth);
    const py = (((e.clientY - box.top) / box.height) * canvas.offsetHeight - canvas.clientTop) * (canvas.height / canvas.clientHeight);
    const at = floorTileAt(canvas, engine.map, px, py, Math.round(MAX_CELL * dpr));
    if (!at || !engine.fov.isExplored(at.x, at.y)) return;
    this.close();
    this.onTravel(at.x, at.y);
  }

  /** Which control of the viewer has focus, so a redraw can put it back. */
  private focusKey(scrim: HTMLElement): string | null {
    const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
    // The scrim itself (focus there since the viewer opened) is no control that a redraw could lose.
    if (!active || active === scrim || !scrim.contains(active)) return null;
    if (active.id) return `#${active.id}`;
    return active.dataset.floor === undefined ? '' : `[data-floor="${active.dataset.floor}"]`;
  }

  /** Focus moves into the viewer when it opens, and stays on the same control through a redraw. */
  private claimFocus(scrim: HTMLElement, focusKey: string | null): void {
    const same = focusKey ? scrim.querySelector<HTMLElement>(focusKey) : null;
    // The control that had focus is gone or went disabled (Down at the last floor): the floor
    // on view's chip is the next stop, so a Space pages on or stays put and doesn't close the viewer.
    let target: HTMLElement | null = null;
    if (same && !(same as HTMLButtonElement).disabled) target = same;
    else if (focusKey !== null) target = scrim.querySelector<HTMLElement>(`[data-floor="${this.viewedFloor}"]`);
    if (target) {
      target.focus({ preventScroll: true });
      return;
    }
    if (!scrim.hasAttribute('tabindex')) {
      scrim.tabIndex = -1;
      scrim.style.outline = 'none';
    }
    if (typeof document !== 'undefined' && !scrim.contains(document.activeElement)) scrim.focus({ preventScroll: true });
  }

  private drawFloor(canvas: HTMLCanvasElement): void {
    const engine = this.engine;
    if (!this.isOpen || !engine) return;
    const here = this.viewedFloor === engine.currentFloor;
    const map = engine.getFloorMap(this.viewedFloor);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (map) {
      drawFloorMap(canvas, map, engine.getFloorFov(this.viewedFloor), resolveThemeTokens(engine.manifest?.theme), {
        live: here,
        traps: true,
        hero: here ? { x: engine.player.x, y: engine.player.y } : null,
        marks: here ? objectiveMarks(engine)?.at : undefined,
        signs: townSigns(engine, this.viewedFloor),
        maxCell: Math.round(MAX_CELL * dpr),
      });
    }
  }
}
