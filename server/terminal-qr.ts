import qrcode from "qrcode-generator";

const QUIET_ZONE = 2;

// Draws a QR code with half-block characters, two modules per character row, in explicit
// black on white: scanners need dark-on-light, and terminals may have either background.
export function renderTerminalQr(text: string): string {
  const qr = qrcode(0, "L");
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  const isDark = (row: number, col: number) =>
    row >= 0 && col >= 0 && row < size && col < size && qr.isDark(row, col);

  const lines: string[] = [];
  for (let row = -QUIET_ZONE; row < size + QUIET_ZONE; row += 2) {
    let line = "";
    for (let col = -QUIET_ZONE; col < size + QUIET_ZONE; col++) {
      // "▀" draws the top module in the foreground colour and the bottom one in the background.
      const top = isDark(row, col) ? "30" : "97";
      const bottom = isDark(row + 1, col) ? "40" : "107";
      line += `\x1b[${top};${bottom}m▀`;
    }
    lines.push(`  ${line}\x1b[0m`);
  }
  return lines.join("\n");
}
