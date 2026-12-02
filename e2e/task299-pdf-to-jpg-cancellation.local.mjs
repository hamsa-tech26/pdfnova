import { test, expect } from "@playwright/test";

async function createSyntheticPdf() {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([612, 792]);
  page.drawRectangle({ x: 0, y: 0, width: 612, height: 792, color: rgb(0.12, 0.3, 0.8) });
  page.drawText("TASK299_PRIVATE_SYNTHETIC_PDF", { x: 36, y: 730, size: 18, font, color: rgb(1, 1, 1) });
  return Buffer.from(await pdf.save());
}

test("PDF to JPG aborts its pending page-count FileReader when the tool unmounts", async ({ page, browserName }) => {
  const writes = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH"].includes(request.method())) writes.push(request.method());
  });

  await page.addInitScript(() => {
    const state = { readStarted: 0, abortCalls: 0 };
    Object.defineProperty(window, "__task299", { value: state, configurable: true });
    const originalRead = FileReader.prototype.readAsArrayBuffer;
    const originalAbort = FileReader.prototype.abort;

    FileReader.prototype.readAsArrayBuffer = function (blob) {
      if (blob instanceof Blob && blob.type === "application/pdf") {
        this.__task299PdfRead = true;
        state.readStarted += 1;
        return;
      }
      return originalRead.call(this, blob);
    };

    FileReader.prototype.abort = function () {
      if (this.__task299PdfRead) {
        this.__task299PdfRead = false;
        state.abortCalls += 1;
      }
      return originalAbort.call(this);
    };
  });

  const bytes = await createSyntheticPdf();
  await page.goto("/pdf-to-jpg", { waitUntil: "networkidle" });
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "TASK299_SYNTHETIC.pdf",
    mimeType: "application/pdf",
    buffer: bytes,
  });

  await expect.poll(() => page.evaluate(() => window.__task299.readStarted)).toBe(1);
  await page.getByRole("link", { name: "Back to Dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect.poll(() => page.evaluate(() => window.__task299.abortCalls)).toBe(1);

  expect(writes).toEqual([]);
  console.log(JSON.stringify({
    task: 299,
    case: "pdf-to-jpg-page-count-aborted-on-unmount",
    browser: browserName,
    fileReaderStarted: 1,
    fileReaderAbortCalls: 1,
    pdfBytesLogged: false,
    outboundWriteRequests: writes.length,
  }));
});
