// A throwaway JammingTunes for the smoke and end-to-end checks: its own port and data folder,
// with the session code and LAN address read from the startup banner.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface TestServer {
  code: string;
  lanIp: string;
  stop: () => Promise<void>;
}

export async function startTestServer(port: number, label: string): Promise<TestServer> {
  const dataDir = mkdtempSync(join(tmpdir(), `jt-${label}-`));
  const server = Bun.spawn(["bun", "server/index.ts", "--port", String(port), "--no-open"], {
    // The checks play the guests from this same computer.
    env: { ...process.env, JT_DATA_DIR: dataDir, JT_ALLOW_HOST_AS_GUEST: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  const stop = async () => {
    server.kill();
    await server.exited;
    rmSync(dataDir, { recursive: true, force: true });
  };

  try {
    const banner = await readBanner(server.stdout);
    const code = banner.match(/Session code\s+(\d{3}) (\d{3})/)?.slice(1).join("");
    const lanIp = banner.match(/Guests join at http:\/\/([\d.]+):/)?.[1];
    if (!code || !lanIp) throw new Error("These checks need a network connection: no LAN address in the banner.");
    return { code, lanIp, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function readBanner(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + 10_000;
  for await (const chunk of stream) {
    text += decoder.decode(chunk);
    if (/Guests join at|No network connection/.test(text)) return text;
    if (Date.now() > deadline) break;
  }
  throw new Error(`Server didn't start:\n${text}`);
}
