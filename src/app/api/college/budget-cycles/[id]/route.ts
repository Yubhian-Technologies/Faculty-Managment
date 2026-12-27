export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import type { BudgetCycle } from "@/types";
import { resolveUserName } from "@/lib/budget/departmentScope";
import { notify } from "@/lib/notify";
import { emitWorkflowNotification, resolveWorkflowNotifications } from "@/lib/notifications/workflowNotifications";
import { ACTIVE_BUDGET_OFFICE_UNITS, BUDGET_OFFICE_ROLES } from "@/lib/budget/budgetUnits";
import { orderHeldRoles } from "@/lib/roles/seatRoles";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(
      request, "FINANCE", "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN", ...BUDGET_OFFICE_ROLES
    );
    const { id } = await params;

    const db = getAdminDb();
    const snap = await db.collection("colleges").doc(session.collegeId).collection("budgetCycles").doc(id).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    return NextResponse.json({ cycle: { id: snap.id, ...snap.data() } as BudgetCycle });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/budget-cycles/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeContext(request, "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { action?: "APPROVE" | "REJECT" | "RETURN"; remarks?: string };

    if (!body.action || !["APPROVE", "REJECT", "RETURN"].includes(body.action)) {
      return NextResponse.json({ error: "Choose Approve, Reject or Return." }, { status: 400 });
    }
    if ((body.action === "REJECT" || body.action === "RETURN") && !body.remarks) {
      return NextResponse.json({ error: "Enter remarks." }, { status: 400 });
    }

    const db = getAdminDb();
    const cycleRef = db.collection("colleges").doc(session.collegeId).collection("budgetCycles").doc(id);
    const now = new Date();
    const actorName = actingName(session, await resolveUserName(db, session.collegeId, session.uid));
    const nextStatus = body.action === "APPROVE" ? "APPROVED" : body.action === "REJECT" ? "REJECTED" : "RETURNED";

    // Departments & office units created in this approval (used for notifications after commit).
    let seededDepartments: { id: string; hodUid: string; link: string; label: string }[] = [];
    let cycleTitle = "";
    let cycleFinancialYear = "";

    await db.runTransaction(async (tx) => {
      const cycleSnap = await tx.get(cycleRef);
      const cycle = cycleSnap.data() as BudgetCycle | undefined;
      if (!cycleSnap.exists || !cycle || cycle.status !== "PENDING_APPROVAL") {
        throw new Error("STALE_STATUS");
      }
      cycleTitle = cycle.title;
      cycleFinancialYear = cycle.financialYear;

      const activeOfficeRoles = ACTIVE_BUDGET_OFFICE_UNITS.map((u) => u.role);
      const usersColl = db.collection("colleges").doc(session.collegeId).collection("users");

      // Firestore transactions require ALL reads before ANY writes.
      const [deptsSnap, officeByPrimarySnap, officeBySeatSnap] = nextStatus === "APPROVED"
        ? await Promise.all([
            tx.get(
              db.collection("colleges").doc(session.collegeId).collection("departments").where("isActive", "==", true)
            ),
            tx.get(usersColl.where("role", "in", activeOfficeRoles)),
            tx.get(usersColl.where("seatRoles", "array-contains-any", activeOfficeRoles)),
          ])
        : [null, null, null];

      tx.update(cycleRef, {
        status: nextStatus,
        ...(nextStatus === "APPROVED" ? { officeUnitsSeeded: true } : {}),
        approvedBy: session.uid,
        approvedByName: actorName,
        approvedAt: now,
        ...(body.remarks ? { remarks: body.remarks } : {}),
        updatedAt: now,
      });

      const auditRef = db.collection("colleges").doc(session.collegeId).collection("auditLogs").doc();
      tx.set(auditRef, {
        collegeId: session.collegeId,
        action: nextStatus === "APPROVED" ? "BUDGET_CYCLE_APPROVED"
          : nextStatus === "REJECTED" ? "BUDGET_CYCLE_REJECTED"
          : "BUDGET_CYCLE_RETURNED",
        performedBy: session.uid,
        performedByName: actorName,
        targetId: id,
        details: { title: cycle.title, financialYear: cycle.financialYear },
        timestamp: now,
      });

      if (!deptsSnap) return;

      // Seed a PENDING_SUBMISSION budgetRequests stub for every active department.
      const budgetRequestsColl = db.collection("colleges").doc(session.collegeId).collection("budgetRequests");
      const seeded: { id: string; hodUid: string; link: string; label: string }[] = [];
      for (const deptDoc of deptsSnap.docs) {
        const dept = deptDoc.data() as { name?: string; hodUid?: string; hodName?: string };
        if (!dept.hodUid) continue; // no HOD assigned yet - nothing to notify/own this budget
        const stubRef = budgetRequestsColl.doc(`${id}_${deptDoc.id}`);
        tx.create(stubRef, {
          collegeId: session.collegeId,
          budgetCycleId: id,
          hodUid: dept.hodUid,
          hodName: dept.hodName ?? "",
          department: dept.name ?? "",
          unitType: "DEPARTMENT",
          academicYear: cycle.financialYear,
          title: cycle.title,
          requestDate: now.toISOString(),
          nonRecurring: [],
          recurring: [],
          status: "PENDING_SUBMISSION",
          history: [],
          createdAt: now,
          updatedAt: now,
        });
        seeded.push({ id: stubRef.id, hodUid: dept.hodUid, link: "/hod/budget", label: dept.name ?? "Department" });
      }

      // Seed active non-academic offices/cells (Library, Exam Cell, Placement, R&D, College Office, PD;
      // Hostel is omitted while `hidden: true`).
      const holdersByRole = new Map<string, { uid: string; name: string }[]>();
      const seenOfficeUserKeys = new Set<string>();
      for (const uDoc of [...(officeByPrimarySnap?.docs ?? []), ...(officeBySeatSnap?.docs ?? [])]) {
        const uData = uDoc.data() as { role?: string; seatRoles?: string[]; isActive?: boolean; name?: string };
        if (uData.isActive === false) continue;
        const held = orderHeldRoles(uData.role ?? "", uData.seatRoles ?? []);
        for (const r of activeOfficeRoles) {
          if (!held.includes(r)) continue;
          const k = `${r}:${uDoc.id}`;
          if (seenOfficeUserKeys.has(k)) continue;
          seenOfficeUserKeys.add(k);
          const arr = holdersByRole.get(r) ?? [];
          arr.push({ uid: uDoc.id, name: uData.name ?? r });
          holdersByRole.set(r, arr);
        }
      }

      for (const unit of ACTIVE_BUDGET_OFFICE_UNITS) {
        const holders = holdersByRole.get(unit.role) ?? [];
        if (holders.length === 0) continue;
        const lead = holders[0];
        const stubRef = budgetRequestsColl.doc(`${id}_unit_${unit.role}`);
        tx.create(stubRef, {
          collegeId: session.collegeId,
          budgetCycleId: id,
          hodUid: lead.uid,
          hodName: lead.name,
          department: unit.departmentName,
          unitType: "OFFICE_UNIT",
          unitRole: unit.role,
          academicYear: cycle.financialYear,
          title: cycle.title,
          requestDate: now.toISOString(),
          nonRecurring: [],
          recurring: [],
          status: "PENDING_SUBMISSION",
          history: [],
          createdAt: now,
          updatedAt: now,
        });
        for (const h of holders) {
          seeded.push({ id: stubRef.id, hodUid: h.uid, link: unit.basePath, label: unit.label });
        }
      }

      seededDepartments = seeded;
    });

    // The Principal/VP has now acted on this cycle either way - clears their
    // "awaiting approval" login popup (emitted in the POST above), regardless
    // of which of the three outcomes this was.
    await resolveWorkflowNotifications({ db, collegeId: session.collegeId, entityType: "budgetCycle", entityId: id });

    if (nextStatus === "APPROVED") {
      for (const dept of seededDepartments) {
        await emitWorkflowNotification({
          db, collegeId: session.collegeId, toUid: dept.hodUid,
          type: "DEPARTMENT_BUDGET_PENDING",
          title: "Budget Submission Due",
          message: `Prepare and submit the budget for ${dept.label} ("${cycleTitle}", ${cycleFinancialYear}).`,
          link: dept.link,
          entityType: "budgetRequest",
          entityId: dept.id,
          dedupeKey: `budget-cycle-pending:${dept.id}:${dept.hodUid}`,
        });
      }
    } else {
      const cycleSnap = await cycleRef.get();
      const cycle = cycleSnap.data() as BudgetCycle;
      await notify(
        db, session.collegeId, cycle.createdBy,
        nextStatus === "REJECTED" ? "BUDGET_CYCLE_REJECTED" : "BUDGET_CYCLE_RETURNED",
        nextStatus === "REJECTED" ? "Budget Cycle Rejected" : "Budget Cycle Returned",
        `${actorName} ${nextStatus === "REJECTED" ? "rejected" : "returned"} the "${cycle.title}" budget cycle.${body.remarks ? " Remarks: " + body.remarks : ""}`,
        "/finance/budget"
      );
    }

    return NextResponse.json({ ok: true, departmentsSeeded: seededDepartments.length });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof Error && err.message === "STALE_STATUS") {
      return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
    }
    console.error("[college/budget-cycles/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
