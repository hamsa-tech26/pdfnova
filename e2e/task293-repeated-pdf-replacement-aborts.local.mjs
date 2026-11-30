import {execFileSync} from "node:child_process";
import {test,expect} from "@playwright/test";

async function syntheticPdf(pageCount,label){
  const {PDFDocument,StandardFonts}=await import("pdf-lib");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.HelveticaBold);
  const markers=[];
  for(let index=0;index<pageCount;index+=1){
    const marker="KUKUREKU_TASK293_"+label+"_PAGE_"+String(index+1);
    markers.push(marker);
    const page=pdf.addPage([612,792]);
    page.drawText(marker,{x:40,y:720,size:14,font});
  }
  return {bytes:Buffer.from(await pdf.save()),markers};
}

async function installRepeatedReplacementProbe(page){
  await page.addInitScript(()=>{
    const originalRead=FileReader.prototype.readAsArrayBuffer;
    const originalAbort=FileReader.prototype.abort;
    window.__task293State={
      slowAStarted:false,
      slowBStarted:false,
      nativeSlowAReadStarted:false,
      nativeSlowBReadStarted:false,
      latestReadStarted:false,
      aborts:{A:0,B:0}
    };
    FileReader.prototype.readAsArrayBuffer=function(blob){
      if(blob instanceof File&&blob.name==="SLOW_A.pdf"){
        window.__task293State.slowAStarted=true;
        this.__task293Name="A";
        this.__task293Timer=window.setTimeout(()=>{
          if(!this.__task293Aborted){
            window.__task293State.nativeSlowAReadStarted=true;
            originalRead.call(this,blob);
          }
        },3000);
        return;
      }
      if(blob instanceof File&&blob.name==="SLOW_B.pdf"){
        window.__task293State.slowBStarted=true;
        this.__task293Name="B";
        this.__task293Timer=window.setTimeout(()=>{
          if(!this.__task293Aborted){
            window.__task293State.nativeSlowBReadStarted=true;
            originalRead.call(this,blob);
          }
        },3000);
        return;
      }
      if(blob instanceof File&&blob.name==="LATEST_FINAL.pdf"){
        window.__task293State.latestReadStarted=true;
      }
      return originalRead.call(this,blob);
    };
    FileReader.prototype.abort=function(){
      if(this.__task293Timer){
        window.clearTimeout(this.__task293Timer);
        this.__task293Timer=null;
        this.__task293Aborted=true;
        window.__task293State.aborts[this.__task293Name]+=1;
        return;
      }
      return originalAbort.call(this);
    };
  });
}

async function beginSlowSelection(page,input,name,bytes,flag){
  await input.setInputFiles({name,mimeType:"application/pdf",buffer:bytes});
  await page.waitForFunction(key=>window.__task293State&&window.__task293State[key]===true,flag);
}

