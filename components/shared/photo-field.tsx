"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toProtectedUploadSrc } from "@/lib/storage/condo-upload-path";

interface PhotoFieldProps {
  label?: string;
  currentPhotoUrl?: string | null;
  inputName?: string;
  enableCamera?: boolean;
}

export function PhotoField({
  label = "Foto",
  currentPhotoUrl,
  inputName = "photo",
  enableCamera = false,
}: PhotoFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewRef.current) {
        URL.revokeObjectURL(previewRef.current);
      }
    };
  }, []);

  function replacePreview(nextUrl: string | null) {
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current);
    }
    previewRef.current = nextUrl;
    setPreviewUrl(nextUrl);
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    replacePreview(file ? URL.createObjectURL(file) : null);
  }

  function clearSelectedPhoto() {
    if (inputRef.current) {
      inputRef.current.value = "";
    }
    replacePreview(null);
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={inputName}>{label}</Label>

      {previewUrl ? (
        <div className="flex items-center gap-4 rounded-lg border bg-muted/30 p-3">
          {/* Blob de prévia local: next/image não aceita object URL. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewUrl}
            alt="Prévia da foto que será enviada"
            className="h-24 w-24 rounded-lg border object-cover"
          />
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Esta é a foto que será enviada.</p>
            <Button type="button" variant="outline" size="sm" onClick={clearSelectedPhoto}>
              Remover foto
            </Button>
          </div>
        </div>
      ) : currentPhotoUrl ? (
        <div className="flex items-start gap-4">
          <div className="relative h-24 w-24 overflow-hidden rounded-lg border bg-muted">
            <Image
              src={toProtectedUploadSrc(currentPhotoUrl)}
              alt={label}
              fill
              className="object-cover"
              unoptimized
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" name="remove_photo" value="1" className="rounded border" />
            Remover foto atual
          </label>
        </div>
      ) : null}

      <input
        ref={inputRef}
        id={inputName}
        name={inputName}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture={enableCamera ? "environment" : undefined}
        onChange={handleFileChange}
        className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm file:font-medium"
      />
      <p className="text-xs text-muted-foreground">
        {enableCamera
          ? "Use a câmera ou escolha um arquivo · JPG, PNG ou WebP · até 5 MB"
          : "JPG, PNG ou WebP · até 5 MB"}
      </p>
    </div>
  );
}
