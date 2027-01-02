import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";

const unitHeadStaff = vi.fn();
vi.mock("@/lib/officeUnits/server", () => ({ unitHeadStaff: (...a: unknown[]) => unitHeadStaff(...a) }));

import { canAccessLeaveProfile } from "@/lib/leave/access";
import { resolveReportRoster } from "@/lib/leave/reportRoster";

const db = {} as Firestore;

describe("an office unit head and leave records", () => {
  beforeEach(() => unitHeadStaff.mockResolvedValue([{ uid: "assistant", name: "Assistant", employeeId: "E1", designation: "Library Assistant", unit: "Library" }]));

  it("opens their own unit's staff and their own record only", async () => {
    expect(await canAccessLeaveProfile(db, "c1", "COLLEGE_STAFF", "librarian", "assistant")).toBe(true);
    expect(await canAccessLeaveProfile(db, "c1", "LIBRARY", "librarian", "assistant")).toBe(true);
    expect(await canAccessLeaveProfile(db, "c1", "COLLEGE_STAFF", "librarian", "librarian")).toBe(true);
    expect(await canAccessLeaveProfile(db, "c1", "COLLEGE_STAFF", "librarian", "someone-else")).toBe(false);
  });

  it("gets a register of the unit, whatever department is asked for", async () => {
    const roster = await resolveReportRoster(db, "c1", { role: "COLLEGE_STAFF", uid: "librarian" }, new URLSearchParams("departmentId=ECE"));
    expect(roster).toMatchObject({ department: { name: "Library" }, people: [{ uid: "assistant", employeeId: "E1" }] });
  });

  it("is refused a register when they head no unit", async () => {
    unitHeadStaff.mockResolvedValue([]);
    expect(await resolveReportRoster(db, "c1", { role: "COLLEGE_STAFF", uid: "x" }, new URLSearchParams())).toMatchObject({ status: 403 });
  });
});
