import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeStudentsCollection, type FakeStudent } from "@/lib/students/fakeStudentsCollection.testutil";
import { fetchStudentsPage, candidateScope, type StudentListQuery } from "@/lib/students/paginatedList";
import { candidateRosterKey, decodeRoster, encodeRoster, MAX_CACHED_CANDIDATES } from "@/lib/students/candidateRoster";

// The Students list's candidate roster is kept per college + the ONE filter pushed down to Firestore, not per search term.
// Off Vercel the shared cache is a per-instance 30 s cache with the same contract, so these tests exercise the real code path.

const T0 = new Date("2026-12-15T05:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(T0); });

let n = 0;
const freshCollege = () => `t-cand-${++n}`; // the 30 s copies are keyed by college: a new id per test keeps tests apart

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)];

function world(seed: number, size: number): FakeStudent[] {
  const r = rng(seed);
  const names = ["Asha Rao", "Bhanu Teja", "Chetan Kumar", "Divya Sri", "Eswar Reddy", "Farhan Ali", "Geetha Devi", "Hari Prasad"];
  return Array.from({ length: size }, (_, i) => {
    const data: Record<string, unknown> = {
      name: `${pick(r, names)} ${i}`,
      rollNumber: r() < 0.9 ? `24PA1A${pick(r, ["05", "04", "12"])}${String(i).padStart(2, "0")}` : "",
      department: pick(r, ["CSE", "ECE", "Civil", "Basic Science"]),
      year: pick(r, [1, 2, 3, 4]),
      section: pick(r, ["A", "B", "C", ""]),
      course: pick(r, ["B.Tech", "M.Tech"]),
      status: pick(r, ["ACTIVE", "ACTIVE", "DETAINED", undefined as unknown as string]),
      studentType: pick(r, ["Regular", "Lateral", ""]),
      email: `s${i}@x.in`,
    };
    if (r() < 0.3) data.secondaryDepartment = pick(r, ["CSE", "CSBS", "ECE"]);
    if (r() < 0.6) { const m = pick(r, ["m1", "m2", "m3"]); data.mentorUid = m; data.mentorName = `Mentor ${m}`; }
    if (r() < 0.2) data.admissionType = "Lateral Entry";
    for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
    return { id: `s${String(i).padStart(3, "0")}`, data };
  });
}

const base = (over: Partial<StudentListQuery> = {}): StudentListQuery => ({
  page: 1, pageSize: 20, search: "", departments: [], course: "", year: null, studentType: "", status: "", rollFrom: "", rollTo: "", section: "", mentor: "", ...over,
});
const ids = (r: { students: { id: string }[] }) => r.students.map((s) => s.id);

describe("one candidate roster serves every search term", () => {
  it("reads the whole college once for several search-only requests, then only each page's students", async () => {
    const students = world(1, 60);
    const { collection, stats } = fakeStudentsCollection(students);
    const college = freshCollege();
    const terms = ["as", "asha", "asha r", "24pa1a05", "s1@x", "zzz"];
    let pageReads = 0;
    for (const search of terms) {
      const before = stats.docsRead;
      const res = await fetchStudentsPage(collection, base({ search }), { collegeId: college });
      const spent = stats.docsRead - before;
      if (search === terms[0]) expect(spent).toBe(60 + res.students.length); // the roster once + this page
      else pageReads += spent - res.students.length;
    }
    expect(pageReads).toBe(0); // no later term read the roster again
  });

  it("reads the roster again after the 30 s copy ends, and not before", async () => {
    const { collection, stats } = fakeStudentsCollection(world(2, 30));
    const college = freshCollege();
    await fetchStudentsPage(collection, base({ search: "a" }), { collegeId: college });
    const afterFirst = stats.docsRead;
    vi.setSystemTime(new Date(T0.getTime() + 29_000));
    const within = await fetchStudentsPage(collection, base({ search: "b" }), { collegeId: college });
    expect(stats.docsRead - afterFirst).toBe(within.students.length);
    vi.setSystemTime(new Date(T0.getTime() + 31_000));
    const before = stats.docsRead;
    const after = await fetchStudentsPage(collection, base({ search: "c" }), { collegeId: college });
    expect(stats.docsRead - before).toBe(30 + after.students.length);
  });

  it("a student added inside the 30 s is not a candidate until the copy ends (the accepted lag), then is", async () => {
    const students = world(3, 10);
    const { collection } = fakeStudentsCollection(students);
    const college = freshCollege();
    const first = await fetchStudentsPage(collection, base({ search: "" }), { collegeId: college });
    expect(first.total).toBe(10);
    students.push({ id: "late", data: { name: "Late Joiner", rollNumber: "24PA1A9999", department: "CSE", year: 1 } });
    expect((await fetchStudentsPage(collection, base({ search: "late" }), { collegeId: college })).total).toBe(0);
    vi.setSystemTime(new Date(T0.getTime() + 31_000));
    expect((await fetchStudentsPage(collection, base({ search: "late" }), { collegeId: college })).total).toBe(1);
  });
});

