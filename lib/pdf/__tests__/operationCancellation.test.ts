import { describe, expect, it, vi } from "vitest";
import { awaitPdfLoadingTask, awaitPdfPageTask, awaitPdfRenderTask, PdfOperationCancelledError, throwIfPdfOperationCancelled } from "../operationCancellation";

describe("cooperative PDF operation cancellation", () => {
  it("does not stop active work before an abort request", () => {
    const controller = new AbortController();
    expect(() => throwIfPdfOperationCancelled(controller.signal)).not.toThrow();
  });

  it("aborts only at safe boundaries and uses an identifiable error", () => {
    const controller = new AbortController();
    controller.abort();
    expect(() => throwIfPdfOperationCancelled(controller.signal)).toThrow(PdfOperationCancelledError);
    try { throwIfPdfOperationCancelled(controller.signal); }
    catch (error) { expect((error as Error).name).toBe("AbortError"); }
  });

  it("cancels an active PDF.js render task exactly once and normalizes its rejection", async () => {
    const controller = new AbortController();
    let rejectRender!: (reason?: unknown) => void;
    const promise = new Promise<void>((_resolve, reject) => { rejectRender = reject; });
    const cancel = vi.fn(() => rejectRender(new Error("PDF.js rendering cancelled")));
    const operation = awaitPdfRenderTask({ promise, cancel }, controller.signal);

    controller.abort();
    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    controller.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("does not cancel a completed render task when the signal aborts later", async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    await expect(awaitPdfRenderTask({ promise: Promise.resolve("rendered"), cancel }, controller.signal)).resolves.toBe("rendered");
    controller.abort();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("preserves a genuine renderer failure when no cancellation was requested", async () => {
    const cancel = vi.fn();
    await expect(awaitPdfRenderTask({ promise: Promise.reject(new Error("renderer failed")), cancel })).rejects.toThrow("renderer failed");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("destroys a pending PDF.js loading task immediately when aborted", async () => {
    const controller = new AbortController();
    let rejectLoad!: (reason?: unknown) => void;
    const promise = new Promise<string>((_resolve, reject) => { rejectLoad = reject; });
    const destroy = vi.fn(() => {
      rejectLoad(new Error("PDF.js loading cancelled"));
      return Promise.resolve();
    });
    const operation = awaitPdfLoadingTask({ promise, destroy }, controller.signal);

    controller.abort();
    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("keeps a loaded PDF.js task alive until render cleanup and disposes it once", async () => {
    const controller = new AbortController();
    const destroy = vi.fn().mockResolvedValue(undefined);
    const loaded = await awaitPdfLoadingTask({ promise: Promise.resolve("loaded-pdf"), destroy }, controller.signal);

    expect(loaded.value).toBe("loaded-pdf");
    expect(destroy).not.toHaveBeenCalled();
    await loaded.dispose();
    controller.abort();
    await loaded.dispose();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("disposes a PDF.js loading task after a genuine load failure", async () => {
    const destroy = vi.fn().mockResolvedValue(undefined);
    await expect(awaitPdfLoadingTask({ promise: Promise.reject(new Error("PDF load failed")), destroy })).rejects.toThrow("PDF load failed");
    expect(destroy).toHaveBeenCalledTimes(1);
  }); 
  it("destroys a loaded PDF.js task immediately while page acquisition is pending", async () => {
    const controller = new AbortController();
    const destroy = vi.fn().mockResolvedValue(undefined);
    const loaded = await awaitPdfLoadingTask({ promise: Promise.resolve("loaded-pdf"), destroy }, controller.signal);
    let rejectPage!: (reason?: unknown) => void;
    const pagePromise = new Promise<{ cleanup: () => void }>((_resolve, reject) => { rejectPage = reject; });
    const operation = awaitPdfPageTask(pagePromise, controller.signal);

    controller.abort();
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    rejectPage(new Error("PDF.js page request cancelled by document destroy"));
    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    await loaded.dispose();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("cleans a page that resolves after cancellation", async () => {
    const controller = new AbortController();
    const cleanup = vi.fn();
    let resolvePage!: (value: { cleanup: () => void }) => void;
    const pagePromise = new Promise<{ cleanup: () => void }>((resolve) => { resolvePage = resolve; });
    const operation = awaitPdfPageTask(pagePromise, controller.signal);

    controller.abort();
    resolvePage({ cleanup });
    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("preserves a genuine PDF.js page acquisition failure without cancellation", async () => {
    await expect(awaitPdfPageTask(Promise.reject(new Error("PDF page acquisition failed")))).rejects.toThrow("PDF page acquisition failed");
  });

});
