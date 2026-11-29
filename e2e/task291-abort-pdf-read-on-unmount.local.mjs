import {test,expect} from "@playwright/test";

async function syntheticPdf(pageCount,label){
  const {PDFDocument,StandardFonts}=await import("pdf-lib");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.HelveticaBold);
  const markers=[];
  for(let index=0;index<pageCount;index+=1){
    const marker="KUKUREKU_TASK291_"+label+"_PAGE_"+String(index+1);
    markers.push(marker);
    const page=pdf.addPage([612,792]);
    page.drawText(marker,{x:40,y:720,size:14,font});
  }
  return {bytes:Buffer.from(await pdf.save()),markers};
}

async function installUnmountAbortProbe(page){
  await page.addInitScript(()=>{
    const originalRead=FileReader.prototype.readAsArrayBuffer;
    const originalAbort=FileReader.prototype.abort;
    window.__task291State={
      slowStarted:false,
      nativeReadStarted:false,
      abortCount:0,
      slowReadAborted:false
    };
    FileReader.prototype.readAsArrayBuffer=function(blob){
      if(blob instanceof File&&blob.name==="SLOW_UNMOUNT.pdf"){
        window.__task291State.slowStarted=true;
        this.__task291Timer=window.setTimeout(()=>{
          if(!this.__task291Aborted){
            window.__task291State.nativeReadStarted=true;
            originalRead.call(this,blob);
          }
        },2500);
        return;
      }
      return originalRead.call(this,blob);
    };
    FileReader.prototype.abort=function(){
      if(this.__task291Timer){
        window.clearTimeout(this.__task291Timer);
        this.__task291Timer=null;
        this.__task291Aborted=true;
        window.__task291State.abortCount+=1;
        window.__task291State.slowReadAborted=true;
        window.sessionStorage.setItem("task291_unmount_abort",JSON.stringify(window.__task291State));
        return;
      }
      return originalAbort.call(this);
    };
  });
}

async function beginSlowPdf(page,input,bytes){
  await input.setInputFiles({name:"SLOW_UNMOUNT.pdf",mimeType:"application/pdf",buffer:bytes});
  await page.waitForFunction(()=>window.__task291State?.slowStarted===true);
}

function observeWrites(page,sources){
  const secrets=sources.flatMap(source=>[
    source.bytes,
    Buffer.from(source.bytes.toString("base64"),"utf8"),
    Buffer.from("%PDF-","utf8"),
    ...source.markers.map(marker=>Buffer.from(marker,"utf8"))
  ]);
  let writeRequestCount=0;
  const suspiciousWriteMethods=[];
  page.on("request",request=>{
    if(!["POST","PUT","PATCH"].includes(request.method()))return;
    writeRequestCount+=1;
    const body=request.postDataBuffer();
    if(body&&secrets.some(secret=>body.includes(secret)))suspiciousWriteMethods.push(request.method());
  });
  return {getWriteRequestCount:()=>writeRequestCount,suspiciousWriteMethods};
}

async function assertUnmountAborted(page){
  await page.getByRole("link",{name:"Back to Dashboard"}).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?.*)?$/,{timeout:30000});
  await page.waitForFunction(()=>{
    const raw=window.sessionStorage.getItem("task291_unmount_abort");
    if(!raw)return false;
    try{return JSON.parse(raw).abortCount===1;}catch{return false;}
  },{timeout:10000});
  const state=await page.evaluate(()=>JSON.parse(window.sessionStorage.getItem("task291_unmount_abort")));
  expect(state.slowReadAborted).toBe(true);
  expect(state.nativeReadStarted).toBe(false);
  expect(state.abortCount).toBe(1);
  await page.evaluate(()=>window.sessionStorage.removeItem("task291_unmount_abort"));
  return state;
}

test("Add Image Stamp aborts its pending PDF FileReader on component unmount",async({page,browserName})=>{
  await installUnmountAbortProbe(page);
  const initial=await syntheticPdf(2,"INITIAL");
  const slow=await syntheticPdf(1,"SLOW_OLD");
  const privacy=observeWrites(page,[initial,slow]);

  await page.goto("/add-image-stamp-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"INITIAL.pdf",mimeType:"application/pdf",buffer:initial.bytes});
  await expect(page.getByLabel("PDF page").locator("option")).toHaveCount(2,{timeout:45000});
  await beginSlowPdf(page,input,slow.bytes);
  const state=await assertUnmountAborted(page);

  expect(privacy.getWriteRequestCount()).toBe(0);
  expect(privacy.suspiciousWriteMethods).toEqual([]);
  console.log(JSON.stringify({task:291,case:"add-image-stamp-unmount-aborts-pending-file-reader",browser:browserName,fileReaderAbortCount:state.abortCount,nativeSlowReadStarted:state.nativeReadStarted,outboundWriteRequestCount:privacy.getWriteRequestCount(),suspiciousWriteMethods:privacy.suspiciousWriteMethods,documentBytesLogged:false}));
});

test("Sign PDF aborts its pending PDF FileReader on component unmount",async({page,browserName})=>{
  await installUnmountAbortProbe(page);
  const initial=await syntheticPdf(2,"INITIAL");
  const slow=await syntheticPdf(1,"SLOW_OLD");
  const privacy=observeWrites(page,[initial,slow]);

  await page.goto("/sign-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"INITIAL.pdf",mimeType:"application/pdf",buffer:initial.bytes});
  await expect(page.getByLabel("Sign page").locator("option")).toHaveCount(2,{timeout:45000});
  await beginSlowPdf(page,input,slow.bytes);
  const state=await assertUnmountAborted(page);

  expect(privacy.getWriteRequestCount()).toBe(0);
  expect(privacy.suspiciousWriteMethods).toEqual([]);
  console.log(JSON.stringify({task:291,case:"sign-pdf-unmount-aborts-pending-file-reader",browser:browserName,fileReaderAbortCount:state.abortCount,nativeSlowReadStarted:state.nativeReadStarted,outboundWriteRequestCount:privacy.getWriteRequestCount(),suspiciousWriteMethods:privacy.suspiciousWriteMethods,documentBytesLogged:false}));
});
