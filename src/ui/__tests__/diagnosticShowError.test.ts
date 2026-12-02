import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DiagnosticModal } from '../diagnostic-modal';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * `DiagnosticModal.showError` is how presentation reports an isolated pipeline failure
 * (ARCHITECTURE.md §4, `src/main/turnGate.ts`): an error toast, never a modal that locks
 * the game. It runs on a happy-dom page (tests/setup/happyDom.ts).
 */
describe('DiagnosticModal.showError', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => {
    vi.useRealTimers();
    removeDom();
  });

  it('shows the message as an error toast, without opening a modal', () => {
    vi.useFakeTimers();

    // Its only state is the toast it raises: no dialog element is built or shown.
    DiagnosticModal.prototype.showError.call({} as DiagnosticModal, 'The spell fizzled in the pipeline.');

    const container = document.getElementById('retro-toast-container');
    expect(container).not.toBeNull();
    const toast = container!.lastElementChild!;
    expect(toast.className).toBe('retro-toast retro-toast-error');
    expect(toast.innerHTML).toContain('The spell fizzled in the pipeline.');

    vi.advanceTimersByTime(5000);
    expect(Array.from(container!.children)).not.toContain(toast);
  });
});
