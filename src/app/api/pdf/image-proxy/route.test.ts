import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ session: { uid: "u1" } as { uid: string } | null }));
vi.mock("@/lib/auth/verifySession", () => ({ verifySession: async () => h.session }));

import { GET } from "./route";

const OWN = "https://firebasestorage.googleapis.com/v0/b/demo.firebasestorage.app/o/logo.png?alt=media";
const call = (target: string) => GET(new Request(`http://x/api/pdf/image-proxy?url=${encodeURIComponent(target)}`));
const upstream = (type: string) => vi.fn(async () => new Response("data", { headers: { "content-type": type } }));

beforeEach(() => {
  h.session = { uid: "u1" };
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "demo.firebasestorage.app");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("GET /pdf/image-proxy", () => {
  it("returns an image from our bucket as a download, never as a page", async () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/svg+xml"]) {
      vi.stubGlobal("fetch", upstream(type));
      const res = await call(OWN);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(type);
      expect(res.headers.get("content-disposition")).toBe("attachment");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });
  it("refuses anything that is not an image", async () => {
    for (const type of ["text/html", "text/html; charset=utf-8", "application/pdf", "application/javascript", "image/x-unknown"]) {
      vi.stubGlobal("fetch", upstream(type));
      expect((await call(OWN)).status, type).toBe(415);
    }
  });
  it("never fetches from another bucket or host", async () => {
    const fetchMock = upstream("image/png");
    vi.stubGlobal("fetch", fetchMock);
    expect((await call(OWN.replace("demo.firebasestorage.app", "attacker.appspot.com"))).status).toBe(400);
    expect((await call("https://evil.example/a.png")).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("needs a session", async () => {
    h.session = null;
    expect((await call(OWN)).status).toBe(401);
  });
});
