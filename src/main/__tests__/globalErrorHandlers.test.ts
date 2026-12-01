import { describe, it, expect, vi } from 'vitest';
import { allowIsolatedFailures } from '../../../tests/setup/isolatedFailures';
import { installGlobalErrorHandlers } from '../globalErrorHandlers';

type Listener = (event: unknown) => void;

function fakeWindow() {
  const listeners = new Map<string, Listener>();
  const target = {
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    removeEventListener: (type: string, fn: Listener) => {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };
  return { target: target as unknown as Window, listeners };
}

function surface() {
  return {
    bulkArchive: { archiveFlightLog: vi.fn(() => Promise.resolve()) },
    endSession: vi.fn(),
    showCrash: vi.fn(),
  };
}

describe('installGlobalErrorHandlers', () => {
  it('shows the crash dialog, ends the session and archives the log for an uncaught error', () => {
    const { target, listeners } = fakeWindow();
    const s = surface();
    installGlobalErrorHandlers(target, s);
    allowIsolatedFailures(); // the handler records the crash on purpose
    const err = new Error('boom');
    listeners.get('error')!({ error: err, message: 'boom', filename: 'main.js', lineno: 1, colno: 2 });
    expect(s.showCrash).toHaveBeenCalledWith(err);
    expect(s.endSession).toHaveBeenCalled();
    expect(s.bulkArchive.archiveFlightLog).toHaveBeenCalledTimes(1);
  });

  it('only warns for an opaque cross-origin "Script error."', () => {
    const { target, listeners } = fakeWindow();
    const s = surface();
    installGlobalErrorHandlers(target, s);
    listeners.get('error')!({ error: null, message: 'Script error.', filename: '' });
    expect(s.showCrash).not.toHaveBeenCalled();
    expect(s.endSession).not.toHaveBeenCalled();
  });

  it('only warns for a deferred ResizeObserver notification', () => {
    const { target, listeners } = fakeWindow();
    const s = surface();
    installGlobalErrorHandlers(target, s);
    listeners.get('error')!({ error: null, message: 'ResizeObserver loop completed with undelivered notifications.' });
    expect(s.showCrash).not.toHaveBeenCalled();
  });

  it('wraps a non-Error rejection reason and shows the crash', () => {
    const { target, listeners } = fakeWindow();
    const s = surface();
    installGlobalErrorHandlers(target, s);
    allowIsolatedFailures();
    listeners.get('unhandledrejection')!({ reason: 'nope' });
    expect(s.showCrash).toHaveBeenCalledWith(expect.objectContaining({ message: 'nope' }));
    expect(s.endSession).toHaveBeenCalled();
  });

  it('the teardown removes both listeners', () => {
    const { target, listeners } = fakeWindow();
    const teardown = installGlobalErrorHandlers(target, surface());
    teardown();
    expect(listeners.size).toBe(0);
  });
});
