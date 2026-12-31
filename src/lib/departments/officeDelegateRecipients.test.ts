import { describe, expect, it, vi } from "vitest";
import { FakeDocRef, fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { delegateMayUse, isOfficeDelegate, recipientsForModule } from "./officeDelegateRecipients";
import { approversOf } from "@/lib/studentPermissions/notifications";

const PERM = "/hod/student-permissions";
const doc = (id: string, data: Record<string, unknown>) => ({ id, data: () => data });
const access = (dept: string) => `colleges/c1/departmentOfficeAccess/${encodeURIComponent(dept)}`;

describe("delegateMayUse (the pure rule)", () => {
  it("nothing saved = every module; the department's list applies; a person's own list wins", () => {
    expect(delegateMayUse(undefined, "u1", PERM)).toBe(true);
    expect(delegateMayUse({ hrefs: null }, "u1", PERM)).toBe(true);
    expect(delegateMayUse({ hrefs: ["/hod/students"] }, "u1", PERM)).toBe(false);
    expect(delegateMayUse({ hrefs: ["/hod/students"], members: { u1: { hrefs: [PERM] } } }, "u1", PERM)).toBe(true);
    expect(delegateMayUse({ hrefs: [PERM], members: { u1: { hrefs: ["/hod/attendance-reports"] } } }, "u1", PERM)).toBe(false);
    expect(delegateMayUse({ hrefs: [PERM], members: { u2: { hrefs: [] } } }, "u1", PERM)).toBe(true); // someone else's list
    expect(delegateMayUse({ hrefs: [PERM], members: { u1: { hrefs: [] } } }, "u1", PERM)).toBe(false); // an empty own list = nothing
  });
  it("tells a delegate from an HOD", () => {
    expect(isOfficeDelegate({ role: "DEPARTMENT_OFFICE" })).toBe(true);
    expect(isOfficeDelegate({ role: "FACULTY", seatRoles: ["DEPARTMENT_OFFICE"] })).toBe(true);
    expect(isOfficeDelegate({ role: "HOD" })).toBe(false);
    expect(isOfficeDelegate({ role: "FACULTY", seatRoles: ["HOD"] })).toBe(false);
  });
});

describe("recipientsForModule", () => {
  it("a delegate given only attendance is not told about student permissions; the HOD and a delegate with the module are", async () => {
    const { firestore } = fakeFs({
      [access("CSE")]: { hrefs: ["/hod/attendance-reports"], members: { office2: { hrefs: [PERM] } } },
    });
    const users = [
      doc("hod", { role: "HOD", department: "CSE" }),
      doc("office1", { role: "FACULTY", seatRoles: ["DEPARTMENT_OFFICE"], department: "CSE" }), // follows the department list: attendance only
      doc("office2", { role: "FACULTY", seatRoles: ["DEPARTMENT_OFFICE"], department: "CSE" }), // own list has the module
      doc("office3", { role: "DEPARTMENT_OFFICE", department: "CSE" }), // dedicated office login, department list
      doc("elsewhere", { role: "HOD", department: "ECE" }),
    ];
    expect(await recipientsForModule(firestore, "c1", users, "CSE", PERM)).toEqual(["hod", "office2"]);
    expect(await recipientsForModule(firestore, "c1", users, "CSE", "/hod/attendance-reports")).toEqual(["hod", "office1", "office3"]);
  });

  it("a department with nothing configured keeps telling its delegates (nobody is locked out by this change)", async () => {
    const { firestore } = fakeFs({});
    const users = [doc("hod", { role: "HOD", department: "CSE" }), doc("office1", { role: "DEPARTMENT_OFFICE", department: "CSE" })];
    expect(await recipientsForModule(firestore, "c1", users, "CSE", PERM)).toEqual(["hod", "office1"]);
  });

  it("reads each department's access document once, not once per person", async () => {
    const { firestore } = fakeFs({ [access("CSE")]: { hrefs: [PERM] } });
    const get = vi.spyOn(FakeDocRef.prototype, "get");
    const users = Array.from({ length: 6 }, (_, i) => doc(`o${i}`, { role: "DEPARTMENT_OFFICE", department: "CSE" }));
    expect((await recipientsForModule(firestore, "c1", users, "CSE", PERM)).length).toBe(6);
    expect(get).toHaveBeenCalledTimes(1);
    get.mockRestore();
  });
});

describe("approversOf at the HOD stage (student permissions)", () => {
  it("includes the HOD and only the delegates who hold Student Permissions", async () => {
    const { firestore } = fakeFs({
      "colleges/c1/departments/d1": { name: "CSE", hodUid: "hod" },
      "colleges/c1/users/hod": { role: "HOD", department: "CSE", isActive: true },
      "colleges/c1/users/attOnly": { role: "FACULTY", seatRoles: ["DEPARTMENT_OFFICE"], department: "CSE", isActive: true },
      "colleges/c1/users/permsToo": { role: "FACULTY", seatRoles: ["DEPARTMENT_OFFICE"], department: "CSE", isActive: true },
      [access("CSE")]: { hrefs: ["/hod/attendance-reports"], members: { permsToo: { hrefs: [PERM, "/hod/attendance-reports"] } } },
    });
    const req = { scope: "CSE", payload: { students: [] } } as never;
    const uids = (await approversOf(firestore, "c1", "HOD", req)).sort();
    expect(uids).toEqual(["hod", "permsToo"]);
  });
});
