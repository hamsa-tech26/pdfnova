import {test,expect} from "@playwright/test";

async function createColorPdf(){
  const {PDFDocument,StandardFonts,rgb}=await import("pdf-lib");
  const pdf=await PDFDocument.create();
  const font=await pdf.embedFont(StandardFonts.HelveticaBold);
  const colors=[rgb(0.85,0.12,0.12),rgb(0.12,0.72,0.2),rgb(0.08,0.22,0.92)];
  for(let index=0;index<3;index+=1){
    const page=pdf.addPage([612,792]);
    page.drawRectangle({x:0,y:0,width:612,height:792,color:colors[index]});
    page.drawText("TASK294_PREVIEW_PAGE_"+String(index+1),{
      x:36,y:730,size:18,font,color:rgb(1,1,1)
    });
  }
  return Buffer.from(await pdf.save());
}

async function assertBluePageThreePreview(page,alt){
  const image=page.locator("img[alt=\""+alt+"\"]");
  await expect(image).toBeVisible({timeout:45000});
  const source=await image.getAttribute("src");
  expect(source).toMatch(/^data:image\/jpeg;base64,/);
  const pixel=await page.evaluate(async(dataUrl)=>{
    const imageElement=new Image();
    imageElement.src=dataUrl;
    await imageElement.decode();
    const canvas=document.createElement("canvas");
    canvas.width=imageElement.naturalWidth;
    canvas.height=imageElement.naturalHeight;
    const context=canvas.getContext("2d");
    if(!context)throw new Error("Canvas context unavailable");
    context.drawImage(imageElement,0,0);
    return Array.from(context.getImageData(
      Math.floor(canvas.width*0.1),
      Math.floor(canvas.height*0.1),
      1,1
    ).data);
  },source);
  expect(pixel[2]).toBeGreaterThan(180);
  expect(pixel[0]).toBeLessThan(90);
  expect(pixel[1]).toBeLessThan(120);
}

function observeWrites(page){
  const methods=[];
  page.on("request",request=>{
    if(["POST","PUT","PATCH"].includes(request.method()))methods.push(request.method());
  });
  return methods;
}

test("Add Image Stamp displays only the latest page preview after rapid page changes",async({page,browserName})=>{
  const writes=observeWrites(page);
  const bytes=await createColorPdf();
  await page.goto("/add-image-stamp-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"TASK294_PREVIEW.pdf",mimeType:"application/pdf",buffer:bytes});
  const pageSelect=page.getByLabel("PDF page");
  await expect(pageSelect.locator("option")).toHaveCount(3,{timeout:45000});
  await expect(page.locator('img[alt="PDF page 1"]')).toBeVisible({timeout:45000});
  await pageSelect.selectOption("2");
  await pageSelect.selectOption("3");
  await assertBluePageThreePreview(page,"PDF page 3");
  expect(writes).toEqual([]);
  console.log(JSON.stringify({task:294,case:"add-image-stamp-latest-preview",browser:browserName,selectedPage:3,previewPixel:"blue",outboundWriteRequests:writes.length,documentBytesLogged:false}));
});

test("Sign PDF displays only the latest page preview after rapid page changes",async({page,browserName})=>{
  const writes=observeWrites(page);
  const bytes=await createColorPdf();
  await page.goto("/sign-pdf",{waitUntil:"networkidle"});
  const input=page.locator('input[type="file"]').first();
  await input.setInputFiles({name:"TASK294_PREVIEW.pdf",mimeType:"application/pdf",buffer:bytes});
  const pageSelect=page.getByLabel("Sign page");
  await expect(pageSelect.locator("option")).toHaveCount(3,{timeout:45000});
  await expect(page.locator('img[alt="PDF page 1 preview"]')).toBeVisible({timeout:45000});
  await pageSelect.selectOption("2");
  await pageSelect.selectOption("3");
  await assertBluePageThreePreview(page,"PDF page 3 preview");
  expect(writes).toEqual([]);
  console.log(JSON.stringify({task:294,case:"sign-pdf-latest-preview",browser:browserName,selectedPage:3,previewPixel:"blue",outboundWriteRequests:writes.length,documentBytesLogged:false}));
});
