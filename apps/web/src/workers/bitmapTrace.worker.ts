import { traceBitmap } from "@/lib/bitmapTrace";
import { validateDrawnSketchProfile } from "@/lib/sketchProfileValidation";

type TraceRequest = Parameters<typeof traceBitmap>;
let pixels: ImageData;
self.onmessage = ({ data }: MessageEvent<{ pixels: ImageData } | {
  id: number;
  options: [TraceRequest[1], TraceRequest[2], TraceRequest[3], NonNullable<TraceRequest[4]>];
}>) => {
  if ("pixels" in data) {
    pixels = data.pixels;
    return;
  }
  try {
    const result = traceBitmap(pixels, ...data.options);
    self.postMessage({
      id: data.id,
      outline: result.status === "ready" && !validateDrawnSketchProfile(result.profile).valid ? { status: "invalid" } : result,
    });
  } catch {
    self.postMessage({ id: data.id, outline: { status: "invalid" } });
  }
};
