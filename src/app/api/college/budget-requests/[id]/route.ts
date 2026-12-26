export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { findUsersSnapshot } from "@/lib/roles/findUsersByRoles";
import { NextResponse } from "next/server";
import { isCollegeAdmin, requireCollegeContext } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import type { BudgetCategoryGroup, BudgetCycle, BudgetRequest } from "@/types";
import { budgetRequestTotal, daysRemaining, isStaffSalariesItem, normalizeBudgetRequest } from "@/types";
import { resolveHodDepartments, resolveOfficeUnitForSession, resolveUserName } from "@/lib/budget/departmentScope";
import { BUDGET_OFFICE_ROLES, budgetRouteForRequest } from "@/lib/budget/budgetUnits";
import { applySalaryStructurePricing } from "@/lib/budget/applySalaryStructurePricing";
import { notify, notifyRole } from "@/lib/notify";
import { emitWorkflowNotification, resolveWorkflowNotifications } from "@/lib/notifications/workflowNotifications";
import { canAssignIncharge, canInchargeEdit, cleanDraftGroups, isBudgetBeingPrepared, isBudgetIncharge } from "@/lib/budget/incharge";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import type { Firestore } from "firebase-admin/firestore";

const NO_ACCESS = "You do not have access to this action.";
const WRONG_STAGE = "This action is not available at the current stage.";

// The HOD's department submission window: a cycle budget can't be filled in after its deadline unless late
// submission is allowed. A returned budget is never blocked (the HOD is fixing what the Principal / Finance asked).
async function submissionClosed(db: Firestore, collegeId: string, req: BudgetRequest): Promise<boolean> {
  if (req.status !== "PENDING_SUBMISSION" || !req.budgetCycleId) return false;
  const cycleSnap = await db.collection("colleges").doc(collegeId).collection("budgetCycles").doc(req.budgetCycleId).get();
  const cycle = cycleSnap.data() as BudgetCycle | undefined;
  return !!cycle && !cycle.allowLateSubmission && daysRemaining(cycle.submissionDeadline) < 0;
}

