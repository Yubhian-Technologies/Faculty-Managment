import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ urls: [] as string[], unread: 3, visible: [] as (() => void)[], messages: [] as ((e: { data: unknown }) => void)[] }));

vi.mock("@/lib/api/collegeFetch", () => ({
  collegeFetch: async (url: string) => {
    h.urls.push(url);
    return { ok: true, json: async () => ({ unread: h.unread }) };
  },
}));

import { onPushArrived, setUnreadCount, subscribeToUnreadCount } from "./liveFeed";

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.urls.length = 0; h.unread = 3; h.visible.length = 0; h.messages.length = 0;
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: (_: string, fn: () => void) => h.visible.push(fn),
    removeEventListener: vi.fn(),
  });
  vi.stubGlobal("navigator", {
    serviceWorker: { addEventListener: (_: string, fn: (e: { data: unknown }) => void) => h.messages.push(fn), removeEventListener: vi.fn() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("bell count (one count query, no listener on the list)", () => {
  it("asks only the count, once, however many components show it", async () => {
    const a = vi.fn(), b = vi.fn();
    const offA = subscribeToUnreadCount("c1", "u1", a);
    const offB = subscribeToUnreadCount("c1", "u1", b);
    await flush();
    expect(h.urls).toEqual(["/api/college/notifications?count=1"]);
    expect(a).toHaveBeenLastCalledWith(3);
    expect(b).toHaveBeenLastCalledWith(3);
    offA(); offB();
  });

  it("coming back to the tab within 30 s does not ask again; a push asks at once and tells the drawer", async () => {
    const seen = vi.fn(), pushed = vi.fn();
    const off = subscribeToUnreadCount("c2", "u2", seen);
    const offPush = onPushArrived(pushed);
    await flush();
    h.visible.forEach((fn) => fn());
    await flush();
    expect(h.urls).toHaveLength(1);
    h.unread = 5;
    h.messages.forEach((fn) => fn({ data: { type: "fms-push" } }));
    await flush();
    expect(h.urls).toHaveLength(2);
    expect(seen).toHaveBeenLastCalledWith(5);
    expect(pushed).toHaveBeenCalledTimes(1);
    off(); offPush();
  });

  it("marking read here updates everyone at once, never below 0", async () => {
    const seen = vi.fn();
    const off = subscribeToUnreadCount("c3", "u3", seen);
    await flush();
    setUnreadCount("c3", "u3", 2);
    expect(seen).toHaveBeenLastCalledWith(2);
    setUnreadCount("c3", "u3", -1);
    expect(seen).toHaveBeenLastCalledWith(0);
    off();
  });
});
