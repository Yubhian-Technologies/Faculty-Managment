import { describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { clashingSlots, findColleagueMarks, findSharedSubmittedSession, isUntouchedDraft, labClashMessage, sharedSessionMessage } from "./labClash";

vi.mock("@/lib/students/labBatchMode", async (orig) => ({ ...(await orig<object>()), loadLabBatchModes: async () => new Map() }));

const types: Record<string, "THEORY" | "PRACTICAL"> = { phyLab: "PRACTICAL", chemLab: "PRACTICAL", maths: "THEORY", elective: "THEORY" };
const typeOf = (id: string) => types[id];
const mine = { assignmentId: "a1", subjectId: "phyLab", semester: 1 };

describe("clashingSlots", () => {
  it("another lab in the same period clashes", () => {
    expect(clashingSlots(mine, [{ assignmentId: "a2", subjectId: "chemLab", subjectName: "Chemistry Lab", semester: 1 }], typeOf)).toHaveLength(1);
  });
  it("the same lab shared by a second faculty is one class (no batches needed)", () => {
    expect(clashingSlots(mine, [{ assignmentId: "a3", subjectId: "phyLab", subjectName: "Physics Lab" }], typeOf)).toEqual([]);
  });
  it("its own assignment's slot never clashes", () => {
    expect(clashingSlots(mine, [{ assignmentId: "a1", subjectId: "phyLab", subjectName: "Physics Lab" }], typeOf)).toEqual([]);
  });
  it("two theory classes (electives) do not clash", () => {
    expect(clashingSlots({ assignmentId: "a1", subjectId: "maths" }, [{ assignmentId: "a2", subjectId: "elective", subjectName: "Elective" }], typeOf)).toEqual([]);
  });
  it("another semester's slot does not clash", () => {
    expect(clashingSlots(mine, [{ assignmentId: "a2", subjectId: "chemLab", subjectName: "Chemistry Lab", semester: 2 }], typeOf)).toEqual([]);
  });
  it("a subject of unknown type counts only through the other side", () => {
    expect(clashingSlots({ assignmentId: "a1", subjectId: "x" }, [{ assignmentId: "a2", subjectId: "y", subjectName: "Y" }], typeOf)).toEqual([]);
  });
});

describe("labClashMessage", () => {
  it("names the subjects and the class in-charge", () => {
    const m = labClashMessage("CSM-A", [{ assignmentId: "a2", subjectId: "chemLab", subjectName: "Chemistry Lab" }], "K Lavanya");
    expect(m).toContain("Divide this section into lab batches before marking this lab.");
    expect(m).toContain("Chemistry Lab also runs in this period for CSM-A");
    expect(m).toContain("The class in-charge (K Lavanya) divides the students on Lab Batches");
  });
  it("says the HOD sets the class in-charge when there is none", () => {
    expect(labClashMessage("ME", [], undefined)).toContain("the HOD sets the class in-charge first");
  });
});

describe("sharedSessionMessage", () => {
  it("names who is marking it", () => {
    expect(sharedSessionMessage("Idea Lab", "CS", "Dr. S Kumar")).toContain("Idea Lab for CS in this period is already being marked by Dr. S Kumar.");
  });
});

describe("findSharedSubmittedSession", () => {
  const baseSlot = { assignmentId: "a2", subjectId: "sub1", sectionId: "sec1", periodNumber: 3, labBatch: null };

  it("finds a SUBMITTED session by a co-faculty for the same section, subject, period and batch", () => {
    const match = findSharedSubmittedSession(baseSlot, [
      { assignmentId: "a1", subjectId: "sub1", sectionId: "sec1", periodNumber: 3, labBatch: null, status: "SUBMITTED", facultyName: "Dr. A" },
    ]);
    expect(match?.assignmentId).toBe("a1");
  });

  it("ignores DRAFT sessions, other lab batches, other periods, and elective batches", () => {
    const sessions = [
      { assignmentId: "a1", subjectId: "sub1", sectionId: "sec1", periodNumber: 3, labBatch: null, status: "DRAFT", facultyName: "Dr. A" },
      { assignmentId: "a3", subjectId: "sub1", sectionId: "sec1", periodNumber: 3, labBatch: "B1", status: "SUBMITTED", facultyName: "Dr. B" },
      { assignmentId: "a4", subjectId: "sub1", sectionId: "sec1", periodNumber: 4, labBatch: null, status: "SUBMITTED", facultyName: "Dr. C" },
    ];
    expect(findSharedSubmittedSession(baseSlot, sessions)).toBeUndefined();
    expect(findSharedSubmittedSession({ ...baseSlot, electiveBatch: "E1" }, [
      { assignmentId: "a1", subjectId: "sub1", sectionId: "sec1", periodNumber: 3, labBatch: null, status: "SUBMITTED" },
    ])).toBeUndefined();
  });
});

describe("findColleagueMarks", () => {
  const posted = [{ assignmentId: "a1", subjectId: "seminar", sectionId: "eeeA", periodNumber: 7, status: "SUBMITTED", facultyName: "Vijetha" }];
  let reads = 0;
  const query = { where: () => query, select: () => query, get: async () => { reads++; return { docs: posted.map((d) => ({ data: () => d })) }; } };
  const db = { collection: () => ({ doc: () => ({ collection: () => query }) }) } as unknown as Firestore;
  const slot = (over: Record<string, unknown>) => ({ slot: { assignmentId: "a2", subjectId: "seminar", sectionId: "eeeA", periodNumber: 7, facultyId: "f2", day: "THU" as const, ...over } });
  const find = (periods: ReturnType<typeof slot>[], own = periods.map(() => false)) => findColleagueMarks(db, "c1", "2026-12-17", periods, own);

  it("a co-faculty's period is marked by the one who posted", async () => {
    const [a, b] = await find([slot({}), slot({ assignmentId: "a3", facultyId: "f3" })]);
    expect(a?.facultyName).toBe("Vijetha");
    expect(b?.facultyName).toBe("Vijetha");
  });
  it("another subject or period is still theirs to post", async () => {
    expect(await find([slot({ subjectId: "maths" }), slot({ periodNumber: 8 })])).toEqual([undefined, undefined]);
  });
  it("another lab batch is still theirs to post", async () => {
    expect(await find([slot({ labBatch: "Batch 2", batchPinned: true })])).toEqual([undefined]);
  });
  it("counselling is never covered by another counsellor, and reads nothing", async () => {
    reads = 0;
    expect(await find([slot({ counsellorUid: "u2" })])).toEqual([undefined]);
    expect(reads).toBe(0);
  });
  it("a period they posted themselves reads nothing", async () => {
    reads = 0;
    expect(await find([slot({})], [true])).toEqual([undefined]);
    expect(reads).toBe(0);
  });
});

describe("isUntouchedDraft", () => {
  const now = new Date("2026-12-19T11:00:00Z");
  const old = new Date("2026-12-19T10:43:00Z");
  const blank = [{ status: null }, { status: null }];
  it("an opened sheet with nobody marked, left for a while, can be taken over", () => {
    expect(isUntouchedDraft({ status: "DRAFT", presentCount: 0, entries: blank, updatedAt: old }, now)).toBe(true);
  });
  it("a sheet just opened still belongs to its opener", () => {
    expect(isUntouchedDraft({ status: "DRAFT", presentCount: 0, entries: blank, updatedAt: new Date("2026-12-19T10:58:00Z") }, now)).toBe(false);
  });
  it("any mark keeps it with the faculty who made it", () => {
    expect(isUntouchedDraft({ status: "DRAFT", presentCount: 0, entries: [{ status: "ABSENT" }, { status: null }], updatedAt: old }, now)).toBe(false);
    expect(isUntouchedDraft({ status: "DRAFT", presentCount: 3, entries: blank, updatedAt: old }, now)).toBe(false);
  });
  it("a submitted sheet is never taken over", () => {
    expect(isUntouchedDraft({ status: "SUBMITTED", presentCount: 0, entries: blank, updatedAt: old }, now)).toBe(false);
  });
});
