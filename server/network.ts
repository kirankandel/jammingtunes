import { networkInterfaces } from "node:os";

// Virtual adapters (Docker, VPNs, VMs) produce addresses phones on the Wi-Fi can't reach.
const VIRTUAL_INTERFACE = /^(docker|br-|veth|utun|tun|tap|vbox|vmnet|zt|tailscale|wg|awdl|llw|bridge)/i;

export interface LanAddress {
  interfaceName: string;
  address: string;
}

export function findLanAddresses(): LanAddress[] {
  const result: LanAddress[] = [];
  for (const [interfaceName, entries] of Object.entries(networkInterfaces())) {
    if (!entries || VIRTUAL_INTERFACE.test(interfaceName)) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      result.push({ interfaceName, address: entry.address });
    }
  }
  return result.sort((a, b) => privateRangeRank(a.address) - privateRangeRank(b.address));
}

// Home/office Wi-Fi is almost always 192.168.x or 10.x; prefer those over less common ranges.
function privateRangeRank(address: string): number {
  if (address.startsWith("192.168.")) return 0;
  if (address.startsWith("10.")) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
  return 3;
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopback(ip: string): boolean {
  return ip === "127.0.0.1" || ip === "::1";
}

/**
 * Whether an address is this computer's own, by loopback or over the network. Broader than
 * isHostRequest on purpose: that one grants the host's powers, this only recognises the machine.
 */
export function isThisMachine(ip: string): boolean {
  if (isLoopback(ip)) return true;
  return Object.values(networkInterfaces()).some((entries) => entries?.some((entry) => entry.address === ip));
}

// Splitting on ":" breaks on IPv6 hosts like "[::1]:5001"; URL parsing handles both forms.
export function hostnameOf(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

export function isLoopbackHostname(hostname: string | null): boolean {
  return hostname !== null && LOOPBACK_HOSTNAMES.has(hostname);
}

// The host is whoever runs the server, but the IP alone isn't proof: any website open in the
// host's browser also connects from 127.0.0.1. So the request must also be addressed to
// localhost (defeats DNS rebinding) and, if a page sent it, that page must be ours (defeats CSRF
// and cross-site WebSocket hijacking).
export function isHostRequest(request: Request, ip: string): boolean {
  if (!isLoopback(ip)) return false;
  const host = request.headers.get("host");
  if (!host || !isLoopbackHostname(hostnameOf(host))) return false;
  const origin = request.headers.get("origin");
  return origin === null || origin === `http://${host}`;
}

export function joinUrls(port: number): string[] {
  return findLanAddresses().map(({ address }) => `http://${address}:${port}`);
}
