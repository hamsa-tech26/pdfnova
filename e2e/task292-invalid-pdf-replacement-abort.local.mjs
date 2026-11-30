import {execFileSync} from "node:child_process";
import {test,expect} from "@playwright/test";

async function syntheticPdf(pageCount,label){
  const {PDFDocument,StandardFonts}=await import("pdf-lib");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.HelveticaBold);
  const markers=[];
  for(let index=0;index<pageCount;index+=1){
    const marker="KUKUREKU_TASK292_"+label+"_PAGE_"+String(index+1);
    markers.push(marker);
    const page=pdf.addPage([612,792]);
    page.drawText(marker,{x:40,y:720,size:14,font});
  }
  return {bytes:Buffer.from(await pdf.save()),markers};
}

async function installInvalidReplacementProbe(page){
  await page.addInitScript(()=>{
    const originalRead=FileReader.prototype.readAsArrayBuffer;
    const originalAbort=FileReader.prototype.abort;
    window.__task292State={
      slowStarted:false,
      nativeSlowReadStarted:false,
      abortCount:0,
      invalidReadCount:0,
      slowReadAborted:false
    };
    FileReader.prototype.readAsArrayBuffer=function(blob){
      if(blob instanceof File&&blob.name==="SLOW_PENDING.pdf"){
        window.__task292State.slowStarted=true;
        this.__task292Timer=window.setTimeout(()=>{
          if(!this.__task292Aborted){
            window.__task292State.nativeSlowReadStarted=true;
            originalRead.call(this,blob);
          }
        },2500);
        return;
      }
      if(blob instanceof File&&blob.name==="INVALID.txt"){
        window.__task292State.invalidReadCount+=1;
      }
      return originalRead.call(this,blob);
    };
    FileReader.prototype.abort=function(){
      if(this.__task292Timer){
        window.clearTimeout(this.__task292Timer);
        this.__task292Timer=null;
        this.__task292Aborted=true;
        window.__task292State.abortCount+=1;
        window.__task292State.slowReadAborted=true;
        return;
      }
      return originalAbort.call(this);
    };
  });
}

async function beginSlowReplacement(page,input,bytes){
  await input.setInputFiles({
    name:"SLOW_PENDING.pdf",
    mimeType:"application/pdf",
    buffer:bytes
  });
  await page.waitForFunction(()=>window.__task292State && window.__task292State.slowStarted===true);
}

async function chooseInvalidReplacement(page,input){
  await input.setInputFiles({
    name:"INVALID.txt",
    mimeType:"text/plain",
    buffer:Buffer.from("This is intentionally not a PDF.")
  });
  await page.waitForFunction(()=>window.__task292State && window.__task292State.abortCount===1,{timeout:10000});
  const state=await page.evaluate(()=>window.__task292State);
  expect(state.slowReadAborted).toBe(true);
  expect(state.nativeSlowReadStarted).toBe(false);
  expect(state.abortCount).toBe(1);
  expect(state.invalidReadCount).toBe(0);
  await expect(page.locator("#main-content").getByText("Please select a valid PDF file.",{exact:true})).toBeVisible();
  return state;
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
    if(body&&secrets.some(secret=>body.includes(secret))){
      suspiciousWriteMethods.push(request.method());
    }
  });
  return {getWriteRequestCount:()=>writeRequestCount,suspiciousWriteMethods};
}

function inspectPdf(path,script,args=[]){
  return execFileSync("python",["-c",script,path,...args],{
    timeout:30000,
    encoding:"utf8",
    maxBuffer:256*1024
  });
}

