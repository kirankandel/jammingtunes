import { describe, expect, test } from "bun:test";
import { buildAResponse, DNS_TYPE_A, encodeName, parseQuestions } from "./dns-packet";
import { pickAddress } from "./mdns-responder";

function query(name: string, type: number, unicast = false): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x1234, 0);
  header.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(type, 0);
  tail.writeUInt16BE(unicast ? 0x8001 : 1, 2);
  return Buffer.concat([header, encodeName(name), tail]);
}

describe("mDNS packets", () => {
  test("reads a query's questions, including the unicast-response bit", () => {
    expect(parseQuestions(query("JammingTunes.local", DNS_TYPE_A, true))).toEqual({
      id: 0x1234,
      questions: [{ name: "JammingTunes.local", type: DNS_TYPE_A, unicastResponse: true }],
    });
  });

  test("ignores responses and garbage", () => {
    const response = query("x.local", DNS_TYPE_A);
    response.writeUInt16BE(0x8400, 2);
    expect(parseQuestions(response).questions).toEqual([]);
    expect(parseQuestions(new Uint8Array([1, 2, 3])).questions).toEqual([]);
    expect(parseQuestions(query("x.local", 1).subarray(0, 15)).questions).toEqual([]);
  });

  test("builds an A answer carrying the address", () => {
    const reply = buildAResponse({ id: 0, name: "jammingtunes.local", address: "192.168.1.20", ttlSeconds: 120, echoQuestion: false });
    expect([...reply.subarray(reply.length - 4)]).toEqual([192, 168, 1, 20]);
    expect(reply.readUInt16BE(6)).toBe(1);
    expect(reply.readUInt16BE(4)).toBe(0);
  });

  test("legacy replies echo the id and question", () => {
    const reply = buildAResponse({ id: 0x1234, name: "jammingtunes.local", address: "10.0.0.5", ttlSeconds: 10, echoQuestion: true });
    expect(reply.readUInt16BE(0)).toBe(0x1234);
    expect(reply.readUInt16BE(4)).toBe(1);
  });
});

describe("pickAddress", () => {
  test("prefers the address on the asker's network", () => {
    expect(pickAddress(["10.0.0.5", "192.168.1.20"], "192.168.1.77")).toBe("192.168.1.20");
    expect(pickAddress(["10.0.0.5", "192.168.1.20"], "172.16.0.9")).toBe("10.0.0.5");
    expect(pickAddress([], "192.168.1.77")).toBeNull();
  });
});
