import { resolve, sep } from "node:path";

const PUBLIC_ROOT = resolve(import.meta.dir, "../public");

// Browser files that come from npm packages: served path → package. The build embeds them too.
const PACKAGE_FILES: ReadonlyMap<string, string> = new Map([["vendor/manhole-toggle.js", "manhole-toggle"]]);

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
} as const;

// In the single executable the pages are packed inside the binary: the build registers them
// here (served path → embedded file path). During development this stays empty and files are
// read from public/ on disk, so edits show up without rebuilding.
let embeddedAssets: ReadonlyMap<string, string> | null = null;

export function useEmbeddedAssets(assets: Record<string, string>): void {
  embeddedAssets = new Map(Object.entries(assets));
}

/** Served path and file on disk of every browser file that comes from a package. */
export function packageFiles(): { served: string; file: string }[] {
  return [...PACKAGE_FILES].map(([served, name]) => ({ served, file: Bun.resolveSync(name, import.meta.dir) }));
}

export async function serveStatic(pathname: string): Promise<Response | null> {
  const relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");

  // An exact lookup: only files the build listed exist, so there is no path to traverse.
  if (embeddedAssets) {
    const embeddedPath = embeddedAssets.get(relativePath);
    return embeddedPath ? new Response(Bun.file(embeddedPath), { headers: SECURITY_HEADERS }) : null;
  }

  const fromPackage = PACKAGE_FILES.get(relativePath);
  if (fromPackage) return new Response(Bun.file(Bun.resolveSync(fromPackage, import.meta.dir)), { headers: SECURITY_HEADERS });

  const absolutePath = resolve(PUBLIC_ROOT, relativePath);

  if (!absolutePath.startsWith(PUBLIC_ROOT + sep)) return null;

  const file = Bun.file(absolutePath);
  if (!(await file.exists())) return null;

  return new Response(file, { headers: SECURITY_HEADERS });
}
