import { describe, expect, test } from "bun:test";
import { JoinRequests, MAX_REQUESTS_PER_DEVICE, REQUEST_LIFETIME_MS, REQUEST_WINDOW_MS } from "./join-requests";

function requestsAt(start = 1_000) {
  let now = start;
  return { requests: new JoinRequests(() => now), advance: (ms: number) => (now += ms) };
}

function created(result: ReturnType<JoinRequests["create"]>) {
  if (!result.ok) throw new Error(`expected a request, got ${result.reason}`);
  return result.request;
}

describe("JoinRequests", () => {
  test("a request waits, and the host's answer is handed to the device exactly once", () => {
    const { requests } = requestsAt();
    const request = created(requests.create("Sita", "10.0.0.2"));
    expect(requests.check(request.id, "10.0.0.2")).toEqual({ status: "waiting" });

    const taken = requests.take(request.id);
    expect(taken?.name).toBe("Sita");
    requests.answer(taken!, { status: "approved", token: "tok", name: "Sita" });
    expect(requests.list()).toEqual([]);
    expect(requests.check(request.id, "10.0.0.2")).toEqual({ status: "approved", token: "tok", name: "Sita" });
    expect(requests.check(request.id, "10.0.0.2")).toBeNull();
  });

  test("only the requesting device can see or collect the answer", () => {
    const { requests } = requestsAt();
    const request = created(requests.create("Sita", "10.0.0.2"));
    expect(requests.check(request.id, "10.0.0.66")).toBeNull();
    requests.answer(requests.take(request.id)!, { status: "approved", token: "tok", name: "Sita" });
    expect(requests.check(request.id, "10.0.0.66")).toBeNull();
    expect(requests.check(request.id, "10.0.0.2")?.status).toBe("approved");
  });

  test("asking again from the same device replaces the earlier request", () => {
    const { requests } = requestsAt();
    const first = created(requests.create("Sita", "10.0.0.2"));
    const second = created(requests.create("Sita K", "10.0.0.2"));
    expect(requests.list().map((r) => r.id)).toEqual([second.id]);
    expect(requests.check(first.id, "10.0.0.2")).toBeNull();
  });

  test(`limits each device to ${MAX_REQUESTS_PER_DEVICE} requests per window`, () => {
    const { requests, advance } = requestsAt();
    for (let i = 0; i < MAX_REQUESTS_PER_DEVICE; i++) created(requests.create("Sita", "10.0.0.2"));
    expect(requests.create("Sita", "10.0.0.2")).toEqual({ ok: false, reason: "too-many-requests" });
    expect(requests.create("Ravi", "10.0.0.3").ok).toBe(true);
    advance(REQUEST_WINDOW_MS);
    expect(requests.create("Sita", "10.0.0.2").ok).toBe(true);
  });

  test("unanswered requests expire", () => {
    const { requests, advance } = requestsAt();
    const request = created(requests.create("Sita", "10.0.0.2"));
    advance(REQUEST_LIFETIME_MS);
    expect(requests.list()).toEqual([]);
    expect(requests.check(request.id, "10.0.0.2")).toBeNull();
    expect(requests.take(request.id)).toBeNull();
  });

  test("a device can withdraw its own request, but not someone else's", () => {
    const { requests } = requestsAt();
    const request = created(requests.create("Sita", "10.0.0.2"));
    expect(requests.cancel(request.id, "10.0.0.9")).toBe(false);
    expect(requests.cancel(request.id, "10.0.0.2")).toBe(true);
    expect(requests.list()).toEqual([]);
  });

  test("ids are long and unguessable", () => {
    const { requests } = requestsAt();
    const ids = new Set(Array.from({ length: 3 }, (_, i) => created(requests.create("P", `10.0.0.${i}`)).id));
    expect(ids.size).toBe(3);
    for (const id of ids) expect(id.length).toBeGreaterThanOrEqual(32);
  });
});
