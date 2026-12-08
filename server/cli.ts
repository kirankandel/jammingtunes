import { parseArgs } from "node:util";

export const DEFAULT_PORT = 5001;

export interface CliOptions {
  port: number;
  // Set when the user chose the port: then a busy port is an error, not a reason to move.
  portIsExplicit: boolean;
  openBrowser: boolean;
}

export const HELP_TEXT = `JammingTunes: a shared music queue for everyone on your network.

Usage: jammingtunes [options]

Options:
  --port <number>  Port to listen on (default ${DEFAULT_PORT}, or the PORT variable)
  --no-open        Don't open the host deck in the browser on start
  -h, --help       Show this help

The session is saved between runs. Set JT_DATA_DIR to keep it somewhere else.`;

export type CliResult = { ok: true; options: CliOptions } | { ok: false; exitCode: number; message: string };

export function parseCli(argv: string[], env: Record<string, string | undefined>): CliResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        port: { type: "string" },
        "no-open": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      strict: true,
    });
  } catch (error) {
    return { ok: false, exitCode: 2, message: `${(error as Error).message}\n\n${HELP_TEXT}` };
  }
  if (parsed.values.help) return { ok: false, exitCode: 0, message: HELP_TEXT };

  const rawPort = parsed.values.port ?? env.PORT;
  const port = rawPort === undefined ? DEFAULT_PORT : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return { ok: false, exitCode: 2, message: `"${rawPort}" isn't a port number (1–65535).` };
  }
  return { ok: true, options: { port, portIsExplicit: rawPort !== undefined, openBrowser: !parsed.values["no-open"] } };
}
