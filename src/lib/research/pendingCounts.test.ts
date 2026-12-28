import type { Firestore } from "firebase-admin/firestore";
import { describe, expect, it, vi } from "vitest";
import { REVIEWABLE_MODULES } from "./coordinatorReview";
import { RESEARCH_MODULES, researchRecordUrl } from "./modules";
import { pendingCountsByModule } from "./pendingCounts";

// A Firestore with only what the counts use: collection(...).where(field, op, value).count().get().
function fakeDb(byCollection: Record<string, string[]>, failing: string[] = []) {
  const asked: { collection: string; field: string; op: string; value: unknown }[] = [];
  const db = {
    collection: () => ({
      doc: () => ({
        collection: (name: string) => ({
          where: (field: string, op: string, value: unknown) => ({
            count: () => ({
              get: async () => {
                asked.push({ collection: name, field, op, value });
                if (failing.includes(name)) throw new Error("boom");
                return { data: () => ({ count: (byCollection[name] ?? []).filter((s) => s === value).length }) };
              },
            }),
          }),
        }),
      }),
    }),
  } as unknown as Firestore;
  return { db, asked };
}

describe("pendingCountsByModule", () => {
  it("asks the database to count status == PENDING in each module's collection, once each", async () => {
    const { db, asked } = fakeDb({ publications: ["PENDING", "PENDING", "APPROVED", "REJECTED", "COORDINATOR_REVIEW"], hackathons: ["PENDING"] });
    const counts = await pendingCountsByModule(db, "c1");
    expect(counts.publications).toBe(2);
    expect(counts.hackathons).toBe(1);
    expect(counts["research-profiles"]).toBe(0);
    expect(asked).toHaveLength(Object.keys(REVIEWABLE_MODULES).length);
    expect(new Set(asked.map((a) => a.collection)).size).toBe(asked.length);
    for (const a of asked) expect([a.field, a.op, a.value]).toEqual(["status", "==", "PENDING"]);
  });

  it("a module whose count fails is null (unavailable), never 0 (nothing waiting); the others still answer", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db } = fakeDb({ publications: ["PENDING"], innovations: ["PENDING", "PENDING"] }, ["innovations"]);
    const counts = await pendingCountsByModule(db, "c1");
    expect(counts.innovations).toBeNull();
    expect(counts.publications).toBe(1);
    spy.mockRestore();
  });

  it("covers exactly the modules the R&D page lists (a module added to one registry must be in the other)", () => {
    expect(Object.keys(REVIEWABLE_MODULES).sort()).toEqual(Object.keys(RESEARCH_MODULES).sort());
  });
});

describe("single-record lookup helpers", () => {
  it("every module names the key its single record is answered under, and its URL is the module path + id", () => {
    for (const [slug, m] of Object.entries(RESEARCH_MODULES)) {
      expect(m.recordKey, slug).toMatch(/^(publication|project|record|request)$/);
      expect(researchRecordUrl(m, "abc 1")).toBe(`/api/college/${m.apiPath}/abc%201`);
    }
  });

  it("the key matches what each [id] route answers under", () => {
    expect(RESEARCH_MODULES["publications"].recordKey).toBe("publication");
    for (const s of ["consultancy-projects", "seed-funding", "sponsored-projects"]) expect(RESEARCH_MODULES[s].recordKey).toBe("project");
    for (const s of ["discovery-innovation", "phd-supervision", "research-services", "hackathons", "innovations"]) expect(RESEARCH_MODULES[s].recordKey).toBe("record");
    for (const s of ["research-profiles", "citation-metrics"]) expect(RESEARCH_MODULES[s].recordKey).toBe("request");
  });
});
