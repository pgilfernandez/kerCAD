import { describe, expect, it } from "vitest";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { machOArchitectures, retargetDarwinRuntime, verifyDarwinRuntime } from "../../apps/desktop/target-runtime.mjs";

function binary(arch: "x64" | "arm64") {
  const buffer = Buffer.alloc(32);
  buffer.writeUInt32LE(0xfeedfacf, 0);
  buffer.writeUInt32LE(arch === "arm64" ? 0x0100000c : 0x01000007, 4);
  return buffer;
}

async function nativePackage(root: string, name: string, arch: "x64" | "arm64", extension = "node") {
  const directory = path.join(root, "node_modules", name);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "package.json"), JSON.stringify({ name, version: "1.0.0" }));
  await writeFile(path.join(directory, `native.${extension}`), binary(arch));
}

async function cleanup(server: string) {
  if (!path.resolve(server).startsWith(path.join(path.resolve(tmpdir()), "kercad-desktop-test-"))) throw new Error("Unexpected test directory");
  await rm(server, { recursive: true, force: true });
}

describe("desktop target runtime", () => {
  it("recognizes thin and universal macOS binaries", () => {
    expect(machOArchitectures(binary("arm64"))).toEqual(["arm64"]);
    expect(machOArchitectures(binary("x64"))).toEqual(["x64"]);
    const fat = Buffer.alloc(48);
    fat.writeUInt32BE(0xcafebabe, 0); fat.writeUInt32BE(2, 4);
    fat.writeUInt32BE(0x01000007, 8); fat.writeUInt32BE(0x0100000c, 28);
    expect(machOArchitectures(fat)).toEqual(["x64", "arm64"]);
    expect(() => machOArchitectures(fat.subarray(0, 12))).toThrow("Invalid Mach-O");
  });

  it("replaces staged Intel packages with pinned ARM64 packages, including shared libraries", async () => {
    const server = await mkdtemp(path.join(tmpdir(), "kercad-desktop-test-"));
    try {
      await nativePackage(server, "@img/sharp-darwin-x64", "x64");
      await nativePackage(server, "@img/sharp-libvips-darwin-x64", "x64", "dylib");
      const specs: string[] = [];
      await retargetDarwinRuntime(server, { packages: {
        "node_modules/@img/sharp-darwin-arm64": { version: "0.35.5" },
        "node_modules/@img/sharp-libvips-darwin-arm64": { version: "1.3.4" },
      } }, "x64", "arm64", async (temporary: string, packages: string[], arch: string) => {
        expect(arch).toBe("arm64"); specs.push(...packages);
        await nativePackage(temporary, "@img/sharp-darwin-arm64", "arm64");
        await nativePackage(temporary, "@img/sharp-libvips-darwin-arm64", "arm64", "dylib");
      });
      expect(specs.sort()).toEqual(["@img/sharp-darwin-arm64@0.35.5", "@img/sharp-libvips-darwin-arm64@1.3.4"]);
      await expect(access(path.join(server, "node_modules/@img/sharp-darwin-x64"))).rejects.toThrow();
      const installed = await readFile(path.join(server, "node_modules/@img/sharp-darwin-arm64/native.node"));
      expect(machOArchitectures(installed)).toEqual(["arm64"]);
      await verifyDarwinRuntime(server, "arm64");
    } finally { await cleanup(server); }
  });

  it("refuses an unpinned replacement or an incompatible binary left in the server", async () => {
    const server = await mkdtemp(path.join(tmpdir(), "kercad-desktop-test-"));
    try {
      await nativePackage(server, "@img/sharp-darwin-x64", "x64");
      await expect(retargetDarwinRuntime(server, { packages: {} }, "x64", "arm64")).rejects.toThrow("missing from package-lock.json");
      await expect(verifyDarwinRuntime(server, "arm64")).rejects.toThrow("does not support arm64");
      await verifyDarwinRuntime(server, "x64");
    } finally { await cleanup(server); }
  });
});
