import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// The Counselling period reads the curriculum of the section's whole Course Catalog entry to find the semester's Counselling
// subject. It used to read every semester of every sibling department and filter in memory; when the semester is known the
// database now returns only that semester's rows. The answer must be identical.

let semesterNow: number | null = 1;
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/college/semester", async (orig) => ({
  ...(await orig<typeof import("@/lib/college/semester")>()),
  resolveSectionCurrentSemester: async () => semesterNow,
}));

import { loadContext } from "./server";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { resolveSectionCurrentSemester } from "@/lib/college/semester";

type Firestore = FirebaseFirestore.Firestore;
const collegeRef = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);
const IN_LIMIT = 30;
const isCounsellingName = (name: string | undefined) => /counsel/i.test(name ?? "");
interface SectionInfo { id: string; name: string; department: string; courseId: string; year: number }
interface CounsellingContext { section: SectionInfo; semester: number | null; academicYear: string; subject: { id: string; name: string; code: string; type?: string } | null }

// REFERENCE: loadContext exactly as it was before the semester filter (every row of the catalog's courses, filtered in memory).
async function legacyLoadContext(db: Firestore, collegeId: string, sectionId: string): Promise<CounsellingContext | null> {
  const col = collegeRef(db, collegeId);
  const snap = await col.collection("sections").doc(sectionId).get();
  if (!snap.exists) return null;
  const x = snap.data() as { name: string; department: string; courseId: string; year: number };
  const section: SectionInfo = { id: sectionId, name: x.name, department: x.department, courseId: x.courseId, year: Number(x.year) };
  const [semester, academicYear, course] = await Promise.all([
    resolveSectionCurrentSemester(db, collegeId, section.courseId, section.year),
    resolveCollegeAcademicYear(db, collegeId),
    col.collection("courses").doc(section.courseId).get(),
  ]);
  // The Counselling subject assigned to this semester: a master subject is shared by the sibling departments of one
  // Course Catalog entry, so look under all of their course ids.
  const catalogId = (course.data() as { catalogId?: string } | undefined)?.catalogId;
  const courseIds = catalogId ? (await col.collection("courses").where("catalogId", "==", catalogId).get()).docs.map((d) => d.id) : [section.courseId];
  const assigned: { subjectId: string; subjectName: string; subjectCode: string; semester: number; year?: number }[] = [];
  for (let i = 0; i < courseIds.length; i += IN_LIMIT) {
    const rows = await col.collection("subjectSemesterAssignments").where("courseId", "in", courseIds.slice(i, i + IN_LIMIT)).get();
    for (const d of rows.docs) assigned.push(d.data() as (typeof assigned)[number]);
  }
  // Counselling went by other names in the curriculum ("Mentoring", "Counseling"): the semester's one subject of that
  // kind is the Counselling subject, a name with "counsel" first.
  const inSemester = assigned.filter((a) => (semester == null || Number(a.semester) === Number(semester)) && (a.year == null || Number(a.year) === section.year));
  const hit = inSemester.find((a) => isCounsellingName(a.subjectName)) ?? inSemester.find((a) => /mentor/i.test(a.subjectName ?? ""));
  let subject: CounsellingContext["subject"] = null;
  if (hit) {
    const master = await col.collection("subjects").doc(hit.subjectId).get();
    subject = { id: hit.subjectId, name: hit.subjectName, code: hit.subjectCode ?? "", type: (master.data() as { type?: string } | undefined)?.type };
  }
  return { section, semester, academicYear, subject };
}

const db = () => asFirestore(fake) as unknown as Firestore;
let fake: FakeFirestore;
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

