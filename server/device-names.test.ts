import { describe, expect, test } from "bun:test";
import { buildPtrQuery, parsePtrAnswer } from "./dns-packet";
import { DeviceNames, prettifyHostname, reverseLookupName } from "./device-names";

// Builds a DNS response the way responders do: the question echoed, then a PTR answer whose
// owner name is a compression pointer back to the question.
function ptrResponse(question: string, target: string): Uint8Array {
  const query = Buffer.from(buildPtrQuery(question, 7));
  query.writeUInt16BE(0x8400, 2); // response, authoritative
  query.writeUInt16BE(1, 6); // one answer
  const targetLabels = target.split(".").filter(Boolean);
  const rdata = Buffer.concat([
    ...targetLabels.map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])),
    Buffer.from([0]),
  ]);
  const answer = Buffer.alloc(12);
  answer.writeUInt16BE(0xc00c, 0); // pointer to the question name at offset 12
  answer.writeUInt16BE(12, 2); // PTR
  answer.writeUInt16BE(1, 4); // IN
  answer.writeUInt32BE(120, 6); // TTL
  answer.writeUInt16BE(rdata.length, 10);
  return Buffer.concat([query, answer, rdata]);
}

describe("reverseLookupName", () => {
  test("reverses IPv4 for in-addr.arpa, and skips IPv6", () => {
    expect(reverseLookupName("192.168.1.23")).toBe("23.1.168.192.in-addr.arpa");
    expect(reverseLookupName("::1")).toBeNull();
  });
});

describe("DNS packets", () => {
  test("reads the PTR name from a compressed response", () => {
    const packet = ptrResponse("23.1.168.192.in-addr.arpa", "Kirans-MacBook-Pro.local");
    expect(parsePtrAnswer(packet)).toBe("Kirans-MacBook-Pro.local");
  });

  test("returns null for truncated or answerless packets instead of throwing", () => {
    expect(parsePtrAnswer(new Uint8Array(5))).toBeNull();
    expect(parsePtrAnswer(buildPtrQuery("23.1.168.192.in-addr.arpa", 1))).toBeNull();
    const packet = ptrResponse("23.1.168.192.in-addr.arpa", "phone.local");
    expect(parsePtrAnswer(packet.slice(0, packet.length - 4))).toBeNull();
  });

  test("survives a compression pointer that points at itself", () => {
    const packet = Buffer.from(ptrResponse("a.b", "c.local"));
    const answerStart = 12 + 5 + 4;
    packet.writeUInt16BE(0xc000 | answerStart, answerStart);
    expect(parsePtrAnswer(packet)).toBeNull();
  });
});

describe("prettifyHostname", () => {
  test.each([
    ["Kirans-MacBook-Pro.local.", "Kirans MacBook Pro"],
    ["sitas-iphone.lan", "sitas iphone"],
    ["DESKTOP-4K2J9.home", "DESKTOP 4K2J9"],
    ["android-5f3a2b9c1d.lan", "Android device"],
  ])("%s → %s", (raw, expected) => {
    expect(prettifyHostname(raw)).toBe(expected);
  });

  test.each([null, "", "192-168-1-23.lan", "dhcp-12.example", "host-42"])("drops meaningless %p", (raw) => {
    expect(prettifyHostname(raw as string | null)).toBeNull();
  });
});

describe("DeviceNames", () => {
  test("resolves in the background, caches, and announces only real changes", async () => {
    let lookups = 0;
    let announcements = 0;
    const names = new DeviceNames(
      () => announcements++,
      async () => {
        lookups++;
        return "Sitas iPhone";
      },
    );

    expect(names.get("192.168.1.23")).toBeNull();
    expect(names.get("192.168.1.23")).toBeNull();
    await Bun.sleep(10);
    expect(names.get("192.168.1.23")).toBe("Sitas iPhone");
    expect(lookups).toBe(1);
    expect(announcements).toBe(1);
  });

  test("names the host machine without a lookup", () => {
    const names = new DeviceNames(() => {}, async () => {
      throw new Error("should not look up");
    });
    expect(names.get("127.0.0.1")).toBe("This computer");
  });
});
