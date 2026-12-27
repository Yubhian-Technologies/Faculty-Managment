export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { resolveUserName } from "@/lib/budget/departmentScope";
import {
  clampHikePercent,
  loadSalaryHikeConfig,
  salaryHikeDocId,
} from "@/lib/budget/salaryHike";
import { consolidatedStaffSalaryItem, loadStaffSalaryLines } from "@/lib/budget/staffSalaryLines";
import { applySalaryStructurePricing } from "@/lib/budget/applySalaryStructurePricing";
import { budgetUnitTypeForRequest } from "@/lib/budget/budgetUnits";
import { isStaffSalariesItem, normalizeBudgetRequest, type BudgetCategoryGroup, type BudgetRequest } from "@/types";

function upsertDepartmentStaffSalaryGroup(
  recurring: BudgetCategoryGroup[],
  staffLine: ReturnType<typeof consolidatedStaffSalaryItem>
): BudgetCategoryGroup[] {
  if (!staffLine) return recurring;
  const idx = recurring.findIndex((g) => g.category === "FACULTY/STAFF DEVELOPMENT");
  if (idx === -1) {
    return [
      {
        id: crypto.randomUUID(),
        category: "FACULTY/STAFF DEVELOPMENT",
        items: [staffLine],
        priority: "NORMAL",
      },
      ...recurring,
    ];
  }
  const group = recurring[idx];
  const existingStaff = (group.items ?? []).find((it) => isStaffSalariesItem(group.category, it, group.subCategory));
  const otherItems = (group.items ?? []).filter((it) => !isStaffSalariesItem(group.category, it, group.subCategory));
  if (existingStaff) {
    // Only auto-replace consolidated rows (legacy per-person rows stay priced by applySalaryStructurePricing).
    if (existingStaff.extras?.consolidatedStaff !== "1") return recurring;
    return recurring.map((g, i) =>
      i === idx ? { ...g, items: [existingStaff, ...otherItems] } : g
    );
  }
  return recurring.map((g, i) =>
    i === idx ? { ...g, items: [staffLine, ...otherItems] } : g
  );
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireCollegeContext(
      request,
      "COLLEGE_OFFICE",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "FINANCE",
      "HOD",
      "SUPER_ADMIN"
    );
    const { searchParams } = new URL(request.url);
    const academicYear = searchParams.get("academicYear")?.trim() || "";
    if (!academicYear) {
      return NextResponse.json({ error: "academicYear query parameter is required" }, { status: 400 });
    }

    const db = getAdminDb();
    const [config, deptsSnap] = await Promise.all([
      loadSalaryHikeConfig(db, session.collegeId, academicYear),
      db.collection("colleges").doc(session.collegeId).collection("departments").where("isActive", "==", true).get(),
    ]);

    const departments = deptsSnap.docs
      .map((d) => String((d.data() as { name?: string }).name ?? "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    return NextResponse.json({ config, departments });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[college/budget-salary-hikes GET]", err);
    return NextResponse.json({ error: "Failed to load salary hike configuration" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await requireCollegeContext(
      request,
      "COLLEGE_OFFICE",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "SUPER_ADMIN"
    );
    const body = (await readJsonBody(request)) as {
      academicYear?: string;
      department?: string;
      hikePercent?: number;
      defaultHikePercent?: number;
      departmentHikes?: Record<string, number>;
    };

    const academicYear = body.academicYear?.trim() || "";
    if (!academicYear) {
      return NextResponse.json({ error: "academicYear is required" }, { status: 400 });
    }

    const db = getAdminDb();
    const actorName = actingName(session, await resolveUserName(db, session.collegeId, session.uid));
    const singleDept = body.department?.trim() || "";

    let defaultHikePercent: number;
    let departmentHikes: Record<string, number>;

    if (singleDept) {
      // Single-department update: preserve existing default & all other departments' overrides.
      const existing = await loadSalaryHikeConfig(db, session.collegeId, academicYear);
      defaultHikePercent = existing.defaultHikePercent;
      departmentHikes = {
        ...existing.departmentHikes,
        [singleDept]: clampHikePercent(body.hikePercent ?? 0),
      };
    } else {
      defaultHikePercent = clampHikePercent(body.defaultHikePercent ?? 0);
      departmentHikes = {};
      if (body.departmentHikes && typeof body.departmentHikes === "object") {
        for (const [dept, val] of Object.entries(body.departmentHikes)) {
          const cleanDept = dept.trim();
          if (!cleanDept) continue;
          departmentHikes[cleanDept] = clampHikePercent(val);
        }
      }
    }

    const now = new Date();
    const docId = salaryHikeDocId(academicYear);
    const hikeRef = db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("budgetSalaryHikes")
      .doc(docId);

    await hikeRef.set({
      academicYear,
      defaultHikePercent,
      departmentHikes,
      updatedBy: session.uid,
      updatedByName: actorName,
      updatedAt: now,
    });

    // Propagate updated salary hike % into open academic department budget requests for this academicYear.
    const reqsSnap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("budgetRequests")
      .where("academicYear", "==", academicYear)
      .get();

    const editableStatuses = new Set(["PENDING_SUBMISSION", "RETURNED_TO_HOD", "PENDING_PRINCIPAL_VERIFICATION"]);
    let updatedRequests = 0;

    for (const docSnap of reqsSnap.docs) {
      const req = normalizeBudgetRequest({ id: docSnap.id, ...docSnap.data() } as BudgetRequest);
      if (req.isEmergency) continue;
      if (budgetUnitTypeForRequest(req) !== "DEPARTMENT") continue;
      if (singleDept && req.department !== singleDept) continue;
      if (!editableStatuses.has(req.status)) continue;

      const deptHike = Object.prototype.hasOwnProperty.call(departmentHikes, req.department)
        ? departmentHikes[req.department]
        : defaultHikePercent;

      // Ensure a consolidated Staff Salaries row exists if Payroll has data, even if HOD hasn't opened/saved yet.
      const lines = await loadStaffSalaryLines(db, session.collegeId, req.department);
      const staffLine = consolidatedStaffSalaryItem(lines, deptHike);
      const withStaff = upsertDepartmentStaffSalaryGroup(req.recurring, staffLine);

      const recalculatedRecurring = await applySalaryStructurePricing(
        db,
        session.collegeId,
        withStaff,
        req.department,
        { academicYear, hikePercent: deptHike }
      );

      await docSnap.ref.update({
        recurring: recalculatedRecurring,
        updatedAt: now,
      });
      updatedRequests += 1;
    }

    await writeAuditLogSafe(db, session.collegeId, {
      action: "BUDGET_SALARY_HIKE_UPDATED",
      performedBy: session.uid,
      performedByName: actorName,
      targetId: docId,
      details: { academicYear, defaultHikePercent, departmentHikes, updatedRequests },
    });

    return NextResponse.json({
      ok: true,
      config: { academicYear, defaultHikePercent, departmentHikes },
      updatedRequests,
    });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[college/budget-salary-hikes PUT]", err);
    return NextResponse.json({ error: "Failed to save salary hike settings" }, { status: 500 });
  }
}
