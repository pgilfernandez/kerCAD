"use client";

import { useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { useAccessibleDialog } from "@/components/useAccessibleDialog";
import { traceBitmap } from "@/lib/bitmapTrace";
import { uiText, type KercadLocale } from "@/lib/kercadI18n";
import { validateDrawnSketchProfile } from "@/lib/sketchProfileValidation";
import type { SketchProfile } from "@/types/workplane";

const imageTypes = "image/png,image/jpeg,image/webp,image/bmp,image/gif";

async function sampleImage(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

export function BitmapTraceDialog({ locale, onClose, onAccept }: {
  locale: KercadLocale;
  onClose: () => void;
  onAccept: (profile: SketchProfile) => boolean;
}) {
  const t = (key: string) => uiText(key, {}, locale);
  const dialog = useAccessibleDialog<HTMLFormElement>(true, onClose);
  const request = useRef(0);
  const [image, setImage] = useState<ImageData | null>(null);
  const [threshold, setThreshold] = useState("128");
  const [invert, setInvert] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const value = Number(threshold);
  const validThreshold = threshold !== "" && Number.isInteger(value) && value >= 0 && value <= 255;
  const result = useMemo(() => image && validThreshold ? traceBitmap(image, value, invert) : null, [image, validThreshold, value, invert]);

  const load = async (file: File) => {
    const id = ++request.current;
    setImage(null);
    setError(null);
    setLoading(true);
    try {
      if (file.size > 20 * 1024 * 1024 || (file.type && !imageTypes.split(",").includes(file.type))) throw new Error();
      const data = await sampleImage(file);
      if (id === request.current) setImage(data);
    } catch {
      if (id === request.current) setError("bitmapTrace.invalidImage");
    } finally {
      if (id === request.current) setLoading(false);
    }
  };

  const status = error ?? (loading ? "bitmapTrace.loading" : result?.status === "empty" ? "bitmapTrace.empty" : result?.status === "complex" ? "bitmapTrace.complex" : null);
  return <div className="kercad-dialog-backdrop" onPointerDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <form ref={dialog} className="kercad-new-document-dialog kercad-bitmap-trace" role="dialog" aria-modal="true" aria-labelledby="bitmap-trace-title"
      onSubmit={(event) => {
        event.preventDefault();
        if (!image || result?.status !== "ready") return;
        if (!validateDrawnSketchProfile(result.profile).valid) {
          setError("bitmapTrace.invalidProfile");
          return;
        }
        if (onAccept(result.profile)) onClose();
        else setError("bitmapTrace.invalidProfile");
      }}>
      <header><strong id="bitmap-trace-title">{t("bitmapTrace.title")}</strong><button type="button" aria-label={t("common.close")} onClick={onClose}><X size={18} /></button></header>
      <p>{t("bitmapTrace.hint")}</p>
      <label>{t("bitmapTrace.image")}<input type="file" accept={imageTypes} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        if (file) void load(file);
      }} /></label>
      <div className="kercad-bitmap-trace-options">
        <label>{t("bitmapTrace.threshold")}<input type="number" min={0} max={255} step={1} required value={threshold} onChange={(event) => {
          setThreshold(event.currentTarget.value);
          setError(null);
        }} /></label>
        <label><input type="checkbox" checked={invert} onChange={(event) => {
          setInvert(event.currentTarget.checked);
          setError(null);
        }} />{t("bitmapTrace.invert")}</label>
      </div>
      {image && result?.status === "ready" && <svg className="kercad-bitmap-trace-preview" viewBox={`0 0 ${image.width} ${image.height}`} role="img" aria-label={t("bitmapTrace.preview")}>
        <path d={result.path} fill="currentColor" fillRule="evenodd" />
      </svg>}
      {status && <p role="status">{t(status)}</p>}
      <footer><button type="button" onClick={onClose}>{t("common.cancel")}</button><button type="submit" className="primary" disabled={result?.status !== "ready" || Boolean(error)}>{t("dashboard.ok.9ce3bd")}</button></footer>
    </form>
  </div>;
}
