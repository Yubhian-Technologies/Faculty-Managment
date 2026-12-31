import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { mayHearAbout, moduleOfLink, officeMayReceive } from "./officeNotify";

const PERMISSIONS = "/hod/student-permissions";
const officer = { role: "PANEL_MEMBER", seatRoles: ["DEPARTMENT_OFFICE"], department: "CSE" };

/** users/{uid} and departmentOfficeAccess/{dept} are all the check reads. */
function fakeDb(user: object, access: object): Firestore {
  const node = (name: string): unknown => ({
    doc: () => ({
      collection: (sub: string) => node(sub),
      get: async () => ({ data: () => (name === "users" ? user : access) }),
    }),
  });
  return { collection: (name: string) => node(name) } as unknown as Firestore;
}

describe("moduleOfLink", () => {
  const modules = ["/hod/attendance", "/hod/attendance-reports", "/hod/leave/profiles"];
  it("matches whole path segments only", () => {
    expect(moduleOfLink("/hod/attendance-reports?tab=a", modules)).toBe("/hod/attendance-reports");
    expect(moduleOfLink("/hod/attendance/day", modules)).toBe("/hod/attendance");
    expect(moduleOfLink("/hod/leave", modules)).toBeNull();
  });
});

describe("mayHearAbout", () => {
  it("skips an officer whose own list leaves the module out, whatever the department allows", () => {
    const access = { hrefs: [PERMISSIONS], members: { u1: { hrefs: ["/hod/attendance-reports"] } } };
    expect(mayHearAbout("u1", officer, access, PERMISSIONS)).toBe(false);
  });
  it("follows the department list when the officer has none", () => {
    expect(mayHearAbout("u1", officer, { hrefs: ["/hod/attendance-reports"] }, PERMISSIONS)).toBe(false);
    expect(mayHearAbout("u1", officer, { hrefs: [PERMISSIONS] }, PERMISSIONS)).toBe(true);
  });
  it("keeps an officer with no limit saved", () => {
    expect(mayHearAbout("u1", officer, undefined, PERMISSIONS)).toBe(true);
  });
  it("never skips an HOD", () => {
    expect(mayHearAbout("u1", { role: "HOD" }, { hrefs: [] }, PERMISSIONS)).toBe(true);
    expect(mayHearAbout("u1", { role: "DEPARTMENT_OFFICE", seatRoles: ["HOD"] }, { hrefs: [] }, PERMISSIONS)).toBe(true);
  });
});

describe("officeMayReceive", () => {
  const db = fakeDb(officer, { hrefs: ["/hod/attendance-reports"] });
  it("holds back a module the officer was not given", async () => {
    expect(await officeMayReceive(db, "c1", "u1", PERMISSIONS)).toBe(false);
    expect(await officeMayReceive(db, "c1", "u1", "/hod/leave-approvals")).toBe(false);
  });
  it("sends the given module, and anything that is no HOD module", async () => {
    expect(await officeMayReceive(db, "c1", "u1", "/hod/attendance-reports")).toBe(true);
    expect(await officeMayReceive(db, "c1", "u1", "/panel/leave")).toBe(true);
    expect(await officeMayReceive(db, "c1", "u1", undefined)).toBe(true);
  });
  it("sends when the lookup fails", async () => {
    expect(await officeMayReceive({} as Firestore, "c1", "u1", PERMISSIONS)).toBe(true);
  });
});