async function beginRepeatedReplacementChain(page,input,slowA,slowB,latest){
  await beginSlowSelection(page,input,"SLOW_A.pdf",slowA.bytes,"slowAStarted");
  await beginSlowSelection(page,input,"SLOW_B.pdf",slowB.bytes,"slowBStarted");
  await input.setInputFiles({name:"LATEST_FINAL.pdf",mimeType:"application/pdf",buffer:latest.bytes});
  await page.waitForFunction(()=>window.__task293State&&window.__task293State.latestReadStarted===true);
  await page.waitForFunction(()=>{
    const state=window.__task293State;
    return state&&state.aborts.A===1&&state.aborts.B===1;
  },{timeout:10000});
  const state=await page.evaluate(()=>window.__task293State);
  expect(state.aborts.A).toBe(1);
  expect(state.aborts.B).toBe(1);
  expect(state.nativeSlowAReadStarted).toBe(false);
  expect(state.nativeSlowBReadStarted).toBe(false);
  expect(state.latestReadStarted).toBe(true);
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

test("Add Image Stamp aborts each superseded PDF read in a repeated replacement chain",async({page,browserName})=>{
  await installRepeatedReplacementProbe(page);
  const initial=await syntheticPdf(2,"INITIAL");
  const slowA=await syntheticPdf(1,"SLOW_A");
  const slowB=await syntheticPdf(1,"SLOW_B");
  const latest=await syntheticPdf(3,"LATEST_FINAL");
  const privacy=observeWrites(page,[initial,slowA,slowB,latest]);

  await page.goto("/add-image-stamp-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"INITIAL.pdf",mimeType:"application/pdf",buffer:initial.bytes});
  const pageSelect=page.getByLabel("PDF page");
  await expect(pageSelect.locator("option")).toHaveCount(2,{timeout:45000});

  const state=await beginRepeatedReplacementChain(page,input,slowA,slowB,latest);
  await expect(pageSelect.locator("option")).toHaveCount(3,{timeout:45000});
  await pageSelect.selectOption("3");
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
    "assert len(doc)==3",
    "texts=[page.get_text('text') for page in doc]",
    "assert all(sys.argv[index+1] in texts[index] for index in range(3))",
    "all_text='\\n'.join(texts)",
    "assert 'KUKUREKU_TASK293_INITIAL' not in all_text",
    "assert 'KUKUREKU_TASK293_SLOW_A' not in all_text",
    "assert 'KUKUREKU_TASK293_SLOW_B' not in all_text",
    "print('TASK293_STAMP_REPEATED_ABORT_LATEST_OUTPUT_OK')"
  ].join("\n");
  expect(inspectPdf(outputPath,inspection,latest.markers)).toContain("TASK293_STAMP_REPEATED_ABORT_LATEST_OUTPUT_OK");
  expect(privacy.getWriteRequestCount()).toBe(0);
  expect(privacy.suspiciousWriteMethods).toEqual([]);
  console.log(JSON.stringify({task:293,case:"add-image-stamp-repeated-replacement-chain",browser:browserName,slowAAbortCount:state.aborts.A,slowBAbortCount:state.aborts.B,nativeSlowReadsStarted:state.nativeSlowAReadStarted||state.nativeSlowBReadStarted,latestPdfPageCount:3,independentReader:"PyMuPDF",outboundWriteRequestCount:privacy.getWriteRequestCount(),suspiciousWriteMethods:privacy.suspiciousWriteMethods,documentBytesLogged:false}));
});

test("Sign PDF aborts each superseded PDF read in a repeated replacement chain",async({page,browserName})=>{
  await installRepeatedReplacementProbe(page);
  const initial=await syntheticPdf(2,"INITIAL");
  const slowA=await syntheticPdf(1,"SLOW_A");
  const slowB=await syntheticPdf(1,"SLOW_B");
  const latest=await syntheticPdf(3,"LATEST_FINAL");
  const privacy=observeWrites(page,[initial,slowA,slowB,latest]);

  await page.goto("/sign-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"INITIAL.pdf",mimeType:"application/pdf",buffer:initial.bytes});
  const pageSelect=page.getByLabel("Sign page");
  await expect(pageSelect.locator("option")).toHaveCount(2,{timeout:45000});

  const state=await beginRepeatedReplacementChain(page,input,slowA,slowB,latest);
  await expect(pageSelect.locator("option")).toHaveCount(3,{timeout:45000});
  await page.getByRole("button",{name:"Type",exact:true}).click();
  await page.getByLabel("Signature name").fill("TASK293 FINAL PDF ONLY");
  await pageSelect.selectOption("3");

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
    "assert len(doc)==3",
    "texts=[page.get_text('text') for page in doc]",
    "assert all(sys.argv[index+1] in texts[index] for index in range(3))",
    "all_text='\\n'.join(texts)",
    "assert 'KUKUREKU_TASK293_INITIAL' not in all_text",
    "assert 'KUKUREKU_TASK293_SLOW_A' not in all_text",
    "assert 'KUKUREKU_TASK293_SLOW_B' not in all_text",
    "assert len(doc[0].get_images(full=True))==0",
    "assert len(doc[1].get_images(full=True))==0",
    "assert len(doc[2].get_images(full=True))>=1",
    "print('TASK293_SIGN_REPEATED_ABORT_LATEST_OUTPUT_OK')"
  ].join("\n");
  expect(inspectPdf(outputPath,inspection,latest.markers)).toContain("TASK293_SIGN_REPEATED_ABORT_LATEST_OUTPUT_OK");
  expect(privacy.getWriteRequestCount()).toBe(0);
  expect(privacy.suspiciousWriteMethods).toEqual([]);
  console.log(JSON.stringify({task:293,case:"sign-pdf-repeated-replacement-chain",browser:browserName,slowAAbortCount:state.aborts.A,slowBAbortCount:state.aborts.B,nativeSlowReadsStarted:state.nativeSlowAReadStarted||state.nativeSlowBReadStarted,latestPdfPageCount:3,signaturePage:3,independentReader:"PyMuPDF",outboundWriteRequestCount:privacy.getWriteRequestCount(),suspiciousWriteMethods:privacy.suspiciousWriteMethods,documentBytesLogged:false}));
});
