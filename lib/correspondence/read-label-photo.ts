"use client";

import { findPaperLabelCrop, scaleCrop, type PaperCrop } from "@/lib/correspondence/label-crop";

const ANALYSIS_WIDTH = 480;
const OCR_MAX_EDGE = 1800;
const CODE_FORMATS = [
  "code_128",
  "code_39",
  "codabar",
  "ean_13",
  "ean_8",
  "itf",
  "qr_code",
  "upc_a",
  "upc_e",
  "data_matrix",
  "pdf417",
];

type LabelWorker = Awaited<ReturnType<typeof import("tesseract.js").createWorker>>;

type BarcodeDetectorInstance = {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue?: string }>>;
};

let workerPromise: Promise<LabelWorker> | null = null;
let statusListener: ((message: string) => void) | null = null;

function report(message: string) {
  statusListener?.(message);
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      report("Preparando a leitura da etiqueta…");
      const tesseract = await import("tesseract.js");
      const worker = await tesseract.createWorker("por", 1, {
        logger: (message) => {
          if (message.status === "recognizing text") {
            report(`Lendo a etiqueta… ${Math.round(message.progress * 100)}%`);
            return;
          }

          if (message.status.startsWith("loading") || message.status === "initializing api") {
            report("Preparando a leitura da etiqueta…");
          }
        },
      });
      await worker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_COLUMN,
        preserve_interword_spaces: "1",
        user_defined_dpi: "300",
      });
      return worker;
    })().catch((error: unknown) => {
      workerPromise = null;
      throw error;
    });
  }

  return workerPromise;
}

export async function releaseLabelReader() {
  const pending = workerPromise;
  workerPromise = null;
  if (!pending) {
    return;
  }

  try {
    const worker = await pending;
    await worker.terminate();
  } catch {
    // The reader already failed to start.
  }
}

function loadImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não consegui abrir essa foto. Tire outra da etiqueta."));
    };
    image.src = url;
  });
}

function drawCanvas(
  image: CanvasImageSource,
  width: number,
  height: number,
  crop?: PaperCrop,
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Não consegui preparar a foto da etiqueta.");
  }

  if (crop) {
    context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  } else {
    context.drawImage(image, 0, 0, width, height);
  }

  return canvas;
}

function labelCanvas(image: HTMLImageElement) {
  const analysisScale = Math.min(1, ANALYSIS_WIDTH / image.naturalWidth);
  const analysisWidth = Math.max(1, Math.round(image.naturalWidth * analysisScale));
  const analysisHeight = Math.max(1, Math.round(image.naturalHeight * analysisScale));
  const analysis = drawCanvas(image, analysisWidth, analysisHeight);
  const pixels = analysis.getContext("2d")?.getImageData(0, 0, analysisWidth, analysisHeight);
  const found = pixels
    ? findPaperLabelCrop(analysisWidth, analysisHeight, pixels.data, 4)
    : null;
  const crop = found
    ? scaleCrop(found, analysisWidth, analysisHeight, image.naturalWidth, image.naturalHeight)
    : null;
  const sourceWidth = crop?.width ?? image.naturalWidth;
  const sourceHeight = crop?.height ?? image.naturalHeight;
  const scale = Math.min(1, OCR_MAX_EDGE / Math.max(sourceWidth, sourceHeight));
  return stretchContrast(
    drawCanvas(
      image,
      Math.max(1, Math.round(sourceWidth * scale)),
      Math.max(1, Math.round(sourceHeight * scale)),
      crop ?? undefined,
    ),
  );
}

function stretchContrast(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return canvas;
  }

  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = frame.data;
  const grays = new Uint8Array(pixels.length / 4);
  for (let index = 0, pixel = 0; index < pixels.length; index += 4, pixel += 1) {
    grays[pixel] = Math.round(
      0.299 * (pixels[index] ?? 0) +
        0.587 * (pixels[index + 1] ?? 0) +
        0.114 * (pixels[index + 2] ?? 0),
    );
  }

  const sorted = Array.from(grays).sort((left, right) => left - right);
  const low = sorted[Math.floor(sorted.length * 0.02)] ?? 0;
  const high = sorted[Math.max(0, Math.ceil(sorted.length * 0.98) - 1)] ?? 255;
  const span = Math.max(1, high - low);
  for (let index = 0, pixel = 0; index < pixels.length; index += 4, pixel += 1) {
    const value = Math.max(0, Math.min(255, (((grays[pixel] ?? 0) - low) * 255) / span));
    pixels[index] = value;
    pixels[index + 1] = value;
    pixels[index + 2] = value;
  }

  context.putImageData(frame, 0, 0);
  return canvas;
}

function danfeExcerpt(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /danfe|\btipo\b|\bnf\b|s[eé]rie|emiss[aã]o|\d{20,}/i.test(line))
    .join("\n");
}

function sliceCanvas(source: HTMLCanvasElement, top: number, bottom: number) {
  const height = Math.max(1, bottom - top);
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(source, 0, top, source.width, height, 0, 0, source.width, height);
  return canvas;
}

async function readCodes(canvas: HTMLCanvasElement) {
  const found = new Set<string>();
  const Detector = (
    window as Window & {
      BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorInstance;
    }
  ).BarcodeDetector;

  if (Detector) {
    try {
      const detector = new Detector({ formats: CODE_FORMATS });
      const codes = await detector.detect(canvas);
      for (const code of codes) {
        const value = code.rawValue?.trim();
        if (value) {
          found.add(value);
        }
      }
    } catch {
      // The native reader is optional. The printed text still fills the notice.
    }
  }

  if (found.size > 0) {
    return [...found];
  }

  try {
    const { BrowserMultiFormatReader } = await import("@zxing/browser");
    const reader = new BrowserMultiFormatReader();
    const regions = [canvas];
    if (canvas.height > 200) {
      regions.push(sliceCanvas(canvas, 0, Math.round(canvas.height * 0.42)));
      regions.push(sliceCanvas(canvas, Math.round(canvas.height * 0.55), canvas.height));
    }

    for (const region of regions) {
      try {
        const value = reader.decodeFromCanvas(region).getText()?.trim();
        if (value) {
          found.add(value);
        }
      } catch {
        // This region has no barcode.
      }
    }
  } catch {
    // A missing barcode still leaves the printed text.
  }

  return [...found];
}

export async function readLabelPhoto(file: File, onStatus?: (message: string) => void) {
  statusListener = onStatus ?? null;
  try {
    onStatus?.("Abrindo a foto…");
    const image = await loadImage(file);
    const prepared = labelCanvas(image);
    onStatus?.("Lendo a etiqueta…");
    const [worker, codes] = await Promise.all([getWorker(), readCodes(prepared)]);
    const tesseract = await import("tesseract.js");
    const result = await worker.recognize(prepared);
    let footerText = "";
    try {
      await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK });
      const footer = await worker.recognize(
        sliceCanvas(prepared, Math.round(prepared.height * 0.68), prepared.height),
      );
      footerText = danfeExcerpt(footer.data.text ?? "");
    } catch {
      footerText = "";
    } finally {
      await worker
        .setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_COLUMN })
        .catch(() => undefined);
    }
    return { text: `${result.data.text ?? ""}\n${footerText}`, codes };
  } finally {
    statusListener = null;
  }
}
