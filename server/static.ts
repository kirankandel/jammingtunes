import { resolve, sep } from "node:path";

const PUBLIC_ROOT = resolve(import.meta.dir, "../public");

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

export async function serveStatic(pathname: string): Promise<Response | null> {
  const relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");

  // An exact lookup: only files the build listed exist, so there is no path to traverse.
  if (embeddedAssets) {
    const embeddedPath = embeddedAssets.get(relativePath);
    return embeddedPath ? new Response(Bun.file(embeddedPath), { headers: SECURITY_HEADERS }) : null;
  }

  const absolutePath = resolve(PUBLIC_ROOT, relativePath);

  if (!absolutePath.startsWith(PUBLIC_ROOT + sep)) return null;

  const file = Bun.file(absolutePath);
  if (!(await file.exists())) return null;

  return new Response(file, { headers: SECURITY_HEADERS });
}
