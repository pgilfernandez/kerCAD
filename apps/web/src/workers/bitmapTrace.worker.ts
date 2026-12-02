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
    const [threshold, invert, size, details] = data.options;
    let result = traceBitmap(pixels, threshold, invert, size, details);
    let valid = result.status !== "ready" || validateDrawnSketchProfile(result.profile).valid;
    if (!valid && details.smooth) {
      result = traceBitmap(pixels, threshold, invert, size, { ...details, smooth: 0 });
      valid = result.status !== "ready" || validateDrawnSketchProfile(result.profile).valid;
    }
    if (!valid && details.optimize) {
      result = traceBitmap(pixels, threshold, invert, size, { ...details, smooth: 0, optimize: 0 });
      valid = result.status !== "ready" || validateDrawnSketchProfile(result.profile).valid;
    }
    self.postMessage({
      id: data.id,
      outline: valid ? result : { status: "invalid" },
    });
  } catch {
    self.postMessage({ id: data.id, outline: { status: "invalid" } });
  }
};
