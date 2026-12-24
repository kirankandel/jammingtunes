// Builds JammingTunes into single executables in dist/.
//   bun run build        → this machine only
//   bun run build:all    → macOS (arm64, x64), Windows x64, Linux (x64, arm64)
import { mkdir, readdir, rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { packageFiles } from "../server/static";

const ROOT = resolve(import.meta.dir, "..");
const PUBLIC_DIR = join(ROOT, "public");
const DIST_DIR = join(ROOT, "dist");
const STAGING_DIR = join(DIST_DIR, ".build");

const ALL_TARGETS = [
  { target: "bun-darwin-arm64", file: "jammingtunes-macos-arm64" },
  { target: "bun-darwin-x64", file: "jammingtunes-macos-x64" },
  { target: "bun-windows-x64", file: "jammingtunes-windows-x64.exe" },
  { target: "bun-linux-x64", file: "jammingtunes-linux-x64" },
  { target: "bun-linux-arm64", file: "jammingtunes-linux-arm64" },
] as const;

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
}

// The entry imports every public file, and those from packages, with `type: "file"`, which packs it into the binary, then
// registers them before the server module runs (imports evaluate in order).
async function writeEntry(): Promise<string> {
  const fromPublic = (await listFiles(PUBLIC_DIR)).map((file) => ({ served: relative(PUBLIC_DIR, file).split(sep).join("/"), file }));
  const files = [...fromPublic, ...packageFiles()];
  const imports = files.map(({ file }, index) => `import asset${index} from ${JSON.stringify(file)} with { type: "file" };`);
  const entries = files.map(({ served }, index) => `  ${JSON.stringify(served)}: asset${index},`);

  await mkdir(STAGING_DIR, { recursive: true });
  await Bun.write(
    join(STAGING_DIR, "assets.ts"),
    [
      `import { useEmbeddedAssets } from ${JSON.stringify(join(ROOT, "server/static.ts"))};`,
      ...imports,
      "useEmbeddedAssets({",
      ...entries,
      "});",
      "",
    ].join("\n"),
  );
  const entry = join(STAGING_DIR, "entry.ts");
  await Bun.write(entry, `import "./assets.ts";\nimport ${JSON.stringify(join(ROOT, "server/index.ts"))};\n`);
  console.log(`Embedding ${files.length} files for the pages`);
  return entry;
}

function currentTarget() {
  const os = { darwin: "darwin", win32: "windows", linux: "linux" }[process.platform as string];
  const match = ALL_TARGETS.find((t) => t.target === `bun-${os}-${process.arch}`);
  if (!match) throw new Error(`No build target for ${process.platform}-${process.arch}`);
  return match;
}

async function compile(entry: string, target: (typeof ALL_TARGETS)[number]): Promise<void> {
  const outfile = join(DIST_DIR, target.file);
  const build = Bun.spawnSync(
    ["bun", "build", entry, "--compile", "--minify", `--target=${target.target}`, `--outfile=${outfile}`],
    { cwd: ROOT, stdout: "inherit", stderr: "inherit" },
  );
  if (build.exitCode !== 0) throw new Error(`Build for ${target.target} failed`);
  const megabytes = (Bun.file(outfile).size / 1024 / 1024).toFixed(0);
  console.log(`  ✓ dist/${target.file} (${megabytes} MB)`);
}

const targets = process.argv.includes("--all") ? ALL_TARGETS : [currentTarget()];
const entry = await writeEntry();
try {
  for (const target of targets) await compile(entry, target);
} finally {
  await rm(STAGING_DIR, { recursive: true, force: true });
}
