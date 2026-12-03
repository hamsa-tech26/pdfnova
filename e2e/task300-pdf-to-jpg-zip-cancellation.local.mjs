import { test, expect } from "@playwright/test";

async function createSyntheticPdf() {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([612, 792]);
  page.drawRectangle({ x: 0, y: 0, width: 612, height: 792, color: rgb(0.12, 0.3, 0.8) });
  page.drawText("TASK300_SYNTHETIC_ZIP_CANCELLATION", { x: 36, y: 730, size: 18, font, color: rgb(1, 1, 1) });
  return Buffer.from(await pdf.save());
}

test("PDF-to-JPG aborts ZIP rendering on unmount without starting a partial download", async ({ page, browserName }) => {
  const writes = [];
  const downloads = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH"].includes(request.method())) writes.push(request.method());
  });
  page.on("download", (download) => downloads.push(download.suggestedFilename()));

  await page.goto("/pdf-to-jpg", { waitUntil: "networkidle" });
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "TASK300_SYNTHETIC.pdf",
    mimeType: "application/pdf",
    buffer: await createSyntheticPdf(),
  });
  await expect(page.getByRole("heading", { name: /PDF Pages/ })).toBeVisible();

  await page.evaluate(() => {
    const state = { readStarted: 0, abortCalls: 0 };
    Object.defineProperty(window, "__task300", { value: state, configurable: true });
    const originalRead = FileReader.prototype.readAsArrayBuffer;
    const originalAbort = FileReader.prototype.abort;
    FileReader.prototype.readAsArrayBuffer = function (blob) {
      if (blob instanceof Blob && blob.type === "application/pdf") {
        this.__task300PdfRead = true;
        state.readStarted += 1;
        return;
      }
      return originalRead.call(this, blob);
    };
    FileReader.prototype.abort = function () {
      if (this.__task300PdfRead) {
        this.__task300PdfRead = false;
        state.abortCalls += 1;
      }
      return originalAbort.call(this);
    };
  });

  await page.getByRole("button", { name: "Download All as ZIP" }).click();
  await expect.poll(() => page.evaluate(() => window.__task300.readStarted)).toBe(1);
  await page.getByRole("link", { name: "Back to Dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect.poll(() => page.evaluate(() => window.__task300.abortCalls)).toBe(1);
  expect(downloads).toEqual([]);
  expect(writes).toEqual([]);
  console.log(JSON.stringify({
    task: 300,
    case: "zip-render-aborted-on-unmount-no-partial-download",
    browser: browserName,
    fileReaderStarted: 1,
    fileReaderAbortCalls: 1,
    downloads: downloads.length,
    outboundWriteRequests: writes.length,
    documentBytesLogged: false,
  }));
});
