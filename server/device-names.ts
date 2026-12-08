import { createSocket } from "node:dgram";
import { reverse } from "node:dns/promises";
import { isIPv4 } from "node:net";

// Best-effort device names for the host's People panel, e.g. "Kirans MacBook Pro".
// Two sources, raced: the router's reverse DNS (works on many home routers) and a direct mDNS
// query to the device (Apple devices and Linux with Avahi answer). Phones often answer neither
// or with a random name, so this is a hint for the host, never an identity.

const LOOKUP_TIMEOUT_MS = 1500;
const CACHE_TTL_MS = 10 * 60_000;
const MDNS_PORT = 5353;
const DNS_TYPE_PTR = 12;
const DNS_CLASS_IN = 1;

export function reverseLookupName(ip: string): string | null {
  if (!isIPv4(ip)) return null;
  return `${ip.split(".").reverse().join(".")}.in-addr.arpa`;
}

export function buildPtrQuery(name: string, id: number): Uint8Array {
  const labels = name.split(".").filter(Boolean);
  const nameBytes = labels.reduce((total, label) => total + 1 + Buffer.byteLength(label), 1);
  const packet = Buffer.alloc(12 + nameBytes + 4);
  packet.writeUInt16BE(id, 0);
  packet.writeUInt16BE(1, 4); // one question
  let offset = 12;
  for (const label of labels) {
    const length = Buffer.byteLength(label);
    packet.writeUInt8(length, offset);
    packet.write(label, offset + 1);
    offset += 1 + length;
  }
  packet.writeUInt8(0, offset);
  packet.writeUInt16BE(DNS_TYPE_PTR, offset + 1);
  packet.writeUInt16BE(DNS_CLASS_IN, offset + 3);
  return packet;
}

// Reads the first PTR answer. Names may use DNS compression (pointers back into the packet);
// pointer chains are bounded so a malicious answer can't loop us forever.
export function parsePtrAnswer(packet: Uint8Array): string | null {
  const view = Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength);
  if (view.length < 12) return null;
  const questions = view.readUInt16BE(4);
  const answers = view.readUInt16BE(6);
  try {
    let offset = 12;
    for (let i = 0; i < questions; i++) offset = readName(view, offset).next + 4;
    for (let i = 0; i < answers; i++) {
      const { next } = readName(view, offset);
      const type = view.readUInt16BE(next);
      const dataLength = view.readUInt16BE(next + 8);
      const dataStart = next + 10;
      if (type === DNS_TYPE_PTR) return readName(view, dataStart).name;
      offset = dataStart + dataLength;
    }
  } catch {
    return null;
  }
  return null;
}

function readName(view: Buffer, start: number): { name: string; next: number } {
  const labels: string[] = [];
  let offset = start;
  let next = -1;
  for (let jumps = 0; jumps < 32; jumps++) {
    const length = view.readUInt8(offset);
    if (length === 0) {
      return { name: labels.join("."), next: next === -1 ? offset + 1 : next };
    }
    if ((length & 0xc0) === 0xc0) {
      if (next === -1) next = offset + 2;
      offset = view.readUInt16BE(offset) & 0x3fff;
      continue;
    }
    labels.push(view.toString("utf8", offset + 1, offset + 1 + length));
    offset += 1 + length;
  }
  throw new Error("DNS name has too many compression jumps");
}

// "Kirans-MacBook-Pro.local." → "Kirans MacBook Pro". Names that carry no meaning for a person
// (bare IPs, router-generated "dhcp-12", random Android ids) are dropped or generalised.
export function prettifyHostname(raw: string | null): string | null {
  if (!raw) return null;
  const label = raw.replace(/\.$/, "").split(".")[0] ?? "";
  if (!label || /^[\d-]+$/.test(label) || /^(dhcp|host|ip|client)[-_]?\d/i.test(label)) return null;
  if (/^android[-_][0-9a-f]{6,}$/i.test(label)) return "Android device";
  return label.replace(/[-_]+/g, " ").trim().slice(0, 40) || null;
}

async function lookupReverseDns(ip: string): Promise<string | null> {
  const names = await reverse(ip);
  return prettifyHostname(names[0] ?? null);
}

// A one-shot unicast query straight to the device's mDNS port. Sent from an ephemeral port,
// responders reply to us directly (RFC 6762 §6.7), so no multicast membership is needed.
function lookupMdns(ip: string): Promise<string | null> {
  const name = reverseLookupName(ip);
  if (!name) return Promise.resolve(null);

  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    const id = Math.floor(Math.random() * 0xffff);
    // Most devices never answer, so the socket needs its own deadline or it would stay open forever.
    let done = false;
    const finish = (result: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      try {
        socket.close();
      } catch (error) {
        console.warn("Could not close the mDNS lookup socket:", error);
      }
      resolve(result);
    };
    const deadline = setTimeout(() => finish(null), LOOKUP_TIMEOUT_MS);
    socket.on("error", () => finish(null));
    socket.on("message", (message, remote) => {
      if (remote.address !== ip) return;
      finish(prettifyHostname(parsePtrAnswer(message)));
    });
    socket.send(buildPtrQuery(name, id), MDNS_PORT, ip, (error) => {
      if (error) finish(null);
    });
  });
}

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([promise.catch(() => fallback), Bun.sleep(LOOKUP_TIMEOUT_MS).then(() => fallback)]);
}

// The first source to produce a usable name wins; neither ever delays a join.
export async function resolveDeviceName(ip: string): Promise<string | null> {
  const lookups = [withTimeout(lookupReverseDns(ip), null), withTimeout(lookupMdns(ip), null)];
  return new Promise((resolve) => {
    let pending = lookups.length;
    for (const lookup of lookups) {
      lookup.then((name) => {
        pending -= 1;
        if (name) resolve(name);
        else if (pending === 0) resolve(null);
      });
    }
  });
}

// Caches names per IP and resolves in the background; `onResolved` lets the deck refresh once
// a name arrives. Lookups for loopback and non-IPv4 addresses are skipped.
export class DeviceNames {
  readonly #cache = new Map<string, { name: string | null; at: number }>();
  readonly #pending = new Set<string>();
  readonly #onResolved: () => void;
  readonly #resolve: (ip: string) => Promise<string | null>;

  constructor(onResolved: () => void, resolve: (ip: string) => Promise<string | null> = resolveDeviceName) {
    this.#onResolved = onResolved;
    this.#resolve = resolve;
  }

  get(ip: string): string | null {
    if (ip === "127.0.0.1" || ip === "::1") return "This computer";
    const cached = this.#cache.get(ip);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.name;
    this.#lookUp(ip);
    return cached?.name ?? null;
  }

  #lookUp(ip: string): void {
    if (this.#pending.has(ip) || !isIPv4(ip)) return;
    this.#pending.add(ip);
    this.#resolve(ip)
      .catch(() => null)
      .then((name) => {
        this.#pending.delete(ip);
        const changed = this.#cache.get(ip)?.name !== name;
        this.#cache.set(ip, { name, at: Date.now() });
        if (changed) this.#onResolved();
      });
  }
}
