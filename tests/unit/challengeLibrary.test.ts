import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { challengeTutorialOnly, createEmptyChallenge, duplicateChallenge, exportChallengePackage, importChallengePackage } from "@/lib/challengeLibrary";
import { createStarterDocument } from "@/lib/parametricDocument";

const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

describe("tutorial-only challenge persistence", () => {
  it("creates challenges without a CAD workspace", () => {
    expect(createEmptyChallenge()).not.toHaveProperty("workspaceDocument");
  });

  it("removes legacy geometry without modifying tutorial content or the source", () => {
    const source = Object.assign(createEmptyChallenge(), { workspaceDocument: createStarterDocument(), document: createStarterDocument() });
    source.cover = image;
    source.steps[0].image = image;
    source.steps[0].values = [{ label: "Width", value: "20 mm" }];
    const clean = challengeTutorialOnly(source);
    expect(clean).not.toHaveProperty("workspaceDocument");
    expect(clean).not.toHaveProperty("document");
    expect(clean.steps).toEqual(source.steps);
    expect(clean.cover).toBe(image);
    expect(source.workspaceDocument.objects).toHaveLength(1);
    expect(duplicateChallenge(source, [source])).not.toHaveProperty("workspaceDocument");
  });

  it("exports only tutorial metadata, parameters and images, even from a legacy record", async () => {
    const workspaceDocument = createStarterDocument();
    workspaceDocument.name = "HIDDEN_SOLUTION_GEOMETRY";
    const challenge = Object.assign(createEmptyChallenge(), { workspaceDocument });
    challenge.cover = image;
    challenge.steps[0].image = image;
    challenge.steps[0].values = [{ label: "Radius", value: "5 mm" }];
    const bytes = await exportChallengePackage(challenge).arrayBuffer();
    const files = unzipSync(new Uint8Array(bytes));
    expect(Object.keys(files).sort()).toEqual(["challenge.json", "images/cover.png", "images/step-1.png"]);
    const manifest = JSON.parse(strFromU8(files["challenge.json"]));
    expect(manifest).not.toHaveProperty("workspace");
    expect(strFromU8(files["challenge.json"])).not.toContain("HIDDEN_SOLUTION_GEOMETRY");
    const restored = await importChallengePackage(new File([bytes], "tutorial.zip"));
    expect(restored).not.toHaveProperty("workspaceDocument");
    expect(restored.cover).toBe(image);
    expect(restored.steps).toEqual(challenge.steps);
  });

  it("ignores embedded authoring documents in old ZIP packages", async () => {
    const files = {
      "challenge.json": strToU8(JSON.stringify({ format: "kercad-challenge", version: 1, title: "Legacy tutorial", workspace: "workspace.json", steps: [{ title: "First", body: "Build a box" }] })),
      "workspace.json": strToU8(JSON.stringify(createStarterDocument())),
    };
    const archive = zipSync(files);
    const challenge = await importChallengePackage(new File([archive as Uint8Array<ArrayBuffer>], "legacy.zip"));
    expect(challenge.title).toBe("Legacy tutorial");
    expect(challenge).not.toHaveProperty("workspaceDocument");
    const exported = unzipSync(new Uint8Array(await exportChallengePackage(challenge).arrayBuffer()));
    expect(Object.keys(exported)).toEqual(["challenge.json"]);
  });
});
