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
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
        preserve_interword_spaces: "1",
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
  const scale = Math.min(OCR_MAX_EDGE / sourceWidth, 2600 / sourceHeight);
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

const TEXT_BANDS = [0, 0.4, 0.72, 1];

function labelBands(source: HTMLCanvasElement) {
  if (source.height < 200) {
    return [];
  }

  const bands: HTMLCanvasElement[] = [];
  for (let index = 0; index < TEXT_BANDS.length - 1; index += 1) {
    bands.push(
      sliceCanvas(
        source,
        Math.round(source.height * (TEXT_BANDS[index] ?? 0)),
        Math.round(source.height * (TEXT_BANDS[index + 1] ?? 1)),
      ),
    );
  }
  return bands;
}

function textStrips(source: HTMLCanvasElement) {
  const context = source.getContext("2d", { willReadFrequently: true });
  const frame = context?.getImageData(0, 0, source.width, source.height);
  if (!frame) {
    return [];
  }

  const width = source.width;
  const from = Math.round(source.height * 0.48);
  const to = Math.round(source.height * 0.93);
  const scale = width / 1800;
  const minimum = 6 * scale;
  const maximum = 110 * scale;
  const runs: Array<[number, number]> = [];
  let start = -1;

  for (let y = from; y <= to; y += 1) {
    let transitions = 0;
    let previousDark = false;
    if (y < to) {
      for (let x = 0; x < width; x += 4) {
        const dark = (frame.data[(y * width + x) * 4] ?? 255) < 140;
        if (dark !== previousDark) {
          transitions += 1;
          previousDark = dark;
        }
      }
    }

    const textLike = transitions >= minimum && transitions <= maximum;
    if (textLike && start < 0) {
      start = y;
    }
    if (!textLike && start >= 0) {
      if (y - start >= 24) {
        runs.push([Math.max(from, start - 8), Math.min(to, y + 8)]);
      }
      start = -1;
    }
  }

  return runs.slice(0, 4).map(([top, bottom]) => sliceCanvas(source, top, bottom));
}

function sliceCanvas(source: HTMLCanvasElement, top: number, bottom: number) {
  const height = Math.max(1, bottom - top);
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(source, 0, top, source.width, height, 0, 0, source.width, height);
  return canvas;
}

const BARCODE_WINDOWS = [
  [0.32, 0.56],
  [0.5, 0.78],
  [0.72, 0.98],
] as const;

function barcodeWindows(source: HTMLCanvasElement) {
  if (source.height < 200) {
    return [];
  }

  return BARCODE_WINDOWS.map(([from, to]) =>
    sliceCanvas(source, Math.round(source.height * from), Math.round(source.height * to)),
  );
}

async function readCodes(canvas: HTMLCanvasElement) {
  const found = new Set<string>();
  const regions = [canvas, ...barcodeWindows(canvas)];
  const Detector = (
    window as Window & {
      BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorInstance;
    }
  ).BarcodeDetector;

  if (Detector) {
    try {
      const detector = new Detector({ formats: CODE_FORMATS });
      for (const region of regions) {
        const codes = await detector.detect(region);
        for (const code of codes) {
          const value = code.rawValue?.trim();
          if (value) {
            found.add(value);
          }
        }
      }
    } catch {
      // The native reader is optional. The printed text still fills the notice.
    }
  }

  if (found.size >= 2) {
    return [...found];
  }

  try {
    const { BrowserMultiFormatReader } = await import("@zxing/browser");
    const reader = new BrowserMultiFormatReader();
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
    const parts: string[] = [];
    for (const band of [...labelBands(prepared), ...textStrips(prepared)]) {
      const result = await worker.recognize(band);
      parts.push(result.data.text ?? "");
    }
    if (parts.length === 0) {
      const result = await worker.recognize(prepared);
      parts.push(result.data.text ?? "");
    }
    return { text: parts.join("\n"), codes };
  } finally {
    statusListener = null;
  }
}
