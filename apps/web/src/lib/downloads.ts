export const DOWNLOAD_VERSION = "1.0.0";
export const DOWNLOAD_RELEASE_URL = `https://github.com/pgilfernandez/kerCAD/releases/tag/v${DOWNLOAD_VERSION}`;

export const downloadGroups = [
  { id: "windows", icon: "windows", targets: [{ id: "x64", file: "windows-x64" }] },
  { id: "macos", icon: "apple", targets: [{ id: "arm64", file: "macOS-arm64" }, { id: "x64", file: "macOS-x64" }] },
  { id: "linux", icon: "tux", targets: [{ id: "x64", file: "linux-x64" }, { id: "arm64", file: "linux-arm64" }] },
  { id: "docker", icon: null, targets: [{ id: "x64", file: "docker-amd64" }, { id: "arm64", file: "docker-arm64" }] },
] as const;

export function releaseDownloadUrl(file: string) {
  return `https://github.com/pgilfernandez/kerCAD/releases/download/v${DOWNLOAD_VERSION}/kerCAD_${file}_v${DOWNLOAD_VERSION}.zip`;
}
