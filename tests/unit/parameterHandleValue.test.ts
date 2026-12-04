import { describe, expect, it } from "vitest";
import { parseParameterHandleValue } from "@/lib/parameterHandleValue";

describe("inline parameter handle calculator", () => {
  it("evaluates expressions and percentages", () => {
    expect(parseParameterHandleValue("(20 + 15) * 2", "percent", "mm", 0, 100)).toBe(70);
    expect(parseParameterHandleValue("25% + 15%", "percent", "mm", 0, 100)).toBe(40);
    expect(parseParameterHandleValue("3 / 2", "scalar", "mm")).toBe(1.5);
  });
  it("converts displayed lengths and explicit units back to CAD millimeters", () => {
    expect(parseParameterHandleValue("2 + 3", "length", "cm")).toBe(50);
    expect(parseParameterHandleValue("1inch + 2mm", "length", "mm")).toBeCloseTo(27.4);
    expect(parseParameterHandleValue("pi rad / 2", "angle", "mm")).toBeCloseTo(90);
  });
  it("keeps bounds, integer counts, and invalid-expression protection", () => {
    expect(parseParameterHandleValue("60 * 2", "percent", "mm", 0, 100)).toBe(100);
    expect(parseParameterHandleValue("10 / 3", "count", "mm", 2, 50)).toBe(3);
    expect(parseParameterHandleValue("1 / 0", "length", "mm")).toBeNaN();
    expect(parseParameterHandleValue("2mm + 1deg", "length", "mm")).toBeNaN();
    expect(parseParameterHandleValue("", "length", "mm")).toBeNaN();
  });
});
