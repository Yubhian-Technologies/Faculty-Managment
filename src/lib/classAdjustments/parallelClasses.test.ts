import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { invalidateClassAdjustmentCache } from "./inForce";
import { actOn, buildOptions, createAdjustment } from "./server";

// One faculty member teaches several classes in the SAME period (III CSE-C, III CSE-D and the two combined, all SPM):
// they could not be handed to ONE colleague, because the colleague then looked "busy" with the first one taken.

const C = "colleges/c1";
const TUE = "2026-10-06";
const asDb = (f: FakeFirestore) => f as unknown as FirebaseFirestore.Firestore;
const actor = { uid: "uA", name: "Asha", asHod: false };
const bala = { uid: "uB", name: "Bala", facultyId: "fB", hodDepartments: [] as string[] };
const slot = (over: Record<string, unknown>) => ({ day: "TUE", periodNumber: 4, courseId: "co1", year: 3, department: "CSE", ...over });

function seed(): Record<string, Record<string, unknown>> {
  const a = (id: string, f: string, sec: string, name: string, subj: string) => ({
    [`${C}/teachingAssignments/${id}`]: { facultyId: f, sectionId: sec, sectionName: name, subjectId: subj, subjectName: subj === "pe" ? "SPM" : "Cloud", courseId: "co1", year: 3, department: "CSE", semester: 5 },
  });
  const s = (id: string, f: string, asg: string, sec: string, subj: string) => ({
    [`${C}/timetableSlots/${id}`]: slot({ facultyId: f, assignmentId: asg, sectionId: sec, subjectId: subj, subjectName: subj === "pe" ? "SPM" : "Cloud" }),
  });
  return {
    [`${C}/facultyMembers/fA`]: { legalName: "Asha", department: "CSE", userUid: "uA" },
    [`${C}/facultyMembers/fB`]: { legalName: "Bala", department: "CSE", userUid: "uB" },
    [`${C}/courseYearTimings/co1_year3`]: { courseId: "co1", year: 3, collegeEndTime: "16:00", periods: [{ period: 4, startTime: "11:50", endTime: "12:40" }] },
    ...a("aC", "fA", "secC", "CSE-C", "pe"), ...a("aD", "fA", "secD", "CSE-D", "pe"), ...a("aCD", "fA", "secCD", "CSE-C + CSE-D", "pe"),
    ...a("bC", "fB", "secC", "CSE-C", "cl"), ...a("bD", "fB", "secD", "CSE-D", "cl"), ...a("bCD", "fB", "secCD", "CSE-C + CSE-D", "cl"),
    ...s("sC", "fA", "aC", "secC", "pe"), ...s("sD", "fA", "aD", "secD", "pe"), ...s("sCD", "fA", "aCD", "secCD", "pe"),
  };
}
const input = (slotId: string, to = "b" + slotId.slice(1)) => ({ kind: "ADJUST" as const, date: TUE, requesterFacultyId: "fA", slotId, toFacultyId: "fB", toAssignmentId: to });

const accepted = (fake: FakeFirestore) => [...fake.docs.entries()].filter(([k, v]) => k.startsWith(`${C}/classAdjustments/`) && (v as { status: string }).status === "ACCEPTED").length;

describe("several classes of one faculty member in the same period, to one colleague", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-05T04:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("the colleague can take every class of the period one after the other", async () => {
    const fake = new FakeFirestore(seed());
    const db = asDb(fake);
    for (const s of ["sC", "sD", "sCD"]) {
      const r = await createAdjustment(db, "c1", actor, input(s));
      await actOn(db, "c1", r.id, "ACCEPT", bala);
    }
    expect(accepted(fake)).toBe(3);
  });

  it("all three can be asked first and accepted afterwards, in any order", async () => {
    const fake = new FakeFirestore(seed());
    const db = asDb(fake);
    const ids = [] as string[];
    for (const s of ["sC", "sD", "sCD"]) ids.push((await createAdjustment(db, "c1", actor, input(s))).id);
    for (const id of [ids[2], ids[0], ids[1]]) await actOn(db, "c1", id, "ACCEPT", bala);
    expect(accepted(fake)).toBe(3);
  });

  it("options keep showing the colleague as free for the next class once one is taken", async () => {
    const fake = new FakeFirestore(seed());
    const db = asDb(fake);
    const r = await createAdjustment(db, "c1", actor, input("sC"));
    await actOn(db, "c1", r.id, "ACCEPT", bala);
    const d = (await buildOptions(db, "c1", "fA", TUE)).periods.find((p) => p.slotId === "sD")!;
    expect(d.candidates.find((c) => c.facultyId === "fB")?.busy).toBeNull();
  });

  it("a class of the colleague's OWN in that period is still a clash", async () => {
    const fake = new FakeFirestore({ ...seed(), [`${C}/timetableSlots/own`]: slot({ facultyId: "fB", assignmentId: "bC", sectionId: "secX", subjectId: "cl", subjectName: "Cloud", day: "TUE" }) });
    await expect(createAdjustment(asDb(fake), "c1", actor, input("sC"))).rejects.toThrow(/BALA is teaching Cloud/);
  });

  it("a class taken from SOMEBODY ELSE in the same period is still a clash", async () => {
    const docs = {
      ...seed(),
      [`${C}/facultyMembers/fC`]: { legalName: "Chitra", department: "CSE", userUid: "uC" },
      [`${C}/teachingAssignments/cE`]: { facultyId: "fC", sectionId: "secE", sectionName: "CSE-E", subjectId: "pe", subjectName: "SPM", courseId: "co1", year: 3, department: "CSE", semester: 5 },
      [`${C}/teachingAssignments/bE`]: { facultyId: "fB", sectionId: "secE", sectionName: "CSE-E", subjectId: "cl", subjectName: "Cloud", courseId: "co1", year: 3, department: "CSE", semester: 5 },
      [`${C}/timetableSlots/sE`]: slot({ facultyId: "fC", assignmentId: "cE", sectionId: "secE", subjectId: "pe", subjectName: "SPM" }),
    };
    const fake = new FakeFirestore(docs);
    const db = asDb(fake);
    const fromChitra = await createAdjustment(db, "c1", { uid: "uC", name: "Chitra", asHod: false }, { kind: "ADJUST", date: TUE, requesterFacultyId: "fC", slotId: "sE", toFacultyId: "fB", toAssignmentId: "bE" });
    await actOn(db, "c1", fromChitra.id, "ACCEPT", bala);
    await expect(createAdjustment(db, "c1", actor, input("sC"))).rejects.toThrow(/BALA is teaching Cloud/);
  });

  it("a colleague who teaches only one of the sections can take just that one", async () => {
    const docs = seed();
    delete docs[`${C}/teachingAssignments/bD`];
    const fake = new FakeFirestore(docs);
    const db = asDb(fake);
    await expect(createAdjustment(db, "c1", actor, input("sD"))).rejects.toThrow(/doesn't teach that section/);
    await expect(createAdjustment(db, "c1", actor, input("sC"))).resolves.toBeTruthy();
  });

  it("the same class cannot be handed over twice", async () => {
    const fake = new FakeFirestore(seed());
    const db = asDb(fake);
    await createAdjustment(db, "c1", actor, input("sC"));
    await expect(createAdjustment(db, "c1", actor, input("sC"))).rejects.toThrow(/already in an adjustment/);
  });
});
