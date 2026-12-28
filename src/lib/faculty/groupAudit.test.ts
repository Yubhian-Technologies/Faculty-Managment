import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { auditFacultyGroups } from "./groupAudit";

const C = "colleges/c1";
const day = (iso: string) => ({ toDate: () => new Date(`${iso}T06:00:00Z`) });

const seed = () => new FakeFirestore({
  [`${C}/facultyMembers/reg`]: { legalName: "Regular", department: "CSE", employeeCategory: "REGULAR", status: "ACTIVE", userUid: "u0" },
  [`${C}/facultyMembers/old`]: { legalName: "Old Record", department: "CSE", employmentType: "VISITING", status: "ACTIVE" },
  [`${C}/facultyMembers/adj`]: { legalName: "Adjunct", department: "CSE", designation: "ADJUNCT_FACULTY", employeeCategory: "REGULAR", status: "ACTIVE" },
  [`${C}/facultyMembers/vis`]: { legalName: "Visitor", department: "CSE", employeeCategory: "VISITING", status: "ACTIVE", userUid: "u1" },
  [`${C}/facultyMembers/gone`]: { legalName: "Gone", employeeCategory: "VISITING", status: "RESIGNED" },
  [`${C}/users/u1`]: { role: "PANEL_MEMBER" },
  [`${C}/teachingAssignments/a1`]: { facultyId: "vis", subjectName: "Maths", sectionName: "A" },
});

describe("faculty group audit", () => {
  it("groups each record and flags what needs a look", async () => {
    const db = seed();
    const rows = await auditFacultyGroups(db as never, "c1", "2026-12-24");
    const by = new Map(rows.map((r) => [r.facultyId, r]));
    expect(by.has("gone")).toBe(false);
    expect(by.get("reg")).toMatchObject({ group: "DEPT", flags: [] });
    expect(by.get("old")?.flags).toEqual(["No Employee Category. Old Employment Type: VISITING"]);
    expect(by.get("adj")?.flags).toEqual(["Designation says Visiting / Adjunct but the category does not"]);
    expect(by.get("vis")?.group).toBe("COLLEGE");
    expect(by.get("vis")?.flags.join()).toContain("Holds Teaching assignment");
  });

  it("lists leave that is still open or runs from today on", async () => {
    const db = seed();
    const { REQUESTS_COL } = await import("@/lib/leave/balanceEngine");
    const col = REQUESTS_COL("c1", db as never);
    await col.doc("p").set({ uid: "u1", status: "PENDING_HOD", toDate: day("2026-12-30") });
    await col.doc("a").set({ uid: "u1", status: "APPROVED", toDate: day("2026-12-26") });
    await col.doc("past").set({ uid: "u1", status: "APPROVED", toDate: day("2026-12-01") });
    await col.doc("no").set({ uid: "u1", status: "REJECTED", toDate: day("2026-12-30") });
    const flags = (await auditFacultyGroups(db as never, "c1", "2026-12-24")).find((r) => r.facultyId === "vis")!.flags;
    expect(flags.filter((f) => /leave/i.test(f)).sort()).toEqual(["Approved leave up to 2026-12-26", "Leave request still open (PENDING_HOD)"]);
  });

  it("writes nothing", async () => {
    const db = seed();
    const before = JSON.stringify([...db.docs]);
    await auditFacultyGroups(db as never, "c1", "2026-12-24");
    expect(JSON.stringify([...db.docs])).toBe(before);
  });
});