test("Add Image Stamp aborts a pending valid PDF when an invalid replacement is selected and preserves the last valid PDF",async({page,browserName})=>{
  await installInvalidReplacementProbe(page);
  const initial=await syntheticPdf(2,"INITIAL_VALID");
  const slow=await syntheticPdf(1,"SLOW_PENDING");
  const privacy=observeWrites(page,[initial,slow]);

  await page.goto("/add-image-stamp-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"INITIAL.pdf",mimeType:"application/pdf",buffer:initial.bytes});
  const pageSelect=page.getByLabel("PDF page");
  await expect(pageSelect.locator("option")).toHaveCount(2,{timeout:45000});

  await beginSlowReplacement(page,input,slow.bytes);
  const state=await chooseInvalidReplacement(page,input);
  await expect(pageSelect.locator("option")).toHaveCount(2);
  await pageSelect.selectOption("2");

  const action=page.getByRole("button",{name:"Add and Download PDF"});
  await expect(action).toBeEnabled({timeout:45000});
  const pending=page.waitForEvent("download",{timeout:120000});
  await action.click();
  const download=await pending;
  const outputPath=await download.path();
  expect(outputPath).toBeTruthy();

  const inspection=[
    "import sys,fitz",
    "doc=fitz.open(stream=open(sys.argv[1],'rb').read(),filetype='pdf')",
    "assert len(doc)==2",
    "texts=[page.get_text('text') for page in doc]",
    "assert sys.argv[2] in texts[0] and sys.argv[3] in texts[1]",
    "assert all('KUKUREKU_TASK292_SLOW_PENDING' not in text for text in texts)",
    "print('TASK292_STAMP_INVALID_REPLACEMENT_PRESERVED_LAST_VALID_OK')"
  ].join("\n");
  expect(inspectPdf(outputPath,inspection,initial.markers)).toContain("TASK292_STAMP_INVALID_REPLACEMENT_PRESERVED_LAST_VALID_OK");
  expect(privacy.getWriteRequestCount()).toBe(0);
  expect(privacy.suspiciousWriteMethods).toEqual([]);
  console.log(JSON.stringify({task:292,case:"add-image-stamp-invalid-replacement-aborts-pending-and-preserves-last-valid",browser:browserName,fileReaderAbortCount:state.abortCount,invalidFileReadCount:state.invalidReadCount,nativeSlowReadStarted:state.nativeSlowReadStarted,lastValidPdfPreserved:true,independentReader:"PyMuPDF",outboundWriteRequestCount:privacy.getWriteRequestCount(),suspiciousWriteMethods:privacy.suspiciousWriteMethods,documentBytesLogged:false}));
});

test("Sign PDF aborts a pending valid PDF when an invalid replacement is selected and preserves the last valid PDF",async({page,browserName})=>{
  await installInvalidReplacementProbe(page);
  const initial=await syntheticPdf(2,"INITIAL_VALID");
  const slow=await syntheticPdf(1,"SLOW_PENDING");
  const privacy=observeWrites(page,[initial,slow]);

  await page.goto("/sign-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"INITIAL.pdf",mimeType:"application/pdf",buffer:initial.bytes});
  const pageSelect=page.getByLabel("Sign page");
  await expect(pageSelect.locator("option")).toHaveCount(2,{timeout:45000});

  await beginSlowReplacement(page,input,slow.bytes);
  const state=await chooseInvalidReplacement(page,input);
  await expect(pageSelect.locator("option")).toHaveCount(2);
  await page.getByRole("button",{name:"Type",exact:true}).click();
  await page.getByLabel("Signature name").fill("TASK292 LAST VALID PRESERVED");
  await pageSelect.selectOption("2");

  const action=page.getByRole("button",{name:"Sign and Download PDF"});
  await expect(action).toBeEnabled({timeout:45000});
  const pending=page.waitForEvent("download",{timeout:120000});
  await action.click();
  const download=await pending;
  const outputPath=await download.path();
  expect(outputPath).toBeTruthy();

  const inspection=[
    "import sys,fitz",
    "doc=fitz.open(stream=open(sys.argv[1],'rb').read(),filetype='pdf')",
    "assert len(doc)==2",
    "texts=[page.get_text('text') for page in doc]",
    "assert sys.argv[2] in texts[0] and sys.argv[3] in texts[1]",
    "assert all('KUKUREKU_TASK292_SLOW_PENDING' not in text for text in texts)",
    "assert len(doc[0].get_images(full=True))==0",
    "assert len(doc[1].get_images(full=True))>=1",
    "print('TASK292_SIGN_INVALID_REPLACEMENT_PRESERVED_LAST_VALID_OK')"
  ].join("\n");
  expect(inspectPdf(outputPath,inspection,initial.markers)).toContain("TASK292_SIGN_INVALID_REPLACEMENT_PRESERVED_LAST_VALID_OK");
  expect(privacy.getWriteRequestCount()).toBe(0);
  expect(privacy.suspiciousWriteMethods).toEqual([]);
  console.log(JSON.stringify({task:292,case:"sign-pdf-invalid-replacement-aborts-pending-and-preserves-last-valid",browser:browserName,fileReaderAbortCount:state.abortCount,invalidFileReadCount:state.invalidReadCount,nativeSlowReadStarted:state.nativeSlowReadStarted,lastValidPdfPreserved:true,signaturePage:2,independentReader:"PyMuPDF",outboundWriteRequestCount:privacy.getWriteRequestCount(),suspiciousWriteMethods:privacy.suspiciousWriteMethods,documentBytesLogged:false}));
});
