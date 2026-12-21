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
        items: [{ id: "i1", description: "Digital Oscilloscope", quantity: 2, estimatedUnitPrice: 25000 }],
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
        items: [{ id: "i1", description: "Digital Oscilloscope 100MHz", quantity: 2, estimatedUnitPrice: 25000 }],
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
        items: [{ id: "n1", description: "Speaker honorarium & travel", quantity: 1, estimatedUnitPrice: 15000 }],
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
        items: [{ id: "g1", description: "Workstation", quantity: 1, estimatedUnitPrice: 60000 }],
      })
    );
    const { id: goodsId } = (await goodsRes.json()) as { id: string };

    const ngRes = await createIndent(
      makeReq("http://localhost/api/college/indent-requests", "POST", {
        title: "Guest Seminar",
        category: "Workshops/Seminars/Paper Presentations",
        requestType: "NON_GOODS",
        items: [{ id: "n1", description: "Travel", quantity: 1, estimatedUnitPrice: 5000 }],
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
});