// Saves the items WITHOUT sending the budget to the Principal: used by the HOD and by the budget in-charge. The status
// and history are untouched; the write re-reads the request so a save that races the HOD's submit can never overwrite it.
async function saveDraft(
  db: Firestore,
  session: { uid: string; collegeId: string; role: string },
  ref: FirebaseFirestore.DocumentReference,
  req: BudgetRequest,
  id: string,
  body: {
    title?: string;
    academicYear?: string;
    requestDate?: string;
    income?: BudgetCategoryGroup[];
    nonRecurring?: BudgetCategoryGroup[];
    recurring?: BudgetCategoryGroup[];
  },
  now: Date,
) {
  const byIncharge = session.role === "PANEL_MEMBER";
  const targetYear = (body.academicYear ?? req.academicYear).trim();
  const isCollegeOfficeReq = req.unitRole === "COLLEGE_OFFICE" || req.department === "College Office";
  const income = isCollegeOfficeReq && Array.isArray(body.income)
    ? cleanDraftGroups<BudgetCategoryGroup>(body.income)
    : undefined;
  // Staff Salaries lines are priced from pay structures and headcounts - the HOD's alone. An in-charge's save never
  // adds, edits or drops them: whatever is stored stays, whatever the client sends for that category/sub-category is ignored.
  const mergeStoredStaffSalaries = (incoming: BudgetCategoryGroup[], stored: BudgetCategoryGroup[]): BudgetCategoryGroup[] => {
    const cleaned = incoming
      .filter((g) => g.category !== "Staff Salaries")
      .map((g) => ({
        ...g,
        items: (g.items ?? []).filter((i) => !isStaffSalariesItem(g.category, i, g.subCategory)),
      }))
      .filter((g) => g.items.length > 0);

    const result = cleaned.map((g) => ({ ...g, items: [...g.items] }));
    for (const sg of stored) {
      const staffItems = (sg.items ?? [])
        .filter((i) => isStaffSalariesItem(sg.category, i, sg.subCategory))
        .map((i) => (sg.category !== "Staff Salaries" && !i.subCategory && sg.subCategory ? { ...i, subCategory: sg.subCategory } : i));
      if (staffItems.length === 0) continue;
      const target = sg.category === "Staff Salaries" ? undefined : result.find((g) => g.category === sg.category);
      if (target) target.items.push(...staffItems);
      else result.push({ ...sg, items: staffItems });
    }
    return result;
  };
  const keepStaff = (groups: BudgetCategoryGroup[], stored: BudgetCategoryGroup[]) =>
    byIncharge ? mergeStoredStaffSalaries(groups, stored) : groups;
  const nonRecurring = await applySalaryStructurePricing(db, session.collegeId, keepStaff(cleanDraftGroups<BudgetCategoryGroup>(body.nonRecurring), req.nonRecurring), req.department, { academicYear: targetYear });
  const recurring = await applySalaryStructurePricing(db, session.collegeId, keepStaff(cleanDraftGroups<BudgetCategoryGroup>(body.recurring), req.recurring), req.department, { academicYear: targetYear });
  const actorName = await resolveUserName(db, session.collegeId, session.uid);

  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    const freshReq = fresh.data() as BudgetRequest | undefined;
    const allowed = session.role === "PANEL_MEMBER"
      ? !!freshReq && canInchargeEdit(freshReq, session.uid)
      : !!freshReq && isBudgetBeingPrepared(freshReq);
    if (!fresh.exists || !allowed) throw new Error("STALE_STATUS");
    tx.update(ref, {
      title: (body.title ?? req.title).trim(),
      academicYear: targetYear,
      requestDate: body.requestDate ?? req.requestDate ?? now.toISOString(),
      ...(income !== undefined ? { income } : {}),
      nonRecurring,
      recurring,
      lastDraftByUid: session.uid,
      lastDraftByName: actorName,
      lastDraftAt: now,
      updatedAt: now,
    });
  });

  await writeAuditLogSafe(db, session.collegeId, {
    action: "BUDGET_DRAFT_SAVED", performedBy: session.uid, performedByName: actorName, targetId: id,
    details: { title: req.title, department: req.department, byIncharge: session.role === "PANEL_MEMBER" },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // PANEL_MEMBER (faculty) reaches this only as the budget in-charge named on the request - checked below.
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
    const { id } = await params;
    const unitRoleParam = new URL(request.url).searchParams.get("unitRole");
    const officeUnit = resolveOfficeUnitForSession(session, unitRoleParam);

    const db = getAdminDb();
    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("budgetRequests")
      .doc(id)
      .get();

    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    const req = normalizeBudgetRequest({ id: snap.id, ...snap.data() } as BudgetRequest);
    if (officeUnit && officeUnit.role !== "COLLEGE_OFFICE") {
      if (req.department !== officeUnit.departmentName && req.unitRole !== officeUnit.role) {
        return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" && !isBudgetIncharge(req, session.uid)) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    } else if (session.role === "HOD" && req.hodUid !== session.uid) {
      const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
      if (!hodDepts.includes(req.department)) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
    }

    return NextResponse.json({ request: req });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/budget-requests/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // PANEL_MEMBER (faculty) may only SAVE_DRAFT, and only as the budget in-charge named on this request.
    const session = await requireCollegeContext(
      request,
      "HOD",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "FINANCE",
      "SUPER_ADMIN",
      "PANEL_MEMBER",
      ...BUDGET_OFFICE_ROLES
    );
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      action?: "ACCEPT" | "SUBMIT_TO_FINANCE" | "EDIT" | "VERIFY" | "REJECT" | "RETURN" | "APPROVE" | "SAVE_DRAFT" | "ASSIGN_INCHARGE";
      inchargeUid?: string | null;
      unitRole?: string;
      remarks?: string;
      fiscalYear?: string;
      academicYear?: string;
      title?: string;
      requestDate?: string;
      income?: BudgetCategoryGroup[];
      nonRecurring?: BudgetCategoryGroup[];
      recurring?: BudgetCategoryGroup[];
      department?: string;
      emergencyReason?: string;
      reportFileUrl?: string;
      reportFileName?: string;
    };

    const officeUnit = resolveOfficeUnitForSession(session, body.unitRole);

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("budgetRequests").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    const req = normalizeBudgetRequest({ id: snap.id, ...snap.data() } as BudgetRequest);
    const now = new Date();

    // ── Budget in-charge (a faculty member the HOD named) saves the items - never submits ──

    if (session.role === "PANEL_MEMBER") {
      if (body.action !== "SAVE_DRAFT" || !isBudgetIncharge(req, session.uid)) {
        return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
      }
      if (!canInchargeEdit(req, session.uid)) {
        return NextResponse.json({ error: WRONG_STAGE }, { status: 409 });
      }
      if (await submissionClosed(db, session.collegeId, req)) {
        return NextResponse.json({ error: "The submission deadline for this budget cycle has closed." }, { status: 409 });
      }
      await saveDraft(db, session, ref, req, id, body, now);
      return NextResponse.json({ ok: true });
    }

    // ── College Office edits any college request before Finance submission (no Approve/Send-to-Finance) ──

    if (session.role === "COLLEGE_OFFICE" && body.action === "EDIT") {
      if (
        req.isEmergency ||
        (req.status !== "PENDING_SUBMISSION" &&
          req.status !== "PENDING_PRINCIPAL_VERIFICATION" &&
          req.status !== "RETURNED_TO_HOD" &&
          req.status !== "PRINCIPAL_ACCEPTED")
      ) {
        return NextResponse.json({ error: "This budget cannot be edited at the current stage." }, { status: 409 });
      }
      const officeActorName = await resolveUserName(db, session.collegeId, session.uid);
      const targetYear = (body.academicYear ?? req.academicYear).trim();
      const submittedNonRecurring = Array.isArray(body.nonRecurring) ? body.nonRecurring : [];
      const submittedRecurring = Array.isArray(body.recurring) ? body.recurring : [];
      const isCollegeOfficeReq = req.unitRole === "COLLEGE_OFFICE" || req.department === "College Office";
      const submittedIncome = isCollegeOfficeReq && Array.isArray(body.income) ? body.income : undefined;
      const allGroups = [...submittedNonRecurring, ...submittedRecurring];
      if (
        allGroups.length === 0 ||
        allGroups.some((g) => !g.category || !Array.isArray(g.items) || g.items.length === 0)
      ) {
        return NextResponse.json(
          { error: "Every category must have a name and at least one item" },
          { status: 400 }
        );
      }
      const [nonRecurring, recurring] = await Promise.all([
        applySalaryStructurePricing(db, session.collegeId, submittedNonRecurring, req.department, { academicYear: targetYear }),
        applySalaryStructurePricing(db, session.collegeId, submittedRecurring, req.department, { academicYear: targetYear }),
      ]);
      const historyEntry = {
        action: req.status,
        byRole: "COLLEGE_OFFICE" as const,
        byUid: session.uid,
        byName: officeActorName,
        at: now,
        remarks: body.remarks?.trim() || "Items / amounts updated by College Office",
      };
      await ref.update({
        academicYear: targetYear,
        title: (body.title ?? req.title).trim(),
        ...(submittedIncome !== undefined ? { income: submittedIncome } : {}),
        nonRecurring,
        recurring,
        officeReviewedAt: now,
        officeReviewedBy: session.uid,
        officeReviewedByName: officeActorName,
        history: [...(req.history ?? []), historyEntry],
        updatedAt: now,
      });
      await writeAuditLogSafe(db, session.collegeId, {
        action: "BUDGET_REQUEST_EDITED",
        performedBy: session.uid,
        performedByName: officeActorName,
        targetId: id,
        details: { title: req.title, department: req.department, byOffice: true },
      });
      return NextResponse.json({ ok: true });
    }

    if (
      session.role === "COLLEGE_OFFICE" &&
      body.action !== undefined &&
      body.action !== "SAVE_DRAFT"
    ) {
      return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
    }

    // ── HOD edits and resubmits a returned request ─────────────────────────

    if (session.role === "HOD" || officeUnit) {
      if (officeUnit) {
        if (req.department !== officeUnit.departmentName && req.unitRole !== officeUnit.role) {
          return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
        }
      } else if (req.hodUid !== session.uid) {
        const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
        if (!hodDepts.includes(req.department)) {
          return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
        }
      }
      if (req.status !== "RETURNED_TO_HOD" && req.status !== "PENDING_SUBMISSION") {
        return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
      }

      // The HOD names, changes or clears the budget in-charge for this one request.
      if (body.action === "ASSIGN_INCHARGE") {
        if (officeUnit) return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
        if (!canAssignIncharge(req)) return NextResponse.json({ error: WRONG_STAGE }, { status: 409 });
        const newUid = typeof body.inchargeUid === "string" ? body.inchargeUid.trim() : "";
        const hodName = await resolveUserName(db, session.collegeId, session.uid);
        let newName = "";
        if (newUid) {
          if (newUid === session.uid) {
            return NextResponse.json({ error: "You are the HOD and can enter the budget yourself. Choose a faculty member." }, { status: 400 });
          }
          const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
          const userSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(newUid).get();
          const u = userSnap.data() as { name?: string; role?: string; department?: string; isActive?: boolean } | undefined;
          const isFaculty = !!u && u.role === "PANEL_MEMBER" && u.isActive !== false;
          const inDepartment = !!u && (u.department === req.department || hodDepts.includes((u.department ?? "").trim()));
          if (!userSnap.exists || !isFaculty || !inDepartment) {
            return NextResponse.json({ error: "Choose an active faculty member of this department." }, { status: 400 });
          }
          if ((await unavailableFacultyUidsOrNone(db, session.collegeId)).has(newUid)) {
            return NextResponse.json({ error: "Choose an active faculty member of this department." }, { status: 400 });
          }
          newName = u?.name ?? "Faculty";
        }
        const previousUid = req.budgetInchargeUid ?? "";
        if (newUid === previousUid) return NextResponse.json({ ok: true });

        await db.runTransaction(async (tx) => {
          const fresh = await tx.get(ref);
          if (!fresh.exists || !canAssignIncharge(fresh.data() as BudgetRequest)) throw new Error("STALE_STATUS");
          tx.update(ref, newUid
            ? { budgetInchargeUid: newUid, budgetInchargeName: newName, budgetInchargeAssignedAt: now, updatedAt: now }
            : { budgetInchargeUid: null, budgetInchargeName: null, updatedAt: now });
        });
        await writeAuditLogSafe(db, session.collegeId, {
          action: newUid ? "BUDGET_INCHARGE_ASSIGNED" : "BUDGET_INCHARGE_CLEARED",
          performedBy: session.uid, performedByName: hodName, targetId: id,
          details: { title: req.title, department: req.department, inchargeUid: newUid || null, previousUid: previousUid || null },
        });
        if (newUid) {
          await emitWorkflowNotification({
            db, collegeId: session.collegeId, toUid: newUid,
            type: "BUDGET_INCHARGE_ASSIGNED",
            title: "Department Budget Assigned to You",
            message: `${hodName} made you the budget in-charge for "${req.title}" (${req.department}). Enter the items and save; the HOD submits it.`,
            link: "/panel/budget",
            entityType: "budgetRequest",
            entityId: id,
            dedupeKey: `budget-incharge:${id}:${newUid}:${now.getTime()}`,
          });
        }
        if (previousUid) {
          await notify(
            db, session.collegeId, previousUid, "BUDGET_INCHARGE_ASSIGNED", "Budget In-charge Changed",
            `You are no longer the budget in-charge for "${req.title}" (${req.department}).`, "/panel/budget",
          );
        }
        return NextResponse.json({ ok: true });
      }

      if (await submissionClosed(db, session.collegeId, req)) {
        return NextResponse.json({ error: "The submission deadline for this budget cycle has closed." }, { status: 409 });
      }

      // The HOD saves the items without submitting (same as the in-charge, with full control).
      if (body.action === "SAVE_DRAFT") {
        await saveDraft(db, session, ref, req, id, body, now);
        return NextResponse.json({ ok: true });
      }
      const targetYear = (body.academicYear ?? req.academicYear).trim();
      const isCollegeOfficeReq = officeUnit?.role === "COLLEGE_OFFICE" || req.unitRole === "COLLEGE_OFFICE";
      const submittedIncome = isCollegeOfficeReq && Array.isArray(body.income) ? body.income : undefined;
      const submittedNonRecurring = Array.isArray(body.nonRecurring) ? body.nonRecurring : [];
      const submittedRecurring = Array.isArray(body.recurring) ? body.recurring : [];
      const allGroups = [...submittedNonRecurring, ...submittedRecurring];
      if (allGroups.length === 0 || allGroups.some((g) => !g.category || !Array.isArray(g.items) || g.items.length === 0)) {
        return NextResponse.json(
          { error: "Every category must have a name and at least one item" },
          { status: 400 }
        );
      }
      const [nonRecurring, recurring] = await Promise.all([
        applySalaryStructurePricing(db, session.collegeId, submittedNonRecurring, req.department, { academicYear: targetYear }),
        applySalaryStructurePricing(db, session.collegeId, submittedRecurring, req.department, { academicYear: targetYear }),
      ]);

      const hodName = await resolveUserName(db, session.collegeId, session.uid);
      const isFirstSubmission = req.status === "PENDING_SUBMISSION";
      const round = (req.history ?? []).length;
      const historyEntry = {
        action: "PENDING_PRINCIPAL_VERIFICATION" as const,
        byRole: (officeUnit ? officeUnit.role : "HOD") as BudgetRequest["history"][number]["byRole"],
        byUid: session.uid,
        byName: hodName,
        at: now,
      };

      await ref.update({
        hodUid: session.uid,
        hodName,
        academicYear: targetYear,
        title: (body.title ?? req.title).trim(),
        requestDate: body.requestDate ?? req.requestDate ?? now.toISOString(),
        ...(submittedIncome !== undefined ? { income: submittedIncome } : {}),
        nonRecurring,
        recurring,
        status: "PENDING_PRINCIPAL_VERIFICATION",
        submittedAt: now,
        history: [...(req.history ?? []), historyEntry],
        updatedAt: now,
      });

      // Clears whichever actionable "your turn" popup the HOD had pending -
      // either "department budget due" (from Budget Cycle approval) or
      // "returned to you fix" (from a Principal/Finance return).
      await resolveWorkflowNotifications({ db, collegeId: session.collegeId, entityType: "budgetRequest", entityId: id });

      const principalsSnap = await findUsersSnapshot(db, session.collegeId, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN"]);
      for (const p of principalsSnap.docs) {
        await emitWorkflowNotification({
          db, collegeId: session.collegeId, toUid: p.id,
          type: "BUDGET_REQUEST_SUBMITTED",
          title: isFirstSubmission ? "Department Budget Submitted" : "Budget Request Resubmitted",
          message: `${hodName} ${isFirstSubmission ? "submitted" : "resubmitted"} the budget request "${req.title}" for ${req.department}.`,
          link: "/principal/budget",
          entityType: "budgetRequest",
          entityId: id,
          dedupeKey: `budget-request-review:${id}:${p.id}:${round}`,
        });
      }

      return NextResponse.json({ ok: true });
    }

    // ── Emergency request owner (Principal/VP) edits and resubmits a returned
    // request. Checked before the reviewer branch below since both key off the
    // same roles - req.hodUid === session.uid (the owner resubmitting their own
    // emergency request) is what separates this from "I'm reviewing someone
    // else's request" in that branch. A VICE_PRINCIPAL who raised the emergency
    // request is never the same person reviewing a normal HOD request.

    if (
      (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") &&
      !isCollegeAdmin(session) &&
      req.isEmergency &&
      req.hodUid === session.uid &&
      req.status === "RETURNED_TO_PRINCIPAL"
    ) {
      const submittedNonRecurring = Array.isArray(body.nonRecurring) ? body.nonRecurring : [];
      const submittedRecurring = Array.isArray(body.recurring) ? body.recurring : [];
      const allGroups = [...submittedNonRecurring, ...submittedRecurring];
      if (allGroups.length === 0 || allGroups.some((g) => !g.category || !Array.isArray(g.items) || g.items.length === 0)) {
        return NextResponse.json(
          { error: "Every category must have a name and at least one item" },
          { status: 400 }
        );
      }
      if (submittedNonRecurring.length > 0 && submittedRecurring.length > 0) {
        return NextResponse.json(
          { error: "An emergency request must use either Non-Recurring (Goods) or Recurring (Non-Goods) items, not both" },
          { status: 400 }
        );
      }
      const department = body.department?.trim();
      const emergencyReason = body.emergencyReason?.trim();
      if (!department || !emergencyReason) {
        return NextResponse.json(
          { error: "department and emergencyReason are required for an emergency budget request" },
          { status: 400 }
        );
      }
      const emergencyType = submittedNonRecurring.length > 0 ? "GOODS" : "NON_GOODS";
      const nonRecurring = await applySalaryStructurePricing(db, session.collegeId, submittedNonRecurring, department);
      const recurring = await applySalaryStructurePricing(db, session.collegeId, submittedRecurring, department);

      const requesterName = await resolveUserName(db, session.collegeId, session.uid);
      const historyEntry = {
        action: "PENDING_MANAGEMENT_APPROVAL" as const,
        byRole: session.role as "PRINCIPAL" | "VICE_PRINCIPAL",
        byUid: session.uid,
        byName: requesterName,
        at: now,
      };

      await ref.update({
        department,
        emergencyReason,
        emergencyType,
        academicYear: (body.academicYear ?? req.academicYear).trim(),
        title: (body.title ?? req.title).trim(),
        requestDate: body.requestDate ?? req.requestDate ?? now.toISOString(),
        nonRecurring,
        recurring,
        status: "PENDING_MANAGEMENT_APPROVAL",
        history: [...(req.history ?? []), historyEntry],
        updatedAt: now,
      });

      // Clears the "returned to you fix" popup this Principal/VP had
      // pending. Management itself works pull-style (see comment in the POST
      // handler) so there's no next actionable notification to emit here.
      await resolveWorkflowNotifications({ db, collegeId: session.collegeId, entityType: "budgetRequest", entityId: id });

      return NextResponse.json({ ok: true });
    }

    // ── Principal edits / accepts (stages) / submits / rejects / returns ─────
    // A College Admin (its login reads "PRINCIPAL") verifies in the Principal's place, saved as "<name> (College Admin)".

    if (session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
      const principalName = actingName(session, await resolveUserName(db, session.collegeId, session.uid));
      const actorRole = session.role as "PRINCIPAL" | "VICE_PRINCIPAL";
      const round = (req.history ?? []).length;

      if (body.action === "EDIT") {
        if (
          req.isEmergency ||
          (req.status !== "PENDING_PRINCIPAL_VERIFICATION" &&
            req.status !== "RETURNED_TO_HOD" &&
            req.status !== "PRINCIPAL_ACCEPTED")
        ) {
          return NextResponse.json({ error: "This budget cannot be edited at the current stage." }, { status: 409 });
        }
        const submittedNonRecurring = Array.isArray(body.nonRecurring) ? body.nonRecurring : [];
        const submittedRecurring = Array.isArray(body.recurring) ? body.recurring : [];
        const allGroups = [...submittedNonRecurring, ...submittedRecurring];
        if (
          allGroups.length === 0 ||
          allGroups.some((g) => !g.category || !Array.isArray(g.items) || g.items.length === 0)
        ) {
          return NextResponse.json(
            { error: "Every category must have a name and at least one item" },
            { status: 400 }
          );
        }
        const targetYear = (body.academicYear ?? req.academicYear).trim();
        const isCollegeOfficeReq = req.unitRole === "COLLEGE_OFFICE" || req.department === "College Office";
        const submittedIncome = isCollegeOfficeReq && Array.isArray(body.income) ? body.income : undefined;
        const [nonRecurring, recurring] = await Promise.all([
          applySalaryStructurePricing(db, session.collegeId, submittedNonRecurring, req.department, { academicYear: targetYear }),
          applySalaryStructurePricing(db, session.collegeId, submittedRecurring, req.department, { academicYear: targetYear }),
        ]);
        const historyEntry = {
          action: req.status,
          byRole: actorRole,
          byUid: session.uid,
          byName: principalName,
          at: now,
          remarks: body.remarks?.trim() || "Items / amounts updated by Principal / VP",
        };
        await ref.update({
          academicYear: targetYear,
          title: (body.title ?? req.title).trim(),
          ...(submittedIncome !== undefined ? { income: submittedIncome } : {}),
          nonRecurring,
          recurring,
          history: [...(req.history ?? []), historyEntry],
          updatedAt: now,
        });
        await writeAuditLogSafe(db, session.collegeId, {
          action: "BUDGET_REQUEST_EDITED",
          performedBy: session.uid,
          performedByName: principalName,
          targetId: id,
          details: { title: req.title, department: req.department },
        });
        return NextResponse.json({ ok: true });
      }

      if (body.action === "ACCEPT") {
        if (req.status !== "PENDING_PRINCIPAL_VERIFICATION" && req.status !== "RETURNED_TO_HOD") {
          return NextResponse.json({ error: "Only pending or returned department budgets can be accepted." }, { status: 409 });
        }
        if (req.budgetCycleId) {
          const cycleSnap = await db.collection("colleges").doc(session.collegeId).collection("budgetCycles").doc(req.budgetCycleId).get();
          const cycle = cycleSnap.data() as BudgetCycle | undefined;
          if (cycleSnap.exists && cycle && cycle.officeShared !== true) {
            return NextResponse.json(
              { error: `Waiting for College Office to set Salary Hike %, complete Office budget & review, and share "${cycle.title}" with Principal first.` },
              { status: 409 }
            );
          }
        }
        const historyEntry = {
          action: "PRINCIPAL_ACCEPTED" as const,
          byRole: actorRole,
          byUid: session.uid,
          byName: principalName,
          at: now,
          ...(body.remarks ? { remarks: body.remarks } : {}),
        };
        await ref.update({
          status: "PRINCIPAL_ACCEPTED",
          history: [...(req.history ?? []), historyEntry],
          updatedAt: now,
        });
        await writeAuditLogSafe(db, session.collegeId, {
          action: "BUDGET_REQUEST_PRINCIPAL_ACCEPTED",
          performedBy: session.uid,
          performedByName: principalName,
          targetId: id,
          details: { title: req.title, department: req.department },
        });
        await resolveWorkflowNotifications({ db, collegeId: session.collegeId, entityType: "budgetRequest", entityId: id });
        return NextResponse.json({ ok: true, status: "PRINCIPAL_ACCEPTED" });
      }

      const canVerifyOrSubmit =
        req.status === "PENDING_PRINCIPAL_VERIFICATION" ||
        req.status === "RETURNED_TO_HOD" ||
        req.status === "PRINCIPAL_ACCEPTED";
      if (!canVerifyOrSubmit) {
        return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
      }
      if ((body.action === "REJECT" || body.action === "RETURN") && !body.remarks) {
        return NextResponse.json({ error: "Enter remarks." }, { status: 400 });
      }
      if (body.action === "RETURN" && req.status === "RETURNED_TO_HOD") {
        return NextResponse.json({ error: "This budget is already returned to HOD." }, { status: 409 });
      }

      const nextStatus =
        body.action === "SUBMIT_TO_FINANCE" || body.action === "VERIFY" ? "L1_FROZEN"
        : body.action === "REJECT" ? "PRINCIPAL_REJECTED"
        : body.action === "RETURN" ? "RETURNED_TO_HOD"
        : null;

      if (!nextStatus) {
        return NextResponse.json({ error: "action must be ACCEPT, SUBMIT_TO_FINANCE, EDIT, VERIFY, REJECT, or RETURN" }, { status: 400 });
      }
      if (nextStatus === "L1_FROZEN" && req.budgetCycleId) {
        const cycleSnap = await db.collection("colleges").doc(session.collegeId).collection("budgetCycles").doc(req.budgetCycleId).get();
        const cycle = cycleSnap.data() as BudgetCycle | undefined;
        if (cycleSnap.exists && cycle && cycle.officeShared !== true) {
          return NextResponse.json(
            { error: `Waiting for College Office to set Salary Hike %, complete Office budget & review, and share "${cycle.title}" with Principal first.` },
            { status: 409 }
          );
        }
      }

      const historyEntry = {
        action: nextStatus,
        byRole: actorRole,
        byUid: session.uid,
        byName: principalName,
        at: now,
        ...(body.remarks ? { remarks: body.remarks } : {}),
      };

      await ref.update({
        status: nextStatus,
        history: [...(req.history ?? []), historyEntry],
        updatedAt: now,
      });

      await writeAuditLogSafe(db, session.collegeId, { action: nextStatus === "L1_FROZEN" ? "BUDGET_REQUEST_VERIFIED"
          : nextStatus === "PRINCIPAL_REJECTED" ? "BUDGET_REQUEST_REJECTED"
          : "BUDGET_REQUEST_RETURNED", performedBy: session.uid, performedByName: principalName, targetId: id, details: { title: req.title, department: req.department } });

      // The Principal/VP has now acted - clears their own "awaiting your
      // review" popup regardless of which of the three outcomes this was.
      await resolveWorkflowNotifications({ db, collegeId: session.collegeId, entityType: "budgetRequest", entityId: id });

      if (nextStatus === "L1_FROZEN") {
        // FINANCE is a GLOBAL role (systemUsers), not in the college users subcollection.
        const financeSnap = await db
          .collection("systemUsers").where("role", "==", "FINANCE").get();
        for (const f of financeSnap.docs) {
          await emitWorkflowNotification({
            db, collegeId: session.collegeId, toUid: f.id,
            type: "BUDGET_REQUEST_VERIFIED",
            title: "Budget Request Ready for Review",
            message: `${req.title} (${req.department}) was verified by ${principalName} and is ready for Finance review.`,
            link: "/finance/budget-approvals",
            entityType: "budgetRequest",
            entityId: id,
            dedupeKey: `budget-request-finance-review:${id}:${f.id}:${round}`,
          });
        }
      } else {
        const returnLink = budgetRouteForRequest(req);
        if (nextStatus === "RETURNED_TO_HOD") {
          // Actionable - the HOD/unit needs to fix and resubmit (resolved above,
          // in the HOD-resubmit branch, when that happens).
          await emitWorkflowNotification({
            db, collegeId: session.collegeId, toUid: req.hodUid,
            type: "BUDGET_REQUEST_RETURNED",
            title: "Budget Request Returned",
            message: `${principalName} returned your budget request "${req.title}".${body.remarks ? " Remarks: " + body.remarks : ""}`,
            link: returnLink,
            entityType: "budgetRequest",
            entityId: id,
            dedupeKey: `budget-request-fix:${id}:${req.hodUid}:${round}`,
          });
        } else {
          // PRINCIPAL_REJECTED - terminal, nothing further to do.
          await notify(
            db, session.collegeId, req.hodUid,
            "BUDGET_REQUEST_REJECTED", "Budget Request Rejected",
            `${principalName} rejected your budget request "${req.title}".${body.remarks ? " Remarks: " + body.remarks : ""}`,
            returnLink
          );
        }
      }

      return NextResponse.json({ ok: true });
    }

    // ── Finance uploads a report for a completed Non-Goods emergency request ──
    // View-only artifact for the requesting Principal/VP; no status change.

    if (session.role === "FINANCE" && body.action === undefined && (body.reportFileUrl || body.reportFileName)) {
      if (!req.isEmergency || req.emergencyType !== "NON_GOODS" || req.status !== "FINANCE_APPROVED") {
        return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
      }
      if (!body.reportFileUrl || !body.reportFileName) {
        return NextResponse.json({ error: "reportFileUrl and reportFileName are required" }, { status: 400 });
      }

      const financeName = await resolveUserName(db, session.collegeId, session.uid);
      await ref.update({
        reportFileUrl: body.reportFileUrl,
        reportFileName: body.reportFileName,
        reportUploadedBy: session.uid,
        reportUploadedByName: financeName,
        reportUploadedAt: now,
        updatedAt: now,
      });

      await writeAuditLogSafe(db, session.collegeId, { action: "BUDGET_REQUEST_REPORT_UPLOADED", performedBy: session.uid, performedByName: financeName, targetId: id, details: { title: req.title, department: req.department } });

      await notify(
        db, session.collegeId, req.hodUid,
        "BUDGET_REQUEST_REPORT_UPLOADED", "Report Available",
        `Finance uploaded a report for your emergency budget request "${req.title}".`,
        "/principal/budget"
      );

      return NextResponse.json({ ok: true });
    }

    // ── Finance approves (auto-creates FinanceBudget) / rejects / returns ───

    if (session.role === "FINANCE") {
      if (req.status !== "L1_FROZEN") {
        return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
      }
      if (body.action === "APPROVE" && !body.fiscalYear) {
        return NextResponse.json({ error: "fiscalYear required" }, { status: 400 });
      }
      if ((body.action === "REJECT" || body.action === "RETURN") && !body.remarks) {
        return NextResponse.json({ error: "Enter remarks." }, { status: 400 });
      }

      const financeName = await resolveUserName(db, session.collegeId, session.uid);
      const nextStatus =
        body.action === "APPROVE" ? "FINANCE_APPROVED"
        : body.action === "REJECT" ? "FINANCE_REJECTED"
        : body.action === "RETURN" ? (req.isEmergency ? "RETURNED_TO_PRINCIPAL" : "RETURNED_TO_HOD")
        : null;

      if (!nextStatus) {
        return NextResponse.json({ error: "Choose Approve, Reject or Return." }, { status: 400 });
      }

      const historyEntry = {
        action: nextStatus,
        byRole: "FINANCE" as const,
        byUid: session.uid,
        byName: financeName,
        at: now,
        ...(body.remarks ? { remarks: body.remarks } : {}),
      };

      // Doc IDs can be reserved outside the transaction; the writes themselves
      // happen inside it, gated on a fresh re-read of status, so two Finance
      // users racing to approve the same request can't both create a budget.
      const budgetRef = db.collection("colleges").doc(session.collegeId).collection("financeBudgets").doc();
      const financeAuditRef = db.collection("colleges").doc(session.collegeId).collection("financeAuditLogs").doc();
      const auditRef = db.collection("colleges").doc(session.collegeId).collection("auditLogs").doc();
      const purchaseClearanceRef = db.collection("colleges").doc(session.collegeId).collection("financePurchaseClearance").doc();
      const purchaseClearanceAuditRef = db.collection("colleges").doc(session.collegeId).collection("financeAuditLogs").doc();
      let financeBudgetId: string | undefined;
      let purchaseClearanceId: string | undefined;

      await db.runTransaction(async (tx) => {
        const freshSnap = await tx.get(ref);
        const freshReq = freshSnap.data() as BudgetRequest | undefined;
        if (!freshSnap.exists || freshReq?.status !== "L1_FROZEN") {
          throw new Error("STALE_STATUS");
        }

        if (nextStatus === "FINANCE_APPROVED") {
          financeBudgetId = budgetRef.id;
          tx.set(budgetRef, {
            collegeId: session.collegeId,
            department: req.department,
            purpose: req.title,
            fiscalYear: body.fiscalYear,
            allocatedAmount: budgetRequestTotal(req),
            utilizedAmount: 0,
            status: "ACTIVE",
            revisions: [],
            createdBy: session.uid,
            createdByName: financeName,
            createdAt: now,
            updatedAt: now,
            sourceRequestId: id,
          });

          tx.set(financeAuditRef, {
            collegeId: session.collegeId,
            action: "BUDGET_CREATED",
            performedBy: session.uid,
            performedByName: financeName,
            targetId: budgetRef.id,
            details: { department: req.department, fiscalYear: body.fiscalYear, sourceRequestId: id },
            timestamp: now,
          });

          // Auto-create a linked Purchase Finance Clearance request - but only
          // for an emergency GOODS request, which has no HOD Indent Request to
          // fall back on and needs to reach Purchase Department immediately. Normal
          // (non-emergency) budget requests do NOT get one here: approving a
          // budget request only creates the FinanceBudget "line" the HOD can
          // spend against; actual procurement goes through a separately-raised
          // Indent Request (src/types/indent.ts), which is the only path that
          // should reach Purchase Department for the regular flow.
          //
          // Emergency NON_GOODS requests are also skipped: those have no
          // further downstream step by design - Finance attaches a report
          // instead (separate branch above), not a purchase clearance.
          //
          // pre-filled and pre-linked via budgetId, attributed to whoever
          // raised the budget request (their uid/name are already on
          // `req.hodUid`/`req.hodName` - for an emergency request that's a
          // Principal/VP, not an HOD, so isEmergency is carried over too and
          // the GRN step must route to them at /principal/purchase-clearance
          // instead of /hod/*). Starts at PENDING_PURCHASE_REVIEW so it goes
          // through the normal quotation-sourcing → Finance-approval flow
          // like any other request.
          if (req.isEmergency && req.emergencyType === "GOODS") {
            purchaseClearanceId = purchaseClearanceRef.id;
            tx.set(purchaseClearanceRef, {
              collegeId: session.collegeId,
              hodUid: req.hodUid,
              hodName: req.hodName,
              department: req.department,
              items: req.title,
              estimatedAmount: budgetRequestTotal(req),
              budgetId: budgetRef.id,
              sourceRequestId: id,
              isEmergency: true,
              status: "PENDING_PURCHASE_REVIEW",
              quotations: [],
              history: [],
              createdAt: now,
              updatedAt: now,
            });

            tx.set(purchaseClearanceAuditRef, {
              collegeId: session.collegeId,
              action: "PURCHASE_CLEARANCE_SUBMITTED",
              performedBy: session.uid,
              performedByName: financeName,
              targetId: purchaseClearanceRef.id,
              details: { department: req.department, estimatedAmount: budgetRequestTotal(req), sourceRequestId: id, autoCreated: true },
              timestamp: now,
            });
          }
        }

        tx.update(ref, {
          status: nextStatus,
          history: [...(freshReq?.history ?? []), historyEntry],
          ...(financeBudgetId ? { financeBudgetId } : {}),
          updatedAt: now,
        });

        tx.set(auditRef, {
          collegeId: session.collegeId,
          action: nextStatus === "FINANCE_APPROVED" ? "BUDGET_REQUEST_FINANCE_APPROVED"
            : nextStatus === "FINANCE_REJECTED" ? "BUDGET_REQUEST_FINANCE_REJECTED"
            : "BUDGET_REQUEST_RETURNED",
          performedBy: session.uid,
          performedByName: financeName,
          targetId: id,
          details: { title: req.title, department: req.department },
          timestamp: now,
        });
      });

      // Finance has now acted - clears their own "ready for review" popup
      // regardless of which of the three outcomes this was.
      await resolveWorkflowNotifications({ db, collegeId: session.collegeId, entityType: "budgetRequest", entityId: id });

      const recipientLink = budgetRouteForRequest(req);
      if (nextStatus === "RETURNED_TO_HOD" || nextStatus === "RETURNED_TO_PRINCIPAL") {
        const round = (req.history ?? []).length;
        // Actionable - the owner needs to fix and resubmit (resolved in the
        // HOD/emergency-owner resubmit branches above, when that happens).
        await emitWorkflowNotification({
          db, collegeId: session.collegeId, toUid: req.hodUid,
          type: "BUDGET_REQUEST_RETURNED",
          title: "Budget Request Returned",
          message: `Finance returned your budget request "${req.title}".${body.remarks ? " Remarks: " + body.remarks : ""}`,
          link: recipientLink,
          entityType: "budgetRequest",
          entityId: id,
          dedupeKey: `budget-request-fix:${id}:${req.hodUid}:${round}`,
        });
        // Also alert Principal & VP when Finance returns a regular HOD budget so
        // they know about the return and can act on it if needed.
        if (nextStatus === "RETURNED_TO_HOD" && !req.isEmergency) {
          const principalsSnap = await findUsersSnapshot(db, session.collegeId, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN"]);
          for (const p of principalsSnap.docs) {
            await emitWorkflowNotification({
              db, collegeId: session.collegeId, toUid: p.id,
              type: "BUDGET_REQUEST_RETURNED",
              title: "Department Budget Returned by Finance",
              message: `Finance returned ${req.department}'s budget "${req.title}" to HOD.${body.remarks ? " Remarks: " + body.remarks : ""}`,
              link: `/principal/budget/${id}`,
              entityType: "budgetRequest",
              entityId: id,
              dedupeKey: `budget-request-finance-return-principal:${id}:${p.id}:${round}`,
            });
          }
        }
      } else {
        // FINANCE_APPROVED / FINANCE_REJECTED - terminal, nothing further to do.
        await notify(
          db, session.collegeId, req.hodUid,
          nextStatus === "FINANCE_APPROVED" ? "BUDGET_REQUEST_APPROVED" : "BUDGET_REQUEST_REJECTED",
          nextStatus === "FINANCE_APPROVED" ? "Budget Request Approved" : "Budget Request Rejected",
          `Finance ${nextStatus === "FINANCE_APPROVED" ? "approved" : "rejected"} your budget request "${req.title}".${body.remarks ? " Remarks: " + body.remarks : ""}`,
          recipientLink
        );
      }

      if (purchaseClearanceId) {
        await notifyRole(
          db, session.collegeId, "PURCHASE_DEPT",
          "PURCHASE_CLEARANCE_SUBMITTED", "New Purchase Clearance Request",
          `${req.hodName} raised a purchase clearance request for "${req.title}" (${req.department}).`,
          "/purchase/indents"
        );
      }

      return NextResponse.json({ ok: true, financeBudgetId, purchaseClearanceId });
    }

    return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof Error && err.message === "STALE_STATUS") {
      return NextResponse.json({ error: "This action is not available at the current stage." }, { status: 409 });
    }
    console.error("[college/budget-requests/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
