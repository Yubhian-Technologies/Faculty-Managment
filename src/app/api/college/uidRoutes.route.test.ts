import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The research-profile and citation-metrics `[uid]` routes carried R&D's approve / reject PATCH long before the R&D record
// page needed a single-record GET. This pins BOTH: the PATCH keeps behaving exactly as it did, and the GET beside it works.

type Data = Record<string, unknown>;
const h = vi.hoisted(() => ({ docs: new Map<string, Data>(), updates: [] as { path: string; data: Data }[], applied: [] as string[], notified: [] as string[], role: "R_AND_D" }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => {
    if (h.role !== "R_AND_D") throw new Error("UNAUTHORIZED");
    return { uid: "rnd1", role: "R_AND_D", roles: ["R_AND_D"], collegeId: "c1" };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => {
    const doc = (path: string): Record<string, unknown> => ({
      get: async () => ({ exists: h.docs.has(path), id: path.slice(path.lastIndexOf("/") + 1), data: () => h.docs.get(path) }),
      update: async (data: Data) => { h.updates.push({ path, data }); },
      collection: (n: string) => ({ doc: (id: string) => doc(`${path}/${n}/${id}`) }),
    });
    return { collection: (n: string) => ({ doc: (id: string) => doc(`${n}/${id}`) }) };
  },
}));
vi.mock("@/lib/notify", () => ({ notify: async (_db: unknown, _c: string, uid: string, type: string) => { h.notified.push(`${type}:${uid}`); } }));
vi.mock("@/lib/research/applyResearchProfileFields", () => ({ applyResearchProfileFields: async (_d: unknown, _c: string, uid: string) => { h.applied.push(`profile:${uid}`); } }));
vi.mock("@/lib/research/applyCitationMetricsFields", () => ({ applyCitationMetricsFields: async (_d: unknown, _c: string, uid: string) => { h.applied.push(`citation:${uid}`); } }));

import * as profile from "./research-profile/[uid]/route";
import * as citation from "./citation-metrics/[uid]/route";

const MODULES = [
  { name: "research-profile", route: profile, collection: "researchProfileRequests", reviewed: "RESEARCH_PROFILE_REVIEWED", applied: "profile" },
  { name: "citation-metrics", route: citation, collection: "citationMetricsRequests", reviewed: "CITATION_METRICS_REVIEWED", applied: "citation" },
] as const;

const params = (uid: string) => ({ params: Promise.resolve({ uid }) });
const patchReq = (body: unknown) => new Request("http://x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => { h.docs.clear(); h.updates.length = 0; h.applied.length = 0; h.notified.length = 0; h.role = "R_AND_D"; vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe.each(MODULES)("$name/[uid]", ({ route, collection, reviewed, applied }) => {
  const path = (uid: string) => `colleges/c1/${collection}/${uid}`;
  const pending = (): Data => ({ status: "PENDING", orcidId: "0000", totalCitations: 5, hIndex: 2 });

  describe("GET (the record page's single-record fetch)", () => {
    it("returns the one record, under `request`, with its id", async () => {
      h.docs.set(path("u1"), pending());
      const res = await route.GET(new Request("http://x"), params("u1"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ request: { id: "u1", ...pending() } });
    });
    it("a missing record is a 404, not a 500", async () => {
      expect((await route.GET(new Request("http://x"), params("nobody"))).status).toBe(404);
    });
    it("only the R&D head: anyone else is refused", async () => {
      h.role = "PANEL_MEMBER";
      expect((await route.GET(new Request("http://x"), params("u1"))).status).toBe(401);
    });
    it("reads one document of the caller's own college (never another college's)", async () => {
      h.docs.set(path("u1"), pending());
      h.docs.set(`colleges/c2/${collection}/u1`, { status: "PENDING", orcidId: "other college" });
      const body = await (await route.GET(new Request("http://x"), params("u1"))).json() as { request: Data };
      expect(body.request.orcidId).not.toBe("other college");
    });
  });

  describe("PATCH (R&D's decision) - unchanged", () => {
    it("is still exported, and GET sits beside it", () => {
      expect(typeof route.PATCH).toBe("function");
      expect(typeof route.GET).toBe("function");
    });
    it("a decision other than APPROVED / REJECTED is a 400", async () => {
      expect((await route.PATCH(patchReq({ decision: "MAYBE" }), params("u1"))).status).toBe(400);
    });
    it("a record that does not exist is a 404", async () => {
      expect((await route.PATCH(patchReq({ decision: "APPROVED" }), params("nobody"))).status).toBe(404);
    });
    it("only a pending submission can be reviewed (409)", async () => {
      h.docs.set(path("u1"), { ...pending(), status: "APPROVED" });
      expect((await route.PATCH(patchReq({ decision: "REJECTED", rejectionReason: "x" }), params("u1"))).status).toBe(409);
      expect(h.updates).toEqual([]);
    });
    it("approving a pending record marks it APPROVED, applies the verified values to the profile and tells the person", async () => {
      h.docs.set(path("u1"), pending());
      const res = await route.PATCH(patchReq({ decision: "APPROVED" }), params("u1"));
      expect(res.status).toBe(200);
      expect(h.updates).toHaveLength(1);
      expect(h.updates[0].data).toMatchObject({ status: "APPROVED", reviewedBy: "rnd1" });
      expect(h.applied).toEqual([`${applied}:u1`]);
      expect(h.notified).toEqual([`${reviewed}:u1`]);
    });
    it("rejecting keeps the reason and applies nothing to the profile", async () => {
      h.docs.set(path("u1"), pending());
      const res = await route.PATCH(patchReq({ decision: "REJECTED", rejectionReason: "wrong ID" }), params("u1"));
      expect(res.status).toBe(200);
      expect(h.updates[0].data).toMatchObject({ status: "REJECTED", rejectionReason: "wrong ID" });
      expect(h.applied).toEqual([]);
      expect(h.notified).toEqual([`${reviewed}:u1`]);
    });
  });
});

describe("every route this change touched still exports exactly its handlers", () => {
  const ROOT = join(__dirname, "..", "..", "..", "..");
  const exported = (file: string) => [...readFileSync(join(ROOT, file), "utf8").matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].map((m) => m[1]).sort();
  const EXPECTED: Record<string, string[]> = {
    "src/app/api/college/publications/route.ts": ["GET", "POST"],
    "src/app/api/college/publications/[id]/route.ts": ["DELETE", "GET", "PATCH"],
    "src/app/api/college/publications/import/route.ts": ["POST"],
    "src/app/api/college/publications/doi-check/route.ts": ["GET"],
    "src/app/api/college/research-review/route.ts": ["GET", "PATCH"],
    "src/app/api/college/research-review/pending-counts/route.ts": ["GET"],
    "src/app/api/college/research-profile/[uid]/route.ts": ["GET", "PATCH"],
    "src/app/api/college/citation-metrics/[uid]/route.ts": ["GET", "PATCH"],
  };
  for (const [file, handlers] of Object.entries(EXPECTED)) {
    it(`${file} -> ${handlers.join(", ")}`, () => expect(exported(file)).toEqual(handlers));
  }
});
