// Minimal DNS wire-format helpers for the mDNS device-name lookups: PTR queries and answers.

export const MDNS_PORT = 5353;
export const DNS_TYPE_PTR = 12;
export const DNS_CLASS_IN = 1;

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

export function readName(view: Buffer, start: number): { name: string; next: number } {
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


