import { describe, expect, it, vi } from "vitest";
import type { HodDepartmentScope } from "@/lib/departments/scope";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

vi.mock("@/lib/firestore/sharedReads", () => ({
  cachedCollectionDocs: async (db: FakeFirestore, collegeId: string, coll: string) =>
    (await db.collection(`colleges/${collegeId}/${coll}`).get()).docs,
}));

import { mentorDepartmentNames } from "./access";
import { resolveMentorForHod } from "./assignMentor";

const makeScope = (over: Partial<HodDepartmentScope> = {}): HodDepartmentScope => ({
  departmentName: "Computer Science and Business System",
  departmentId: "d-csbs",
  ownDepartmentNames: ["Computer Science and Business System"],
  ownDepartmentIds: ["d-csbs"],
  childDepartmentNames: [],
  childDepartmentIds: [],
  managedDepartmentNames: [],
  managedDepartmentIds: [],
  parentDepartmentIds: ["d-it"],
  ...over,
});

describe("sub-department mentoring with parent department faculty", () => {
  it("includes the parent department alongside own and child sub-departments, excluding managed branches", async () => {
    const db = new FakeFirestore({
      "colleges/c1/departments/d-it": { name: "Information Technology" },
      "colleges/c1/departments/d-csbs": { name: "Computer Science and Business System", parentDepartmentId: "d-it" },
      "colleges/c1/departments/d-ece": { name: "Electronics" },
    });

    const names = await mentorDepartmentNames(
      db as never,
      "c1",
      makeScope({ managedDepartmentNames: ["Electronics"], managedDepartmentIds: ["d-ece"] })
    );
    expect(names.sort()).toEqual(["Computer Science and Business System", "Information Technology"]);

    // Works even if scope omits parentDepartmentIds and relies on department doc parentDepartmentId
    const withoutIds = await mentorDepartmentNames(db as never, "c1", makeScope({ parentDepartmentIds: undefined }));
    expect(withoutIds.sort()).toEqual(["Computer Science and Business System", "Information Technology"]);
  });

  it("allows assigning any non-office-only parent department faculty as a full counsellor", async () => {
    const db = new FakeFirestore({
      "colleges/c1/departments/d-it": { name: "Information Technology" },
      "colleges/c1/departments/d-csbs": { name: "Computer Science and Business System", parentDepartmentId: "d-it" },
      "colleges/c1/facultyMembers/f-it": {
        userUid: "u-it",
        legalName: "IT Faculty",
        department: "Information Technology",
        status: "ACTIVE",
      },
      "colleges/c1/facultyMembers/f-mech": {
        userUid: "u-mech",
        legalName: "MECH Faculty",
        department: "Mechanical Engineering",
        status: "ACTIVE",
      },
    });

    const itResult = await resolveMentorForHod(db as never, "c1", "u-hod", makeScope(), "u-it");
    expect(itResult.ok).toBe(true);
    if (itResult.ok) {
      expect(itResult.otherDepartment).toBe(false);
      expect(itResult.covers({ department: "Computer Science and Business System", section: "CSBS-A", year: 3 })).toBe(true);
    }

    const mechResult = await resolveMentorForHod(db as never, "c1", "u-hod", makeScope(), "u-mech");
    expect(mechResult).toMatchObject({ ok: false, status: 403 });
  });
});
