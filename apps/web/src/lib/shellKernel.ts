import type { Brep } from "@/lib/brepKernel";
import type { ShellCornerType } from "@/types/parametric";
import type { ValidSolid, Face } from "brepjs";
import { shellFromClosedOffset, simplifyShellInput } from "@/lib/shellRecovery";
import { uiText } from "@/lib/kercadI18n";

type OcctKernelOwner = Parameters<Brep["OcctWasmAdapter"]["fromKernel"]>[0];

const SHARP_SHELL_KERNEL = "kercad-shell-sharp";

/** Both adapters share the same shape store; only shell joins differ. */
export function registerShellKernels(brep: Brep, kernel: OcctKernelOwner) {
  brep.registerKernel("occt-wasm", brep.OcctWasmAdapter.fromKernel(kernel));
  const raw = kernel.getRawKernel() as Record<string, unknown>;
  if (typeof raw.shellSharp !== "function" || typeof raw.shellSharpWithHistory !== "function") {
    throw new Error("The Shell kernel is outdated. Reinstall dependencies and run npm run copy:occt.");
  }
  const sharpRaw = new Proxy(raw, {
    get(target, property) {
      const method = property === "shell" ? "shellSharp" : property === "shellWithHistory" ? "shellSharpWithHistory" : property;
      const value = Reflect.get(target, method, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  // Retain the original owner through these closures so its WASM store lives
  // for both adapters. Native history tracking stays enabled in either mode.
  const sharpOwner = { getRawModule: () => kernel.getRawModule(), getRawKernel: () => sharpRaw };
  brep.registerKernel(SHARP_SHELL_KERNEL, brep.OcctWasmAdapter.fromKernel(sharpOwner));
}

export function shellWithCorners(brep: Brep, shape: ValidSolid, faces: Face[], thickness: number, cornerType: ShellCornerType = "rounded") {
  const run = (input: typeof shape, openings: typeof faces) => cornerType === "sharp"
    ? brep.withKernel(SHARP_SHELL_KERNEL, () => brep.shell(input, openings, thickness))
    : brep.shell(input, openings, thickness);
  const originalVolume = brep.measureVolume(shape);
  const valid = (result: ReturnType<Brep["shell"]>) => {
    if (!result.ok || !brep.isValid(result.value) || !originalVolume.ok) return false;
    const volume = brep.measureVolume(result.value);
    return volume.ok && volume.value > 0 && (thickness > 0 ? volume.value < originalVolume.value - 1e-9 : volume.value > originalVolume.value + 1e-9);
  };
  const initial = run(shape, faces);
  if (valid(initial) || !faces.length || !Number.isFinite(thickness) || thickness === 0) return initial;
  try {
    const prepared = simplifyShellInput(brep, shape, faces);
    if (prepared) {
      const retried = run(prepared.shape, prepared.faces);
      if (valid(retried)) return retried;
    }
  } catch {
    // Recovery is optional; retain the direct operation's useful error.
  }
  try {
    const recovered = shellFromClosedOffset(brep, shape, faces, thickness, cornerType === "sharp" ? SHARP_SHELL_KERNEL : undefined);
    if (recovered && valid(recovered)) return recovered;
  } catch {
    // Closed offsets can also be impossible for the requested wall thickness.
  }
  return initial.ok ? brep.err(brep.kernelError("SHELL_FAILED", uiText("rebuild.shellInvalidResult"))) : initial;
}
