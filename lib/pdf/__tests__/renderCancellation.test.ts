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

function makeEnvironment(renderPromise:Promise<unknown>=Promise.resolve()){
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
  const pdf={numPages:1,getPage:vi.fn().mockResolvedValue(page)};
  const loadingTask={promise:Promise.resolve(pdf),destroy:vi.fn().mockResolvedValue(undefined)};
  mocks.getDocument.mockReturnValue(loadingTask);
  vi.stubGlobal("window",{setTimeout:(callback:()=>void)=>globalThis.setTimeout(callback,0)});
  vi.stubGlobal("document",{createElement:vi.fn(()=>canvas)});
  const file={arrayBuffer:vi.fn().mockResolvedValue(new ArrayBuffer(8))} as unknown as File;
  return {canvas,renderTask,page,pdf,loadingTask,file};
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
    const pending=deferred<typeof env.pdf>();
    const env=makeEnvironment();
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
});
