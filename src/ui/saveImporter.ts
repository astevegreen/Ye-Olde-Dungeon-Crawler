import { SAVE_FILE_EXTENSION, validateSavePayload, type SaveValidationResult } from '../engine';
import { iconHtml } from './icons';
import { createDialogScrim, dialogButton, dialogHtml } from './dialog';
import { escapeHtml } from './html';
import type { ProfileManager } from '../engine';
import type { CharacterProfile } from '../engine';
import { swallowHeldKey } from './confirmDialog';
import { cycleFocusWithin, type ModalStackManager } from './modalStack';

/**
 * Triggers a browser file download of text content (e.g. exported save files).
 */
export function triggerSaveDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface DragAndDropOptions {
  container: HTMLElement;
  onSaveFile: (content: string, filename: string) => void;
  overlayElement?: HTMLElement;
}

/**
 * Attaches drag-and-drop listeners to a container element with visual feedback overlay.
 * Returns an unmount / cleanup callback.
 */
export function setupSaveDragAndDrop(options: DragAndDropOptions): () => void {
  const { container, onSaveFile } = options;

  let overlay = options.overlayElement;
  let createdOverlay = false;

  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'save-drop-overlay';
    overlay.innerHTML = `
      <div class="save-drop-box">
        <div class="save-drop-icon">${iconHtml('import')}</div>
        <div class="save-drop-title">Drop a save file here</div>
        <div class="ui-note">A ${SAVE_FILE_EXTENSION}, .sav or .json save restores its hero.</div>
      </div>
    `;
    // Hidden until a drag enters; styled by .save-drop-overlay (base.css).
    overlay.style.display = 'none';

    // Only establish a containing block when there isn't one: forcing `relative` onto an
    // already-positioned overlay (the title screen is `position: absolute; inset: 0`)
    // dropped it into document flow, stacking the roster below the game view.
    if (getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    container.appendChild(overlay);
    createdOverlay = true;
  }

  let dragCounter = 0;

  const handleDragEnter = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter++;
    if (overlay) {
      overlay.style.display = 'flex';
    }
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (overlay && overlay.style.display === 'none') {
      overlay.style.display = 'flex';
    }
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter--;
    if (dragCounter <= 0 && overlay) {
      dragCounter = 0;
      overlay.style.display = 'none';
    }
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter = 0;
    if (overlay) {
      overlay.style.display = 'none';
    }

    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      onSaveFile(content, file.name);
    };
    reader.readAsText(file);
  };

  container.addEventListener('dragenter', handleDragEnter);
  container.addEventListener('dragover', handleDragOver);
  container.addEventListener('dragleave', handleDragLeave);
  container.addEventListener('drop', handleDrop);

  return () => {
    container.removeEventListener('dragenter', handleDragEnter);
    container.removeEventListener('dragover', handleDragOver);
    container.removeEventListener('dragleave', handleDragLeave);
    container.removeEventListener('drop', handleDrop);
    if (createdOverlay && overlay && overlay.parentElement) {
      overlay.parentElement.removeChild(overlay);
    }
  };
}

export interface ManifestMismatchDialogOptions {
  detectedManifestId: string;
  /** What the player knows this game as: the pack's name. */
  activeGameName: string;
  heroName: string;
  onConfirm: () => void;
  onCancel?: () => void;
  /** In play, the dialog takes every key while it is open (Escape cancels), so none
   *  reaches the game behind it. */
  modalStack?: ModalStackManager;
}

const MISMATCH_MODAL_ID = 'manifest-mismatch';

/** Drops the warning now up, without answering it: a second save dropped on top replaces it. */
let discardOpenWarning: (() => void) | null = null;

/**
 * Asks before importing a save made with another pack's rules: non-destructive, in the
 * one dialog frame. It sits on the crash layer, above the save-code window it can open
 * from, and on `modalStack` when given one.
 */
