import { awaitPdfLoadingTask, awaitPdfPageTask, awaitPdfRenderTask, throwIfPdfOperationCancelled } from "./operationCancellation";
import { readFileAsArrayBuffer } from "./readFileAsArrayBuffer";

export type RenderedPdfPage = {
  pageNumber: number;
  dataUrl: string;
  width: number;
  height: number;
  scale: number;
};

export type RenderPdfPagesOptions = {
  scale?: number;
  quality?: number;
  pageNumbers?: number[];
  format?: "jpeg" | "png";
  maxDimension?: number;
  /** Cooperative cancellation between render boundaries. */
  signal?: AbortSignal;
};

export function calculatePdfRenderScale({
  pageWidth,
  pageHeight,
  requestedScale,
  maxDimension,
}: {
  pageWidth: number;
  pageHeight: number;
  requestedScale: number;
  maxDimension?: number;
}) {
  const values = [
    pageWidth,
    pageHeight,
    requestedScale,
  ];

  if (
    values.some(
      (value) =>
        !Number.isFinite(value) ||
        value <= 0,
    )
  ) {
    throw new Error(
      "PDF render dimensions and scale must be finite numbers greater than zero.",
    );
  }

  if (
    maxDimension === undefined
  ) {
    return requestedScale;
  }

  if (
    !Number.isFinite(
      maxDimension,
    ) ||
    maxDimension <= 0
  ) {
    throw new Error(
      "PDF render maximum dimension must be a finite number greater than zero.",
    );
  }

  const longestSide =
    Math.max(
      pageWidth,
      pageHeight,
    );

  return Math.min(
    requestedScale,
    maxDimension /
      longestSide,
  );
}

export async function forEachRenderedPdfPage(
  file: File,
  options: RenderPdfPagesOptions,
  onPage: (
    page: RenderedPdfPage,
  ) => void | Promise<void>,
) {
  if (
    typeof window ===
    "undefined"
  ) {
    throw new Error(
      "PDF rendering is only available in the browser.",
    );
  }

  const pdfjsLib = await import(
    "pdfjs-dist/legacy/build/pdf.mjs"
  );

  pdfjsLib.GlobalWorkerOptions.workerSrc =
    new URL(
      "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();

  const {
    scale = 1.5,
    quality = 0.9,
    pageNumbers,
    format = "jpeg",
    maxDimension,
    signal,
  } = options;

  if (signal) throwIfPdfOperationCancelled(signal);

  const fileBytes = signal
    ? await readFileAsArrayBuffer(file, signal)
    : await file.arrayBuffer();

  if (signal) throwIfPdfOperationCancelled(signal);
  const loadingTask =
    pdfjsLib.getDocument({
      data: new Uint8Array(
        fileBytes,
      ),
    });
  const { value: pdf, dispose } = await awaitPdfLoadingTask(loadingTask, signal);

  try {
    if (signal) throwIfPdfOperationCancelled(signal);
    const pagesToRender =
      pageNumbers &&
      pageNumbers.length > 0
        ? pageNumbers
        : Array.from(
            {
              length:
                pdf.numPages,
            },
            (_, index) =>
              index + 1,
          );

    for (
      const pageNumber of
      pagesToRender
    ) {
      // Yield to the browser so its Cancel button can be processed.
      if (signal) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        throwIfPdfOperationCancelled(signal);
      }
      if (
        pageNumber < 1 ||
        pageNumber >
          pdf.numPages
      ) {
        continue;
      }

      const page = await awaitPdfPageTask(pdf.getPage(pageNumber), signal);

      try {
        const baseViewport =
          page.getViewport({
            scale: 1,
          });

        const effectiveScale =
          calculatePdfRenderScale({
            pageWidth:
              baseViewport.width,
            pageHeight:
              baseViewport.height,
            requestedScale:
              scale,
            maxDimension,
          });

        const viewport =
          page.getViewport({
            scale:
              effectiveScale,
          });
          if (signal) throwIfPdfOperationCancelled(signal);

        const canvas =
          document.createElement(
            "canvas",
          );

        const context =
          canvas.getContext(
            "2d",
          );

        if (!context) {
          throw new Error(
            "Canvas is not supported in this browser.",
          );
        }

        canvas.width =
          Math.ceil(
            viewport.width,
          );

        canvas.height =
          Math.ceil(
            viewport.height,
          );

        try {
          await awaitPdfRenderTask(
            page.render({
              canvas,
              canvasContext:
                context,
              viewport,
              background:
                format ===
                "jpeg"
                  ? "#FFFFFF"
                  : undefined,
            }),
            signal,
          );

          const dataUrl =
            format === "png"
              ? canvas.toDataURL(
                  "image/png",
                )
              : canvas.toDataURL(
                  "image/jpeg",
                  quality,
                );

          if (signal) throwIfPdfOperationCancelled(signal);
          await onPage({
            pageNumber,
            dataUrl,
            width:
              canvas.width,
            height:
              canvas.height,
            scale:
              effectiveScale,
          });
          if (signal) throwIfPdfOperationCancelled(signal);
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        page.cleanup();
      }
    }
  } finally {
    await dispose();
  }
}

export async function renderPdfPages(
  file: File,
  options: RenderPdfPagesOptions = {},
): Promise<RenderedPdfPage[]> {
  const renderedPages:
    RenderedPdfPage[] = [];

  await forEachRenderedPdfPage(
    file,
    options,
    (page) => {
      renderedPages.push(
        page,
      );
    },
  );

  return renderedPages;
}

/**
 * Read only the document's page count without retaining page thumbnails.
 * PDF.js loading tasks and worker references must be disposed each time.
 */
export async function countPdfPages(file: File, signal?: AbortSignal): Promise<number> {
  if (typeof window === "undefined") throw new Error("PDF page count is only available in the browser.");
  if (signal) throwIfPdfOperationCancelled(signal);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (signal) throwIfPdfOperationCancelled(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();
  const fileBytes = signal
    ? await readFileAsArrayBuffer(file, signal)
    : await file.arrayBuffer();
  if (signal) throwIfPdfOperationCancelled(signal);
  const task = pdfjs.getDocument({ data: new Uint8Array(fileBytes) });
  const { value: pdf, dispose } = await awaitPdfLoadingTask(task, signal);
  try {
    if (signal) throwIfPdfOperationCancelled(signal);
    return pdf.numPages;
  } finally {
    await dispose();
  }
}

export const PDF_JPG_PREVIEW_BATCH_SIZE = 8;

export function pdfPreviewPageNumbers(startPage: number, pageCount: number) {
  if (!Number.isInteger(startPage) || !Number.isInteger(pageCount) || pageCount < 0 || startPage < 1 || startPage > pageCount) return [];
  return Array.from(
    { length: Math.min(PDF_JPG_PREVIEW_BATCH_SIZE, pageCount - startPage + 1) },
    (_, i) => startPage + i,
  );
}
