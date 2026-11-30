"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Camera, ScanBarcode } from "lucide-react";
import { readLabelPhoto, releaseLabelReader } from "@/lib/correspondence/read-label-photo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type CorrespondenceLabelReading = {
  text: string;
  codes: string[];
};

type ScannerControls = {
  stop: () => void;
};

type BarcodeDetectorInstance = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
};

type BarcodeDetectorConstructor = {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
};

const CAMERA_FORMATS = [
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

interface CorrespondenceBarcodeScannerProps {
  onCode: (code: string) => void;
  onLabel?: (reading: CorrespondenceLabelReading) => void;
}

function getBarcodeDetector() {
  if (typeof window === "undefined") {
    return null;
  }

  return (window as Window & { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector ?? null;
}

export function CorrespondenceBarcodeScanner({ onCode, onLabel }: CorrespondenceBarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [readingLabel, setReadingLabel] = useState(false);
  const [labelStatus, setLabelStatus] = useState("");

  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) {
      inputRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    return () => {
      stopRef.current?.();
      stopRef.current = null;
      void releaseLabelReader();
    };
  }, []);

  function stopCamera() {
    stopRef.current?.();
    stopRef.current = null;
    setCameraOpen(false);
  }

  async function readPhoto(file: File | undefined) {
    if (!file || !onLabel) {
      return;
    }

    stopCamera();
    setCameraError("");
    setReadingLabel(true);
    setLabelStatus("Abrindo a foto…");
    try {
      const reading = await readLabelPhoto(file, setLabelStatus);
      onLabel(reading);
      setLabelStatus("Etiqueta lida. Confira os dados antes de avisar.");
    } catch (error) {
      setLabelStatus("");
      const message = error instanceof Error ? error.message : "";
      setCameraError(
        message.startsWith("Não ")
          ? message
          : "Não consegui ler a etiqueta. Na primeira vez é preciso internet. Tente outra foto ou preencha os dados.",
      );
    } finally {
      setReadingLabel(false);
      if (photoRef.current) {
        photoRef.current.value = "";
      }
    }
  }

  function publishCode(code: string) {
    const value = code.trim();
    if (!value) {
      return;
    }

    stopCamera();
    setManualCode("");
    onCode(value);
  }

  async function watchWithDetector(
    video: HTMLVideoElement,
    stream: MediaStream,
    Detector: BarcodeDetectorConstructor,
  ) {
    let formats = CAMERA_FORMATS;
    if (Detector.getSupportedFormats) {
      const supported = await Detector.getSupportedFormats();
      const usable = CAMERA_FORMATS.filter((format) => supported.includes(format));
      if (usable.length > 0) {
        formats = usable;
      }
    }

    video.srcObject = stream;
    await video.play();

    const detector = new Detector({ formats });
    let stopped = false;
    const timer = window.setInterval(() => {
      if (stopped) {
        return;
      }

      void detector
        .detect(video)
        .then((codes) => {
          const value = codes.find((code) => code.rawValue?.trim())?.rawValue;
          if (!value || stopped) {
            return;
          }

          stopped = true;
          publishCode(value);
        })
        .catch(() => {
          // A single frame can fail while the camera is still starting.
        });
    }, 250);

    stopRef.current = () => {
      stopped = true;
      window.clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      if (video.srcObject === stream) {
        video.srcObject = null;
      }
    };
  }

  async function watchWithZxing(video: HTMLVideoElement, stream: MediaStream) {
    const { BrowserMultiFormatReader } = await import("@zxing/browser");
    const reader = new BrowserMultiFormatReader();
    let settled = false;
    let controls: ScannerControls | null = null;

    controls = await reader.decodeFromStream(stream, video, (result, _error, activeControls) => {
      const value = result?.getText()?.trim();
      if (!value || settled) {
        return;
      }

      settled = true;
      (activeControls ?? controls)?.stop();
      publishCode(value);
    });

    stopRef.current = () => {
      settled = true;
      controls?.stop();
    };
  }

  async function openCamera() {
    const video = videoRef.current;
    if (!video || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Este aparelho não abriu a câmera. Use o leitor de mão ou digite o código.");
      return;
    }

    flushSync(() => {
      setCameraError("");
      setCameraOpen(true);
    });
    stopRef.current?.();
    stopRef.current = null;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" } },
      });
    } catch {
      setCameraOpen(false);
      setCameraError("Não foi possível abrir a câmera. Permita o uso da câmera ou use o leitor de mão.");
      return;
    }

    video.srcObject = stream;
    try {
      await video.play();
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setCameraOpen(false);
      setCameraError("Não foi possível abrir a câmera. Permita o uso da câmera ou use o leitor de mão.");
      return;
    }

    try {
      const Detector = getBarcodeDetector();
      if (Detector) {
        try {
          await watchWithDetector(video, stream, Detector);
          return;
        } catch {
          // The native reader failed before it started. The same camera stays open for the fallback.
        }
      }

      await watchWithZxing(video, stream);
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setCameraOpen(false);
      setCameraError("Não foi possível ler pela câmera. Use o leitor de mão ou digite o código.");
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4">
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-base font-semibold">
          <ScanBarcode className="size-5" aria-hidden />
          Ler etiqueta
        </p>
        <p className="text-sm text-muted-foreground">
          Fotografe a etiqueta inteira para preencher unidade, destinatário, remetente e nota. O leitor de mão
          continua valendo para o código da unidade, como 304 ou APTO 304.
        </p>
      </div>

      {onLabel && (
        <div className="space-y-2">
          <input
            ref={photoRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(event) => {
              void readPhoto(event.target.files?.[0]);
            }}
          />
          <Button
            type="button"
            className="h-12 w-full text-base"
            disabled={readingLabel}
            onClick={() => photoRef.current?.click()}
          >
            <Camera className="size-5" aria-hidden />
            {readingLabel ? "Lendo etiqueta…" : "Fotografar etiqueta"}
          </Button>
          {labelStatus && <p className="text-sm text-muted-foreground">{labelStatus}</p>}
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="correspondence_barcode" className="text-base">
          Código
        </Label>
        <Input
          ref={inputRef}
          id="correspondence_barcode"
          value={manualCode}
          onChange={(event) => {
            const value = event.target.value;
            if (/[\r\n]/.test(value)) {
              publishCode(value);
              return;
            }
            setManualCode(value);
          }}
          onKeyDown={(event) => {
            if ((event.key === "Enter" || event.key === "Tab") && manualCode.trim()) {
              event.preventDefault();
              publishCode(manualCode);
            }
          }}
          placeholder="Aponte o leitor ou digite o código"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          className="h-12 text-base"
        />
      </div>

      <Button
        type="button"
        variant="outline"
        className="h-12 w-full text-base"
        disabled={readingLabel}
        onClick={() => void openCamera()}
      >
        <ScanBarcode className="size-5" aria-hidden />
        Ler só o código pela câmera
      </Button>

      {cameraError && <p className="text-sm text-destructive">{cameraError}</p>}

      <video
        ref={videoRef}
        className={
          cameraOpen
            ? "aspect-[4/3] w-full rounded-md bg-black object-cover"
            : "hidden"
        }
        muted
        playsInline
        autoPlay
      />

      {cameraOpen && (
        <div className="space-y-3">
          <p className="text-center text-base">Aponte a câmera para o código.</p>
          <Button type="button" variant="outline" className="h-12 w-full text-base" onClick={stopCamera}>
            Fechar câmera
          </Button>
        </div>
      )}
    </div>
  );
}