describe("what separates one candidate roster from another", () => {
  it("different departments, years, courses, statuses and sections read separately", async () => {
    const { collection, stats } = fakeStudentsCollection(world(4, 80));
    const college = freshCollege();
    const filters: Partial<StudentListQuery>[] = [
      { departments: ["CSE"] }, { departments: ["ECE"] }, { year: 2 }, { year: 3 }, { course: "B.Tech" }, { course: "M.Tech" },
      { status: "ACTIVE" }, { status: "DETAINED" }, { section: "A" }, { section: "B" },
    ];
    for (const f of filters) {
      const before = stats.docsRead;
      const res = await fetchStudentsPage(collection, base(f), { collegeId: college });
      expect(stats.docsRead - before, JSON.stringify(f)).toBeGreaterThanOrEqual(res.students.length); // each read its own candidates
      const plain = await fetchStudentsPage(collection, base(f));
      expect(ids(res)).toEqual(ids(plain));
      expect(res.total).toBe(plain.total);
    }
  });

  it("a filter that is applied in memory shares the pushed-down roster instead of reading its own", async () => {
    const { collection, stats } = fakeStudentsCollection(world(5, 80));
    const college = freshCollege();
    await fetchStudentsPage(collection, base({ departments: ["CSE"] }), { collegeId: college });
    const before = stats.docsRead;
    const res = await fetchStudentsPage(collection, base({ departments: ["CSE"], year: 2, status: "ACTIVE", search: "a", course: "B.Tech", section: "A" }), { collegeId: college });
    expect(stats.docsRead - before).toBe(res.students.length);
  });

  it("never shares a roster between colleges", async () => {
    const { collection, stats } = fakeStudentsCollection(world(6, 25));
    const a = freshCollege(); const b = freshCollege();
    await fetchStudentsPage(collection, base({ search: "x" }), { collegeId: a });
    const before = stats.docsRead;
    const res = await fetchStudentsPage(collection, base({ search: "x" }), { collegeId: b });
    expect(stats.docsRead - before).toBe(25 + res.students.length);
  });

  it("keys are unambiguous and carry the college", () => {
    const keys = [
      candidateRosterKey("c1", { kind: "departments", names: ["CSE", "ECE"] }),
      candidateRosterKey("c1", { kind: "departments", names: ["CSE|ECE"] }),
      candidateRosterKey("c1", { kind: "departments", names: ["CSE,ECE"] }),
      candidateRosterKey("c1", { kind: "year", year: 2 }),
      candidateRosterKey("c1", { kind: "course", course: "2" }),
      candidateRosterKey("c1", { kind: "status", status: "2" }),
      candidateRosterKey("c1", { kind: "section", section: "2" }),
      candidateRosterKey("c1", { kind: "all" }),
      candidateRosterKey("c2", { kind: "all" }),
      candidateRosterKey("c1|all", { kind: "all" }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    // The order of department names does not change the roster, so it does not change the key.
    expect(candidateRosterKey("c1", { kind: "departments", names: ["ECE", "CSE"] })).toBe(candidateRosterKey("c1", { kind: "departments", names: ["CSE", "ECE", "CSE"] }));
  });

  it("the pushed-down filter is chosen in the old order of preference", () => {
    const q = { departments: ["CSE"], year: 2, course: "B.Tech", status: "ACTIVE", section: "A" };
    expect(candidateScope(q)).toEqual({ kind: "departments", names: ["CSE"] });
    expect(candidateScope({ ...q, departments: [] })).toEqual({ kind: "year", year: 2 });
    expect(candidateScope({ ...q, departments: [], year: null })).toEqual({ kind: "course", course: "B.Tech" });
    expect(candidateScope({ ...q, departments: [], year: null, course: "" })).toEqual({ kind: "status", status: "ACTIVE" });
    expect(candidateScope({ ...q, departments: [], year: null, course: "", status: "" })).toEqual({ kind: "section", section: "A" });
    expect(candidateScope({ ...q, departments: [], year: null, course: "", status: "", section: "__unassigned__" })).toEqual({ kind: "all" });
    expect(candidateScope({ departments: Array.from({ length: 40 }, (_, i) => `D${i}`), year: null, course: "", status: "", section: "" })).toMatchObject({ kind: "departments" });
    expect((candidateScope({ departments: Array.from({ length: 40 }, (_, i) => `D${i}`), year: null, course: "", status: "", section: "" }) as { names: string[] }).names).toHaveLength(30);
  });
});

describe("answers are exactly the uncached ones", () => {
  it("matches the uncached path for random worlds and every kind of filter, page and order", async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed * 7);
      const { collection } = fakeStudentsCollection(world(seed, 20 + (seed % 5) * 20));
      const college = freshCollege();
      for (let k = 0; k < 8; k++) {
        const params = base({
          page: 1 + Math.floor(r() * 3), pageSize: pick(r, [10, 20, 30, 50]),
          search: pick(r, ["", "a", "asha", "24pa1a05", "s1@x.in", "nomatch", "r"]),
          departments: r() < 0.4 ? [pick(r, ["CSE", "ECE", "Civil"])] : r() < 0.15 ? ["CSE", "ECE"] : [],
          year: r() < 0.3 ? pick(r, [1, 2, 3, 4]) : null,
          years: r() < 0.2 ? [2, 3, 4] : undefined,
          course: r() < 0.25 ? "B.Tech" : "",
          status: r() < 0.25 ? pick(r, ["ACTIVE", "DETAINED"]) : "",
          section: r() < 0.3 ? pick(r, ["A", "B", "__unassigned__"]) : "",
          studentType: r() < 0.15 ? "Regular" : "",
          entry: r() < 0.2 ? pick(r, ["regular", "lateral"] as const) : undefined,
          mentor: r() < 0.25 ? pick(r, ["m1", "m2", "__none__"]) : "",
          rollFrom: r() < 0.2 ? "24PA1A0510" : "", rollTo: r() < 0.2 ? "24PA1A0560" : "",
          coreDepartment: r() < 0.1 ? "CSE" : undefined,
        });
        const cached = await fetchStudentsPage(collection, params, { collegeId: college });
        const plain = await fetchStudentsPage(collection, params);
        expect(ids(cached), `seed ${seed} #${k} ${JSON.stringify(params)}`).toEqual(ids(plain));
        expect(cached.total).toBe(plain.total);
        expect(cached.mentorOptions).toEqual(plain.mentorOptions);
        expect(cached.students).toEqual(plain.students);
      }
    }
  });

  it("pages in the list order and the last page holds the remainder", async () => {
    const { collection } = fakeStudentsCollection(Array.from({ length: 45 }, (_, i) => ({ id: `s${String(i).padStart(2, "0")}`, data: { name: `S ${i}`, rollNumber: `24A${String(44 - i).padStart(3, "0")}`, department: "Civil", year: 2 } })));
    const college = freshCollege();
    const p1 = await fetchStudentsPage(collection, base({ departments: ["Civil"], page: 1 }), { collegeId: college });
    const p3 = await fetchStudentsPage(collection, base({ departments: ["Civil"], page: 3 }), { collegeId: college });
    expect(p1.total).toBe(45);
    expect(ids(p1)[0]).toBe("s44"); // lowest Regd. No first
    expect(ids(p3)).toHaveLength(5);
    expect(ids(p3)[4]).toBe("s00");
  });
});

