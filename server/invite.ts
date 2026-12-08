import qrcode from "qrcode-generator";
import { hostnameOf, isLoopbackHostname } from "./network";

export interface Invite {
  link: string;
  accessCode: string;
  qrSvg: string;
  // Set for personal invites. Only used to greet the person; the server takes the name from the code.
  name: string | null;
}

// Quiet zone of 4 modules is what the QR spec requires for reliable scanning.
const QUIET_ZONE = 4;

// The code rides in the fragment (#), which browsers never send to the server,
// so it stays out of logs and proxies while the join page can still read it.
export function buildInviteLink(baseUrl: string, accessCode: string, name: string | null = null): string {
  const fragment = name ? `code=${accessCode}&name=${encodeURIComponent(name)}` : `code=${accessCode}`;
  return `${baseUrl.replace(/\/+$/, "")}/#${fragment}`;
}

export function buildInvite(baseUrl: string, accessCode: string, name: string | null = null): Invite {
  const link = buildInviteLink(baseUrl, accessCode, name);
  return { link, accessCode, qrSvg: renderQrSvg(link), name };
}

// "M" error correction survives a scratched phone screen or a TV's glare without making
// the code so dense that it's hard to scan from across a room.
export function renderQrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();

  const modules = qr.getModuleCount();
  const size = modules + QUIET_ZONE * 2;
  let path = "";
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (qr.isDark(row, col)) path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
    }
  }

  // Colours are fixed (not theme variables): scanners need dark-on-light even in dark mode.
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code to join">` +
    `<rect width="${size}" height="${size}" fill="#f3eee4"/>` +
    `<path d="${path}" fill="#1b1a17"/>` +
    `</svg>`
  );
}

// Guests already reached us at some address, which is the one that works for their friends too.
// The host deck is opened at localhost, which is useless to a phone, so it falls back to the LAN.
export function inviteBaseUrl(requestHost: string | null, lanUrls: string[], port: number): string {
  const hostname = requestHost ? hostnameOf(requestHost) : null;
  // .local names don't resolve on every phone (some Android), so shared links use the LAN IP.
  if (hostname && !isLoopbackHostname(hostname) && !hostname.endsWith(".local")) return `http://${requestHost}`;
  return lanUrls[0] ?? `http://localhost:${port}`;
}
