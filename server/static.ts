import { resolve, sep } from "node:path";

const PUBLIC_ROOT = resolve(import.meta.dir, "../public");

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
} as const;

export async function serveStatic(pathname: string): Promise<Response | null> {
  const relativePath = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const absolutePath = resolve(PUBLIC_ROOT, relativePath);

  if (!absolutePath.startsWith(PUBLIC_ROOT + sep)) return null;

  const file = Bun.file(absolutePath);
  if (!(await file.exists())) return null;

  return new Response(file, { headers: SECURITY_HEADERS });
}
