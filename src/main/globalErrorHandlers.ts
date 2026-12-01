import { flightRecorder, type BulkArchive } from '../engine';
import { isBenignResizeObserverError, isOpaqueScriptError } from '../ui/opaqueScriptError';

interface CrashSurface {
  bulkArchive: Pick<BulkArchive, 'archiveFlightLog'>;
  /** Ends the session as reported, so a crash isn't later taken for a freeze. */
  endSession: () => void;
  showCrash: (err: Error) => void;
}

/**
 * The backstop for anything no boundary caught (ARCHITECTURE.md §4, HR-6): records it, archives
 * the flight log and shows the crash dialog. Noise from outside the game (an opaque cross-origin
 * "Script error.", a deferred ResizeObserver notification) is recorded as a warning only.
 * Returns the teardown that removes both listeners.
 */
export function installGlobalErrorHandlers(target: Window, surface: CrashSurface): () => void {
  const onError = (event: ErrorEvent) => {
    if (isOpaqueScriptError(event)) {
      flightRecorder.recordWarning('Opaque "Script error." from a script outside the game', {
        type: 'opaque-script-error',
        source: event.filename,
      });
      return;
    }
    if (isBenignResizeObserverError(event)) {
      flightRecorder.recordWarning('ResizeObserver deferred a notification to the next frame', {
        type: 'resize-observer-loop',
      });
      return;
    }
    const err = event.error || new Error(String(event.message));
    flightRecorder.recordError(err, { source: event.filename, lineno: event.lineno, colno: event.colno });
    // Archive the log off the synchronous quota; failure here must never mask the crash.
    void surface.bulkArchive
      .archiveFlightLog(`crash-${flightRecorder.getEvents().length}-${err.name}`, flightRecorder.getEvents())
      .catch(() => undefined);
    surface.endSession();
    surface.showCrash(err);
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
    flightRecorder.recordError(reason, { type: 'unhandledrejection' });
    surface.endSession();
    surface.showCrash(reason);
  };

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onUnhandledRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onUnhandledRejection);
  };
}
