import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

vi.mock("@/lib/audit/writeAuditLog", () => ({ writeAuditLog: vi.fn(async () => undefined) }));
import { releaseDetainedStudents } from "./detainedSweep";

const C = "colleges/c1";
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

const seed = () => new FakeFirestore({
  [`${C}/courseYearTimings/co1_year2`]: {
    courseId: "co1", year: 2,
    semesters: [{ semester: 3, startDate: d("2026-07-01"), classWorkStart: d("2026-07-06"), classWorkEnd: d("2026-11-21"), endDate: d("2026-12-12"), academicYear: "2026-27" }],
  },
  // Detained in class work: stays until 21/11.
  [`${C}/students/s1`]: { status: "DETAINED", name: "Anil", department: "IT", year: 2, section: "A", courseId: "co1", detainedUntil: "2026-11-21" },
  // Detained before the field existed, on 01/10 (class work) -> worked out as 21/11.
  [`${C}/students/s2`]: { status: "DETAINED", name: "Bala", department: "IT", year: 2, section: "B", courseId: "co1", detainedAt: d("2026-10-01") },
  // Already out of the section.
  [`${C}/students/s3`]: { status: "DETAINED", name: "Chitra", department: "IT", year: 2, section: "", courseId: "co1", detainedUntil: "2026-11-21" },
  [`${C}/students/s4`]: { status: "REGULAR", name: "Devi", department: "IT", year: 2, section: "A", courseId: "co1" },
});

describe("detained students leave their section after Class-Work End", () => {
  it("keeps them in the section on the last class-work day", async () => {
    const db = seed() as unknown as FirebaseFirestore.Firestore;
    expect(await releaseDetainedStudents(db, "c1", new Date("2026-11-21T06:00:00Z"))).toEqual([]);
    const s2 = (await db.collection("colleges").doc("c1").collection("students").doc("s2").get()).data();
    expect(s2?.detainedUntil).toBe("2026-11-21"); // older record stamped
    expect(s2?.section).toBe("B");
  });
  it("takes them out the day after, once; a dry run writes nothing", async () => {
    const db = seed() as unknown as FirebaseFirestore.Firestore;
    const at = new Date("2026-11-23T06:00:00Z");
    expect((await releaseDetainedStudents(db, "c1", at, { dryRun: true })).map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    expect((await db.collection("colleges").doc("c1").collection("students").doc("s1").get()).data()?.section).toBe("A");
    expect((await releaseDetainedStudents(db, "c1", at)).map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    const s1 = (await db.collection("colleges").doc("c1").collection("students").doc("s1").get()).data();
    expect(s1).toMatchObject({ section: "", labBatch: "", status: "DETAINED", department: "IT", year: 2 });
    expect((await db.collection("colleges").doc("c1").collection("students").doc("s4").get()).data()?.section).toBe("A");
    expect(await releaseDetainedStudents(db, "c1", at)).toEqual([]);
  });
});
