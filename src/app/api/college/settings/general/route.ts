export const dynamic = "force-dynamic";

import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { lockedOverrideConflict, withoutLockedFields } from "@/lib/leave/resolveLeaveTypes";
import { sanitizeSubjectBlockSizes } from "@/lib/timetable/subjectBlockSize";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { collegeSettingsRef, loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { sanitizeLeaveApprovalRouting, configuredStages, ROUTABLE_REQUESTER_ROLES } from "@/lib/leave/approvalRouting";
import { rerouteWaitingRequests } from "@/lib/leave/rerouteWaiting";
import { AUTO_APPROVAL, sanitizeLeavePostRouting } from "@/lib/leave/postRouting";
import { leavePostOptions, unknownPostSeat } from "@/lib/leave/postOptions";
import { sanitizeLeaveVacationRoles } from "@/lib/leave/staffCategoryRouting";
import { sanitizeLeaveTypeRuleOverrides, sanitizeLeaveBlackoutWindows } from "@/lib/leave/resolveLeaveTypes";
import type { FacultyNorms } from "@/types/core";
import type { LeaveApproverStage } from "@/types/leave";

// colleges/{collegeId}/settings/general - basic college info a Principal
// manages for their own college (student:faculty ratio, teaching hours,
// position norms, and the leave module's new-joining conversion threshold).
// Super Admin can view/edit any college via ?collegeId=.
function resolveCollegeId(request: Request, role: string, sessionCollegeId: string): string | null {
  if (role === "SUPER_ADMIN") {
    return new URL(request.url).searchParams.get("collegeId");
  }
  return sessionCollegeId || null;
}

export async function GET(request: Request) {
  try {
    const session = await requireRole("SUPER_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL", "HOD");
    const collegeId = resolveCollegeId(request, session.role, session.collegeId);
    if (!collegeId) {
      return NextResponse.json({ error: "Select a college." }, { status: 400 });
    }

    const db = getAdminDb();
    const [settings, groupLeavePolicy] = await Promise.all([loadCollegeSettings(db, collegeId), loadGroupLeavePolicy(db)]);
    // The Super Admin's leave rules for every college - the Leave Policy card shows locked rules read-only.
    // The posts and office units the "By Post" rules can name (read only when the card asks).
    const postOptions = new URL(request.url).searchParams.get("postOptions") ? await leavePostOptions(db, collegeId) : undefined;
    return NextResponse.json({ settings, groupLeavePolicy, ...(postOptions ? { postOptions } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/settings/general GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireRole("SUPER_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as Partial<FacultyNorms> & { collegeId?: string };

    const collegeId = session.role === "SUPER_ADMIN" ? body.collegeId : session.collegeId;
    if (!collegeId) {
      return NextResponse.json({ error: "Select a college." }, { status: 400 });
    }

    const db = getAdminDb();
    const current = await loadCollegeSettings(db, collegeId);

    const settings: FacultyNorms = {
      regulatoryBody: body.regulatoryBody ?? current.regulatoryBody,
      studentFacultyRatio: Number(body.studentFacultyRatio ?? current.studentFacultyRatio),
      teachingHoursPerWeek: Number(body.teachingHoursPerWeek ?? current.teachingHoursPerWeek),
      defaultMinFacultyPerDept: Number(body.defaultMinFacultyPerDept ?? current.defaultMinFacultyPerDept),
      maxTheoryPeriodsPerWeek: Number(body.maxTheoryPeriodsPerWeek ?? current.maxTheoryPeriodsPerWeek ?? 4),
      maxPracticalPeriodsPerWeek: Number(body.maxPracticalPeriodsPerWeek ?? current.maxPracticalPeriodsPerWeek ?? 6),
      theoryBlockSize: Number(body.theoryBlockSize ?? current.theoryBlockSize ?? 1),
      labBlockSize: Number(body.labBlockSize ?? current.labBlockSize ?? 3),
      positionNorms: body.positionNorms ?? current.positionNorms,
      newJoiningYears: Number(body.newJoiningYears ?? current.newJoiningYears),
      academicYearStartMonth: Number(body.academicYearStartMonth ?? current.academicYearStartMonth ?? 4),
      academicYearStartDay: Number(body.academicYearStartDay ?? current.academicYearStartDay ?? 1),
      academicYearEndMonth: Number(body.academicYearEndMonth ?? current.academicYearEndMonth ?? 3),
      academicYearEndDay: Number(body.academicYearEndDay ?? current.academicYearEndDay ?? 31),
      libraryFinePerDay: Number(body.libraryFinePerDay ?? current.libraryFinePerDay ?? 1),
      libraryLoanDurationDays: Number(body.libraryLoanDurationDays ?? current.libraryLoanDurationDays ?? 14),
      updatedAt: new Date() as unknown as FacultyNorms["updatedAt"],
      updatedByName: session.email || "Unknown",
    };

    // Guard numeric fields — 400 before any write, keeps success path unchanged
    const issues: string[] = [];
    if (!Number.isFinite(settings.studentFacultyRatio) || settings.studentFacultyRatio < 1 || settings.studentFacultyRatio > 100) {
      issues.push("studentFacultyRatio must be a finite number between 1 and 100");
    }
    if (!Number.isFinite(settings.teachingHoursPerWeek) || settings.teachingHoursPerWeek < 1 || settings.teachingHoursPerWeek > 100) {
      issues.push("teachingHoursPerWeek must be a finite number between 1 and 100");
    }
    if (!Number.isFinite(settings.defaultMinFacultyPerDept) || !Number.isInteger(settings.defaultMinFacultyPerDept) || settings.defaultMinFacultyPerDept < 1 || settings.defaultMinFacultyPerDept > 100) {
      issues.push("defaultMinFacultyPerDept must be an integer between 1 and 100");
    }
    if (!Number.isFinite(settings.newJoiningYears) || settings.newJoiningYears < 0 || settings.newJoiningYears > 100) {
      issues.push("newJoiningYears must be a finite number between 0 and 100");
    }
    if (!Number.isFinite(settings.maxTheoryPeriodsPerWeek!) || settings.maxTheoryPeriodsPerWeek! < 1 || settings.maxTheoryPeriodsPerWeek! > 50) {
      issues.push("maxTheoryPeriodsPerWeek must be a finite number between 1 and 50");
    }
    if (!Number.isFinite(settings.maxPracticalPeriodsPerWeek!) || settings.maxPracticalPeriodsPerWeek! < 1 || settings.maxPracticalPeriodsPerWeek! > 50) {
      issues.push("maxPracticalPeriodsPerWeek must be a finite number between 1 and 50");
    }
    if (!Number.isFinite(settings.theoryBlockSize!) || settings.theoryBlockSize! < 1 || settings.theoryBlockSize! > 10) {
      issues.push("theoryBlockSize must be a finite number between 1 and 10");
    }
    if (!Number.isFinite(settings.labBlockSize!) || settings.labBlockSize! < 1 || settings.labBlockSize! > 10) {
      issues.push("labBlockSize must be a finite number between 1 and 10");
    }
    // The day the academic year begins. The YEAR is never stored - it is
    // derived from today against this cutoff (see currentAcademicStartYear),
    // which is what lets it roll over on its own.
    const m = settings.academicYearStartMonth ?? NaN;
    const d = settings.academicYearStartDay ?? NaN;
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      issues.push("academicYearStartMonth must be a month number between 1 and 12");
    }
    // 1-31 regardless of the month: a 31st cutoff in a 30-day month is the
    // caller's problem to avoid, and rejecting it here would mean encoding a
    // month-length table for a field nobody sets to 31 in practice.
    if (!Number.isInteger(d) || d < 1 || d > 31) {
      issues.push("academicYearStartDay must be a day between 1 and 31");
    }
    const em = settings.academicYearEndMonth ?? NaN;
    const ed = settings.academicYearEndDay ?? NaN;
    if (!Number.isInteger(em) || em < 1 || em > 12) {
      issues.push("academicYearEndMonth must be a month number between 1 and 12");
    }
    if (!Number.isInteger(ed) || ed < 1 || ed > 31) {
      issues.push("academicYearEndDay must be a day between 1 and 31");
    }
    if (em === m && ed === d) {
      issues.push("The academic year cannot start and end on the same day");
    }
    if (!Number.isFinite(settings.libraryFinePerDay) || settings.libraryFinePerDay! < 0 || settings.libraryFinePerDay! > 1000) {
      issues.push("libraryFinePerDay must be a finite number between 0 and 1000");
    }
    if (
      !Number.isFinite(settings.libraryLoanDurationDays) ||
      !Number.isInteger(settings.libraryLoanDurationDays) ||
      settings.libraryLoanDurationDays! < 1 ||
      settings.libraryLoanDurationDays! > 180
    ) {
      issues.push("libraryLoanDurationDays must be an integer between 1 and 180");
    }
    if (issues.length > 0) {
      return NextResponse.json({ error: "Invalid settings", issues }, { status: 400 });
    }

    // Validate positionNorms if caller sent it — no duplicate designation (case-insensitive) and requiredPerDept 1-20 integer
    if (body.positionNorms !== undefined) {
      if (!Array.isArray(body.positionNorms)) {
        return NextResponse.json({ error: "Invalid positionNorms", issues: ["positionNorms must be an array"] }, { status: 400 });
      }
      const seen = new Set<string>();
      const pnIssues: string[] = [];
      for (let i = 0; i < (body.positionNorms as unknown[]).length; i++) {
        const pn = (body.positionNorms as unknown as { designation?: unknown; requiredPerDept?: unknown }[])[i];
        const desig = typeof pn.designation === "string" ? pn.designation.trim() : "";
        if (!desig) {
          pnIssues.push(`positionNorms[${i}].designation is required`);
        } else {
          const lower = desig.toLowerCase();
          if (seen.has(lower)) pnIssues.push(`positionNorms[${i}].designation duplicate: ${desig}`);
          else seen.add(lower);
        }
        const req = Number(pn.requiredPerDept);
        if (!Number.isInteger(req) || req < 1 || req > 20) {
          pnIssues.push(`positionNorms[${i}].requiredPerDept must be an integer between 1 and 20`);
        }
      }
      if (pnIssues.length > 0) {
        return NextResponse.json({ error: "Invalid positionNorms", issues: pnIssues }, { status: 400 });
      }
    }

    // Sent whole (one entry per role) by the Leave Approval Routing card, so a
    // plain replace is right - merge:true below would otherwise deep-merge the
    // map and never let an entry be removed.
    let leaveApprovalRouting: FacultyNorms["leaveApprovalRouting"];
    if (body.leaveApprovalRouting !== undefined) {
      const checked = sanitizeLeaveApprovalRouting(body.leaveApprovalRouting);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      leaveApprovalRouting = checked.routing;
    }

    let leavePostRouting: FacultyNorms["leavePostRouting"];
    if (body.leavePostRouting !== undefined) {
      const checked = sanitizeLeavePostRouting(body.leavePostRouting);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      const unknown = await unknownPostSeat(db, collegeId, checked.routing);
      if (unknown) return NextResponse.json({ error: unknown }, { status: 400 });
      // Two cards share the map: each replaces only its own rules ("roles": Leave Approval Routing, "posts": Leave
      // Approval by Post), so neither overwrites the other's.
      const scope = (body as { leavePostScope?: unknown }).leavePostScope;
      if (scope === "roles" || scope === "posts") {
        const mine = ([key]: [string, string]) => key.startsWith("role:") === (scope === "roles");
        leavePostRouting = Object.fromEntries([
          ...Object.entries(current.leavePostRouting ?? {}).filter((e) => !mine(e)),
          ...Object.entries(checked.routing).filter(mine),
        ]);
      } else {
        leavePostRouting = checked.routing;
      }
    }

    let leaveVacationRoles: FacultyNorms["leaveVacationRoles"];
    if (body.leaveVacationRoles !== undefined) {
      const checked = sanitizeLeaveVacationRoles(body.leaveVacationRoles);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      leaveVacationRoles = checked.value;
    }

    // Same "sent whole, plain replace" convention as leaveApprovalRouting
    // above - the Leave Policy card always sends every type it displays.
    let leaveTypeRuleOverrides: FacultyNorms["leaveTypeRuleOverrides"];
    if (body.leaveTypeRuleOverrides !== undefined) {
      const checked = sanitizeLeaveTypeRuleOverrides(body.leaveTypeRuleOverrides);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      leaveTypeRuleOverrides = checked.overrides;
      // Rules the Super Admin locked for every college can't be set here: a different value is refused, the same
      // value (or none) is dropped - the group's value applies (resolveLeaveTypes.ts).
      const group = await loadGroupLeavePolicy(getAdminDb(), { fresh: true });
      const refused = lockedOverrideConflict(leaveTypeRuleOverrides, group);
      if (refused) return NextResponse.json({ error: refused }, { status: 409 });
      leaveTypeRuleOverrides = withoutLockedFields(leaveTypeRuleOverrides, group);
    }

    let leaveBlackoutWindows: FacultyNorms["leaveBlackoutWindows"];
    if (body.leaveBlackoutWindows !== undefined) {
      const checked = sanitizeLeaveBlackoutWindows(body.leaveBlackoutWindows);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      leaveBlackoutWindows = checked.windows;
    }

    // Sent whole, plain replace (a deep merge could never remove an entry).
    let subjectBlockSizes: Record<string, number> | undefined;
    if (body.subjectBlockSizes !== undefined) {
      const checked = sanitizeSubjectBlockSizes(body.subjectBlockSizes);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      subjectBlockSizes = checked.value;
    }

    await collegeSettingsRef(db, collegeId).set(settings, { merge: true });
    const rulesRef = db.collection("colleges").doc(collegeId).collection("settings").doc("timetableRules");
    await rulesRef.set({
      theoryBlockSize: settings.theoryBlockSize,
      labBlockSize: settings.labBlockSize,
    }, { merge: true });
    if (subjectBlockSizes) {
      await rulesRef.update({ subjectBlockSizes });
      await collegeSettingsRef(db, collegeId).update({ subjectBlockSizes });
    }
    if (leaveApprovalRouting) {
      await collegeSettingsRef(db, collegeId).update({ leaveApprovalRouting });
    }
    if (leavePostRouting) {
      await collegeSettingsRef(db, collegeId).update({ leavePostRouting });
    }
    if (leaveVacationRoles) {
      await collegeSettingsRef(db, collegeId).update({ leaveVacationRoles });
    }
    if (leaveTypeRuleOverrides) {
      await collegeSettingsRef(db, collegeId).update({ leaveTypeRuleOverrides });
    }
    if (leaveBlackoutWindows) {
      await collegeSettingsRef(db, collegeId).update({ leaveBlackoutWindows });
    }

    await writeAuditLogSafe(db, collegeId, { action: "COLLEGE_SETTINGS_UPDATED", performedBy: session.uid, performedByName: settings.updatedByName, details: {
        newJoiningYears: settings.newJoiningYears,
        studentFacultyRatio: settings.studentFacultyRatio,
        academicYearStart: `${settings.academicYearStartDay}/${settings.academicYearStartMonth}`,
        academicYearEnd: `${settings.academicYearEndDay}/${settings.academicYearEndMonth}`,
        ...(leaveApprovalRouting ? { leaveApprovalRouting } : {}),
        ...(leavePostRouting ? { leavePostRouting } : {}),
        ...(leaveVacationRoles ? { leaveVacationRoles } : {}),
        ...(leaveTypeRuleOverrides ? { leaveTypeRuleOverrides } : {}),
        ...(leaveBlackoutWindows ? { leaveBlackoutWindows } : {}),
      } });

    // A separate, dedicated entry (rather than relying on whoever reads
    // COLLEGE_SETTINGS_UPDATED to notice a leaveApprovalRouting key buried in
    // its details) - LeaveApprovalRoutingCard's own History section filters
    // on this action specifically, so it shows only routing changes, not
    // every unrelated settings edit (ratio, teaching hours, ...) that also
    // goes through this same PUT. performedByRole is recorded alongside the
    // name so the history reads "changed by Principal - X" / "Vice Principal
    // - Y", not just an email, which is what actually answers "who".
    let moved: { leaves: number; permissions: number; failed: number } | undefined;
    if (leaveApprovalRouting || leavePostRouting) {
      const nextRouting = leaveApprovalRouting ?? current.leaveApprovalRouting;
      const nextPosts = leavePostRouting ?? current.leavePostRouting;
      const canonical = (r: Record<string, string> = {}) => JSON.stringify(Object.entries(r).sort(([a], [b]) => a.localeCompare(b)));
      const postsChanged = !!leavePostRouting && canonical(leavePostRouting) !== canonical(current.leavePostRouting);
      const titles = postsChanged
        ? new Map((await leavePostOptions(db, collegeId)).posts.map((p) => [p.key, p.title]))
        : new Map<string, string>();
      // What the card shows for a role: the named post, else the stages. Only roles that actually changed get an
      // entry, so the history answers "for which role, from what to what".
      const shown = (stages: LeaveApproverStage[], post: string | undefined) =>
        post ? (post === AUTO_APPROVAL ? "Approved Automatically" : titles.get(post) ?? "Removed Post") : stages.length > 1 ? stages : stages[0];
      const stageChanged = new Set<string>();
      const changes = ROUTABLE_REQUESTER_ROLES.flatMap((role) => {
        const before = configuredStages(current.leaveApprovalRouting, role);
        const after = configuredStages(nextRouting, role);
        const postBefore = current.leavePostRouting?.[`role:${role}`];
        const postAfter = nextPosts?.[`role:${role}`];
        if (String(before) !== String(after)) stageChanged.add(role);
        else if (postBefore === postAfter) return [];
        return [{ role, from: shown(before, postBefore), to: shown(after, postAfter) }];
      });

      if (changes.length > 0 || postsChanged) {
        await db.collection("colleges").doc(collegeId).collection("auditLogs").add({
          collegeId,
          action: "LEAVE_ROUTING_UPDATED",
          performedBy: session.uid,
          performedByName: settings.updatedByName,
          // realRole (not the normalized role) so a College Admin's save is
          // recorded as "College Admin", not indistinguishable from "Principal" -
          // see isCollegeAdmin in verifySession.ts.
          performedByRole: session.realRole || session.role,
          details: {
            ...(leaveApprovalRouting ? { leaveApprovalRouting } : {}),
            ...(postsChanged ? { leavePostRouting } : {}),
            changes,
          },
          timestamp: new Date(),
        });
        // Requests already waiting follow the new routing. The settings are saved either way.
        moved = await rerouteWaitingRequests(db, collegeId, nextRouting ?? {}, stageChanged, { postRouting: nextPosts, changed: postsChanged })
          .catch((err) => { console.error("[college/settings/general PUT] reroute", err); return { leaves: 0, permissions: 0, failed: 1 }; });
      }
    }

    return NextResponse.json({ success: true, ...(moved ? { moved } : {}) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/settings/general PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
