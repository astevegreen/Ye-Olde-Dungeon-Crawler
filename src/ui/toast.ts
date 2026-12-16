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

/** Toasts sit under the HUD header (and an open window's title row), so they never cover its buttons (Stairs) or the
 *  sidebar's minimap header. With no header showing (the title screen) they keep the corner. */
function placeBelowHeader(container: HTMLElement): void {
  // The lower of the HUD header and any open window's title row (tabs and the X): the
  // character menu's tab row, and the title row every dialog (shop, pause menu) shares.
  // A closed window lays out to nothing, so its bottom edge is 0.
  const edges = [document.getElementById('game-header-bar'), ...document.querySelectorAll('.cm-tabs, .ui-dialog-head')];
  const bottom = Math.max(0, ...edges.map((el) => el?.getBoundingClientRect().bottom ?? 0));
  // The container is zoomed by the UI scale, so its own pixels are scaled too.
  const zoom = Number.parseFloat(getComputedStyle(container).zoom) || 1;
  const top = bottom > 0 ? bottom / zoom + 8 : TOAST_EDGE_PX;
  container.style.top = `${Math.max(TOAST_EDGE_PX, Math.round(top))}px`;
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
