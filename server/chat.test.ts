import { describe, expect, test } from "bun:test";
import { ChatLog, MAX_MESSAGE_LENGTH, MAX_MESSAGES, MESSAGE_INTERVAL_MS, MESSAGE_LIFETIME_MS } from "./chat";

const emma = { seatId: "emma", name: "Emma" };
const jack = { seatId: "jack", name: "Jack" };

describe("ChatLog", () => {
  test("posts trimmed messages in order", () => {
    let now = 0;
    const chat = new ChatLog(() => now);
    chat.post(emma, "  hello  ");
    now += MESSAGE_INTERVAL_MS;
    chat.post(jack, "hey");
    expect(chat.messages.map((m) => [m.name, m.text])).toEqual([["Emma", "hello"], ["Jack", "hey"]]);
  });

  test("posts shout-outs about a person without slowing their own messages", () => {
    const chat = new ChatLog(() => 0);
    chat.post(emma, "hi");
    chat.postShoutOut(emma, "Emma is on fire");
    chat.postShoutOut(emma, "Emma's 5th song just played");
    expect(chat.messages.map((m) => [m.kind ?? "message", m.text])).toEqual([
      ["message", "hi"],
      ["shout-out", "Emma is on fire"],
      ["shout-out", "Emma's 5th song just played"],
    ]);
    expect(chat.removeAllBy("emma")).toBe(true);
    expect(chat.messages).toEqual([]);
  });

  test("refuses empty, too long and too fast messages", () => {
    const chat = new ChatLog(() => 0);
    expect(chat.post(emma, "   ")).toEqual({ ok: false, reason: "empty" });
    expect(chat.post(emma, "x".repeat(MAX_MESSAGE_LENGTH + 1))).toEqual({ ok: false, reason: "too-long" });
    expect(chat.post(emma, "x".repeat(MAX_MESSAGE_LENGTH)).ok).toBe(true);
    expect(chat.post(emma, "again")).toEqual({ ok: false, reason: "too-fast" });
    expect(chat.post(jack, "someone else").ok).toBe(true);
  });

  test("drops messages after their lifetime", () => {
    let now = 0;
    const chat = new ChatLog(() => now);
    chat.post(emma, "old");
    now = MESSAGE_LIFETIME_MS - 1;
    chat.post(jack, "newer");
    expect(chat.prune()).toBe(false);
    now = MESSAGE_LIFETIME_MS + 1;
    expect(chat.prune()).toBe(true);
    expect(chat.messages.map((m) => m.text)).toEqual(["newer"]);
  });

  test("keeps only the latest messages", () => {
    let now = 0;
    const chat = new ChatLog(() => now);
    for (let n = 0; n < MAX_MESSAGES + 5; n++) {
      now += MESSAGE_INTERVAL_MS;
      chat.post(emma, `m${n}`);
    }
    expect(chat.messages).toHaveLength(MAX_MESSAGES);
    expect(chat.messages[0]?.text).toBe("m5");
  });

  test("removes one message, or everything by one person", () => {
    let now = 0;
    const chat = new ChatLog(() => now);
    const first = chat.post(emma, "one");
    chat.post(jack, "two");
    now += MESSAGE_INTERVAL_MS;
    chat.post(emma, "three");
    if (!first.ok) throw new Error("post failed");
    expect(chat.remove(first.message.id)).toBe(true);
    expect(chat.remove(first.message.id)).toBe(false);
    expect(chat.removeAllBy("emma")).toBe(true);
    expect(chat.messages.map((m) => m.text)).toEqual(["two"]);
  });

  test("restores saved messages, dropping expired ones", () => {
    let now = 0;
    const chat = new ChatLog(() => now);
    chat.post(emma, "kept");
    const saved = chat.toSnapshot();
    now = 1000;
    const restored = new ChatLog(() => now);
    restored.restore(saved);
    expect(restored.messages.map((m) => m.text)).toEqual(["kept"]);
    now = MESSAGE_LIFETIME_MS + 1;
    const late = new ChatLog(() => now);
    late.restore(saved);
    expect(late.messages).toEqual([]);
    late.restore(undefined);
    expect(late.messages).toEqual([]);
  });
});
