import { readdir } from "node:fs/promises";
import path from "node:path";
import IndexContent from "./IndexContent";

export default async function IndexPage() {
  const relativeDirectory = "assets/kercad/index/hero";
  let entries;
  try {
    entries = await readdir(path.join(process.cwd(), "public", relativeDirectory), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    entries = await readdir(path.join(process.cwd(), "apps/web/public", relativeDirectory), { withFileTypes: true });
  }
  const heroImages = entries
    .filter((entry) => entry.isFile() && /\.(png|jpe?g|webp|avif|gif|svg)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((name) => "/"+relativeDirectory+"/"+encodeURIComponent(name));
  return <IndexContent heroImages={heroImages} />;
}