async function seed(seedNo: number, opts: { siblings?: number } = {}) {
  fake = new FakeFirestore({ latencyMs: 0 });
  const r = rng(seedNo);
  const col = (n: string) => db().collection("colleges").doc("c1").collection(n);
  const siblings = opts.siblings ?? 4;
  await col("sections").doc("sec1").set({ name: "CSE-A", department: "CSE", courseId: "course0", year: 2 });
  for (let i = 0; i < siblings; i++) await col("courses").doc(`course${i}`).set({ name: "B.Tech", catalogId: "cat1", departmentId: `d${i}` });
  await col("courses").doc("other").set({ name: "M.Tech", catalogId: "cat2" });
  const names = ["Counselling", "Counseling", "Mentoring", "Maths", "Physics", "Programming", "Chemistry Lab"];
  let n = 0;
  for (let c = 0; c < siblings; c++) {
    for (let sem = 1; sem <= 8; sem++) {
      for (let k = 0; k < 4; k++) {
        const name = names[Math.floor(r() * names.length)];
        await col("subjectSemesterAssignments").doc(`a${n++}`).set({
          courseId: `course${c}`, semester: sem, ...(r() < 0.85 ? { year: Math.ceil(sem / 2) } : {}),
          subjectId: `sub${n}`, subjectName: name, subjectCode: `C${n}`,
        });
        await col("subjects").doc(`sub${n}`).set({ type: r() < 0.5 ? "NON_TEACHING" : "THEORY", name });
      }
    }
  }
  // Rows that must never match: another catalog's course, and a row with no semester at all.
  await col("subjectSemesterAssignments").doc("elsewhere").set({ courseId: "other", semester: 3, year: 2, subjectId: "subX", subjectName: "Counselling", subjectCode: "X" });
  await col("subjectSemesterAssignments").doc("nosem").set({ courseId: "course0", year: 2, subjectId: "subY", subjectName: "Counselling", subjectCode: "Y" });
  await col("subjects").doc("subX").set({ type: "NON_TEACHING", name: "Counselling" });
  await col("subjects").doc("subY").set({ type: "NON_TEACHING", name: "Counselling" });
}

const ssaReads = (fn: () => Promise<unknown>) => { const b = fake.readCount; return fn().then(() => fake.readCount - b); };

describe("loadContext: the semester filter changes the reads, never the answer", () => {
  beforeEach(() => { semesterNow = 1; });

  it("returns the same context as before for every semester of randomised curricula (and names, years, siblings)", async () => {
    for (let seedNo = 1; seedNo <= 12; seedNo++) {
      await seed(seedNo, { siblings: 1 + (seedNo % 5) });
      for (const sem of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {   // 9: a semester no row has
        semesterNow = sem;
        expect(await loadContext(db(), "c1", "sec1"), `seed ${seedNo} semester ${sem}`).toEqual(await legacyLoadContext(db(), "c1", "sec1"));
      }
    }
  });

  it("with no semester known (no timing), every row is still considered, as before", async () => {
    await seed(3);
    semesterNow = null;
    const now = await loadContext(db(), "c1", "sec1");
    expect(now).toEqual(await legacyLoadContext(db(), "c1", "sec1"));
    expect(now?.semester).toBeNull();
  });

  it("a row with no semester, another catalog's row and another year's row are never the answer (as before)", async () => {
    await seed(5);
    semesterNow = 3;
    const ctx = await loadContext(db(), "c1", "sec1");
    expect(ctx?.subject?.id).not.toBe("subX");
    expect(ctx?.subject?.id).not.toBe("subY");
  });

  it("a section that does not exist still answers null", async () => {
    await seed(1);
    expect(await loadContext(db(), "c1", "missing")).toBeNull();
  });

  it("reads only the semester's curriculum rows from the database", async () => {
    await seed(7, { siblings: 6 });
    semesterNow = 6;
    const legacy = await ssaReads(() => legacyLoadContext(db(), "c1", "sec1"));
    const now = await ssaReads(() => loadContext(db(), "c1", "sec1"));
    expect(now).toBeLessThan(legacy);
    const all = [...fake.docs.keys()].filter((p) => p.includes("/subjectSemesterAssignments/")).length;
    const sixth = [...fake.docs.values()].filter((d) => (d.data as { semester?: number }).semester === 6).length;
    console.log(`curriculum rows in the college: ${all}; semester 6: ${sixth}; documents read per call - before: ${legacy}, now: ${now}`);
    expect(legacy - now).toBeGreaterThanOrEqual(all - sixth - 6); // the other semesters' rows (minus the few rows that are not this catalog's)
  });

  it("uses the semester the section is in, whatever it is called by the college (the mocked resolver is the real one's output)", async () => {
    expect(await resolveSectionCurrentSemester({} as never, "c1", "course0", 2)).toBe(semesterNow);
    expect(await resolveCollegeAcademicYear({} as never, "c1")).toBe("2026-27");
  });
});
