import { cp, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function machOArchitectures(header) {
  if (header.length < 8) return [];
  const cpuName = (cpu) => ({ 0x01000007: 'x64', 0x0100000c: 'arm64' })[cpu] ?? `cpu-${cpu}`;
  const magic = header.readUInt32BE(0);
  if (magic === 0xcffaedfe || magic === 0xcefaedfe) return [cpuName(header.readUInt32LE(4))];
  if (magic === 0xfeedfacf || magic === 0xfeedface) return [cpuName(header.readUInt32BE(4))];
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const count = header.readUInt32BE(4);
    const stride = magic === 0xcafebabf ? 32 : 20;
    if (8 + count * stride > header.length) throw new Error('Invalid Mach-O architecture table');
    return Array.from({ length: count }, (_, index) => cpuName(header.readUInt32BE(8 + index * stride)));
  }
  return [];
}

async function* files(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) yield* files(filename);
    else if (entry.isFile()) yield filename;
  }
}

export async function verifyDarwinRuntime(server, arch) {
  let count = 0;
  for await (const filename of files(server)) {
    if (!/\.(node|dylib)$/.test(filename)) continue;
    const handle = await open(filename, 'r');
    const header = Buffer.alloc(4096);
    let bytesRead;
    try { ({ bytesRead } = await handle.read(header, 0, header.length, 0)); }
    finally { await handle.close(); }
    if (!machOArchitectures(header.subarray(0, bytesRead)).includes(arch)) {
      throw new Error(`Native runtime binary does not support ${arch}: ${filename}`);
    }
    count++;
  }
  console.log(`Verified ${count} native macOS runtime binaries for ${arch}.`);
}

async function installPackages(directory, specs, arch) {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('Run desktop packaging through npm so its CLI is available.');
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true }));
  await new Promise((resolve, reject) => {
    // Explicit native package specs otherwise reject the host CPU. Install only
    // locked versions into this temporary directory, with all scripts disabled.
    const child = spawn(process.execPath, [npm, 'install', '--prefix', directory, '--force', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', '--include=optional', '--os=darwin', `--cpu=${arch}`, ...specs], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Target runtime install exited with ${code}`)));
  });
}

// Build Next.js with host-native tools, then replace only staged runtime binaries.
// Never modify the host node_modules: sharp is also needed to generate icons.
export async function retargetDarwinRuntime(server, lock, hostArch, targetArch, install = installPackages) {
  if (!['x64', 'arm64'].includes(targetArch)) throw new Error(`Unsupported macOS target: ${targetArch}`);
  const replacements = [];
  if (hostArch !== targetArch) {
    for await (const filename of files(server)) {
      if (path.basename(filename) !== 'package.json') continue;
      const metadata = JSON.parse(await readFile(filename, 'utf8'));
      if (!metadata.name?.endsWith(`-darwin-${hostArch}`)) continue;
      const name = metadata.name.slice(0, -hostArch.length) + targetArch;
      const pinned = lock.packages[`node_modules/${name}`];
      if (!pinned?.version) throw new Error(`Target dependency is missing from package-lock.json: ${name}`);
      replacements.push({ source: path.dirname(filename), name, version: pinned.version });
    }
    if (replacements.length) {
      const temporary = await mkdtemp(path.join(tmpdir(), 'kercad-target-runtime-'));
      try {
        const specs = [...new Set(replacements.map(({ name, version }) => `${name}@${version}`))];
        await install(temporary, specs, targetArch);
        for (const { source, name } of replacements) {
          const target = path.join(path.dirname(source), path.basename(name));
          const relative = path.relative(path.resolve(server), path.resolve(source));
          if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Native package lies outside the staged server');
          await mkdir(path.dirname(target), { recursive: true });
          await cp(path.join(temporary, 'node_modules', name), target, { recursive: true, dereference: true });
          await rm(source, { recursive: true, force: true });
        }
      } finally {
        if (!path.resolve(temporary).startsWith(path.resolve(tmpdir()) + path.sep + 'kercad-target-runtime-')) throw new Error('Unexpected temporary runtime directory');
        await rm(temporary, { recursive: true, force: true });
      }
    }
  }
  await verifyDarwinRuntime(server, targetArch);
}
