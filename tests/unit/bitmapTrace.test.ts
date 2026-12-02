import { describe, expect, it } from "vitest";
import { traceBitmap } from "@/lib/bitmapTrace";
import { validateDrawnSketchProfile } from "@/lib/sketchProfileValidation";

function bitmap(rows: string[]) {
  const data = new Uint8ClampedArray(rows.flatMap((row) => [...row].flatMap((pixel) => {
    const level = pixel === "#" ? 0 : 255;
    return [level, level, level, pixel === " " ? 0 : 255];
  })));
  return { data, width: rows[0].length, height: rows.length, colorSpace: "srgb" } as const;
}

describe("bitmap tracing", () => {
  it("preserves holes and keeps diagonally touching pixels separate", () => {
    for (const image of [bitmap(["###", "#.#", "###"]), bitmap(["#.", ".#"])]) {
      const traced = traceBitmap(image, 128, false);
      expect(traced.status).toBe("ready");
      if (traced.status !== "ready") throw new Error("Missing bitmap outlines");
      expect(validateDrawnSketchProfile(traced.profile)).toMatchObject({ valid: true, closedContourCount: 2 });
    }
  });

  it("inverts the threshold without filling transparent pixels", () => {
    const image = bitmap([" # "]);
    expect(traceBitmap(image, 128, false).status).toBe("ready");
    expect(traceBitmap(image, 128, true).status).toBe("empty");
    expect(traceBitmap(bitmap([" #. "]), 128, true).status).toBe("ready");
  });
});
