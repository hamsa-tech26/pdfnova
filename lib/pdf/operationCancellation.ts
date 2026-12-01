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
