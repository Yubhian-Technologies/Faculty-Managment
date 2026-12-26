import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const COLLEGE_ID = "yec";
let fakeDb: FakeFirestore;
let activeSession: {
  uid: string;
  email: string;
  role: string;
  realRole?: string;
  collegeId: string;
  locationId: string;
  exp: number;
};

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => asFirestore(fakeDb),
}));

vi.mock("@/lib/auth/verifySession", () => ({
  isCollegeAdmin: () => false,
  requireCollegeContext: vi.fn(async (_req: Request, ...roles: string[]) => {
    if (!roles.includes(activeSession.role)) throw new Error("UNAUTHORIZED");
    return activeSession;
  }),
}));

vi.mock("@/lib/notify", () => ({
  notify: vi.fn(async () => undefined),
  notifyRole: vi.fn(async () => undefined),
}));

vi.mock("@/lib/notifications/workflowNotifications", () => ({
  emitWorkflowNotification: vi.fn(async () => undefined),
  resolveWorkflowNotifications: vi.fn(async () => undefined),
}));

const { GET: getBudgetRequests } = await import("@/app/api/college/budget-requests/route");

function setActor(uid: string, role: string) {
  activeSession = {
    uid,
    email: `${uid}@yec.edu`,
    role,
    collegeId: COLLEGE_ID,
    locationId: "loc-1",
    exp: Date.now() + 3600_000,
  };
}

describe("ensureCycleStubs backfill for already-approved cycles", () => {
  beforeEach(() => {
    fakeDb = new FakeFirestore();
    fakeDb.seed(`colleges/${COLLEGE_ID}`, { id: COLLEGE_ID, name: "YEC" });
    // Cycle already APPROVED without officeUnitsSeeded flag (pre-update cycle)
    fakeDb.seed(`colleges/${COLLEGE_ID}/budgetCycles/cyc-old`, {
      collegeId: COLLEGE_ID,
      title: "Annual budget 2027-28",
      financialYear: "2027-28",
      budgetType: "ANNUAL",
      status: "APPROVED",
      submissionStartDate: "2026-12-01",
      submissionDeadline: "2027-02-25",
      allowLateSubmission: false,
      createdBy: "fin-1",
      createdByName: "Finance Officer",
      createdAt: new Date("2026-12-01T00:00:00Z"),
    });
    fakeDb.seed(`colleges/${COLLEGE_ID}/users/office-1`, {
      name: "Office Lead",
      role: "COLLEGE_OFFICE",
      isActive: true,
    });
    fakeDb.seed(`colleges/${COLLEGE_ID}/users/lib-1`, {
      name: "Chief Librarian",
      role: "LIBRARY",
      isActive: true,
    });
    fakeDb.seed(`colleges/${COLLEGE_ID}/users/pd-1`, {
      name: "Sports Officer",
      role: "PD",
      isActive: true,
    });
    fakeDb.seed(`colleges/${COLLEGE_ID}/users/hostel-1`, {
      name: "Hostel Warden",
      role: "HOSTEL",
      isActive: true,
    });
  });

  it("auto-creates deterministic PENDING_SUBMISSION stub for an active office unit under concurrent GETs", async () => {
    setActor("office-1", "COLLEGE_OFFICE");
    const [resA, resB] = await Promise.all([
      getBudgetRequests(new NextRequest("http://localhost/api/college/budget-requests")),
      getBudgetRequests(new NextRequest("http://localhost/api/college/budget-requests")),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const dataA = (await resA.json()) as { requests: { id: string; status: string; budgetCycleId: string; department: string }[] };
    expect(dataA.requests).toHaveLength(1);
    expect(dataA.requests[0]).toMatchObject({
      id: "cyc-old_unit_COLLEGE_OFFICE",
      status: "PENDING_SUBMISSION",
      budgetCycleId: "cyc-old",
      department: "College Office",
    });
  });

  it("does not seed hidden HOSTEL unit", async () => {
    setActor("hostel-1", "HOSTEL");
    const res = await getBudgetRequests(new NextRequest("http://localhost/api/college/budget-requests"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { requests: unknown[] };
    expect(data.requests).toHaveLength(0);
  });

  it("backfills all active office units once on Principal/Finance load and marks officeUnitsSeeded", async () => {
    setActor("principal-1", "PRINCIPAL");
    const res1 = await getBudgetRequests(new NextRequest("http://localhost/api/college/budget-requests?budgetCycleId=cyc-old"));
    expect(res1.status).toBe(200);
    const data1 = (await res1.json()) as { requests: { id: string; unitRole?: string }[] };
    const unitIds = data1.requests.map((r) => r.id).sort();
    expect(unitIds).toEqual([
      "cyc-old_unit_COLLEGE_OFFICE",
      "cyc-old_unit_LIBRARY",
      "cyc-old_unit_PD",
    ]);

    const cycleSnap = await asFirestore(fakeDb).doc(`colleges/${COLLEGE_ID}/budgetCycles/cyc-old`).get();
    expect(cycleSnap.data()?.officeUnitsSeeded).toBe(true);
  });
});
