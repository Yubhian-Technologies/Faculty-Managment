import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { getSectionStudentCounts, invalidateSectionCountCache } from "./sectionCounts";

type Student = { id: string; department: string; section: string; year: number; secondaryDepartment?: string; courseId?: string };

function fakeDb(students: Student[], reads: { n: number }) {
  const students$ = { get: async () => { reads.n += 1; return { docs: students.map((s) => ({ id: s.id, data: () => s })) }; }, where: (f: keyof Student, op: string, vals: string[]) => ({ get: async () => { reads.n += 1; return { docs: students.filter((s) => vals.includes(String(s[f] ?? ""))).map((s) => ({ id: s.id, data: () => s })) }; } }) };
  return { collection: () => ({ doc: () => ({ collection: () => students$ }) }) } as unknown as Firestore;
}

describe("getSectionStudentCounts", () => {
  const students: Student[] = [
    { id: "1", department: "CSE", section: "A", year: 2, courseId: "c" },
    { id: "2", department: "CSE", section: "A", year: 2, courseId: "c" },
    { id: "3", department: "BS", section: "B", year: 1, secondaryDepartment: "ECE", courseId: "c" },
  ];

  it("counts per department, section, year, cross-listing and course", async () => {
    invalidateSectionCountCache();
    const m = await getSectionStudentCounts(fakeDb(students, { n: 0 }), "c1", ["CSE", "BS", "ECE"]);
    expect(m.get("CSE|A|2||c")).toBe(2);
    expect(m.get("BS|B|1|ece|c")).toBe(1);
  });

  it("shares one scan between callers until a write invalidates it", async () => {
    invalidateSectionCountCache();
    const reads = { n: 0 };
    const db = fakeDb(students, reads);
    await getSectionStudentCounts(db, "c1", ["CSE"]);
    const first = reads.n;
    await getSectionStudentCounts(db, "c1", ["CSE"]);
    await getSectionStudentCounts(db, "c1", ["CSE"]);
    expect(reads.n).toBe(first);
    invalidateSectionCountCache("c1");
    await getSectionStudentCounts(db, "c1", ["CSE"]);
    expect(reads.n).toBe(first * 2);
  });
});

// ── one college-wide scan answers every department list ─────────────────────────────────────────────────────────
// The Sections list is asked with a different department list by each caller (an HOD, the Principal, a year or a course
// filter). The count used to be read and cached once per list, so the same students were read again for each one. It is
// now read once per college and filtered per request; the answer must stay exactly what the per-list read gave.

