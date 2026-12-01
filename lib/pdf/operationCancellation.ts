/** Normalize PDF.js page-acquisition failures caused by document-task cancellation. Clean up a page that resolves after cancellation. */
export async function awaitPdfPageTask<T extends { cleanup: () => void }>(
  pagePromise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  try {
    const value = await pagePromise;
    if (signal?.aborted) {
      value.cleanup();
      throw new PdfOperationCancelledError();
    }
    return value;
  } catch (error) {
    if (signal?.aborted) throw new PdfOperationCancelledError();
    throw error;
  }
}

export class PdfOperationCancelledError extends Error {
  constructor() {
    super("The PDF operation was cancelled.");
    this.name = "AbortError";
  }
}

/** Cooperative cancellation at safe boundaries; cannot preempt a synchronous PDF library call. */
export function throwIfPdfOperationCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new PdfOperationCancelledError();
}

/** Bind an active PDF.js render task to an AbortSignal and normalize cancellation errors. */
export async function awaitPdfRenderTask<T>(
  renderTask: { promise: Promise<T>; cancel: () => void },
  signal?: AbortSignal,
): Promise<T> {
  let cancellationRequested = false;
  const cancel = () => {
    if (cancellationRequested) return;
    cancellationRequested = true;
    renderTask.cancel();
  };

  if (signal) {
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
  }

  try {
    const result = await renderTask.promise;
    if (signal?.aborted) throw new PdfOperationCancelledError();
    return result;
  } catch (error) {
    if (signal?.aborted) throw new PdfOperationCancelledError();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

/** Abort a pending PDF.js document load and keep destruction idempotent. */
export async function awaitPdfLoadingTask<T>(
  loadingTask: { promise: Promise<T>; destroy: () => Promise<void> },
  signal?: AbortSignal,
): Promise<{ value: T; dispose: () => Promise<void> }> {
  let destroyPromise: Promise<void> | null = null;
  let abortHandler: (() => void) | null = null;

  const dispose = (): Promise<void> => {
    if (signal && abortHandler) {
      signal.removeEventListener("abort", abortHandler);
      abortHandler = null;
    }
    if (!destroyPromise) {
      destroyPromise = Promise.resolve().then(() => loadingTask.destroy());
    }
    return destroyPromise;
  };

  if (signal) {
    abortHandler = () => {
      void dispose().catch(() => undefined);
    };
    signal.addEventListener("abort", abortHandler, { once: true });
    if (signal.aborted) abortHandler();
  }

  try {
    const value = await loadingTask.promise;
    if (signal?.aborted) throw new PdfOperationCancelledError();
    // Keep the abort handler attached through page acquisition and rendering.
    // dispose() removes it on normal completion; an abort destroys the worker immediately.
    return { value, dispose };
  } catch (error) {
    await dispose().catch(() => undefined);
    if (signal?.aborted) throw new PdfOperationCancelledError();
    throw error;
  }
}
