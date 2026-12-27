export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { findUsersSnapshot } from "@/lib/roles/findUsersByRoles";
import { NextResponse } from "next/server";
import { isCollegeAdmin, requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { normalizeBudgetRequest, type BudgetCategoryGroup, type BudgetRequest } from "@/types";
import { resolveHodDepartments, resolveOfficeUnitForSession, resolveUserProfile, scopeBudgetQueryByDepartment } from "@/lib/budget/departmentScope";
import { BUDGET_OFFICE_ROLES } from "@/lib/budget/budgetUnits";
import { backfillCycleOfficeUnitsIfNeeded, ensureUnitOrHodCycleStub } from "@/lib/budget/ensureCycleStubs";
import { applySalaryStructurePricing } from "@/lib/budget/applySalaryStructurePricing";
import { emitWorkflowNotification } from "@/lib/notifications/workflowNotifications";

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return value ? new Date(value as string).getTime() : 0;
}

export async function GET(request: Request) {
  try {
    // PANEL_MEMBER (faculty) sees only the requests that name them as the budget in-charge.
    const session = await requireCollegeContext(
      request,
      "HOD",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "FINANCE",
      "MANAGEMENT",
      "SUPER_ADMIN",
      "PANEL_MEMBER",
      ...BUDGET_OFFICE_ROLES
    );
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const budgetCycleId = searchParams.get("budgetCycleId");
    const unitRoleParam = searchParams.get("unitRole");

    const db = getAdminDb();
    const baseQuery = db.collection("colleges").doc(session.collegeId).collection("budgetRequests");
    const officeUnit = resolveOfficeUnitForSession(session, unitRoleParam);
    const scopedQuery = officeUnit
      ? baseQuery.where("department", "==", officeUnit.departmentName)
      : session.role === "PANEL_MEMBER"
        ? baseQuery.where("budgetInchargeUid", "==", session.uid)
        : await scopeBudgetQueryByDepartment(db, baseQuery, session, unitRoleParam);
    const snap = await scopedQuery.get();

    let requests: BudgetRequest[] = snap.docs.map((d) => normalizeBudgetRequest({ id: d.id, ...d.data() } as BudgetRequest));

    if (officeUnit || session.role === "HOD") {
      const created = await ensureUnitOrHodCycleStub({
        db,
        collegeId: session.collegeId,
        session,
        officeUnit,
        existingRequests: requests,
      });
      if (created.length > 0) {
        const seenIds = new Set(requests.map((r) => r.id));
        for (const r of created) {
          if (!seenIds.has(r.id)) requests.push(r);
        }
      }
    } else if (["PRINCIPAL", "VICE_PRINCIPAL", "FINANCE", "SUPER_ADMIN"].includes(session.role)) {
      const created = await backfillCycleOfficeUnitsIfNeeded({
        db,
        collegeId: session.collegeId,
        targetCycleId: budgetCycleId,
      });
      if (created.length > 0) {
        const seenIds = new Set(requests.map((r) => r.id));
        for (const r of created) {
          if (!seenIds.has(r.id)) requests.push(r);
        }
      }
    }

    if (status) {
      requests = requests.filter((r) => (r as { status?: string }).status === status);
    }
    if (budgetCycleId) {
      requests = requests.filter((r) => r.budgetCycleId === budgetCycleId);
    }

    // In-memory sort (avoids a composite index for where(department) + orderBy(createdAt))
    requests.sort((a, b) => toMillis((b as { createdAt?: unknown }).createdAt) - toMillis((a as { createdAt?: unknown }).createdAt));

    return NextResponse.json({ requests });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/budget-requests GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeContext(
      request,
      "HOD",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "SUPER_ADMIN",
      ...BUDGET_OFFICE_ROLES
    );
    const body = (await readJsonBody(request)) as {
      academicYear: string;
      title: string;
      requestDate?: string;
      income?: BudgetCategoryGroup[];
      nonRecurring?: BudgetCategoryGroup[];
      recurring?: BudgetCategoryGroup[];
      isEmergency?: boolean;
      department?: string;
      emergencyReason?: string;
      unitRole?: string;
      budgetCycleId?: string;
    };

    const officeUnit = resolveOfficeUnitForSession(session, body.unitRole);
    const isEmergencyRequester = !officeUnit && (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL");

    if (isEmergencyRequester && isCollegeAdmin(session)) {
      return NextResponse.json(
        { error: "Only Principal or Vice Principal can raise an emergency budget request." },
        { status: 403 }
      );
    }
    if (isEmergencyRequester && !body.isEmergency) {
      return NextResponse.json(
        { error: "Only emergency budget requests can be raised from this role." },
        { status: 400 }
      );
    }
    if (!isEmergencyRequester && body.isEmergency) {
      return NextResponse.json(
        { error: "Only Principal or Vice Principal can raise an emergency budget request." },
        { status: 400 }
      );
    }

    const { academicYear, title } = body;
    const submittedIncome = officeUnit?.role === "COLLEGE_OFFICE" && Array.isArray(body.income) ? body.income : [];
    const submittedNonRecurring = Array.isArray(body.nonRecurring) ? body.nonRecurring : [];
    const submittedRecurring = Array.isArray(body.recurring) ? body.recurring : [];
    const allGroups = [...submittedNonRecurring, ...submittedRecurring];

    if (!academicYear || !title || allGroups.length === 0) {
      return NextResponse.json(
        { error: "academicYear, title, and at least one category with items are required" },
        { status: 400 }
      );
    }
    if (allGroups.some((g) => !g.category || !Array.isArray(g.items) || g.items.length === 0)) {
      return NextResponse.json(
        { error: "Every category must have a name and at least one item" },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const now = new Date();

    if (isEmergencyRequester) {
      const department = body.department?.trim();
      const emergencyReason = body.emergencyReason?.trim();
      if (!department || !emergencyReason) {
        return NextResponse.json(
          { error: "department and emergencyReason are required for an emergency budget request" },
          { status: 400 }
        );
      }

      // Staff-salary items are re-priced/re-counted from server-side records -
      // see applySalaryStructurePricing for why the client values aren't trusted.
      const nonRecurring = await applySalaryStructurePricing(db, session.collegeId, submittedNonRecurring, department);
      const recurring = await applySalaryStructurePricing(db, session.collegeId, submittedRecurring, department);

      if (nonRecurring.length > 0 && recurring.length > 0) {
        return NextResponse.json(
          { error: "An emergency request must use either Non-Recurring (Goods) or Recurring (Non-Goods) items, not both" },
          { status: 400 }
        );
      }
      // Server-derived, never trusted from the client.
      const emergencyType = nonRecurring.length > 0 ? "GOODS" : "NON_GOODS";
      const { name: requesterName } = await resolveUserProfile(db, session.collegeId, session.uid);

      const ref = await db
        .collection("colleges")
        .doc(session.collegeId)
        .collection("budgetRequests")
        .add({
          collegeId: session.collegeId,
          hodUid: session.uid,
          hodName: requesterName,
          department,
          academicYear: academicYear.trim(),
          title: title.trim(),
          requestDate: body.requestDate ?? now.toISOString(),
          nonRecurring,
          recurring,
          status: "PENDING_MANAGEMENT_APPROVAL",
          history: [],
          isEmergency: true,
          emergencyReason,
          emergencyType,
          createdAt: now,
          updatedAt: now,
        });

      await writeAuditLogSafe(db, session.collegeId, { action: "BUDGET_REQUEST_SUBMITTED", performedBy: session.uid, performedByName: requesterName, targetId: ref.id, details: { title, department, isEmergency: true, emergencyType } });

      // Nothing to notify - Management works pull-style (visits the page to see
      // what's pending), since notifications are gated on collegeId and MANAGEMENT
      // sessions carry none.
      return NextResponse.json({ id: ref.id }, { status: 201 });
    }

    const { name: hodName } = await resolveUserProfile(db, session.collegeId, session.uid);
    let department = "";
    if (officeUnit) {
      department = officeUnit.departmentName;
    } else {
      const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
      department =
        body.department && hodDepts.includes(body.department.trim())
          ? body.department.trim()
          : (hodDepts[0] ?? "");
      if (!department) {
        return NextResponse.json(
          { error: "Your profile has no HOD department assigned. Contact your administrator before submitting a budget request." },
          { status: 400 }
        );
      }
    }

    // Staff-salary items are re-priced/re-counted from server-side records -
    // see applySalaryStructurePricing for why the client values aren't trusted.
    const [nonRecurring, recurring] = await Promise.all([
      applySalaryStructurePricing(db, session.collegeId, submittedNonRecurring, department, { academicYear: academicYear.trim() }),
      applySalaryStructurePricing(db, session.collegeId, submittedRecurring, department, { academicYear: academicYear.trim() }),
    ]);

    const optionalCycleId = typeof body.budgetCycleId === "string" && body.budgetCycleId.trim() ? body.budgetCycleId.trim() : undefined;
    let validBudgetCycleId: string | undefined;
    if (optionalCycleId) {
      const cycleSnap = await db.collection("colleges").doc(session.collegeId).collection("budgetCycles").doc(optionalCycleId).get();
      if (cycleSnap.exists && (cycleSnap.data() as { status?: string } | undefined)?.status === "APPROVED") {
        validBudgetCycleId = optionalCycleId;
      }
    }

    const ref = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("budgetRequests")
      .add({
        collegeId: session.collegeId,
        ...(validBudgetCycleId ? { budgetCycleId: validBudgetCycleId } : {}),
        hodUid: session.uid,
        hodName,
        department,
        unitType: officeUnit ? "OFFICE_UNIT" : "DEPARTMENT",
        ...(officeUnit ? { unitRole: officeUnit.role } : {}),
        academicYear: academicYear.trim(),
        title: title.trim(),
        requestDate: body.requestDate ?? now.toISOString(),
        ...(submittedIncome.length > 0 ? { income: submittedIncome } : {}),
        nonRecurring,
        recurring,
        status: "PENDING_PRINCIPAL_VERIFICATION",
        history: [],
        createdAt: now,
        updatedAt: now,
      });

    await writeAuditLogSafe(db, session.collegeId, { action: "BUDGET_REQUEST_SUBMITTED", performedBy: session.uid, performedByName: hodName, targetId: ref.id, details: { title, department } });

    const principalsSnap = await findUsersSnapshot(db, session.collegeId, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN"]);

    // Actionable - the Principal/VP is the next responsible party until they
    // verify/reject/return it (resolved in budget-requests/[id]/route.ts on
    // that action). dedupeKey includes the history length as a "round"
    // counter: 0 at first submission, so a later resubmit (history grows)
    // gets a fresh key and pops up again instead of being silently
    // deduped against the already-resolved first-round notification.
    for (const p of principalsSnap.docs) {
      await emitWorkflowNotification({
        db, collegeId: session.collegeId, toUid: p.id,
        type: "BUDGET_REQUEST_SUBMITTED",
        title: "New Budget Request",
        message: `${hodName} submitted a budget request "${title}" for ${department}.`,
        link: "/principal/budget",
        entityType: "budgetRequest",
        entityId: ref.id,
        dedupeKey: `budget-request-review:${ref.id}:${p.id}:0`,
      });
    }

    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/budget-requests POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
