import {afterEach,describe,expect,it,vi} from "vitest";
import {PdfOperationCancelledError} from "../operationCancellation";

const mocks=vi.hoisted(()=>({getDocument:vi.fn()}));

vi.mock("pdfjs-dist/legacy/build/pdf.mjs",()=>({
  GlobalWorkerOptions:{workerSrc:""},
  getDocument:mocks.getDocument
}));

import {forEachRenderedPdfPage} from "../render";

function deferred<T=unknown>(){
  let resolve!:(value:T|PromiseLike<T>)=>void;
  let reject!:(reason?:unknown)=>void;
  const promise=new Promise<T>((res,rej)=>{resolve=res;reject=rej;});
  return {promise,resolve,reject};
}

class ImmediateFileReader {
  static last: ImmediateFileReader | null = null;
  result: string | ArrayBuffer | null = null;
  error: DOMException | null = null;
  readyState = 0;
  abortCalls = 0;
  onload: ((event: ProgressEvent<FileReader>) => void) | null = null;
  onerror: ((event: ProgressEvent<FileReader>) => void) | null = null;
  onabort: ((event: ProgressEvent<FileReader>) => void) | null = null;

  readAsArrayBuffer() {
    ImmediateFileReader.last = this;
    this.readyState = 1;
    this.result = new ArrayBuffer(8);
    queueMicrotask(() => {
      this.readyState = 2;
      this.onload?.({} as ProgressEvent<FileReader>);
    });
  }

  abort() {
    this.abortCalls += 1;
    this.readyState = 2;
    this.onabort?.({} as ProgressEvent<FileReader>);
  }
}

function makeEnvironment(renderPromise:Promise<unknown>=Promise.resolve(),numPages=1){
  const canvas={
    width:0,
    height:0,
    getContext:vi.fn(()=>({canvasContext:true})),
    toDataURL:vi.fn(()=>"data:image/jpeg;base64,")
  };
  const renderTask={promise:renderPromise,cancel:vi.fn()};
  const page={
    getViewport:vi.fn(({scale})=>({width:100*scale,height:200*scale})),
    render:vi.fn(()=>renderTask),
    cleanup:vi.fn()
  };
  const pdf={numPages,getPage:vi.fn().mockResolvedValue(page)};
  const loadingTask={promise:Promise.resolve(pdf),destroy:vi.fn().mockResolvedValue(undefined)};
  mocks.getDocument.mockReturnValue(loadingTask);
  vi.stubGlobal("window",{setTimeout:(callback:()=>void)=>globalThis.setTimeout(callback,0)});
  vi.stubGlobal("FileReader",ImmediateFileReader);
  const createElement=vi.fn(()=>canvas);
  vi.stubGlobal("document",{createElement});
  const file={arrayBuffer:vi.fn().mockResolvedValue(new ArrayBuffer(8))} as unknown as File;
  return {canvas,createElement,renderTask,page,pdf,loadingTask,file};
}

