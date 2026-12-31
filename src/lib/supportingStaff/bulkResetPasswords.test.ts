import { afterEach, describe, expect, it, vi } from "vitest";
import { bulkResetPasswords } from "./bulkResetPasswords";

afterEach(() => vi.unstubAllGlobals());

const targets = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `Staff ${i}` }));

describe("bulkResetPasswords", () => {
  it("resets every person, 5 at a time", async () => {
    let running = 0, peak = 0;
    const fetchMock = vi.fn(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await bulkResetPasswords(targets, "longenough1")).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(12);
    expect(peak).toBe(5);
  });

  it("returns the ones that failed, with the reason, and carries on", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/s1/")) return new Response(JSON.stringify({ error: "This login has another role." }), { status: 403 });
      if (url.includes("/s2/")) throw new Error("offline");
      return new Response("{}", { status: 200 });
    }));
    expect(await bulkResetPasswords(targets.slice(0, 4), "longenough1")).toEqual([
      { id: "s1", name: "Staff 1", error: "This login has another role." },
      { id: "s2", name: "Staff 2", error: "Unable to reset the password. Try again." },
    ]);
  });
});