/** The count exactly as it was worked out before (two queries per list, primary first, a student counted once). */
function legacyCount(students: Student[], names: string[]): Map<string, number> {
  const out = new Map<string, number>();
  const counted = new Set<string>();
  for (const s of students.filter((x) => names.includes(String(x.department ?? "")))) {
    if (counted.has(s.id)) continue;
    counted.add(s.id);
    const key = `${s.department ?? ""}|${s.section ?? ""}|${s.year ?? 0}|${(s.secondaryDepartment ?? "").toLowerCase()}|${s.courseId ?? ""}`;
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  for (const s of students.filter((x) => names.includes(String(x.secondaryDepartment ?? "")))) {
    if (counted.has(s.id)) continue;
    counted.add(s.id);
    const key = `${s.secondaryDepartment ?? ""}|${s.section ?? ""}|${s.year ?? 0}|${""}|${s.courseId ?? ""}`;
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/** A database that counts DOCUMENTS read (the unit Firestore bills), for both a plain collection read and a filtered one. */
function countingDb(students: Student[], reads: { docs: number; queries: number }) {
  const read = (rows: Student[]) => { reads.queries += 1; reads.docs += rows.length; return { docs: rows.map((s) => ({ id: s.id, data: () => s })) }; };
  const students$ = {
    get: async () => read(students),
    select: () => students$,
    where: (f: keyof Student, _op: string, vals: string[]) => ({ get: async () => read(students.filter((s) => vals.includes(String(s[f] ?? "")))) }),
  };
  return { collection: () => ({ doc: () => ({ collection: () => students$ }) }) } as unknown as Firestore;
}

function randomStudents(n: number, seed: number): Student[] {
  let x = seed;
  const rnd = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const depts = ["BS", "CSE", "ECE", "EEE", "MECH", "BS-ENGLISH"];
  const out: Student[] = [];
  for (let i = 0; i < n; i++) {
    const s: Student = { id: `s${i}`, department: pick(depts), section: pick(["A", "B", "C", ""]), year: pick([1, 2, 3, 4]) };
    if (rnd() < 0.45) s.secondaryDepartment = pick(["CSE", "ECE", "cse", "EEE", "Ece"]); // shared first year; mixed case as stored
    if (rnd() < 0.8) s.courseId = pick(["c1", "c2"]);
    if (rnd() < 0.05) (s as { department: string | undefined }).department = undefined; // a record with no department
    out.push(s);
  }
  return out;
}

describe("getSectionStudentCounts: one scan per college", () => {
  it("gives exactly the per-list answer for many department lists (shared first year, mixed case, gaps)", async () => {
    const students = randomStudents(400, 7);
    const lists = [["CSE"], ["BS"], ["BS", "CSE"], ["ECE", "EEE"], ["CSE", "ECE", "EEE", "MECH"], ["BS-ENGLISH", "CSE"], ["MECH"], ["NONE"], ["BS", "CSE", "ECE", "EEE", "MECH", "BS-ENGLISH"], ["cse"], ["ECE"]];
    for (const names of lists) {
      invalidateSectionCountCache();
      const got = await getSectionStudentCounts(countingDb(students, { docs: 0, queries: 0 }), "c1", names);
      const want = legacyCount(students, names);
      expect([...got.entries()].sort()).toEqual([...want.entries()].sort());
    }
  });

  it("reads the students once for every department list of the college", async () => {
    const students = randomStudents(300, 3);
    invalidateSectionCountCache();
    const reads = { docs: 0, queries: 0 };
    const db = countingDb(students, reads);
    await getSectionStudentCounts(db, "c1", ["CSE"]);
    const afterFirst = reads.docs;
    await getSectionStudentCounts(db, "c1", ["ECE", "EEE"]);
    await getSectionStudentCounts(db, "c1", ["BS", "CSE", "MECH"]);
    await getSectionStudentCounts(db, "c1", ["BS-ENGLISH"]);
    expect(reads.docs).toBe(afterFirst);
    expect(afterFirst).toBeLessThanOrEqual(students.length); // each student document once, never twice
  });

  it("never mixes two colleges", async () => {
    invalidateSectionCountCache();
    const a: Student[] = [{ id: "1", department: "CSE", section: "A", year: 2, courseId: "c" }];
    const b: Student[] = [{ id: "2", department: "CSE", section: "A", year: 2, courseId: "c" }, { id: "3", department: "CSE", section: "A", year: 2, courseId: "c" }];
    expect((await getSectionStudentCounts(countingDb(a, { docs: 0, queries: 0 }), "ca", ["CSE"])).get("CSE|A|2||c")).toBe(1);
    expect((await getSectionStudentCounts(countingDb(b, { docs: 0, queries: 0 }), "cb", ["CSE"])).get("CSE|A|2||c")).toBe(2);
  });

  it("a write that clears the cache makes every list read again", async () => {
    const students = randomStudents(50, 11);
    invalidateSectionCountCache();
    const reads = { docs: 0, queries: 0 };
    const db = countingDb(students, reads);
    await getSectionStudentCounts(db, "c1", ["CSE"]);
    const first = reads.docs;
    invalidateSectionCountCache("c1");
    await getSectionStudentCounts(db, "c1", ["ECE"]);
    expect(reads.docs).toBe(first * 2);
  });
});
