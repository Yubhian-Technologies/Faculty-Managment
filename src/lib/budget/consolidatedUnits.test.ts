import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import { ACTIVE_BUDGET_OFFICE_UNITS, BUDGET_OFFICE_UNITS } from "@/lib/budget/budgetUnits";
import { buildConsolidatedBudgetReport } from "@/lib/budget/consolidatedReport";
import type { BudgetRequest } from "@/types";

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

const { PATCH: approveCycle } = await import("@/app/api/college/budget-cycles/[id]/route");

describe("Office units + Principal consolidated budget report", () => {
  beforeEach(() => {
    fakeDb = new FakeFirestore({ latencyMs: 1 });
    activeSession = {
      uid: "principal1",
      email: "principal@yec.edu",
      role: "PRINCIPAL",
      collegeId: COLLEGE_ID,
      locationId: "loc1",
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
  });

  it("wires PD and keeps Hostel hidden while seeding active Academic Departments & Office Units on cycle approval", async () => {
    expect(BUDGET_OFFICE_UNITS.some((u) => u.role === "PD" && !u.hidden)).toBe(true);
    expect(BUDGET_OFFICE_UNITS.some((u) => u.role === "HOSTEL" && u.hidden === true)).toBe(true);
    expect(ACTIVE_BUDGET_OFFICE_UNITS.some((u) => u.role === "HOSTEL")).toBe(false);

    const db = asFirestore(fakeDb);
    const college = db.collection("colleges").doc(COLLEGE_ID);
    await college.collection("departments").doc("cse").set({
      name: "CSE",
      isActive: true,
      hodUid: "hod1",
      hodName: "CSE HOD",
    });
    await college.collection("users").doc("lib1").set({ name: "Librarian", role: "LIBRARY", isActive: true });
    await college.collection("users").doc("pd1").set({ name: "Physical Dir", role: "PD", isActive: true });
    await college.collection("users").doc("hostel1").set({ name: "Hostel Officer", role: "HOSTEL", isActive: true });
    await college.collection("users").doc("fac1").set({
      name: "R&D Lead",
      role: "PANEL_MEMBER",
      seatRoles: ["R_AND_D"],
      isActive: true,
    });
    await college.collection("budgetCycles").doc("cyc1").set({
      collegeId: COLLEGE_ID,
      title: "Annual Budget 2027-28",
      financialYear: "2027-28",
      status: "PENDING_APPROVAL",
      createdBy: "fin1",
    });

    const req = new NextRequest("http://localhost/api/college/budget-cycles/cyc1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "APPROVE" }),
    });
    const res = await approveCycle(req, { params: Promise.resolve({ id: "cyc1" }) });
    expect(res.status).toBe(200);

    const seededSnap = await college.collection("budgetRequests").get();
    const seededDepts = seededSnap.docs.map((d) => (d.data() as { department: string }).department);
    expect(seededDepts).toContain("CSE");
    expect(seededDepts).toContain("Library");
    expect(seededDepts).toContain("Physical Education (PD)");
    expect(seededDepts).toContain("R&D Office");
    // Hostel stays hidden & unseeded until enabled
    expect(seededDepts).not.toContain("Hostel");
  });

  it("consolidates Academic Departments and Offices / Cells cleanly with unit & category totals", () => {
    const sample = [
      {
        id: "r1",
        collegeId: COLLEGE_ID,
        hodUid: "hod1",
        hodName: "CSE HOD",
        department: "CSE",
        unitType: "DEPARTMENT",
        academicYear: "2027-28",
        title: "Annual 2027-28",
        requestDate: "2026-12-26",
        status: "PENDING_PRINCIPAL_VERIFICATION",
        history: [],
        nonRecurring: [
          {
            id: "g1",
            category: "Computers and Peripherals",
            items: [{ id: "i1", title: "Desktops", description: "Lab", price: 50000, extras: { quantity: "4" } }],
          },
        ],
        recurring: [
          {
            id: "g2",
            category: "Maintenance",
            items: [{ id: "i2", title: "UPS AMC", description: "Annual", price: 20000, extras: { quantity: "1" } }],
          },
        ],
      },
      {
        id: "r2",
        collegeId: COLLEGE_ID,
        hodUid: "lib1",
        hodName: "Librarian",
        department: "Library",
        unitType: "OFFICE_UNIT",
        unitRole: "LIBRARY",
        academicYear: "2027-28",
        title: "Annual 2027-28",
        requestDate: "2026-12-26",
        status: "PRINCIPAL_ACCEPTED",
        history: [],
        nonRecurring: [
          {
            id: "g3",
            category: "Computers and Peripherals",
            items: [{ id: "i3", title: "Barcode Scanners", description: "Counter", price: 10000, extras: { quantity: "2" } }],
          },
        ],
        recurring: [],
      },
      {
        id: "r3",
        collegeId: COLLEGE_ID,
        hodUid: "pd1",
        hodName: "PD Officer",
        department: "Physical Education (PD)",
        unitType: "OFFICE_UNIT",
        unitRole: "PD",
        academicYear: "2027-28",
        title: "Annual 2027-28",
        requestDate: "2026-12-26",
        status: "PRINCIPAL_REJECTED",
        history: [],
        nonRecurring: [
          {
            id: "g4",
            category: "Other",
            items: [{ id: "i4", title: "Rejected Item", description: "No", price: 99999, extras: { quantity: "1" } }],
          },
        ],
        recurring: [],
      },
    ] as unknown as BudgetRequest[];

    const report = buildConsolidatedBudgetReport(sample, {
      academicYear: "2027-28",
      stageFilter: "ALL_ACTIVE",
    });

    expect(report.academicDeptCount).toBe(1);
    expect(report.officeUnitCount).toBe(1);
    expect(report.nonRecurringTotal).toBe(220000);
    expect(report.recurringTotal).toBe(20000);
    expect(report.grandTotal).toBe(240000);

    const compCat = report.categoryRows.find((c) => c.category === "Computers and Peripherals");
    expect(compCat).toBeDefined();
    expect(compCat?.unitNames).toEqual(["CSE", "Library"]);
    expect(compCat?.total).toBe(220000);
  });
});
