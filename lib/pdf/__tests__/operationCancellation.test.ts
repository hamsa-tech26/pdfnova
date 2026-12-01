import { describe, expect, it, vi } from "vitest";
import { awaitPdfRenderTask, PdfOperationCancelledError, throwIfPdfOperationCancelled } from "../operationCancellation";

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
});
