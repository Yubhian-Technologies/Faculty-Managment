import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

const emitMock = vi.fn(async () => undefined);
vi.mock("@/lib/notifications/workflowNotifications", () => ({
  emitWorkflowNotification: emitMock,
  resolveWorkflowNotifications: vi.fn(async () => undefined),
}));

const { resolveUserProfile, resolveUserName, resolveHodDepartments, scopeBudgetQueryByDepartment } =
  await import("./departmentScope");
const { applySalaryStructurePricing } = await import("./applySalaryStructurePricing");
const { applyManagementDecision } = await import("./managementApproval");

describe("budget helpers & workflows", () => {
  const COLLEGE_ID = "yec";
  let fake: FakeFirestore;

  beforeEach(() => {
    fake = new FakeFirestore({ latencyMs: 2 });
    emitMock.mockClear();
  });

  it("resolves user names for both college users and global systemUsers (FINANCE)", async () => {
    const db = asFirestore(fake);
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("hod1").set({
      name: "DORA BABU",
      department: "CSE",
    });
    await db.collection("systemUsers").doc("fin1").set({
      role: "FINANCE",
      name: "NARASIMHAM",
      email: "finance@sves.in",
    });

    await expect(resolveUserProfile(db, COLLEGE_ID, "hod1")).resolves.toEqual({
      name: "DORA BABU",
      department: "CSE",
    });
    await expect(resolveUserName(db, COLLEGE_ID, "fin1")).resolves.toBe("NARASIMHAM");
    await expect(resolveUserName(db, COLLEGE_ID, "missing")).resolves.toBe("Unknown");
  });

  it("resolves HOD departments from departments[] and scopes budgetQueries closed when unset", async () => {
    const db = asFirestore(fake);
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("hodMulti").set({
      name: "Multi HOD",
      department: "CSE",
      departments: ["CSE", "AI"],
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("r1").set({
      department: "CSE",
      title: "CSE Budget",
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("r2").set({
      department: "ECE",
      title: "ECE Budget",
    });

    const depts = await resolveHodDepartments(db, COLLEGE_ID, "hodMulti");
    expect(depts.sort()).toEqual(["AI", "CSE"]);

    const base = db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests");
    const scoped = await scopeBudgetQueryByDepartment(db, base, { uid: "hodMulti", role: "HOD", collegeId: COLLEGE_ID });
    const snap = await scoped.get();
    expect(snap.docs.map((d) => d.id)).toEqual(["r1"]);

    // Fails closed if user has no department
    const emptyScoped = await scopeBudgetQueryByDepartment(db, base, { uid: "nobody", role: "HOD", collegeId: COLLEGE_ID });
    const emptySnap = await emptyScoped.get();
    expect(emptySnap.size).toBe(0);
  });

  it("enforces server-side Staff Salaries pricing & active faculty headcount", async () => {
    const db = asFirestore(fake);
    await db.collection("colleges").doc(COLLEGE_ID).collection("salaryStructures").doc("s1").set({
      isActive: true,
      grossSalary: 75000,
      designation: "PROFESSOR",
      employmentType: "PERMANENT",
    });
    const facCol = db.collection("colleges").doc(COLLEGE_ID).collection("facultyMembers");
    await facCol.doc("f1").set({ department: "CSE", designation: "PROFESSOR", employeeCategory: "REGULAR", status: "ACTIVE" });
    await facCol.doc("f2").set({ department: "CSE", designation: "PROFESSOR", employeeCategory: "REGULAR", status: "RETAINERSHIP" });
    await facCol.doc("f3").set({ department: "CSE", designation: "PROFESSOR", employeeCategory: "REGULAR", status: "RESIGNED" });

    const out = await applySalaryStructurePricing(db, COLLEGE_ID, [
      {
        id: "g1",
        category: "Staff Salaries",
        items: [
          {
            id: "i1",
            title: "Professors",
            description: "",
            price: 999999, // tampered client price
            extras: { salaryStructureId: "s1", headcount: "50" }, // tampered headcount
          },
        ],
      },
    ], "CSE");

    expect(out[0].items[0].price).toBe(75000);
    expect(out[0].items[0].extras.headcount).toBe("2");
  });

  it("approves emergency requests atomically and notifies active global FINANCE users in systemUsers", async () => {
    const db = asFirestore(fake);
    await db.collection("systemUsers").doc("finActive").set({ role: "FINANCE", name: "Active Finance", isActive: true });
    await db.collection("systemUsers").doc("finInactive").set({ role: "FINANCE", name: "Old Finance", isActive: false });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("em1").set({
      collegeId: COLLEGE_ID,
      hodUid: "p1",
      hodName: "Principal",
      department: "CSE",
      academicYear: "2026-27",
      title: "Urgent UPS",
      isEmergency: true,
      emergencyType: "GOODS",
      status: "PENDING_MANAGEMENT_APPROVAL",
      nonRecurring: [],
      recurring: [],
      history: [],
    });

    // Two Management actors race to decide on the same emergency request: only one succeeds.
    const results = await Promise.allSettled([
      applyManagementDecision(db, COLLEGE_ID, "em1", "APPROVE", "m1", "Mgmt One"),
      applyManagementDecision(db, COLLEGE_ID, "em1", "REJECT", "m2", "Mgmt Two", "No funds"),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const updated = (await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("em1").get()).data() as {
      status: string;
    };
    if (updated.status === "L1_FROZEN") {
      expect(emitMock).toHaveBeenCalledTimes(1);
      expect(emitMock).toHaveBeenCalledWith(expect.objectContaining({
        toUid: "finActive",
        entityType: "budgetRequest",
        entityId: "em1",
        link: "/finance/budget-approvals",
      }));
    } else {
      expect(updated.status).toBe("MANAGEMENT_REJECTED");
    }
  });
});
