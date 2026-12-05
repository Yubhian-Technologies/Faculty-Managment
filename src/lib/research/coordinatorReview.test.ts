import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { REVIEWABLE_MODULES, findDepartmentCoordinator, recordTitle, resolveSubmissionRoute } from "./coordinatorReview";

// Shaped on siva: an "Artificial Intelligence" branch whose coordinator seat is
// filled, two sub-departments under it that own no seat of their own, and a
// CIVIL ENGINEERING seat that exists but has nobody in it.
type Doc = { id: string; data: Record<string, unknown> };

function fakeDb(collections: Record<string, Doc[]>): Firestore {
  const coll = (name: string) => {
    const docs = collections[name] ?? [];
    const snapOf = (rows: Doc[]) => ({ docs: rows.map((r) => ({ id: r.id, data: () => r.data })) });
    const q = (rows: Doc[]) => ({
      where: (field: string, _op: string, value: unknown) =>
        q(rows.filter((r) => r.data[field] === value)),
      limit: (n: number) => q(rows.slice(0, n)),
      get: async () => snapOf(rows),
    });
    return { ...q(docs), doc: (id: string) => ({ get: async () => ({ data: () => docs.find((d) => d.id === id)?.data }) }) };
  };
  return { collection: () => ({ doc: () => ({ collection: coll }) }) } as unknown as Firestore;
}

const DEPARTMENTS: Doc[] = [
  { id: "ai", data: { name: "Artificial Intelligence" } },
  { id: "ml", data: { name: "machine learning", parentDepartmentId: "ai" } },
  { id: "ds", data: { name: "data science", parentDepartmentId: "ai" } },
  { id: "civil", data: { name: "CIVIL ENGINEERING" } },
  { id: "cse", data: { name: "Computer Science and Engineering" } },
];

const SEATS: Doc[] = [
  { id: "s1", data: { role: "RND_COORDINATOR", departmentId: "ai", departmentName: "Artificial Intelligence", holderUid: "coord-ai", holderName: "ML", isActive: true } },
  { id: "s2", data: { role: "RND_COORDINATOR", departmentId: "civil", departmentName: "CIVIL ENGINEERING", holderUid: null, holderName: "", isActive: true } },
];

const db = (facultyDept?: string) => fakeDb({
  departments: DEPARTMENTS,
  roleSeats: SEATS,
  facultyMembers: facultyDept ? [{ id: "f1", data: { userUid: "u1", department: facultyDept } }] : [],
  users: [{ id: "u1", data: {} }],
});

describe("findDepartmentCoordinator", () => {
  it("finds the seat of the faculty member's own department", async () => {
    const found = await findDepartmentCoordinator(db(), "c1", "Artificial Intelligence");
    expect(found).toEqual({ uid: "coord-ai", name: "ML", department: "Artificial Intelligence" });
  });

  it("matches the department whatever its case or padding", async () => {
    const found = await findDepartmentCoordinator(db(), "c1", "  artificial INTELLIGENCE ");
    expect(found?.uid).toBe("coord-ai");
  });

  // The gap this covers: a sub-department owns no coordinator seat, so matching
  // on the submitter's own department name alone skipped the step entirely.
  it("falls back to the parent branch for a sub-department", async () => {
    for (const sub of ["machine learning", "data science"]) {
      const found = await findDepartmentCoordinator(db(), "c1", sub);
      expect(found?.uid).toBe("coord-ai");
      // Filed under the SEAT's department, so the coordinator's queue finds it.
      expect(found?.department).toBe("Artificial Intelligence");
    }
  });

  it("is null for a department whose seat is unfilled", async () => {
    expect(await findDepartmentCoordinator(db(), "c1", "CIVIL ENGINEERING")).toBeNull();
  });

  it("is null for a department with no seat at all", async () => {
    expect(await findDepartmentCoordinator(db(), "c1", "Computer Science and Engineering")).toBeNull();
  });

  it("is null when the college has no coordinator seats", async () => {
    const bare = fakeDb({ departments: DEPARTMENTS, roleSeats: [] });
    expect(await findDepartmentCoordinator(bare, "c1", "Artificial Intelligence")).toBeNull();
  });
});

describe("resolveSubmissionRoute", () => {
  it("sends a sub-department submission to the branch coordinator", async () => {
    const route = await resolveSubmissionRoute(db("machine learning"), "c1", "u1", false);
    expect(route).toEqual({
      status: "COORDINATOR_REVIEW",
      reviewDepartment: "Artificial Intelligence",
      coordinatorUid: "coord-ai",
    });
  });

  it("goes straight to R&D when the department's seat is empty", async () => {
    const route = await resolveSubmissionRoute(db("CIVIL ENGINEERING"), "c1", "u1", false);
    expect(route.status).toBe("PENDING");
    expect(route.coordinatorUid).toBeUndefined();
  });

  it("never asks a coordinator to review their own record", async () => {
    const route = await resolveSubmissionRoute(db("Artificial Intelligence"), "c1", "coord-ai", false);
    expect(route.status).toBe("PENDING");
  });

  it("skips the coordinator step for a record entered by R&D", async () => {
    const route = await resolveSubmissionRoute(db("machine learning"), "c1", "u1", true);
    expect(route).toEqual({ status: "PENDING" });
  });
});

describe("recordTitle", () => {
  it("uses the record's own title when it has one", () => {
    expect(recordTitle("publications", { title: " A paper " })).toBe("A paper");
  });

  // The reported bug: a Research Profile has no `title`, so the coordinator's
  // queue showed "(untitled)" for it.
  it("describes a research profile by its first researcher ID", () => {
    expect(recordTitle("research-profiles", { orcidId: "0000-1234" })).toBe("Researcher IDs - 0000-1234");
    expect(recordTitle("research-profiles", { orcidId: "", scopusAuthorId: "57xx" })).toBe("Researcher IDs - 57xx");
    expect(recordTitle("research-profiles", {})).toBe("Researcher IDs");
  });

  it("describes citation metrics by their numbers", () => {
    expect(recordTitle("citation-metrics", { totalCitations: 42, hIndex: 5 })).toBe("Citations 42, h-index 5");
    expect(recordTitle("citation-metrics", { totalCitations: 0, hIndex: 0 })).toBe("Citations 0, h-index 0");
    expect(recordTitle("citation-metrics", {})).toBe("Citation metrics");
  });

  it("never returns an empty label for a known module", () => {
    for (const slug of Object.keys(REVIEWABLE_MODULES)) {
      expect(recordTitle(slug, {}).length).toBeGreaterThan(0);
    }
  });
});
