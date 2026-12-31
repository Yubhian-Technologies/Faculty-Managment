import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// cachedFetch: repeats are answered from memory until any save from this tab, a role change, or Load.

const who = vi.hoisted(() => ({ uid: "u1", workingAs: "" }));
vi.mock("@/store/authStore", () => ({ useAuthStore: { getState: () => ({ user: { uid: who.uid } }) } }));
vi.mock("@/store/workContextStore", () => ({ useWorkContextStore: { getState: () => ({ chosen: { [who.uid]: who.workingAs } }) } }));

const server = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
  new Response(JSON.stringify({ n: server.mock.calls.length, url: String(input), method: init?.method ?? "GET" }), { status: String(input).includes("fail") ? 500 : 200 }));

let api: typeof import("./cachedFetch");
let browserFetch: typeof fetch;

beforeAll(async () => {
  const win = { fetch: server as unknown as typeof fetch };
  vi.stubGlobal("window", win);
  vi.stubGlobal("fetch", ((i: RequestInfo | URL, o?: RequestInit) => win.fetch(i, o)) as typeof fetch);
  api = await import("./cachedFetch");
  browserFetch = globalThis.fetch;
});
beforeEach(() => { who.uid = "u1"; who.workingAs = ""; api.clearCachedFetches(); server.mockClear(); });

const get = async (url = "/api/college/students?page=1") => (await api.cachedFetch(url)).json();
const gets = () => server.mock.calls.filter(([, o]) => !o?.method).length;

describe("cachedFetch", () => {
  it("asks once for repeats, and each caller gets its own copy", async () => {
    const [a, b] = await Promise.all([get(), get()]);
    expect(await get()).toEqual(a);
    expect(b).toEqual(a);
    expect(gets()).toBe(1);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("asks again after a %s from this tab", async (method) => {
    await get();
    await browserFetch("/api/college/students/1", { method });
    await get();
    expect(gets()).toBe(2);
  });

  it("asks again after Load, a different role, or a different person", async () => {
    await get();
    api.clearCachedFetches();
    await get();
    who.workingAs = "HOD:ECE";
    await get();
    who.uid = "u2";
    await get();
    expect(gets()).toBe(4);
  });

  it("never keeps a failed answer", async () => {
    expect((await api.cachedFetch("/api/fail")).status).toBe(500);
    expect((await api.cachedFetch("/api/fail")).status).toBe(500);
    expect(gets()).toBe(2);
  });
});

describe("shared screen queries (hooks/useApiQuery.ts)", () => {
  const key = () => [api.API_QUERY_KEY, "u1", "", "/api/college/faculty"];

  it("are dropped after a save, so the next visit reads again", async () => {
    const { queryClient } = await import("@/lib/queryClient");
    queryClient.setQueryData(key(), { faculty: [] });
    await browserFetch("/api/college/faculty/f1", { method: "PATCH" });
    expect(queryClient.getQueryData(key())).toBeUndefined();
  });

  /** A screen showing the list: how many times it has been read. */
  async function onScreen() {
    const { queryClient } = await import("@/lib/queryClient");
    const { QueryObserver } = await import("@tanstack/react-query");
    queryClient.removeQueries({ queryKey: key() });
    const read = vi.fn(async () => ({ n: read.mock.calls.length }));
    const stop = new QueryObserver(queryClient, { queryKey: key(), queryFn: read }).subscribe(() => {});
    await vi.waitFor(() => expect(queryClient.getQueryData(key())).toBeDefined());
    return { read, stop, queryClient };
  }

  it("on screen are read again after a save", async () => {
    const { read, stop } = await onScreen();
    await browserFetch("/api/college/faculty/f1", { method: "PATCH" });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    stop();
  });

  it.each(["/api/college/faculty-order", "/api/college/supporting-staff-order"])("on screen keep the arranged order after %s", async (url) => {
    const { read, stop, queryClient } = await onScreen();
    await browserFetch(url, { method: "PUT" });
    expect(read).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(key())?.isInvalidated).toBe(true); // read again on the next visit
    stop();
  });

  it.each(["/api/college/notifications", "/api/auth/session", "/api/push/devices"])("are kept after the background write %s", async (url) => {
    const { queryClient } = await import("@/lib/queryClient");
    queryClient.setQueryData(key(), { faculty: [] });
    await browserFetch(url, { method: "POST" });
    expect(queryClient.getQueryData(key())).toEqual({ faculty: [] });
  });
});
