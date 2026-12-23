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

const emitWorkflowMock = vi.fn(async () => undefined);
const resolveWorkflowMock = vi.fn(async () => undefined);

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => asFirestore(fakeDb),
}));

vi.mock("@/lib/auth/verifySession", () => ({
  isCollegeAdmin: (s: { realRole?: string }) => s.realRole === "COLLEGE_ADMIN",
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

const { PATCH: patchBudgetRequest } = await import("@/app/api/college/budget-requests/[id]/route");
const { POST: submitBatch } = await import("@/app/api/college/budget-requests/submit-to-finance/route");

function setActor(uid: string, role: string) {
  activeSession = {
    uid,
    email: `${uid}@yec.edu`,
    role,
    collegeId: COLLEGE_ID,
    locationId: "loc1",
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

describe("Principal Accept, Batch Submit to Finance, and Finance Return flow", () => {
  beforeEach(async () => {
    fakeDb = new FakeFirestore({ latencyMs: 1 });
    emitWorkflowMock.mockClear();
    resolveWorkflowMock.mockClear();

    const db = asFirestore(fakeDb);
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("hod-cse").set({
      name: "CSE HOD",
      role: "HOD",
      department: "CSE",
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("hod-ece").set({
      name: "ECE HOD",
      role: "HOD",
      department: "ECE",
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("prin1").set({
      name: "College Principal",
      role: "PRINCIPAL",
    });
    await db.collection("systemUsers").doc("fin1").set({
      role: "FINANCE",
      name: "Finance Officer",
    });

    const sampleNonRecurring = [
      {
        id: "g1",
        category: "Lab Equipment",
        items: [{ id: "item1", title: "Computers", description: "", price: 50000, extras: { quantity: "5" } }],
      },
    ];

    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("b-cse").set({
      collegeId: COLLEGE_ID,
      hodUid: "hod-cse",
      hodName: "CSE HOD",
      department: "CSE",
      academicYear: "2026-27",
      title: "Annual Budget",
      status: "PENDING_PRINCIPAL_VERIFICATION",
      nonRecurring: sampleNonRecurring,
      recurring: [],
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("b-ece").set({
      collegeId: COLLEGE_ID,
      hodUid: "hod-ece",
      hodName: "ECE HOD",
      department: "ECE",
      academicYear: "2026-27",
      title: "Annual Budget",
      status: "PENDING_PRINCIPAL_VERIFICATION",
      nonRecurring: sampleNonRecurring,
      recurring: [],
      history: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("stages Principal ACCEPT without sending to Finance, then submits selected departments in batch, and notifies Principal when Finance returns to HOD", async () => {
    // 1. Principal accepts CSE budget -> PRINCIPAL_ACCEPTED (Finance is NOT notified yet)
    setActor("prin1", "PRINCIPAL");
    const acc1 = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/b-cse", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "b-cse" }) }
    );
    expect(acc1.status).toBe(200);
    expect(((await acc1.json()) as { status: string }).status).toBe("PRINCIPAL_ACCEPTED");
    expect(emitWorkflowMock).not.toHaveBeenCalled();

    // 2. Principal tries to batch-submit b-ece before accepting it -> 409
    const earlyBatch = await submitBatch(
      makeReq("http://localhost/api/college/budget-requests/submit-to-finance", "POST", {
        requestIds: ["b-cse", "b-ece"],
      })
    );
    expect(earlyBatch.status).toBe(409);

    // 3. Principal accepts ECE too -> submits both together to Finance -> L1_FROZEN + Finance notified
    const acc2 = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/b-ece", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "b-ece" }) }
    );
    expect(acc2.status).toBe(200);

    const batchRes = await submitBatch(
      makeReq("http://localhost/api/college/budget-requests/submit-to-finance", "POST", {
        requestIds: ["b-cse", "b-ece"],
      })
    );
    expect(batchRes.status).toBe(200);
    expect(((await batchRes.json()) as { submittedCount: number }).submittedCount).toBe(2);

    const db = asFirestore(fakeDb);
    const cseDoc = (await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("b-cse").get()).data() as {
      status: string;
    };
    const eceDoc = (await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("b-ece").get()).data() as {
      status: string;
    };
    expect(cseDoc.status).toBe("L1_FROZEN");
    expect(eceDoc.status).toBe("L1_FROZEN");
    expect(emitWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({ toUid: "fin1", entityId: "b-cse" })
    );
    expect(emitWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({ toUid: "fin1", entityId: "b-ece" })
    );

    // 4. Finance returns CSE budget -> RETURNED_TO_HOD and notifies BOTH HOD and Principal
    emitWorkflowMock.mockClear();
    setActor("fin1", "FINANCE");
    const finReturn = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/b-cse", "PATCH", {
        action: "RETURN",
        remarks: "Reduce computers to 4",
      }),
      { params: Promise.resolve({ id: "b-cse" }) }
    );
    expect(finReturn.status).toBe(200);
    expect(emitWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({ toUid: "hod-cse", type: "BUDGET_REQUEST_RETURNED" })
    );
    expect(emitWorkflowMock).toHaveBeenCalledWith(
      expect.objectContaining({
        toUid: "prin1",
        type: "BUDGET_REQUEST_RETURNED",
        link: "/principal/budget/b-cse",
      })
    );

    // 5. Principal can edit and re-accept the returned budget directly if needed
    setActor("prin1", "PRINCIPAL");
    const prinEdit = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/b-cse", "PATCH", {
        action: "EDIT",
        nonRecurring: [
          {
            id: "g1",
            category: "Lab Equipment",
            items: [{ id: "item1", title: "Computers", description: "", price: 50000, extras: { quantity: "4" } }],
          },
        ],
        recurring: [],
      }),
      { params: Promise.resolve({ id: "b-cse" }) }
    );
    expect(prinEdit.status).toBe(200);

    const prinReaccept = await patchBudgetRequest(
      makeReq("http://localhost/api/college/budget-requests/b-cse", "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id: "b-cse" }) }
    );
    expect(prinReaccept.status).toBe(200);
    expect(((await prinReaccept.json()) as { status: string }).status).toBe("PRINCIPAL_ACCEPTED");
  });
});
