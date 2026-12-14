import { describe, expect, it } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { changesOf, extractRegdNos, planHostellerList, type ListStudent } from "./hostellerList";
import { applyHostellerList, listRuns, undoHostellerRun } from "./hostellerListServer";

const student = (id: string, over: Partial<ListStudent> = {}): ListStudent => ({
  id, roll: id, name: id, course: "B.Tech", year: 2, classLabel: "", status: "REGULAR", hosteller: undefined, ...over,
});
const scope = { years: [2, 3, 4], courses: ["B.Tech"] };

describe("planHostellerList", () => {
  it("lists become Yes, everyone else in scope No", () => {
    const plan = planHostellerList(
      [student("24A1", { hosteller: false }), student("24A2", { hosteller: true }), student("24A3"), student("24A4", { hosteller: false })],
      ["24-a1"],
      scope
    );
    expect(plan.rows).toHaveLength(4);
    expect(changesOf(plan).map((c) => [c.studentId, c.to])).toEqual([["24A1", true], ["24A2", false], ["24A3", false]]);
    expect(plan.groups[0]).toMatchObject({ students: 4, listed: 1, toYes: 1, toNo: 2, unchanged: 1 });
  });

  it("leaves out other years and courses, exited students and students with no Regd. No", () => {
    const plan = planHostellerList(
      [
        student("24A1"),
        student("25A1", { year: 1 }),
        student("24M1", { course: "M.Tech" }),
        student("24D1", { status: "DISCONTINUED" }),
        student("x", { roll: "" }),
      ],
      ["24A1", "25A1", "24D1", "99ZZ"],
      scope
    );
    expect(changesOf(plan).map((c) => c.studentId)).toEqual(["24A1"]);
    expect(plan.noRoll).toHaveLength(1);
    expect(plan.unmatched.map((u) => u.reason)).toEqual(["OTHER_SCOPE", "DISCONTINUED", "NOT_FOUND"]);
  });

  it("blocks a ticked year with nobody in the list", () => {
    const plan = planHostellerList([student("24A1"), student("23A1", { year: 3, hosteller: true })], ["24A1"], scope);
    expect(plan.blocked).toEqual([{ course: "B.Tech", year: 3 }]);
  });
});

describe("extractRegdNos", () => {
  it("reads every tab, below any title rows, and reports a tab with no Regd. No column", () => {
    const out = extractRegdNos([
      { name: "II", rows: [["HOSTEL LIST 2026"], ["S.No", "Regd. No", "Name"], ["1", "24PA1A0501", "A"], ["2", "", "B"], ["", "Total", ""]] },
      { name: "III", rows: [["S.No", "Roll Number"], ["1", "23PA1A0502"]] },
      { name: "Notes", rows: [["hello"]] },
    ]);
    expect(out.rolls).toEqual(["24PA1A0501", "23PA1A0502"]);
    expect(out.skipped).toEqual(["Notes"]);
  });
});

describe("apply and undo", () => {
  const seed = () =>
    fakeFs({
      "colleges/c1/students/a": { rollNumber: "24A1", name: "A", course: "B.Tech", year: 2, hosteller: false },
      "colleges/c1/students/b": { rollNumber: "24A2", name: "B", course: "B.Tech", year: 2 },
    });
  const input = { rolls: ["24A1"], scope: { years: [2], courses: ["B.Tech"] }, fileName: "x.xlsx", actor: { uid: "u", name: "Office" } };

  it("writes only hosteller, and undo restores it exactly", async () => {
    const { db, firestore } = seed();
    const { runId } = await applyHostellerList(firestore, "c1", { ...input, expected: { toYes: 1, toNo: 1 } });
    expect(db.get("colleges/c1/students/a")?.hosteller).toBe(true);
    expect(db.get("colleges/c1/students/b")?.hosteller).toBe(false);
    expect(await undoHostellerRun(firestore, "c1", runId)).toEqual({ restored: 2, skipped: 0 });
    expect(db.get("colleges/c1/students/a")?.hosteller).toBe(false);
    expect(db.get("colleges/c1/students/b")).not.toHaveProperty("hosteller");
    expect((await listRuns(firestore, "c1"))[0].undone).toBe(true);
  });

  it("refuses when the figures differ from the preview, writing nothing", async () => {
    const { db, firestore } = seed();
    await expect(applyHostellerList(firestore, "c1", { ...input, expected: { toYes: 1, toNo: 0 } })).rejects.toMatchObject({ status: 409 });
    expect(db.writeLog).toEqual([]);
  });
});
