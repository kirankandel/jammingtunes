import { describe, expect, test } from "bun:test";
import { cohostRefusal } from "./host-access";

const isCohost = (seatId: string) => seatId === "jack";

describe("cohostRefusal", () => {
  test("lets co-hosts run the party", () => {
    for (const [method, path] of [
      ["POST", "/api/host/control"],
      ["POST", "/api/host/song-limit"],
      ["DELETE", "/api/host/queue/track-1"],
      ["POST", "/api/host/queue/track-1/move"],
      ["POST", "/api/host/requests/req-1/approve"],
      ["POST", "/api/host/people/emma/kick"],
      ["POST", "/api/host/people/emma/ban"],
      ["DELETE", "/api/host/chat/msg-1"],
      ["DELETE", "/api/host/asks/louder"],
      ["GET", "/api/host/people"],
    ] as const) {
      expect(cohostRefusal(method, path, isCohost)).toBeNull();
    }
  });

  test("keeps a few powers with the host", () => {
    expect(cohostRefusal("POST", "/api/host/new-session", isCohost)).toContain("new session");
    expect(cohostRefusal("POST", "/api/host/cohosts/emma", isCohost)).toContain("co-hosts");
    expect(cohostRefusal("DELETE", "/api/host/cohosts/jack", isCohost)).toContain("co-hosts");
    expect(cohostRefusal("POST", "/api/host/people/jack/kick", isCohost)).toContain("co-host");
    expect(cohostRefusal("POST", "/api/host/people/jack/rename", isCohost)).toContain("co-host");
  });

  test("refuses any host route it doesn't list, so new ones start host-only", () => {
    expect(cohostRefusal("POST", "/api/host/some-new-power", isCohost)).toBe("Only the host can do that.");
    expect(cohostRefusal("GET", "/api/host/control", isCohost)).not.toBeNull();
  });

  test("doesn't let a co-host speak or add songs as the host", () => {
    for (const path of ["/api/host/chat", "/api/host/react", "/api/host/queue", "/api/host/queue/playlist"]) {
      expect(cohostRefusal("POST", path, isCohost)).not.toBeNull();
    }
  });
});
