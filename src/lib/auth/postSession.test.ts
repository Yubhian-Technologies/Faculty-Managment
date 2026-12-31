import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPostedSession, postSession } from "./postSession";

describe("postSession", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    forgetPostedSession();
    fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ role: "HOD" })));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("posts once for callers with the same token, each able to read the body", async () => {
    const [a, b] = await Promise.all([postSession("t1"), postSession("t1")]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await a.json()).toEqual({ role: "HOD" });
    expect(await b.json()).toEqual({ role: "HOD" });
  });
  it("posts again for a new token, after a minute, and after the cookie is cleared", async () => {
    vi.useFakeTimers();
    await postSession("t1");
    await postSession("t2");
    vi.advanceTimersByTime(60_001);
    await postSession("t2");
    forgetPostedSession();
    await postSession("t2");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
  it("does not reuse a failed request", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await postSession("t1");
    await postSession("t1");
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await expect(postSession("t3")).rejects.toThrow("offline");
    await postSession("t3");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
