import { iconHtml, type UiIconName } from './icons';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

let toastContainer: HTMLElement | null = null;

function ensureToastContainer(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  if (!toastContainer || !document.body.contains(toastContainer)) {
    let el = document.getElementById('retro-toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'retro-toast-container';
      Object.assign(el.style, {
        position: 'fixed',
        top: '20px',
        right: '20px',
        zIndex: '9999',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        pointerEvents: 'none',
        maxWidth: '400px',
        fontFamily: '"Courier New", Courier, monospace',
      });
      document.body.appendChild(el);
      const container = el;
      window.addEventListener('resize', () => placeBelowHeader(container)); // the header's height follows the width
    }
    toastContainer = el;
  }
  placeBelowHeader(toastContainer);
  return toastContainer;
}

const TOAST_EDGE_PX = 20;

const TOAST_GAP_PX = 8;
const TOAST_MAX_WIDTH_PX = 400;
/** How tall a toast's normal place is taken to be, before a toast is there to measure. */
const TOAST_BAND_PX = 60;

/** Toasts sit under the HUD header, so they never cover its buttons (Stairs), and beside the
 *  sidebar, so they never cover its minimap; an open window hides the minimap, and they keep the
 *  right edge, off the window's own text. With no header showing (the title screen) they keep the
 *  corner. A window's title row (tabs and the X) that reaches into that place pushes them below it. */
function placeBelowHeader(container: HTMLElement): void {
  // The container is zoomed by the UI scale, so its own pixels are scaled too.
  const zoom = Number.parseFloat(getComputedStyle(container).zoom) || 1;
  const headerBottom = document.getElementById('game-header-bar')?.getBoundingClientRect().bottom ?? 0;
  let bottom = headerBottom;
  let right = TOAST_EDGE_PX;
  if (headerBottom > 0) {
    // The toast's normal place, in viewport pixels: under the header, at the right edge or the sidebar's.
    const placeTop = headerBottom + TOAST_GAP_PX * zoom;
    const placeBottom = placeTop + TOAST_BAND_PX * zoom;
    // The character menu's tab row and the title row every dialog shares; a closed window lays out to nothing (bottom 0).
    const titleRows = Array.from(document.querySelectorAll('.cm-tabs, .ui-dialog-head'), (row) => row.getBoundingClientRect()).filter((r) => r.bottom > 0);
    const sidebar = titleRows.length === 0 ? document.getElementById('combat-sidebar')?.getBoundingClientRect() : undefined;
    if (sidebar && sidebar.width > 0 && sidebar.left > window.innerWidth / 2 && sidebar.top < placeBottom) {
      right = Math.max(right, (window.innerWidth - sidebar.left) / zoom + TOAST_GAP_PX);
    }
    const placeRight = window.innerWidth - right * zoom;
    const placeLeft = placeRight - TOAST_MAX_WIDTH_PX * zoom;
    // A row clear of the place, such as a dialog centred lower down's, is left alone, so the
    // toast doesn't cover what is beneath it instead.
    for (const r of titleRows) {
      const overlaps = r.bottom > placeTop && r.top < placeBottom && r.right > placeLeft && r.left < placeRight;
      if (overlaps) bottom = Math.max(bottom, r.bottom);
    }
  }
  const top = bottom > 0 ? bottom / zoom + TOAST_GAP_PX : TOAST_EDGE_PX;
  container.style.right = `${Math.round(right)}px`;
  container.style.top = `${Math.max(TOAST_EDGE_PX, Math.round(top))}px`;
}

/** A window opened or closed: place the toasts showing again, once the window is laid out
 *  (callers push a window before they open it). Nothing happens with no toast showing. */
export function replaceToasts(): void {
  if (typeof document === 'undefined' || !toastContainer?.childElementCount) return;
  queueMicrotask(() => {
    // Only the page's own toasts: a container left from another page is not placed against this one.
    if (toastContainer?.childElementCount && toastContainer.ownerDocument === document) placeBelowHeader(toastContainer);
  });
}

export function showToast(message: string, type: ToastType = 'info', durationMs = 4000): HTMLElement | null {
  const container = ensureToastContainer();
  if (!container || typeof document === 'undefined') return null;

  const toast = document.createElement('div');
  toast.className = `retro-toast retro-toast-${type}`;

  // A status toast tints the panel with its status color (ADR-0011 role tokens).
  const tint = (role: string): string => `color-mix(in srgb, var(--ui-${role}) 22%, var(--ui-surface-1))`;
  let bg = 'var(--ui-surface-2)';
  let border = 'var(--ui-line-strong)';
  const color = 'var(--ui-text)';
  let icon: UiIconName = 'info';

  switch (type) {
    case 'success':
      bg = tint('good');
      border = 'var(--ui-good)';
      icon = 'success';
      break;
    case 'warning':
      bg = tint('warn');
      border = 'var(--ui-warn)';
      icon = 'warning';
      break;
    case 'error':
      bg = tint('bad');
      border = 'var(--ui-bad)';
      icon = 'error';
      break;
  }

  Object.assign(toast.style, {
    backgroundColor: bg,
    border: `2px solid ${border}`,
    color: color,
    padding: '10px 14px',
    borderRadius: '4px',
    boxShadow: 'var(--ui-shadow)',
    fontSize: '13px',
    lineHeight: '1.4',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    pointerEvents: 'auto',
    cursor: 'pointer',
    transition: 'opacity 0.25s ease, transform 0.25s ease',
    opacity: '0',
    transform: 'translateY(-10px)',
  });

  toast.innerHTML = `
    ${iconHtml(icon)}
    <span style="flex: 1; word-break: break-word;">${message}</span>
    <span style="font-size: 12px; opacity: 0.6; margin-left: 6px;">✕</span>
  `;

  const removeToast = () => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-10px)';
    setTimeout(() => {
      if (toast.parentElement) {
        toast.parentElement.removeChild(toast);
      }
    }, 250);
  };

  toast.addEventListener('click', removeToast);

  container.appendChild(toast);

  // Trigger animation frame for transition
  if (typeof requestAnimationFrame !== 'undefined') {
    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });
  } else {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  }

  if (durationMs > 0) {
    setTimeout(removeToast, durationMs);
  }

  return toast;
}
