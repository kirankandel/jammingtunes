// Minimal DNS wire-format helpers for the mDNS lookups (device names) and the mDNS responder
// (jammingtunes.local). Only what those need: names, PTR queries and answers, A records.

export const MDNS_PORT = 5353;
export const MDNS_GROUP = "224.0.0.251";
export const DNS_TYPE_A = 1;
export const DNS_TYPE_PTR = 12;
export const DNS_TYPE_ANY = 255;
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


export function encodeName(name: string): Buffer {
  const labels = name.split(".").filter(Boolean);
  return Buffer.concat([
    ...labels.map((label) => {
      const bytes = Buffer.from(label);
      if (bytes.length > 63) throw new Error(`DNS label too long: ${label}`);
      return Buffer.concat([Buffer.from([bytes.length]), bytes]);
    }),
    Buffer.from([0]),
  ]);
}

export interface DnsQuestion {
  name: string;
  type: number;
  // mDNS "QU" bit: the asker wants a direct (unicast) reply.
  unicastResponse: boolean;
}

// Questions of a query; responses and malformed packets give an empty list.
export function parseQuestions(packet: Uint8Array): { id: number; questions: DnsQuestion[] } {
  const view = Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength);
  if (view.length < 12 || (view.readUInt16BE(2) & 0x8000) !== 0) return { id: 0, questions: [] };
  const questions: DnsQuestion[] = [];
  try {
    let offset = 12;
    for (let i = 0; i < view.readUInt16BE(4); i++) {
      const { name, next } = readName(view, offset);
      const classField = view.readUInt16BE(next + 2);
      questions.push({ name, type: view.readUInt16BE(next), unicastResponse: (classField & 0x8000) !== 0 });
      offset = next + 4;
    }
  } catch {
    return { id: 0, questions: [] };
  }
  return { id: view.readUInt16BE(0), questions };
}

// An authoritative answer with one A record. `echoQuestion` is for replies to legacy (non-5353)
// askers, which expect their query id and question back like ordinary DNS.
export function buildAResponse(options: { id: number; name: string; address: string; ttlSeconds: number; echoQuestion: boolean }): Buffer {
  const name = encodeName(options.name);
  const header = Buffer.alloc(12);
  header.writeUInt16BE(options.id, 0);
  header.writeUInt16BE(0x8400, 2); // response, authoritative
  header.writeUInt16BE(options.echoQuestion ? 1 : 0, 4);
  header.writeUInt16BE(1, 6);

  const question = Buffer.alloc(4);
  question.writeUInt16BE(DNS_TYPE_A, 0);
  question.writeUInt16BE(DNS_CLASS_IN, 2);

  const record = Buffer.alloc(10);
  record.writeUInt16BE(DNS_TYPE_A, 0);
  record.writeUInt16BE(0x8000 | DNS_CLASS_IN, 2); // cache-flush: we are the only owner of this name
  record.writeUInt32BE(options.ttlSeconds, 4);
  record.writeUInt16BE(4, 8);
  const address = Buffer.from(options.address.split(".").map(Number));

  return Buffer.concat([header, ...(options.echoQuestion ? [name, question] : []), name, record, address]);
}
