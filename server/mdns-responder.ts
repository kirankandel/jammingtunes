import { createSocket, type Socket } from "node:dgram";
import { buildAResponse, DNS_TYPE_A, DNS_TYPE_ANY, MDNS_GROUP, MDNS_PORT, parseQuestions } from "./dns-packet";
import { findLanAddresses } from "./network";

// Answers "jammingtunes.local" with this machine's LAN address, so guests have one address that
// keeps working when the router hands the host a new IP (and their seat cookie stays valid).
// Best-effort: if the port can't be shared, the banner simply doesn't advertise the name.

export const LOCAL_NAME = "jammingtunes.local";
const TTL_SECONDS = 120;

// The address on the asker's subnet, so a host on both Wi-Fi and Ethernet answers usefully.
export function pickAddress(addresses: readonly string[], askerAddress: string): string | null {
  const askerPrefix = askerAddress.split(".").slice(0, 3).join(".");
  return addresses.find((address) => address.startsWith(`${askerPrefix}.`)) ?? addresses[0] ?? null;
}

export function startMdnsResponder(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket: Socket = createSocket({ type: "udp4", reuseAddr: true });
    let started = false;

    socket.on("error", (error) => {
      if (!started) {
        resolve(false);
        socket.close();
        return;
      }
      console.warn(`  ${LOCAL_NAME} stopped answering:`, error.message);
    });

    socket.on("message", (packet, asker) => {
      const { id, questions } = parseQuestions(packet);
      const wanted = questions.find(
        (q) => q.name.toLowerCase() === LOCAL_NAME && (q.type === DNS_TYPE_A || q.type === DNS_TYPE_ANY),
      );
      if (!wanted) return;
      const address = pickAddress(findLanAddresses().map((lan) => lan.address), asker.address);
      if (!address) return;

      // Askers not on port 5353 are simple resolvers expecting a classic DNS reply sent to them.
      const legacy = asker.port !== MDNS_PORT;
      const reply = buildAResponse({ id: legacy ? id : 0, name: LOCAL_NAME, address, ttlSeconds: TTL_SECONDS, echoQuestion: legacy });
      if (legacy || wanted.unicastResponse) socket.send(reply, asker.port, asker.address);
      else socket.send(reply, MDNS_PORT, MDNS_GROUP);
    });

    socket.bind(MDNS_PORT, () => {
      try {
        socket.addMembership(MDNS_GROUP);
        socket.setMulticastTTL(255);
      } catch {
        resolve(false);
        socket.close();
        return;
      }
      started = true;
      socket.unref();
      resolve(true);
    });
  });
}
