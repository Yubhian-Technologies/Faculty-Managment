import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { feeDashboardFor, feeViewerScope } from "./dashboardServer";
import { recompute } from "./rules";

// Role-wise Fee Dashboard: a class in-charge gets only the students of their own section(s); a faculty member who
// is in-charge of nothing gets no section; Principal / VP see everyone.
const C = "colleges/c1";
const plan = [{ no: 1, label: "Full Fee", dueDate: "", percent: 100 }];
const acct = (id: string, studentId: string, section: string, department: string) => {
  const base = { heads: [{ headId: "t", name: "Tuition", amount: 50000, frCovered: false, bankAccountId: null, bankAccountName: "", govt: 0, concession: 0, student: 50000 }], funding: "NFR" as const, concessions: [], paid: 0, plan };
  return {
    id, academicYear: "2026-27", studentId, rollNumber: id, name: id, department, section, year: 1, courseId: "co1", courseKey: "btech", courseName: "B.Tech",
    batch: "2026-2030", admissionType: "CONVENOR", category: "A", structureId: "x", govtReceived: 0, rev: 1, createdAt: "", updatedAt: "", updatedByName: "", ...base, ...recompute(base),
  };
};
const seed = () => new FakeFirestore({
  [`${C}/facultyMembers/f1`]: { userUid: "u1", name: "In-charge" },
  [`${C}/sections/s1`]: { name: "CSE-A", department: "CSE", year: 1, facultyInchargeUid: "f1" },
  [`${C}/sections/s2`]: { name: "CSE-B", department: "CSE", year: 1, facultyInchargeUid: "other" },
  [`${C}/students/a`]: { name: "A", section: "CSE-A", department: "CSE", year: 1 },
  [`${C}/students/b`]: { name: "B", section: "CSE-A", department: "BASIC SCIENCE", secondaryDepartment: "CSE", year: 1 },
  [`${C}/students/c`]: { name: "C", section: "CSE-B", department: "CSE", year: 1 },
  [`${C}/students/d`]: { name: "D", section: "CSE-A", department: "ECE", year: 1 }, // another branch's CSE-A
  [`${C}/studentFees/2026-27__a`]: acct("2026-27__a", "a", "CSE-A", "CSE"),
  [`${C}/studentFees/2026-27__b`]: acct("2026-27__b", "b", "CSE-A", "BASIC SCIENCE"),
  [`${C}/studentFees/2026-27__c`]: acct("2026-27__c", "c", "CSE-B", "CSE"),
  [`${C}/studentFees/2026-27__d`]: acct("2026-27__d", "d", "CSE-A", "ECE"),
}) as unknown as FirebaseFirestore.Firestore;

describe("role-wise fee dashboard scope", () => {
  it("class in-charge: only their section's students (core department counts), rows by section", async () => {
    const db = seed();
    const scope = await feeViewerScope(db, { collegeId: "c1", uid: "u1", role: "PANEL_MEMBER" });
    expect(scope.kind).toBe("INCHARGE");
    expect(scope.sections.map((s) => s.name)).toEqual(["CSE-A"]);
    const d = await feeDashboardFor(db, "c1", { academicYear: "2026-27" }, { accept: scope.accept, limited: true, bySection: true });
    expect(d.totals.students).toBe(2);
    expect(d.balances.map((b) => b.rollNumber).sort()).toEqual(["2026-27__a", "2026-27__b"]);
    expect(d.byBranch.map((b) => b.key)).toEqual(["CSE-A"]);
  });
  it("a faculty member in-charge of nothing has no sections and no students", async () => {
    const db = seed();
    const scope = await feeViewerScope(db, { collegeId: "c1", uid: "nobody", role: "PANEL_MEMBER" });
    expect(scope.sections).toEqual([]);
    const d = await feeDashboardFor(db, "c1", { academicYear: "2026-27" }, { accept: scope.accept, limited: true, bySection: true });
    expect(d.totals.students).toBe(0);
  });
  it("Principal / VP: the whole college", async () => {
    const db = seed();
    const scope = await feeViewerScope(db, { collegeId: "c1", uid: "p", role: "PRINCIPAL" });
    expect(scope.kind).toBe("COLLEGE");
    const d = await feeDashboardFor(db, "c1", { academicYear: "2026-27" }, { limited: true });
    expect(d.totals.students).toBe(4);
    expect(d.online.success).toBe(0);
  });
});