afterEach(()=>{
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("PDF.js render lifecycle cleanup",()=>{
  it("cancels an active page render and releases its canvas, page and loading task",async()=>{
    const pending=deferred<void>();
    const env=makeEnvironment(pending.promise);
    env.renderTask.cancel.mockImplementation(()=>pending.reject(new Error("PDF.js render cancelled")));
    const controller=new AbortController();
    const onPage=vi.fn();
    const operation=forEachRenderedPdfPage(env.file,{signal:controller.signal},onPage);

    await vi.waitFor(()=>expect(env.page.render).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(env.renderTask.cancel).toHaveBeenCalledTimes(1);
    expect(env.page.cleanup).toHaveBeenCalledTimes(1);
    expect(env.canvas.width).toBe(0);
    expect(env.canvas.height).toBe(0);
    expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1);
    expect(onPage).not.toHaveBeenCalled();
  });

  it("destroys a pending PDF.js loading task before any page is requested",async()=>{
    const env=makeEnvironment();
    const pending=deferred<typeof env.pdf>();
    env.loadingTask.promise=pending.promise;
    env.loadingTask.destroy.mockImplementation(()=>{
      pending.reject(new Error("PDF.js document loading cancelled"));
      return Promise.resolve();
    });
    mocks.getDocument.mockReturnValue(env.loadingTask);
    const controller=new AbortController();
    const onPage=vi.fn();
    const operation=forEachRenderedPdfPage(env.file,{signal:controller.signal},onPage);

    await vi.waitFor(()=>expect(mocks.getDocument).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1);
    expect(env.pdf.getPage).not.toHaveBeenCalled();
    expect(env.page.render).not.toHaveBeenCalled();
    expect(onPage).not.toHaveBeenCalled();
  });

  it("keeps normal page output and cleanup intact when no cancellation occurs",async()=>{
    const env=makeEnvironment(Promise.resolve(undefined));
    const onPage=vi.fn();
    await forEachRenderedPdfPage(env.file,{scale:1,format:"jpeg"},onPage);

    expect(onPage).toHaveBeenCalledTimes(1);
    expect(onPage.mock.calls[0][0]).toMatchObject({pageNumber:1,width:100,height:200});
    expect(env.renderTask.cancel).not.toHaveBeenCalled();
    expect(env.canvas.toDataURL).toHaveBeenCalledTimes(1);
    expect(env.page.cleanup).toHaveBeenCalledTimes(1);
    expect(env.canvas.width).toBe(0);
    expect(env.canvas.height).toBe(0);
    expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1);
  });
  it("destroys the loaded PDF.js task immediately when page acquisition is pending",async()=>{
    const env=makeEnvironment();
    const pending=deferred<typeof env.page>();
    env.pdf.getPage.mockReturnValue(pending.promise);
    const controller=new AbortController();
    const onPage=vi.fn();
    const operation=forEachRenderedPdfPage(env.file,{signal:controller.signal},onPage);

    await vi.waitFor(()=>expect(env.pdf.getPage).toHaveBeenCalledTimes(1));
    controller.abort();
    await vi.waitFor(()=>expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1));
    pending.reject(new Error("PDF.js page request cancelled by document destroy"));

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1);
    expect(env.renderTask.cancel).not.toHaveBeenCalled();
    expect(env.page.render).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    expect(onPage).not.toHaveBeenCalled();
  });

  it("cleans a page that resolves after its PDF.js document is cancelled",async()=>{
    const env=makeEnvironment();
    const pending=deferred<typeof env.page>();
    env.pdf.getPage.mockReturnValue(pending.promise);
    const controller=new AbortController();
    const onPage=vi.fn();
    const operation=forEachRenderedPdfPage(env.file,{signal:controller.signal},onPage);

    await vi.waitFor(()=>expect(env.pdf.getPage).toHaveBeenCalledTimes(1));
    controller.abort();
    await vi.waitFor(()=>expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1));
    pending.resolve(env.page);

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1);
    expect(env.page.cleanup).toHaveBeenCalledTimes(1);
    expect(env.renderTask.cancel).not.toHaveBeenCalled();
    expect(env.createElement).not.toHaveBeenCalled();
    expect(onPage).not.toHaveBeenCalled();
  });

  it("aborts the underlying file read before creating a PDF.js worker",async()=>{
    const env=makeEnvironment();
    class PendingFileReader extends ImmediateFileReader {
      override readAsArrayBuffer() {
        PendingFileReader.last = this;
        this.readyState = 1;
      }
      static last: PendingFileReader | null = null;
    }
    vi.stubGlobal("FileReader",PendingFileReader);
    const controller=new AbortController();
    const onPage=vi.fn();
    const operation=forEachRenderedPdfPage(env.file,{signal:controller.signal},onPage);

    await vi.waitFor(()=>expect(PendingFileReader.last).not.toBeNull());
    controller.abort();

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(PendingFileReader.last?.abortCalls).toBe(1);
    expect(mocks.getDocument).not.toHaveBeenCalled();
    expect(env.page.render).not.toHaveBeenCalled();
    expect(onPage).not.toHaveBeenCalled();
  });

  it("reports cancellation after a pending page callback and does not start the next page",async()=>{
    const env=makeEnvironment(Promise.resolve(),2);
    const controller=new AbortController();
    const callbackStarted=deferred<void>();
    const callbackPending=deferred<void>();
    const onPage=vi.fn(async()=>{
      callbackStarted.resolve();
      await callbackPending.promise;
    });
    const operation=forEachRenderedPdfPage(env.file,{signal:controller.signal,pageNumbers:[1,2]},onPage);

    await callbackStarted.promise;
    controller.abort();
    callbackPending.resolve();

    await expect(operation).rejects.toBeInstanceOf(PdfOperationCancelledError);
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(env.pdf.getPage).toHaveBeenCalledTimes(1);
    expect(env.page.cleanup).toHaveBeenCalledTimes(1);
    expect(env.canvas.width).toBe(0);
    expect(env.canvas.height).toBe(0);
    await vi.waitFor(()=>expect(env.loadingTask.destroy).toHaveBeenCalledTimes(1));
  });

});
