import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import { buildConsolidatedBudgetReport } from "@/lib/budget/consolidatedReport";
import { collegeOfficeRecurringSubtotals, getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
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

const emitWorkflowMock = vi.fn(async () => undefined);
const resolveWorkflowMock = vi.fn(async () => undefined);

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
  emitWorkflowNotification: emitWorkflowMock,
  resolveWorkflowNotifications: resolveWorkflowMock,
}));

const { PUT: putSalaryHike } = await import("@/app/api/college/budget-salary-hikes/route");
const { GET: getRequestSuggestions } = await import("@/app/api/college/budget-requests/[id]/suggestions/route");
const { POST: postOfficeShare } = await import("@/app/api/college/budget-cycles/[id]/office-share/route");
const { PATCH: patchBudgetRequest } = await import("@/app/api/college/budget-requests/[id]/route");
const { POST: submitToFinance } = await import("@/app/api/college/budget-requests/submit-to-finance/route");

function setActor(uid: string, role: string) {
  activeSession = {
    uid,
    email: `${uid}@yec.edu`,
    role,
    collegeId: COLLEGE_ID,
    locationId: "loc-1",
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
}

function makeReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Unit templates, R&D precedence, Salary Hike %, and Office-to-Principal handover", () => {
  beforeEach(async () => {
    fakeDb = new FakeFirestore();
    emitWorkflowMock.mockClear();
    resolveWorkflowMock.mockClear();

    const db = asFirestore(fakeDb);
    await db.collection("colleges").doc(COLLEGE_ID).set({ id: COLLEGE_ID, name: "YEC" });
    await db.collection("colleges").doc(COLLEGE_ID).collection("departments").doc("dept-cse").set({
      name: "CSE",
      isActive: true,
      hodUid: "hod-cse",
      hodName: "CSE HOD",
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("hod-cse").set({
      name: "CSE HOD",
      role: "HOD",
      department: "CSE",
      isActive: true,
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("off-1").set({
      name: "Office Lead",
      role: "COLLEGE_OFFICE",
      isActive: true,
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("prin-1").set({
      name: "College Principal",
      role: "PRINCIPAL",
      isActive: true,
    });
    await db.collection("systemUsers").doc("fin-1").set({
      role: "FINANCE",
      name: "Finance Officer",
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("salaryStructures").doc("ss-prof").set({
      designation: "Professor",
      employmentType: "PERMANENT",
      grossSalary: 100000,
      isActive: true,
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("facultyMembers").doc("fac-1").set({
      name: "Dr. Rao",
      department: "CSE",
      designation: "Professor",
      employeeCategory: "REGULAR",
      status: "ACTIVE",
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetCycles").doc("cyc-27").set({
      collegeId: COLLEGE_ID,
      title: "Annual Budget 2027-28",
      financialYear: "2027-28",
      budgetType: "ANNUAL",
      status: "APPROVED",
      officeUnitsSeeded: true,
      officeShared: false,
      submissionStartDate: "2026-12-01",
      submissionDeadline: "2027-02-25",
      allowLateSubmission: false,
      createdBy: "fin-1",
      createdByName: "Finance Officer",
      createdAt: new Date(),
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("req-cse").set({
      collegeId: COLLEGE_ID,
      budgetCycleId: "cyc-27",
      hodUid: "hod-cse",
      hodName: "CSE HOD",
      department: "CSE",
      unitType: "DEPARTMENT",
      academicYear: "2027-28",
      title: "Annual Budget 2027-28",
      status: "PENDING_PRINCIPAL_VERIFICATION",
      nonRecurring: [
        {
          id: "g-nr",
          category: "Computers and Peripherals",
          items: [{ id: "it-1", title: "Computers", description: "Lab PCs", price: 50000, extras: { quantity: "2", justification: "Lab" } }],
        },
      ],
      recurring: [
        {
          id: "g-fac",
          category: "FACULTY/STAFF DEVELOPMENT",
          items: [
            {
              id: "staff_salary_consolidated",
              subCategory: "Staff Salaries",
              title: "Department Staff Salaries",
              description: "1 active staff",
              price: 100000,
              extras: { consolidatedStaff: "1", staffCount: "1", headcount: "1", payBasis: "PAYROLL" },
            },
          ],
        },
      ],
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("req-office").set({
      collegeId: COLLEGE_ID,
      budgetCycleId: "cyc-27",
      hodUid: "off-1",
      hodName: "Office Lead",
      department: "College Office",
      unitType: "OFFICE_UNIT",
      unitRole: "COLLEGE_OFFICE",
      academicYear: "2027-28",
      title: "Annual Budget 2027-28",
      status: "PENDING_PRINCIPAL_VERIFICATION",
      income: [
        {
          id: "inc-1",
          category: "Tuition Fee",
          items: [{ id: "in-1", subCategory: "B.Tech / B.Pharm / BDS / Polytechnic / School", title: "Tuition", description: "UG", price: 5000000, extras: { quantity: "1", justification: "Fees" } }],
        },
      ],
      nonRecurring: [
        {
          id: "nr-1",
          category: "Motor Vehicles",
          items: [{ id: "mv-1", title: "College Bus", description: "Transport", price: 1200000, extras: { quantity: "1", justification: "Route" } }],
        },
      ],
      recurring: [
        {
          id: "rec-a",
          category: "Electricity Charges",
          items: [{ id: "el-1", title: "Electricity", description: "Campus power", price: 1000000, extras: { quantity: "1", justification: "Power" } }],
        },
        {
          id: "rec-b",
          category: "Affiliation Fee",
          items: [{ id: "af-1", title: "University Fee", description: "Annual", price: 500000, extras: { quantity: "1", justification: "Affiliation" } }],
        },
        {
          id: "rec-c",
          category: "Personnel Expenses",
          items: [{ id: "pe-1", subCategory: "Provident Fund (EPF+FPF)", title: "EPF", description: "Admin PF", price: 300000, extras: { quantity: "1", justification: "PF" } }],
        },
      ],
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("provides Excel-aligned templates for College Office, Exam Cell, Placement, Library, PD, and R&D", () => {
    const officeTpl = getBudgetTemplateForUnit("COLLEGE_OFFICE");
    expect(officeTpl.hasIncome).toBe(true);
    expect(officeTpl.incomeCategories).toContain("Tuition Fee");
    expect(officeTpl.nonRecurringCategories).toEqual([
      "Infrastructure Requirements",
      "Furniture and Fixtures",
      "Electrical Equipment",
      "Motor Vehicles",
      "Other",
    ]);
    expect(getBudgetTemplateForUnit("EXAM_CELL").recurringCategories).toContain("Examination Expenses, Board of Study Expenses");
    expect(getBudgetTemplateForUnit("EXAM_CELL").recurringCategories).toContain("Grants Expenditure");
    expect(getBudgetTemplateForUnit("PD").nonRecurringCategories).toContain("Sports Equipment");
    expect(getBudgetTemplateForUnit("LIBRARY").nonRecurringCategories).toContain("Library Books and Journals");
    expect(getBudgetTemplateForUnit("R_AND_D").subCategories["Research and Development"]).toContain("Incentives on Patents");

    const officeReq = fakeDb;
    void officeReq;
    const sub = collegeOfficeRecurringSubtotals([
      { id: "1", category: "Electricity Charges", items: [{ id: "a", title: "x", description: "", price: 100, extras: { quantity: "1" } }] },
      { id: "2", category: "Affiliation Fee", items: [{ id: "b", title: "x", description: "", price: 200, extras: { quantity: "1" } }] },
      { id: "3", category: "Personnel Expenses", items: [{ id: "c", title: "x", description: "", price: 300, extras: { quantity: "1" } }] },
    ]);
    expect(sub.physicalTotal).toBe(100);
    expect(sub.academicTotal).toBe(200);
    expect(sub.personnelTotal).toBe(300);
    expect(sub.recurringTotal).toBe(600);
  });

  it("avoids double-counting academic dept rough R&D when R&D Office fills consolidated R&D, and computes Surplus", () => {
    const sample = [
      {
        id: "d-cse",
        department: "CSE",
        unitType: "DEPARTMENT",
        academicYear: "2027-28",
        title: "Annual",
        status: "PENDING_PRINCIPAL_VERIFICATION",
        nonRecurring: [],
        recurring: [
          {
            id: "g1",
            category: "RESEARCH – INHOUSE",
            items: [{ id: "i1", subCategory: "In house Research Activities", title: "Rough R&D", description: "", price: 500000, extras: { quantity: "1" } }],
          },
          {
            id: "g2",
            category: "Maintenance",
            items: [{ id: "i2", title: "AMC", description: "", price: 100000, extras: { quantity: "1" } }],
          },
        ],
      },
      {
        id: "u-rnd",
        department: "R&D Office",
        unitType: "OFFICE_UNIT",
        unitRole: "R_AND_D",
        academicYear: "2027-28",
        title: "Annual",
        status: "PENDING_PRINCIPAL_VERIFICATION",
        nonRecurring: [],
        recurring: [
          {
            id: "g3",
            category: "Research and Development",
            items: [{ id: "i3", subCategory: "In House R & D", title: "Central R&D", description: "", price: 2000000, extras: { quantity: "1" } }],
          },
        ],
      },
      {
        id: "u-off",
        department: "College Office",
        unitType: "OFFICE_UNIT",
        unitRole: "COLLEGE_OFFICE",
        academicYear: "2027-28",
        title: "Annual",
        status: "PENDING_PRINCIPAL_VERIFICATION",
        income: [
          { id: "in1", category: "Tuition Fee", items: [{ id: "ii1", title: "Tuition", description: "", price: 5000000, extras: { quantity: "1" } }] },
        ],
        nonRecurring: [
          { id: "nr1", category: "Motor Vehicles", items: [{ id: "n1", title: "Bus", description: "", price: 1000000, extras: { quantity: "1" } }] },
        ],
        recurring: [
          { id: "rc1", category: "Electricity Charges", items: [{ id: "r1", title: "Power", description: "", price: 500000, extras: { quantity: "1" } }] },
        ],
      },
    ] as unknown as BudgetRequest[];

    const report = buildConsolidatedBudgetReport(sample, { academicYear: "2027-28" });
    expect(report.hasAuthoritativeRndOffice).toBe(true);
    expect(report.rndOfficeTotal).toBe(2000000);
    expect(report.deptRoughRndTotal).toBe(500000);
    // Recurring = CSE Maintenance (100k) + R&D Office (2000k) + Office Electricity (500k) = 2600k (CSE rough 500k excluded!)
    expect(report.recurringTotal).toBe(2600000);
    expect(report.nonRecurringTotal).toBe(1000000);
    expect(report.grandTotal).toBe(3600000);
    expect(report.totalIncome).toBe(5000000);
    expect(report.surplusBeforeCapex).toBe(2400000);
    expect(report.netSurplusAfterCapex).toBe(1400000);
  });

  it("recalculates HOD Staff Salaries when College Office sets Salary Hike %, restricts Office from accepting/sending to Finance, and unlocks Principal only after Office Share", async () => {
    // 1. College Office sets 15% hike for CSE -> req-cse Staff Salaries auto-updates 1,00,000 -> 1,15,000/mo
    setActor("off-1", "COLLEGE_OFFICE");
    const hikeRes = await putSalaryHike(
      makeReq("http://localhost/api/college/budget-salary-hikes", "PUT", {
        academicYear: "2027-28",
        defaultHikePercent: 5,
        departmentHikes: { CSE: 15 },
      })
    );
    expect(hikeRes.status).toBe(200);
    expect(((await hikeRes.json()) as { updatedRequests: number }).updatedRequests).toBe(1);

    setActor("hod-cse", "HOD");
    const sugRes = await getRequestSuggestions(
      makeReq("http://localhost/api/college/budget-requests/req-cse/suggestions", "GET"),
      { params: Promise.resolve({ id: "req-cse" }) }
    );
    expect(sugRes.status).toBe(200);
    const sugData = (await sugRes.json()) as { hikePercent: number; staffSalaries: { price: number }[] };
    expect(sugData.hikePercent).toBe(15);
    expect(sugData.staffSalaries[0].price).toBe(115000);

    // Quick single-department hike update preserves defaultHikePercent & recalculates only CSE
    setActor("off-1", "COLLEGE_OFFICE");
    const singleHikeRes = await putSalaryHike(
      makeReq("http://localhost/api/college/budget-salary-hikes", "PUT", {
        academicYear: "2027-28",
        department: "CSE",
        hikePercent: 12,
      })
    );
    expect(singleHikeRes.status).toBe(200);
    const singleData = (await singleHikeRes.json()) as {
      config: { defaultHikePercent: number; departmentHikes: Record<string, number> };
      updatedRequests: number;
    };
    expect(singleData.config.defaultHikePercent).toBe(5);
    expect(singleData.config.departmentHikes.CSE).toBe(12);
    expect(singleData.updatedRequests).toBe(1);

    // 2. College Office can EDIT CSE's non-recurring items, but receives 403 if trying ACCEPT or SUBMIT_TO_FINANCE
    setActor("off-1", "COLLEGE_OFFICE");
    const editRes = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/req-cse", "PATCH", {
        action: "EDIT",
        nonRecurring: [
          {
            id: "g-nr",
            category: "Computers and Peripherals",
            items: [{ id: "it-1", title: "Computers", description: "Lab PCs", price: 60000, extras: { quantity: "2", justification: "Updated specs" } }],
          },
        ],
        recurring: [
          {
            id: "g-fac",
            category: "FACULTY/STAFF DEVELOPMENT",
            items: [{ id: "staff_salary_consolidated", subCategory: "Staff Salaries", title: "Department Staff Salaries", description: "", price: 115000, extras: { consolidatedStaff: "1" } }],
          },
        ],
      }),
      { params: Promise.resolve({ id: "req-cse" }) }
    );
    expect(editRes.status).toBe(200);

    const officeTryAccept = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/req-cse", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "req-cse" }) }
    );
    expect(officeTryAccept.status).toBe(403);

    // 3. Before Office Share, Principal cannot ACCEPT cycle request -> 409
    setActor("prin-1", "PRINCIPAL");
    const earlyAccept = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/req-cse", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "req-cse" }) }
    );
    expect(earlyAccept.status).toBe(409);

    // 4. College Office shares cycle -> Principal notified -> Principal accepts both -> submits batch to Finance -> Finance allocates Expenditure ONLY
    setActor("off-1", "COLLEGE_OFFICE");
    const shareRes = await postOfficeShare(
      makeReq("http://localhost/api/college/budget-cycles/cyc-27/office-share", "POST"),
      { params: Promise.resolve({ id: "cyc-27" }) }
    );
    expect(shareRes.status).toBe(200);
    expect(emitWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({ toUid: "prin-1", type: "BUDGET_OFFICE_SHARED" })
    );

    setActor("prin-1", "PRINCIPAL");
    const accCse = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/req-cse", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "req-cse" }) }
    );
    expect(accCse.status).toBe(200);
    const accOff = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/req-office", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "req-office" }) }
    );
    expect(accOff.status).toBe(200);

    const subRes = await submitToFinance(
      makeReq("http://localhost/api/college/budget-requests/submit-to-finance", "POST", {
        requestIds: ["req-cse", "req-office"],
      })
    );
    expect(subRes.status).toBe(200);

    // Finance approves College Office budget -> allocatedAmount must equal Total Expenditure (1200k + 1800k = 3000k), NOT minus 5000k Income
    setActor("fin-1", "FINANCE");
    const finApprove = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/req-office", "PATCH", {
        action: "APPROVE",
        fiscalYear: "2027-28",
      }),
      { params: Promise.resolve({ id: "req-office" }) }
    );
    expect(finApprove.status).toBe(200);

    const finBudgets = await asFirestore(fakeDb).collection("colleges").doc(COLLEGE_ID).collection("financeBudgets").get();
    expect(finBudgets.size).toBe(1);
    expect(finBudgets.docs[0].data().allocatedAmount).toBe(3000000);
  });
});
