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
  requireCollegeContext: vi.fn(async (_req: Request, ...roles: string[]) => {
    if (!roles.includes(activeSession.role)) throw new Error("UNAUTHORIZED");
    return activeSession;
  }),
  requireCollegeMember: vi.fn(async (...roles: string[]) => {
    if (!roles.includes(activeSession.role)) throw new Error("UNAUTHORIZED");
    return activeSession;
  }),
}));

vi.mock("@/lib/notify", () => ({
  notify: vi.fn(async () => undefined),
  notifyRole: vi.fn(async () => undefined),
}));

const { POST: createIndent, GET: listIndents } = await import("@/app/api/college/indent-requests/route");
const { GET: getIndent, PATCH: patchIndent } = await import("@/app/api/college/indent-requests/[id]/route");
const { GET: getApprovedItems } = await import("@/app/api/college/indent-requests/approved-items/route");
const { createInitialPurchaseOrder } = await import("@/components/shared/indent/PurchaseOrderForm");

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

async function seedActors() {
  const db = asFirestore(fakeDb);
  await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("hod1").set({
    name: "Dr. CSE HOD",
    department: "CSE",
  });
  await db.collection("colleges").doc(COLLEGE_ID).collection("users").doc("prin1").set({
    name: "Dr. Principal",
  });
  await db.collection("systemUsers").doc("pur1").set({
    role: "PURCHASE_DEPT",
    name: "Purchase Officer",
  });
  await db.collection("systemUsers").doc("fin1").set({
    role: "FINANCE",
    name: "Finance Controller",
  });
  await db.collection("systemUsers").doc("mgmt1").set({
    role: "MANAGEMENT",
    name: "Campus Director",
  });
  await db.collection("colleges").doc(COLLEGE_ID).collection("budgetRequests").doc("bud-cse-1").set({
    collegeId: COLLEGE_ID,
    hodUid: "hod1",
    hodName: "Dr. CSE HOD",
    department: "CSE",
    academicYear: "2026-27",
    title: "CSE Annual Budget",
    requestDate: new Date().toISOString(),
    status: "FINANCE_APPROVED",
    financeBudgetId: "fb-cse-1",
    nonRecurring: [
      {
        id: "nr1",
        category: "Lab Equipment",
        items: [
          { id: "i1", title: "Digital Oscilloscope", description: "100MHz", price: 25000, extras: { quantity: "2" } },
          { id: "b-comp", title: "Computers", description: "Core i7", price: 50000, extras: { quantity: "10" } },
          { id: "g1", title: "Workstation", description: "GPU", price: 60000, extras: { quantity: "1" } },
        ],
      },
      {
        id: "nr2",
        category: "Other Equipment",
        items: [
          { id: "b-wp", title: "Water Purifier", description: "RO", price: 18000, extras: { quantity: "1" } },
        ],
      },
    ],
    recurring: [
      {
        id: "r1",
        category: "Staff Salaries",
        items: [
          { id: "b-sal", title: "Professor", description: "", price: 75000, extras: { headcount: "2" } },
        ],
      },
      {
        id: "r2",
        category: "Workshops/Seminars/Paper Presentations",
        items: [
          { id: "n1", title: "Speaker honorarium & travel", description: "", price: 15000, extras: {} },
          { id: "n2", title: "Travel", description: "", price: 5000, extras: {} },
        ],
      },
    ],
    history: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

describe("Indent Raising & Goods / Non-Goods Workflow", () => {
  beforeEach(async () => {
    fakeDb = new FakeFirestore({ latencyMs: 1 });
    await seedActors();
  });

  it("executes the complete GOODS lifecycle including returns, Gate Pass, sequential delivery, Not Satisfied recovery, and GRN acceptance", async () => {
    // 1. HOD raises Goods indent -> PENDING_PRINCIPAL_VERIFICATION
    setActor("hod1", "HOD");
    const createRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Oscilloscopes for Lab",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "i1",
            description: "Digital Oscilloscope",
            quantity: 2,
            estimatedUnitPrice: 25000,
            budgetRequestId: "bud-cse-1",
            budgetCategory: "Lab Equipment",
            budgetItemId: "i1",
          },
        ],
      })
    );
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    // 2. Principal returns to HOD -> HOD edits & resubmits -> Principal verifies -> Purchase Review
    setActor("prin1", "PRINCIPAL");
    let res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "RETURN",
        remarks: "Specify 100MHz model",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("RETURNED_TO_HOD");

    setActor("hod1", "HOD");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        title: "100MHz Oscilloscopes for Lab",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "i1",
            description: "Digital Oscilloscope 100MHz",
            quantity: 2,
            estimatedUnitPrice: 25000,
            budgetRequestId: "bud-cse-1",
            budgetCategory: "Lab Equipment",
            budgetItemId: "i1",
          },
        ],
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_PRINCIPAL_VERIFICATION");

    setActor("prin1", "PRINCIPAL");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "VERIFY" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_PURCHASE_REVIEW");

    // 3. Purchase returns to Principal -> Principal fixes & resends -> Purchase accepts & sends 3 quotations to Finance
    setActor("pur1", "PURCHASE_DEPT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "RETURN",
        remarks: "Need quantity breakdown",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("RETURNED_TO_PRINCIPAL");

    setActor("prin1", "PRINCIPAL");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "RESEND",
        remarks: "Confirmed 2 units",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_PURCHASE_REVIEW");

    setActor("pur1", "PURCHASE_DEPT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "ACCEPT" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PURCHASE_ACCEPTED");

    const quotes = [
      {
        id: "q1",
        vendorName: "Vendor A",
        vendorAddress: "Hyderabad",
        quotationNumber: "Q-1 / 20/12/2026",
        termsAndConditions: "Net 30",
        price: 0, // recomputed from itemPrices (2 * 23000 = 46000)
        expectedDeliveryDate: "2027-01-10",
        itemPrices: [{ itemId: "i1", description: "Digital Oscilloscope 100MHz", quantity: 2, unitRate: 23000, total: 46000 }],
      },
      {
        id: "q2",
        vendorName: "Vendor B",
        vendorAddress: "Vijayawada",
        quotationNumber: "Q-2 / 20/12/2026",
        termsAndConditions: "Net 15",
        price: 0, // recomputed from itemPrices (2 * 24000 = 48000)
        expectedDeliveryDate: "2027-01-12",
        itemPrices: [{ itemId: "i1", description: "Digital Oscilloscope 100MHz", quantity: 2, unitRate: 24000, total: 48000 }],
      },
      {
        id: "q3",
        vendorName: "Vendor C",
        termsAndConditions: "Advance",
        price: 52000,
        expectedDeliveryDate: "2027-01-15",
      },
    ];
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "SEND_TO_FINANCE",
        quotations: quotes,
        selectedQuotationId: "q1",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_FINANCE_REVIEW");

    // 4. Finance returns to Purchase -> Purchase resends -> Finance approves (creates VENDOR payment)
    setActor("fin1", "FINANCE");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "RETURN",
        remarks: "Confirm warranty in quote 1",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("RETURNED_TO_PURCHASE");

    setActor("pur1", "PURCHASE_DEPT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "SEND_TO_FINANCE",
        quotations: quotes,
        selectedQuotationId: "q1",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);

    setActor("fin1", "FINANCE");
    // Finance selects alternate quotation q2 (Vendor B, 50000) or could enter newQuotation
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "APPROVE",
        selectedQuotationId: "q2",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    const finApproved = (await res.json()) as {
      request: { status: string; financePaymentId?: string; selectedQuotationId?: string };
    };
    expect(finApproved.request.status).toBe("APPROVED");
    expect(finApproved.request.selectedQuotationId).toBe("q2");
    expect(finApproved.request.financePaymentId).toBeTruthy();

    // 5. Purchase fills PO -> PO_PENDING_FINANCE -> Finance returns PO -> Purchase corrects & resends -> Finance accepts PO (PO_APPROVED) -> Purchase issues Gate Pass
    const poPayload = {
      address: "YEC Campus, Tadepalligudem",
      supplierAddress: "Vendor A, Hyderabad",
      reqNoWithDate: "REQ-1 / 21-12-2026",
      enqWithDate: "ENQ-2 / 18-12-2026",
      qutNoWithDate: "QUT-9 / 19-12-2026",
      pqNoWithDate: "PO-2026-041 / 21-12-2026",
      consigneeAddress: "CSE Block, YEC",
      phNo: "",
      contactNo: "9876543210",
      phNoAndContactNo: "9876543210",
      items: [
        {
          id: "po1",
          sNo: 1,
          description: "Digital Oscilloscope 100MHz",
          itemSpecification: "Dual Channel",
          uom: "Nos",
          qty: 2,
          rate: 24000,
          value: 0,
          discountPercent: 0,
          sgst: 0,
          cgst: 0,
        },
      ],
      rupeesInWords: "",
      basicPrice: 0,
      discount: 1000,
      sgstPercent: 9,
      cgstPercent: 9,
      igstPercent: 0,
      sgstAmount: 0,
      cgstAmount: 0,
      igstAmount: 0,
      freight: 500,
      otherCharges: 200,
      netWorth: 0,
      termsAndConditions: {
        usageAt: "CSE Lab",
        paymentTerms: "Net 30",
        deliveryPeriod: "10 Days",
        warranty: "2 Years",
        taxes: "18% GST Extra",
        transport: "F.O.R Destination",
        otherTerms: "Installation included",
      },
    };

    setActor("pur1", "PURCHASE_DEPT");
    // Cannot issue Gate Pass directly before PO is approved by Finance
    const blockedGp = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "ISSUE_GATE_PASS",
        gatePassNumber: "GP-101",
        gatePassDispatchDate: "2026-12-22",
        gatePassSupplierName: "Vendor A",
        gatePassMaterialName: "Digital Oscilloscope 100MHz",
        gatePassQuantity: "2",
        gatePassVehicleNumber: "AP 39 AB 1234",
        gatePassUnloadingPoint: "Main Store",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(blockedGp.status).toBe(400);

    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "SUBMIT_PO",
        purchaseOrder: poPayload,
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PO_PENDING_FINANCE");

    // Finance returns PO with reason -> Purchase corrects & resends -> Finance approves PO -> PO_APPROVED
    setActor("fin1", "FINANCE");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "RETURN_PO",
        remarks: "Update warranty clause to 3 Years",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string; poReturnedReason: string } }).request).toMatchObject({
      status: "PO_RETURNED_TO_PURCHASE",
      poReturnedReason: "Update warranty clause to 3 Years",
    });

    setActor("pur1", "PURCHASE_DEPT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "SUBMIT_PO",
        purchaseOrder: {
          ...poPayload,
          termsAndConditions: { ...poPayload.termsAndConditions, warranty: "3 Years" },
        },
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PO_PENDING_FINANCE");

    setActor("fin1", "FINANCE");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "APPROVE_PO" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    // PO_APPROVED preserves Finance's selected quotation snapshot & requires Purchase Receipt before Gate Pass
    expect(
      ((await res.json()) as {
        request: {
          status: string;
          poApprovedAt?: unknown;
          purchaseOrder?: {
            basicPrice: number;
            sgstAmount: number;
            cgstAmount: number;
            netWorth: number;
            rupeesInWords: string;
            selectedQuotation?: { id: string; vendorName: string };
          };
        };
      }).request
    ).toMatchObject({
      status: "PO_APPROVED",
      purchaseOrder: {
        basicPrice: 48000,
        sgstAmount: 4230,
        cgstAmount: 4230,
        netWorth: 56160,
        rupeesInWords: "Rupees Fifty Six Thousand One Hundred Sixty Only",
        selectedQuotation: { id: "q2", vendorName: "Vendor B" },
      },
    });

    // Receipt must be uploaded before Gate Pass can be issued
    setActor("pur1", "PURCHASE_DEPT");
    const blockedBeforeReceipt = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "ISSUE_GATE_PASS",
        gatePassNumber: "GP-101",
        gatePassDispatchDate: "2026-12-22",
        gatePassSupplierName: "Vendor B",
        gatePassMaterialName: "Digital Oscilloscope 100MHz",
        gatePassQuantity: "2",
        gatePassVehicleNumber: "AP 39 AB 1234",
        gatePassUnloadingPoint: "Main Store",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(blockedBeforeReceipt.status).toBe(400);

    // Upload Purchase Receipt -> GOODS_PURCHASED -> then Issue Gate Pass -> GATE_PASS_ISSUED
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "UPLOAD_RECEIPT",
        receiptUrl: "https://example.com/bill.pdf",
        receiptFileName: "bill.pdf",
        receiptAmount: 56160,
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("GOODS_PURCHASED");

    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "ISSUE_GATE_PASS",
        gatePassNumber: "GP-101",
        gatePassDispatchDate: "2026-12-22",
        gatePassSupplierName: "Vendor B",
        gatePassMaterialName: "Digital Oscilloscope 100MHz",
        gatePassQuantity: "2",
        gatePassVehicleNumber: "AP 39 AB 1234",
        gatePassUnloadingPoint: "Main Store",
        gatePassInTime: "10:15",
        gatePassOutTime: "11:00",
        gatePassRemarks: "Delivered via Main Gate",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as {
        request: { status: string; gatePassVehicleNumber: string };
      }).request
    ).toMatchObject({
      status: "GATE_PASS_ISSUED",
      gatePassVehicleNumber: "AP 39 AB 1234",
    });

    // 6. HOD sequential checkpoints: cannot skip Installed before Received
    setActor("hod1", "HOD");
    const badOrder = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "MARK_INSTALLED" }),
      { params: Promise.resolve({ id }) }
    );
    expect(badOrder.status).toBe(400);

    for (const [act, expected] of [
      ["MARK_RECEIVED", "GOODS_RECEIVED"],
      ["MARK_INSTALLED", "GOODS_INSTALLED"],
      ["MARK_DEMONSTRATED", "DEMO_COMPLETED"],
    ] as const) {
      res = await patchIndent(
        makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: act }),
        { params: Promise.resolve({ id }) }
      );
      expect(res.status).toBe(200);
      expect(((await res.json()) as { request: { status: string } }).request.status).toBe(expected);
    }

    // 7. Not Satisfied requires reason & blocks GRN until HOD later marks Satisfied
    const badNotSat = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "MARK_NOT_SATISFIED",
        remarks: "",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(badNotSat.status).toBe(400);

    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "MARK_NOT_SATISFIED",
        remarks: "Probe cables missing",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string; notSatisfiedReason: string } }).request).toMatchObject({
      status: "NOT_SATISFIED",
      notSatisfiedReason: "Probe cables missing",
    });

    const blockedGrn = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "UPLOAD_GRN",
        grnNumber: "GRN-1",
        grnMessage: "Trying early",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(blockedGrn.status).toBe(400);

    // HOD marks Satisfied -> AWAITING_GRN -> uploads GRN -> Principal accepts -> COMPLETED
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "MARK_SATISFIED" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("AWAITING_GRN");

    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "UPLOAD_GRN",
        grnNumber: "GRN-2026-09",
        grnMessage: "All probes delivered and working",
        grnDetails: {
          lrNo: "LR-551",
          gpNo: "GP-101",
          gpDt: "2026-12-22",
          invoiceNo: "INV-900",
          invoiceDt: "2026-12-22",
          supplierAddress: "Vendor A, Hyderabad",
          grnNo: "GRN-2026-09",
          date: "2026-12-23",
          reqNoAndDt: "REQ-1 / 21-12-2026",
          poNoAndDt: "PO-10 / 21-12-2026",
          items: [
            {
              id: "gi1",
              sNo: 1,
              itemCode: "OSC-100",
              itemName: "Digital Oscilloscope 100MHz",
              itemSpecification: "Dual Channel",
              uom: "Nos",
              dcQty: 2,
              receivedQty: 2,
              acceptedQty: 2,
              unitPrice: 24000,
              value: 0, // intentionally stale — server must recompute 48000
            },
          ],
          narration: "All probes delivered and working",
          gross: 0,
          discount: 1000,
          sgst: 4230,
          cgst: 4230,
          igst: 0,
          otherCharges: 200,
          freight: 500,
          roundoff: 0.4,
          grandTotal: 0,
        },
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    const grnRes = (await res.json()) as {
      request: { status: string; grnDetails?: { gross: number; grandTotal: number } };
    };
    expect(grnRes.request.status).toBe("GRN_PENDING_PRINCIPAL");
    expect(grnRes.request.grnDetails).toMatchObject({
      gross: 48000,
      grandTotal: 56160.4,
    });

    setActor("prin1", "PRINCIPAL");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "APPROVE_GRN" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string; grnNumber: string } }).request).toMatchObject({
      status: "COMPLETED",
      grnNumber: "GRN-2026-09",
    });
  });

  it("executes the complete NON_GOODS lifecycle skipping Purchase Dept, with Not Satisfied reason & GRN acceptance", async () => {
    setActor("hod1", "HOD");
    const createRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Annual Workshop Guest Honorarium",
        category: "Workshops/Seminars/Paper Presentations",
        requestType: "NON_GOODS",
        items: [
          {
            id: "n1",
            description: "Speaker honorarium & travel",
            quantity: 1,
            estimatedUnitPrice: 15000,
            budgetRequestId: "bud-cse-1",
            budgetCategory: "Workshops/Seminars/Paper Presentations",
            budgetItemId: "n1",
          },
        ],
      })
    );
    expect(createRes.status).toBe(201);
    const { id } = (await createRes.json()) as { id: string };

    // Principal accepts -> skips Purchase Dept straight to PENDING_FINANCE_REVIEW
    setActor("prin1", "PRINCIPAL");
    let res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "VERIFY" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_FINANCE_REVIEW");

    // Finance returns NON_GOODS -> goes to RETURNED_TO_PRINCIPAL (not Purchase)
    setActor("fin1", "FINANCE");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "RETURN",
        remarks: "Clarify workshop date",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("RETURNED_TO_PRINCIPAL");

    setActor("prin1", "PRINCIPAL");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "RESEND" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);

    // Finance approves -> APPROVED + STAFF_REIMBURSEMENT payment
    setActor("fin1", "FINANCE");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "APPROVE" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("APPROVED");

    const paySnap = await asFirestore(fakeDb)
      .collection("colleges")
      .doc(COLLEGE_ID)
      .collection("financePayments")
      .get();
    expect(paySnap.docs[0].data().type).toBe("STAFF_REIMBURSEMENT");

    // HOD marks Not Satisfied -> then Satisfied -> uploads GRN -> Principal accepts -> COMPLETED
    setActor("hod1", "HOD");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "MARK_NOT_SATISFIED",
        remarks: "Attendance sheet pending",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("NOT_SATISFIED");

    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "MARK_SATISFIED" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("AWAITING_GRN");

    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "UPLOAD_GRN",
        grnNumber: "GRN-NG-01",
        grnMessage: "Workshop conducted and reports verified",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("GRN_PENDING_PRINCIPAL");

    setActor("prin1", "PRINCIPAL");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "APPROVE_GRN" }),
      { params: Promise.resolve({ id }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("COMPLETED");

    // Query filter check: Finance queries status=COMPLETED&requestType=NON_GOODS
    setActor("fin1", "FINANCE");
    const listRes = await listIndents(
      makeReq("http://localhost/api/college/indent-requests?status=COMPLETED&requestType=NON_GOODS", "GET")
    );
    expect(listRes.status).toBe(200);
    expect(((await listRes.json()) as { requests: unknown[] }).requests).toHaveLength(1);
  });

  it("hides pre-Principal and NON_GOODS indents from Purchase Dept, hides pre-Finance indents from Finance, and keeps Management unscoped", async () => {
    // Seed a Goods indent still at PENDING_PRINCIPAL_VERIFICATION and a Non-Goods indent
    setActor("hod1", "HOD");
    const goodsRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Pending Lab PCs",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "g1",
            description: "Workstation",
            quantity: 1,
            estimatedUnitPrice: 60000,
            budgetRequestId: "bud-cse-1",
            budgetCategory: "Lab Equipment",
            budgetItemId: "g1",
          },
        ],
      })
    );
    const { id: goodsId } = (await goodsRes.json()) as { id: string };

    const ngRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Guest Seminar",
        category: "Workshops/Seminars/Paper Presentations",
        requestType: "NON_GOODS",
        items: [
          {
            id: "n2",
            description: "Travel",
            quantity: 1,
            estimatedUnitPrice: 5000,
            budgetRequestId: "bud-cse-1",
            budgetCategory: "Workshops/Seminars/Paper Presentations",
            budgetItemId: "n2",
          },
        ],
      })
    );
    const { id: ngId } = (await ngRes.json()) as { id: string };

    // Before Principal accepts: Purchase Dept & Finance see 0 indents and get 403 on direct [id] fetch
    setActor("pur1", "PURCHASE_DEPT");
    let purList = await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"));
    expect(((await purList.json()) as { requests: unknown[] }).requests).toHaveLength(0);
    expect((await getIndent(makeReq(`http://localhost/api/college/indent-requests/${goodsId}`, "GET"), { params: Promise.resolve({ id: goodsId }) })).status).toBe(403);

    setActor("fin1", "FINANCE");
    let finList = await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"));
    expect(((await finList.json()) as { requests: unknown[] }).requests).toHaveLength(0);

    // Management sees both pre-Principal indents normally
    setActor("mgmt1", "MANAGEMENT");
    const mgmtList = await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"));
    expect(((await mgmtList.json()) as { requests: unknown[] }).requests).toHaveLength(2);

    // Principal accepts both -> Goods becomes visible ONLY to Purchase Dept (Finance still 0),
    // Non-Goods becomes visible ONLY to Finance (Purchase still cannot see Non-Goods)
    setActor("prin1", "PRINCIPAL");
    await patchIndent(makeReq(`http://localhost/api/college/indent-requests/${goodsId}`, "PATCH", { action: "VERIFY" }), { params: Promise.resolve({ id: goodsId }) });
    await patchIndent(makeReq(`http://localhost/api/college/indent-requests/${ngId}`, "PATCH", { action: "VERIFY" }), { params: Promise.resolve({ id: ngId }) });

    setActor("pur1", "PURCHASE_DEPT");
    purList = await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"));
    const purItems = ((await purList.json()) as { requests: Array<{ id: string }> }).requests;
    expect(purItems.map((r) => r.id)).toEqual([goodsId]);
    expect((await getIndent(makeReq(`http://localhost/api/college/indent-requests/${ngId}`, "GET"), { params: Promise.resolve({ id: ngId }) })).status).toBe(403);

    setActor("fin1", "FINANCE");
    finList = await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"));
    const finItems = ((await finList.json()) as { requests: Array<{ id: string }> }).requests;
    expect(finItems.map((r) => r.id)).toEqual([ngId]);

    // Super Admin can also act (e.g. SEND_TO_FINANCE from Purchase view) without hitting 401
    setActor("sa1", "SUPER_ADMIN");
    await patchIndent(makeReq(`http://localhost/api/college/indent-requests/${goodsId}`, "PATCH", { action: "ACCEPT" }), { params: Promise.resolve({ id: goodsId }) });
    const saSend = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${goodsId}`, "PATCH", {
        action: "SEND_TO_FINANCE",
        quotations: [
          { id: "q1", vendorName: "V1", termsAndConditions: "Net 30", price: 1000, expectedDeliveryDate: "2027-01-01" },
          { id: "q2", vendorName: "V2", termsAndConditions: "Net 30", price: 1100, expectedDeliveryDate: "2027-01-02" },
          { id: "q3", vendorName: "V3", termsAndConditions: "Net 30", price: 1200, expectedDeliveryDate: "2027-01-03" },
        ],
        selectedQuotationId: "q1",
      }),
      { params: Promise.resolve({ id: goodsId }) }
    );
    expect(saSend.status).toBe(200);
  });

  it("restricts indent items strictly to Finance-approved budget items (excluding Staff Salaries) and enforces remaining quantity limits", async () => {
    setActor("hod1", "HOD");

    // 1. Approved-items list excludes Staff Salaries
    const approvedRes = await getApprovedItems(
      makeReq("http://localhost/api/college/indent-requests/approved-items", "GET")
    );
    expect(approvedRes.status).toBe(200);
    const approvedPayload = (await approvedRes.json()) as {
      items: Array<{ budgetItemId: string; title: string; approvedQty: number; remainingQty: number }>;
    };
    expect(approvedPayload.items.some((i) => i.budgetItemId === "b-sal")).toBe(false);
    expect(approvedPayload.items.find((i) => i.budgetItemId === "b-comp")).toMatchObject({
      approvedQty: 10,
      remainingQty: 10,
    });

    // 2. Unapproved item & Staff Salaries are rejected
    const unapprovedRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Random Fridge",
        category: "Other Equipment",
        requestType: "GOODS",
        items: [{ id: "x1", description: "Mini Fridge", quantity: 1, estimatedUnitPrice: 12000 }],
      })
    );
    expect(unapprovedRes.status).toBe(400);

    const salaryRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Salary Indent",
        category: "Staff Salaries",
        requestType: "NON_GOODS",
        items: [
          {
            id: "s1",
            description: "Professor",
            quantity: 1,
            estimatedUnitPrice: 75000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-sal",
          },
        ],
      })
    );
    expect(salaryRes.status).toBe(400);

    // 3. Exceeding approved quantity (11 > 10 Computers) is blocked
    const overRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Too many PCs",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c1",
            description: "Computers",
            quantity: 11,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(overRes.status).toBe(400);

    // 4. Raise 2 Computers -> remaining becomes 8; raising 9 fails; raising 8 succeeds; raising 1 more fails
    const first2 = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Batch 1 Computers",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c1",
            description: "Computers",
            quantity: 2,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(first2.status).toBe(201);
    const { id: firstId } = (await first2.json()) as { id: string };

    const nineRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Too many remaining",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c2",
            description: "Computers",
            quantity: 9,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(nineRes.status).toBe(400);

    const remaining8 = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Batch 2 Computers",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c3",
            description: "Computers",
            quantity: 8,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(remaining8.status).toBe(201);

    const exhaustedRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Extra 1 Computer",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c4",
            description: "Computers",
            quantity: 1,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(exhaustedRes.status).toBe(400);

    // 5. Returning Batch 1 lets HOD edit its quantity from 2 -> 2 (not blocked by its own prior 2)
    setActor("prin1", "PRINCIPAL");
    await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${firstId}`, "PATCH", {
        action: "RETURN",
        remarks: "Confirm specs",
      }),
      { params: Promise.resolve({ id: firstId }) }
    );
    setActor("hod1", "HOD");
    const resubmitSame = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${firstId}`, "PATCH", {
        title: "Batch 1 Computers Revised",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c1",
            description: "Computers",
            quantity: 2,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      }),
      { params: Promise.resolve({ id: firstId }) }
    );
    expect(resubmitSame.status).toBe(200);

    // 6. Rejecting Batch 1 releases those 2 Computers back to the budget
    setActor("prin1", "PRINCIPAL");
    await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${firstId}`, "PATCH", {
        action: "REJECT",
        remarks: "Cancelled",
      }),
      { params: Promise.resolve({ id: firstId }) }
    );
    setActor("hod1", "HOD");
    const afterReject = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Batch 3 Computers",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c5",
            description: "Computers",
            quantity: 2,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(afterReject.status).toBe(201);
  });

  it("persists GST, discount, freight, warranty & terms on quotations (Purchase & Finance) and auto-fills Purchase Order", async () => {
    setActor("hod1", "HOD");
    const cRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "PO Auto-fill Test",
        category: "Lab Equipment",
        requestType: "GOODS",
        items: [
          {
            id: "c1",
            description: "Computers",
            quantity: 2,
            estimatedUnitPrice: 50000,
            budgetRequestId: "bud-cse-1",
            budgetCategory: "Lab Equipment",
            budgetItemId: "b-comp",
          },
        ],
      })
    );
    expect(cRes.status).toBe(201);
    const { id } = (await cRes.json()) as { id: string };

    setActor("prin1", "PRINCIPAL");
    await patchIndent(makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "VERIFY" }), { params: Promise.resolve({ id }) });

    setActor("pur1", "PURCHASE_DEPT");
    await patchIndent(makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", { action: "ACCEPT" }), { params: Promise.resolve({ id }) });

    // 2 * 50000 = 100000 basic; -5000 discount = 95000 taxable; +9% SGST (8550) + 9% CGST (8550) + 500 freight = 112600
    const sendRes = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "SEND_TO_FINANCE",
        quotations: [
          {
            id: "q1",
            vendorName: "Vendor One",
            vendorAddress: "Hyderabad",
            discount: 5000,
            sgstPercent: 9,
            cgstPercent: 9,
            freight: 500,
            expectedDeliveryDate: "2027-01-10",
            warranty: "2 Years Onsite",
            paymentTerms: "Net 30",
            taxes: "18% GST Extra",
            transport: "Free door delivery",
            itemPrices: [{ itemId: "c1", description: "Computers", quantity: 2, unitRate: 50000, total: 100000 }],
          },
          {
            id: "q2",
            vendorName: "Vendor Two",
            expectedDeliveryDate: "2027-01-12",
            termsAndConditions: "Standard",
            price: 115000,
          },
          {
            id: "q3",
            vendorName: "Vendor Three",
            expectedDeliveryDate: "2027-01-15",
            termsAndConditions: "Standard",
            price: 118000,
          },
        ],
        selectedQuotationId: "q1",
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(sendRes.status).toBe(200);
    const sentReq = ((await sendRes.json()) as { request: { quotations: Array<{ price: number }> } }).request;
    expect(sentReq.quotations[0].price).toBe(112600);

    // Finance adds a new quotation with taxes/warranty and approves
    setActor("fin1", "FINANCE");
    const finRes = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${id}`, "PATCH", {
        action: "APPROVE",
        newQuotation: {
          vendorName: "Finance Preferred Vendor",
          vendorAddress: "Vijayawada",
          quotationNumber: "FIN-Q-99",
          discount: 2000,
          sgstPercent: 9,
          cgstPercent: 9,
          otherCharges: 300,
          expectedDeliveryDate: "2027-01-08",
          warranty: "3 Years Comprehensive",
          paymentTerms: "100% after demo",
          taxes: "9% SGST + 9% CGST",
          transport: "Vendor scope",
          otherTerms: "Include installation",
          itemPrices: [{ itemId: "c1", description: "Computers", quantity: 2, unitRate: 48000, total: 96000 }],
        },
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(finRes.status).toBe(200);
    const approvedPayload = (await finRes.json()) as {
      request: Parameters<typeof createInitialPurchaseOrder>[0];
    };
    const po = createInitialPurchaseOrder(approvedPayload.request);
    // 96000 - 2000 = 94000 taxable; 9% SGST = 8460; 9% CGST = 8460; +300 other = 111220
    expect(po.supplierAddress).toBe("Vijayawada");
    expect(po.qutNoWithDate).toBe("FIN-Q-99");
    expect(po.basicPrice).toBe(96000);
    expect(po.discount).toBe(2000);
    expect(po.sgstPercent).toBe(9);
    expect(po.cgstPercent).toBe(9);
    expect(po.sgstAmount).toBe(8460);
    expect(po.cgstAmount).toBe(8460);
    expect(po.otherCharges).toBe(300);
    expect(po.netWorth).toBe(111220);
    expect(po.termsAndConditions.warranty).toBe("3 Years Comprehensive");
    expect(po.termsAndConditions.paymentTerms).toBe("100% after demo");
    expect(po.termsAndConditions.taxes).toBe("₹16,920 (SGST 9% + CGST 9%)");
    expect(po.termsAndConditions.transport).toBe("Vendor scope");
    expect(po.termsAndConditions.deliveryPeriod).toBe("2027-01-08");
    expect(po.termsAndConditions.usageAt).toBe("");
  });

  it("executes Emergency Budget Indent routing (HOD -> Principal -> Management -> Purchase Dept for GOODS or Finance for NON_GOODS) without consuming normal budget quotas", async () => {
    // 1. Emergency indent requires emergencyReason
    setActor("hod1", "HOD");
    const missingReason = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Urgent Generator Repair",
        category: "Other Equipment",
        requestType: "GOODS",
        isEmergency: true,
        items: [{ id: "em1", description: "Computers", quantity: 3, estimatedUnitPrice: 40000 }],
      })
    );
    expect(missingReason.status).toBe(400);

    // 2. HOD raises Emergency GOODS indent with any item -> PENDING_PRINCIPAL_VERIFICATION
    const emGoodsRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Emergency UPS & Computers",
        category: "Other Equipment",
        requestType: "GOODS",
        isEmergency: true,
        emergencyReason: "Lab server UPS burnt out before exam",
        items: [{ id: "em1", description: "Computers", quantity: 4, estimatedUnitPrice: 45000 }],
      })
    );
    expect(emGoodsRes.status).toBe(201);
    const { id: emGoodsId } = (await emGoodsRes.json()) as { id: string };

    // Normal approved budget Computers quota (10) must NOT be reduced by emergency indents
    const appRes = await getApprovedItems(makeReq("http://localhost/api/college/indent-requests/approved-items", "GET"));
    const compOpt = ((await appRes.json()) as { items: Array<{ budgetItemId: string; remainingQty: number }> }).items.find(
      (i) => i.budgetItemId === "b-comp"
    );
    expect(compOpt?.remainingQty).toBe(10);

    // 3. Principal accepts -> PENDING_MANAGEMENT_APPROVAL (still hidden from Purchase Dept & Finance)
    setActor("prin1", "PRINCIPAL");
    let res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${emGoodsId}`, "PATCH", { action: "VERIFY" }),
      { params: Promise.resolve({ id: emGoodsId }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_MANAGEMENT_APPROVAL");

    setActor("pur1", "PURCHASE_DEPT");
    expect(((await (await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"))).json()) as { requests: unknown[] }).requests).toHaveLength(0);
    setActor("fin1", "FINANCE");
    expect(((await (await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"))).json()) as { requests: unknown[] }).requests).toHaveLength(0);

    // 4. Management approves GOODS emergency indent -> PENDING_PURCHASE_REVIEW (Purchase prepares quotations -> Finance -> normal flow)
    setActor("mgmt1", "MANAGEMENT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${emGoodsId}`, "PATCH", { action: "APPROVE" }),
      { params: Promise.resolve({ id: emGoodsId }) }
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { request: { status: string; managementApprovedByName: string } }).request).toMatchObject({
      status: "PENDING_PURCHASE_REVIEW",
      managementApprovedByName: "Campus Director",
    });

    setActor("pur1", "PURCHASE_DEPT");
    const purList = (await (await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"))).json()) as {
      requests: Array<{ id: string }>;
    };
    expect(purList.requests.map((r) => r.id)).toEqual([emGoodsId]);

    // 5. Emergency NON_GOODS indent -> Principal -> Management (return -> resend -> approve) -> skips Purchase straight to FINANCE
    setActor("hod1", "HOD");
    const emNgRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Emergency Guest Expert Inspection",
        category: "Guest Faculty/Guest Lectures",
        requestType: "NON_GOODS",
        isEmergency: true,
        emergencyReason: "Accreditation committee inspection fee",
        items: [{ id: "ng-em", description: "Expert Honorarium", quantity: 1, estimatedUnitPrice: 20000 }],
      })
    );
    expect(emNgRes.status).toBe(201);
    const { id: emNgId } = (await emNgRes.json()) as { id: string };

    setActor("prin1", "PRINCIPAL");
    await patchIndent(makeReq(`http://localhost/api/college/indent-requests/${emNgId}`, "PATCH", { action: "VERIFY" }), {
      params: Promise.resolve({ id: emNgId }),
    });

    setActor("mgmt1", "MANAGEMENT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${emNgId}`, "PATCH", {
        action: "RETURN",
        remarks: "Confirm committee dates",
      }),
      { params: Promise.resolve({ id: emNgId }) }
    );
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("RETURNED_TO_PRINCIPAL");

    // Principal resends -> goes back to Management (since Management hasn't approved yet)
    setActor("prin1", "PRINCIPAL");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${emNgId}`, "PATCH", {
        action: "RESEND",
        remarks: "Scheduled next week",
      }),
      { params: Promise.resolve({ id: emNgId }) }
    );
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_MANAGEMENT_APPROVAL");

    // Management approves NON_GOODS -> skips Purchase Dept directly to PENDING_FINANCE_REVIEW
    setActor("mgmt1", "MANAGEMENT");
    res = await patchIndent(
      makeReq(`http://localhost/api/college/indent-requests/${emNgId}`, "PATCH", { action: "APPROVE" }),
      { params: Promise.resolve({ id: emNgId }) }
    );
    expect(((await res.json()) as { request: { status: string } }).request.status).toBe("PENDING_FINANCE_REVIEW");

    setActor("fin1", "FINANCE");
    const finList = (await (await listIndents(makeReq("http://localhost/api/college/indent-requests", "GET"))).json()) as {
      requests: Array<{ id: string }>;
    };
    expect(finList.requests.map((r) => r.id)).toEqual([emNgId]);
  });
});
