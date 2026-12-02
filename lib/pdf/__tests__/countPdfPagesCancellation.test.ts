import { afterEach, describe, expect, it, vi } from "vitest";
import { countPdfPages } from "../render";
import { PdfOperationCancelledError } from "../operationCancellation";

const mocks = vi.hoisted(() => ({ getDocument: vi.fn() }));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: { workerSrc: "" },
  getDocument: mocks.getDocument,
}));

class FakeFileReader {
  static instances: FakeFileReader[] = [];
  static autoCompleteNext = false;
  result: string | ArrayBuffer | null = null;
  error: DOMException | null = null;
  readyState = 0;
  abortCalls = 0;
  onload: ((event: ProgressEvent<FileReader>) => void) | null = null;
  onerror: ((event: ProgressEvent<FileReader>) => void) | null = null;
  onabort: ((event: ProgressEvent<FileReader>) => void) | null = null;

  readAsArrayBuffer() {
    FakeFileReader.instances.push(this);
    this.readyState = 1;
    const shouldComplete = FakeFileReader.autoCompleteNext;
    FakeFileReader.autoCompleteNext = false;
    if (shouldComplete) {
      this.result = new ArrayBuffer(8);
      queueMicrotask(() => {
        this.readyState = 2;
        this.onload?.({} as ProgressEvent<FileReader>);
      });
    }
  }

  abort() {
    this.abortCalls += 1;
    this.readyState = 2;
    this.onabort?.({} as ProgressEvent<FileReader>);
  }
}

function makeFile() {
  return new Blob(["synthetic PDF bytes"], { type: "application/pdf" }) as File;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  FakeFileReader.instances = [];
  FakeFileReader.autoCompleteNext = false;
});

describe("countPdfPages cancellation", () => {
  it("aborts the underlying FileReader before starting PDF.js", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("FileReader", FakeFileReader);
    const controller = new AbortController();
    const operation = countPdfPages(makeFile(), controller.signal);

    await vi.waitFor(() => expect(FakeFileReader.instances).toHaveLength(1));
    controller.abort();

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(FakeFileReader.instances[0].abortCalls).toBe(1);
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });

  it("destroys the PDF.js loading task when cancellation arrives during page counting", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("FileReader", FakeFileReader);
    FakeFileReader.autoCompleteNext = true;
    let rejectLoad!: (reason?: unknown) => void;
    const loadingPromise = new Promise<{ numPages: number }>((_resolve, reject) => {
      rejectLoad = reject;
    });
    const destroy = vi.fn(() => {
      rejectLoad(new Error("PDF.js page-count load destroyed"));
      return Promise.resolve();
    });
    mocks.getDocument.mockReturnValue({ promise: loadingPromise, destroy });
    const controller = new AbortController();
    const operation = countPdfPages(makeFile(), controller.signal);

    await vi.waitFor(() => expect(mocks.getDocument).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("returns the page count and disposes the loading task on success", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("FileReader", FakeFileReader);
    FakeFileReader.autoCompleteNext = true;
    const destroy = vi.fn().mockResolvedValue(undefined);
    mocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 4 }),
      destroy,
    });

    await expect(countPdfPages(makeFile(), new AbortController().signal)).resolves.toBe(4);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("rejects an already-aborted operation before reading the file", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("FileReader", FakeFileReader);
    const controller = new AbortController();
    controller.abort();

    await expect(countPdfPages(makeFile(), controller.signal)).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(FakeFileReader.instances).toHaveLength(0);
    expect(mocks.getDocument).not.toHaveBeenCalled();
  });
});
