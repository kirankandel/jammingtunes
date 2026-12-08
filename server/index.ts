import { App } from "./app";
import { openInBrowser } from "./browser";
import { parseCli } from "./cli";
import { findLanAddresses } from "./network";
import { serveOn } from "./server";
import { renderTerminalQr } from "./terminal-qr";

const cli = parseCli(process.argv.slice(2), process.env);
if (!cli.ok) {
  (cli.exitCode === 0 ? console.log : console.error)(cli.message);
  process.exit(cli.exitCode);
}
const options = cli.options;
// How many ports after the default to try when it's busy (only when no port was chosen).
const PORT_ATTEMPTS = 10;

const app = new App({
  youtubeApiKey: process.env.JT_YOUTUBE_API_KEY?.trim() || null,
  onNewSession: (accessCode) => printBanner(app.port, accessCode, false),
  onNetworkChange: (urls) =>
    console.log(urls.length ? `\n  Network changed. Guests now join at ${urls.join(", ")}\n` : "\n  Network lost: guests can't reach this machine until it reconnects.\n"),
});

const server = listen();
app.port = server.port ?? options.port;
if (app.port !== options.port) console.log(`\n  Port ${options.port} was busy, so JammingTunes is using ${app.port}.`);
app.startExpiryCheck();
app.watchNetwork();

printBanner(app.port, app.sessions.accessCode, app.resumed);
console.log(`  Session saved to ${app.snapshots.path}\n`);
if (options.openBrowser) openInBrowser(`http://localhost:${app.port}/player.html`);

// Save whatever is pending before exiting, so Ctrl+C never loses the last change.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.shutdown();
    process.exit(0);
  });
}

function isAddressInUse(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "EADDRINUSE";
}

function listen(): ReturnType<typeof serveOn> {
  const attempts = options.portIsExplicit ? 1 : PORT_ATTEMPTS;
  for (let offset = 0; offset < attempts; offset++) {
    try {
      return serveOn(app, options.port + offset);
    } catch (error) {
      if (!isAddressInUse(error)) throw error;
    }
  }
  const tried = attempts === 1 ? `Port ${options.port} is` : `Ports ${options.port}–${options.port + attempts - 1} are`;
  console.error(`\n  ${tried} already in use. Is JammingTunes already running? Choose another with --port.\n`);
  process.exit(1);
}

function printBanner(activePort: number, accessCode: string, resumedSession: boolean): void {
  const addresses = findLanAddresses();
  console.log(resumedSession ? "\n  JammingTunes is live (resumed the saved session)\n" : "\n  JammingTunes is live (new session)\n");
  console.log(`  Session code   ${accessCode.slice(0, 3)} ${accessCode.slice(3)}`);
  console.log(`  Player         http://localhost:${activePort}/player.html   (open on this machine)\n`);
  for (const { interfaceName, address } of addresses) {
    console.log(`  Guests join at http://${address}:${activePort}   (${interfaceName})`);
  }
  if (addresses.length === 0) {
    console.log("  No network connection found — only this machine can join.");
  }
  const first = addresses[0];
  if (first) {
    console.log("\n  Scan to join:\n");
    console.log(renderTerminalQr(`http://${first.address}:${activePort}`));
  }
  console.log("");
}
