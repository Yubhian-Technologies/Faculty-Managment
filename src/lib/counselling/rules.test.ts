import { describe, expect, it } from "vitest";
import { counsellingPeriodsOn, groupByCounsellor, planSync, precheckAdd, type CounsellingStudent } from "./rules";

const st = (id: string, over: Partial<CounsellingStudent> = {}): CounsellingStudent => ({ id, name: id, rollNumber: id, status: "REGULAR", ...over });
const base = { enabled: true, subjectFound: true, sectionName: "CSE-A", cellOccupied: false, alreadyCounselling: false };

describe("groupByCounsellor", () => {
  it("groups active students by counsellor and lists the unassigned; exited students take no part", () => {
    const g = groupByCounsellor([
      st("1", { mentorUid: "u1", mentorName: "Ann" }), st("2", { mentorUid: "u1", mentorName: "Ann" }), st("3", { mentorUid: "u2", mentorName: "Bob" }),
      st("4"), st("5", { status: "DISCONTINUED", mentorUid: "u1" }), st("6", { status: "GRADUATED" }), st("7", { status: "DETAINED", mentorUid: "u2", mentorName: "Bob" }),
    ]);
    expect(g.active).toBe(5);
    expect(g.counsellors).toEqual([{ uid: "u1", name: "Ann", students: 2 }, { uid: "u2", name: "Bob", students: 2 }]);
    expect(g.unassigned.map((s) => s.id)).toEqual(["4"]);
  });
});

describe("precheckAdd", () => {
  const section = (students: CounsellingStudent[]) => groupByCounsellor(students);
  it("blocks with a reason, in order", () => {
    const some = section([st("1", { mentorUid: "u1" }), st("2")]);
    expect(precheckAdd({ ...base, enabled: false, section: some })).toMatchObject({ ok: false, code: "NOT_ENABLED" });
    expect(precheckAdd({ ...base, subjectFound: false, section: some })).toMatchObject({ ok: false, code: "NO_SUBJECT" });
    expect(precheckAdd({ ...base, alreadyCounselling: true, section: some })).toMatchObject({ ok: false, code: "ALREADY_COUNSELLING" });
    expect(precheckAdd({ ...base, cellOccupied: true, section: some })).toMatchObject({ ok: false, code: "CELL_OCCUPIED" });
    expect(precheckAdd({ ...base, section: section([]) })).toMatchObject({ ok: false, code: "NO_STUDENTS" });
    const none = precheckAdd({ ...base, section: section([st("1"), st("2")]) });
    expect(none).toMatchObject({ ok: false, code: "NO_COUNSELLORS" });
    expect(!none.ok && none.message).toMatch(/Assign counsellors/);
  });
  it("allows with the counts when some students have none", () => {
    expect(precheckAdd({ ...base, section: section([st("1", { mentorUid: "u1" }), st("2"), st("3", { mentorUid: "u2" })]) })).toEqual({ ok: true, counsellors: 2, students: 3, unassigned: 1 });
    expect(precheckAdd({ ...base, section: section([st("1", { mentorUid: "u1" })]) })).toEqual({ ok: true, counsellors: 1, students: 1, unassigned: 0 });
  });
});

describe("planSync", () => {
  const cells = [{ day: "TUE", periodNumber: 3 }, { day: "FRI", periodNumber: 3 }];
  it("adds the missing slots of every counsellor in every cell", () => {
    const p = planSync([{ id: "s1", counsellorUid: "u1", day: "TUE", periodNumber: 3 }], cells, ["u1", "u2"]);
    expect(p.add).toEqual([
      { counsellorUid: "u1", day: "FRI", periodNumber: 3 },
      { counsellorUid: "u2", day: "TUE", periodNumber: 3 }, { counsellorUid: "u2", day: "FRI", periodNumber: 3 },
    ]);
    expect(p.remove).toEqual([]);
  });
  it("removes slots of a counsellor with no students and of a cell that is gone", () => {
    const p = planSync(
      [{ id: "a", counsellorUid: "gone", day: "TUE", periodNumber: 3 }, { id: "b", counsellorUid: "u1", day: "MON", periodNumber: 1 }, { id: "c", counsellorUid: "u1", day: "TUE", periodNumber: 3 }],
      [{ day: "TUE", periodNumber: 3 }], ["u1"]
    );
    expect(p.remove.sort()).toEqual(["a", "b"]);
    expect(p.droppedCounsellors).toEqual(["gone"]);
    expect(p.add).toEqual([]);
  });
  it("is idempotent and does nothing with no cells", () => {
    const existing = [{ id: "x", counsellorUid: "u1", day: "TUE", periodNumber: 3 }, { id: "y", counsellorUid: "u1", day: "FRI", periodNumber: 3 }];
    expect(planSync(existing, cells, ["u1"])).toEqual({ add: [], remove: [], droppedCounsellors: [] });
    expect(planSync([], [], ["u1"])).toEqual({ add: [], remove: [], droppedCounsellors: [] });
  });
});

describe("counsellingPeriodsOn", () => {
  it("is off unless the college (or ALL) is listed", () => {
    expect(counsellingPeriodsOn("c1", "")).toBe(false);
    expect(counsellingPeriodsOn("c1", undefined)).toBe(false);
    expect(counsellingPeriodsOn("c1", "c2, c1")).toBe(true);
    expect(counsellingPeriodsOn("c1", "ALL")).toBe(true);
    expect(counsellingPeriodsOn("c1", "c2")).toBe(false);
  });
});