describe("the compact form", () => {
  it("round-trips every field the filters read, keeping what a student lacks absent", () => {
    const docs = [
      { id: "a", data: { name: "A", rollNumber: "R1", email: "a@x", year: 2, section: "A", secondaryDepartment: "CSE", course: "B.Tech", status: "ACTIVE", studentType: "Regular", admissionType: "Lateral Entry", mentorUid: "m1", mentorName: "M One" } },
      { id: "b", data: { name: "B" } },
      { id: "c", data: { name: null, year: "3", status: 7, mentorUid: "" } },
    ];
    const back = decodeRoster(JSON.parse(JSON.stringify(encodeRoster(docs))));
    expect(back[0]).toEqual(docs[0]);
    expect(back[1]).toEqual({ id: "b", data: { name: "B" } });
    expect(back[2]).toEqual({ id: "c", data: { year: "3", status: 7, mentorUid: "" } }); // a stored null reads the same as a missing field everywhere
  });

  it("is plain JSON and a fraction of the object form", () => {
    const students = world(9, 3000);
    const docs = students.map((s) => ({ id: s.id, data: s.data }));
    const compact = JSON.stringify(encodeRoster(docs)).length;
    const objects = JSON.stringify(docs).length;
    expect(compact).toBeLessThan(objects * 0.8);
  });
});

