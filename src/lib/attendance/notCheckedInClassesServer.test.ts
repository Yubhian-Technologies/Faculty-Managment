import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";

const { scopedSections } = vi.hoisted(() => ({ scopedSections: vi.fn(async () => ({ sections: [] })) }));
vi.mock("@/lib/dashboard/hodDashboardServer", () => ({ scopedSections }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => null }));
vi.mock("./attendanceTimingsServer", () => ({ collegeLateAfter: async () => "09:05" }));
vi.mock("@/lib/leave/dayCounter", () => ({ nowInIndia: () => ({ dateISO: "2026-12-31", timeHHMM: "10:00" }) }));

import { loadNotCheckedInClasses } from "./notCheckedInClassesServer";

// Only what is read before the sections are known: the user, the department's module list, the in-charge sections.
function fakeDb(user: object, access: object | undefined): Firestore {
  const collection = (name: string) => ({
    doc: () => ({
      collection,
      get: async () => ({ data: () => (name === "users" ? user : access) }),
    }),
    where: () => ({ get: async () => ({ docs: [] }) }),
  });
  return { collection } as unknown as Firestore;
}

const officer = { role: "PANEL_MEMBER", seatRoles: ["DEPARTMENT_OFFICE"], department: "CSE" };
const load = (user: object, access?: object) =>
  loadNotCheckedInClasses(fakeDb(user, access), "c1", { uid: "u1", role: "HOD" }, true);

describe("Teachers Not Checked In for a Department Office holder", () => {
  beforeEach(() => scopedSections.mockClear());

  it("leaves the department out without the Faculty Attendance module", async () => {
    await load(officer, { hrefs: ["/hod/faculty-attendance"], members: { u1: { hrefs: ["/hod/attendance-reports"] } } });
    expect(scopedSections).not.toHaveBeenCalled();
  });

  it("shows the department with that module", async () => {
    await load(officer, { members: { u1: { hrefs: ["/hod/faculty-attendance"] } } });
    expect(scopedSections).toHaveBeenCalledOnce();
  });

  it("shows the department when no limit is saved", async () => {
    await load(officer);
    expect(scopedSections).toHaveBeenCalledOnce();
  });

  it("never limits the HOD", async () => {
    await load({ role: "HOD", department: "CSE" }, { hrefs: [] });
    expect(scopedSections).toHaveBeenCalledOnce();
  });
});
