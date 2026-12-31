export const dynamic = "force-dynamic";

import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getISTParts } from "@/lib/attendance/istTime";
import { canAccessLeaveProfile } from "@/lib/leave/access";
import { getOrCreateProfile } from "@/lib/leave/profile";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { loadBalances, computeEntitlement, initBalancesForYear } from "@/lib/leave/balanceEngine";
import { computeEffectiveCategory } from "@/lib/leave/categoryEngine";
import { resolveLeaveTypes } from "@/lib/leave/resolveLeaveTypes";

// Balances for CL/SL/SCL/EL (whichever the profile's effective category is
// eligible for) plus an `unlimited: true` entry for OD - no balance is ever
// tracked for OD, the UI shows its request history instead.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const url = new URL(request.url);
    const targetUid = url.searchParams.get("uid") || session.uid;
    const year = Number(url.searchParams.get("year")) || getISTParts().year;

    const db = getAdminDb();
    if (!(await canAccessLeaveProfile(db, session.collegeId, session.role, session.uid, targetUid))) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    // Auto-create on first lookup, same as GET /api/leave/profile - a
    // Principal/VP/HOD/Supporting Staff member visiting "My Leave" is
    // usually the *first* thing that ever resolves their identity (unlike
    // faculty, whose profile tends to already exist by the time they look
    // because their HOD/Principal visited the Leave Profiles roster first).
    // 404-ing here instead left those roles' balances silently blank.
    const profile = await getOrCreateProfile(db, session.collegeId, targetUid);
    if (!profile) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }

    const settings = await loadCollegeSettings(db, session.collegeId);
    const effectiveCategory = computeEffectiveCategory(profile, settings.newJoiningYears);

    // Ensures this year's balance docs actually exist (idempotent - a no-op
    // once created) rather than relying on GET /api/leave/profile happening
    // to run first. This is also where Earned Leave's carry-forward from last
    // year gets computed and persisted, the one time this year's doc is
    // first created - see initBalancesForYear.
    const resolvedTypes = resolveLeaveTypes(settings.leaveTypeRuleOverrides, await loadGroupLeavePolicy(db));
    await initBalancesForYear(db, session.collegeId, targetUid, profile, settings.newJoiningYears, year, resolvedTypes);

    const balances = await loadBalances(db, session.collegeId, targetUid, year);
    const balancesByType = new Map(balances.map((b) => [b.leaveTypeCode, b]));
    const eligibleTypes = resolvedTypes
      .filter((lt) => lt.isActive && lt.rules.eligibleCategories.includes(effectiveCategory))
      .map((lt) => {
        // Rendering hints the Apply form needs to know what to offer for this
        // type - halfDayAllowed/reasonOptions/allowCustomReason drive the
        // duration toggle and reason dropdown; maxConsecutiveDays and
        // minAdvanceNoticeDays are shown as a hint only, the server
        // (applications/route.ts POST) is still the authoritative check.
        const hints = {
          halfDayAllowed: !!lt.rules.halfDayAllowed,
          ...(lt.rules.reasonOptions?.length ? { reasonOptions: lt.rules.reasonOptions } : {}),
          ...(lt.rules.allowCustomReason ? { allowCustomReason: true } : {}),
          ...(lt.rules.maxConsecutiveDays !== undefined ? { maxConsecutiveDays: lt.rules.maxConsecutiveDays } : {}),
          ...(lt.rules.minAdvanceNoticeDays !== undefined ? { minAdvanceNoticeDays: lt.rules.minAdvanceNoticeDays } : {}),
        };
        if (lt.rules.unlimited) {
          return { code: lt.code, label: lt.label, shortLabel: lt.shortLabel, color: lt.color, unlimited: true as const, ...hints };
        }
        const bal = balancesByType.get(lt.code);
        const entitled = bal?.entitled ?? computeEntitlement(lt, effectiveCategory);
        const used = bal?.used ?? 0;
        const pending = bal?.pending ?? 0;
        return {
          code: lt.code,
          label: lt.label,
          shortLabel: lt.shortLabel,
          color: lt.color,
          unlimited: false as const,
          entitled,
          used,
          pending,
          remaining: Math.max(0, entitled - used - pending),
          ...(bal?.carriedForward ? { carriedForward: bal.carriedForward } : {}),
          ...hints,
        };
      });

    return NextResponse.json({ effectiveCategory, leaveTypes: eligibleTypes });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/balances GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
