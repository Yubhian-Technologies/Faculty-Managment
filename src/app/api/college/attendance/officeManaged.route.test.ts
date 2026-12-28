import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// College / Admin group faculty: no check-in, no short permission, and the HOD can't mark their attendance.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, uid: "u1", role: "PANEL_MEMBER" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));

import { POST as checkIn } from "./check-in/route";
import { POST as permission } from "@/app/api/leave/permissions/route";
import { POST as applyLeave } from "@/app/api/leave/applications/route";
import { PATCH as changeLeave } from "@/app/api/leave/applications/[id]/route";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { isOfficeManaged, OFFICE_MANAGED_MESSAGE } from "@/lib/faculty/officeManaged";
import { officeOnlyBlock, officeOnlySet } from "@/lib/faculty/officeOnly";

const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  h.uid = "u1";
  h.role = "PANEL_MEMBER";
  h.db = new FakeFirestore({
    "colleges/c1/settings/facultyGroups": { enabled: true },
    "colleges/c1/facultyMembers/f1": { userUid: "u1", name: "V", employeeCategory: "VISITING" },
    "colleges/c1/facultyMembers/f2": { userUid: "u2", name: "R", employeeCategory: "REGULAR" },
    "colleges/c1/facultyMembers/f3": { userUid: "u3", name: "G", employeeCategory: "GAD" },
  });
});

describe("office-managed faculty", () => {
  it("changes nothing until the college switches faculty groups on", async () => {
    h.db.docs.delete("colleges/c1/settings/facultyGroups");
    expect(await isOfficeManaged(h.db as never, "c1", { uid: "u1", role: "PANEL_MEMBER" })).toBe(false);
    expect(await officeOnlyBlock(h.db as never, "c1", { uid: "u1" })).toBeNull();
  });

  it("is true only for a plain faculty login in the College or Admin group", async () => {
    const is = (uid: string, role = "PANEL_MEMBER") => isOfficeManaged(h.db as never, "c1", { uid, role });
    expect(await is("u1")).toBe(true);
    expect(await is("u3")).toBe(true);
    expect(await is("u2")).toBe(false);
    expect(await is("nobody")).toBe(false);
    expect(await is("u1", "HOD")).toBe(false);
  });

  it("refuses check-in", async () => {
    const res = await checkIn(post({}));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(OFFICE_MANAGED_MESSAGE);
  });

  it("refuses a short permission request", async () => {
    const res = await permission(post({ date: "2026-12-28", fromTime: "10:00", toTime: "11:00", reason: "Bank" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(OFFICE_MANAGED_MESSAGE);
  });

  it("refuses a new leave request", async () => {
    const res = await applyLeave(post({ leaveTypeCode: "CL", fromDate: "2027-01-05", toDate: "2027-01-05", reason: "Personal" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(OFFICE_MANAGED_MESSAGE);
  });

  it("refuses editing a leave request still waiting", async () => {
    const day = { toDate: () => new Date("2099-01-05T06:00:00Z") };
    await REQUESTS_COL("c1", h.db as never).doc("r1").set({ uid: "u1", status: "PENDING_HOD", fromDate: day, toDate: day });
    const res = await changeLeave(post({ action: "EDIT", fromDate: "2099-01-06", toDate: "2099-01-06", reason: "Moved" }), { params: Promise.resolve({ id: "r1" }) });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(OFFICE_MANAGED_MESSAGE);
  });

  it("takes no academic work", async () => {
    expect(await officeOnlyBlock(h.db as never, "c1", { uid: "u1" })).toMatch(/Faculty - College \(Visiting\)/);
    expect(await officeOnlyBlock(h.db as never, "c1", { uid: "u2" })).toBeNull();
    expect([...(await officeOnlySet(h.db as never, "c1")).uids].sort()).toEqual(["u1", "u3"]);
  });
});