describe("a very large roster is read live, not stored", () => {
  it("answers correctly and reads the roster on every request", async () => {
    const students: FakeStudent[] = Array.from({ length: MAX_CACHED_CANDIDATES + 1 }, (_, i) => ({ id: `s${i}`, data: { name: `N${i}`, rollNumber: `R${String(i).padStart(6, "0")}`, department: "CSE", year: 1 } }));
    const { collection, stats } = fakeStudentsCollection(students);
    const college = freshCollege();
    const first = await fetchStudentsPage(collection, base({ search: "n5" }), { collegeId: college });
    const afterFirst = stats.docsRead;
    expect(afterFirst).toBe(students.length + first.students.length); // one read, not two
    const plain = await fetchStudentsPage(collection, base({ search: "n5" }));
    expect(ids(first)).toEqual(ids(plain));
    const before = stats.docsRead;
    await fetchStudentsPage(collection, base({ search: "n6" }), { collegeId: college });
    expect(stats.docsRead - before).toBeGreaterThanOrEqual(students.length); // read again (as before the cache), still correct
  });
});

describe("a failing shared cache never fails the list", () => {
  it("falls back to reading Firestore when the runtime cache throws on get and set", async () => {
    vi.resetModules();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VITEST", "");
    vi.doMock("@vercel/functions", () => ({ getCache: () => ({ get: async () => { throw new Error("cache down"); }, set: async () => { throw new Error("cache down"); }, expireTag: async () => { throw new Error("cache down"); } }) }));
    try {
      const { fetchStudentsPage: fetchPage } = await import("@/lib/students/paginatedList");
      const { collection, stats } = fakeStudentsCollection(world(11, 30));
      const res = await fetchPage(collection, base({ search: "a" }), { collegeId: freshCollege() });
      const plain = await fetchPage(collection, base({ search: "a" }));
      expect(ids(res)).toEqual(ids(plain));
      expect(res.total).toBe(plain.total);
      expect(stats.docsRead).toBeGreaterThan(30);
    } finally {
      vi.doUnmock("@vercel/functions");
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