export function showManifestMismatchDialog(options: ManifestMismatchDialogOptions): void {
  const { detectedManifestId, activeGameName, heroName, onConfirm, onCancel, modalStack } = options;

  discardOpenWarning?.();
  const scrim = createDialogScrim('manifest-mismatch-modal', 'crash');
  if (!scrim) return;
  scrim.innerHTML = dialogHtml({
    title: 'A save from another game',
    kicker: 'Import',
    icon: 'warning',
    size: 'narrow',
    body: `
      <div class="ui-dialog-lede"><b>${escapeHtml(heroName)}</b> comes from another game (its save says “${escapeHtml(detectedManifestId)}”), not <b>${escapeHtml(activeGameName)}</b>.</div>
      <div class="ui-fact is-warn">The hero may arrive with abilities this game doesn't know, items without art, and different balance.</div>`,
    actions: dialogButton('btn-mismatch-cancel', 'Cancel') + dialogButton('btn-mismatch-import', 'Import anyway', { primary: true }),
  });
  // Focusable, so Escape and Tab still reach the dialog after a click on empty space.
  scrim.tabIndex = -1;
  scrim.style.outline = 'none';
  scrim.style.display = 'flex';

  // Off the stack (the title screen has none) the dialog keeps Tab and Escape itself, and
  // gives focus back to where it was; on the stack, the stack does all of that.
  const back = modalStack ? null : (document.activeElement as HTMLElement | null);
  /** The Enter, Space or Escape key that is down and was seen by the dialog, until its keyup. */
  let heldCode: string | null = null;
  const onWindowKeyUp = (e: KeyboardEvent) => {
    if (e.code === heldCode) heldCode = null;
  };
  const onOwnKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      heldCode = e.code;
      settle(false);
    } else if (e.key === 'Enter' || e.key === ' ') {
      heldCode = e.code;
    } else if (e.key === 'Tab') {
      e.preventDefault();
      cycleFocusWithin(scrim, e.shiftKey);
    }
  };

  // Settles once, however the dialog closes: a button, or the stack's Escape.
  let settled = false;
  const release = (): void => {
    settled = true;
    discardOpenWarning = null;
    scrim.style.display = 'none';
    scrim.removeEventListener('keydown', onOwnKey);
    window.removeEventListener('keyup', onWindowKeyUp, true);
  };
  discardOpenWarning = () => {
    release();
    // So the next warning remembers where focus was before this one, not a button in it.
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  const settle = (confirmed: boolean): void => {
    if (settled) return;
    release();
    // A key still held (Enter on Cancel) must not press what takes focus next, by its repeats.
    if (heldCode) swallowHeldKey(heldCode);
    modalStack?.remove(MISMATCH_MODAL_ID);
    // Before the callbacks, which may open or close the window behind.
    if (back?.isConnected) back.focus({ preventScroll: true });
    if (confirmed) onConfirm();
    else onCancel?.();
  };
  scrim.querySelector('#btn-mismatch-cancel')?.addEventListener('click', () => settle(false));
  scrim.querySelector('#btn-mismatch-import')?.addEventListener('click', () => settle(true));
  if (modalStack) {
    modalStack.push({
      id: MISMATCH_MODAL_ID,
      isOpen: false,
      // Unhandled: the stack traps every key, closes the dialog (cancels) on Escape, and
      // presses the focused button on Enter and Space.
      handleKeyDown: () => false,
      close: () => settle(false),
      focusRoot: () => scrim,
    });
  } else {
    scrim.addEventListener('keydown', onOwnKey);
    window.addEventListener('keyup', onWindowKeyUp, true);
    scrim.querySelector<HTMLElement>('#btn-mismatch-cancel')?.focus({ preventScroll: true });
  }
}

/**
 * Validates, checks manifest compatibility, and imports a save payload into ProfileManager.
 */
export function importSaveWithValidation(options: {
  content: string;
  filename?: string;
  profileManager: ProfileManager;
  activeManifestId: string;
  onSuccess: (profile: CharacterProfile) => void;
  onError: (errorMessage: string) => void;
  /** The player turned down another pack's save; without this, `onError` hears of it. */
  onCancel?: () => void;
  modalStack?: ModalStackManager;
}): void {
  const { content, profileManager, activeManifestId, onSuccess, onError, onCancel, modalStack } = options;

  const validation: SaveValidationResult = validateSavePayload(content, {
    expectedManifestId: activeManifestId,
  });

  if (!validation.valid || !validation.envelope) {
    onError(validation.error || 'Invalid save file format.');
    return;
  }

  const executeImport = () => {
    try {
      const imported = profileManager.importHero(content);
      onSuccess(imported);
    } catch (err) {
      onError((err as Error).message);
    }
  };

  if (validation.manifestMismatch && validation.detectedManifestId) {
    showManifestMismatchDialog({
      detectedManifestId: validation.detectedManifestId,
      activeGameName: profileManager.manifest?.name ?? activeManifestId,
      heroName: validation.envelope.data.profile.name,
      onConfirm: executeImport,
      onCancel: onCancel ?? (() => onError('the save is from another game, so nothing was imported.')),
      modalStack,
    });
  } else {
    executeImport();
  }
}
