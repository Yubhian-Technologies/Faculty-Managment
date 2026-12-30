import { beforeEach, describe, expect, it, vi } from "vitest";
import { cachedProfile, clearProfileCache } from "./clientCache";

beforeEach(clearProfileCache);

describe("kept student profile", () => {
  it("fetches once within two minutes, again afterwards and after sign-out", async () => {
    const load = vi.fn(async () => "p");
    await cachedProfile("s1", load, () => 0);
    await cachedProfile("s1", load, () => 119_000);
    expect(load).toHaveBeenCalledTimes(1);
    await cachedProfile("s1", load, () => 121_000);
    clearProfileCache();
    await cachedProfile("s1", load, () => 121_000);
    expect(load).toHaveBeenCalledTimes(3);
  });
  it("keeps nothing when the fetch fails", async () => {
    await expect(cachedProfile("s1", async () => { throw new Error("no"); })).rejects.toThrow("no");
    expect(await cachedProfile("s1", async () => "p")).toBe("p");
  });
});
