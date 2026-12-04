import { parseNumericExpression } from "@/lib/numericExpression";
import { displayLengthToMillimeters, type ParametricDisplayUnit } from "@/lib/parametricUnits";

export type ParameterHandleUnit = "length" | "angle" | "count" | "scalar" | "pixels" | "percent";

export function parseParameterHandleValue(expression: string, unit: ParameterHandleUnit, displayUnit: ParametricDisplayUnit, min = -Infinity, max = Infinity) {
  const expressionUnit = unit === "length" ? displayUnit : unit === "angle" ? "deg" : unit === "pixels" ? "px" : unit === "percent" ? "%" : "";
  const parsed = parseNumericExpression(expression, expressionUnit);
  if (!Number.isFinite(parsed)) return NaN;
  const internal = unit === "length" ? displayLengthToMillimeters(parsed, displayUnit) : unit === "count" ? Math.round(parsed) : parsed;
  return Math.max(min, Math.min(max, internal));
}
