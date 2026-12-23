export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { canDecideForgot, cleanDecision } from "@/lib/attendance/forgotCheckOut";
import { ForgotError, decideForgot, deciderOf, findMissedDays, listForgot } from "@/lib/attendance/forgotCheckOutServer";

// Forgot Check-Out (lib/attendance/forgotCheckOut.ts).
// GET ?mine=1 -> { days }: the caller's days of this month still needing a reason (the check-in screen asks first).
// GET         -> { requests }: HOD / Principal / VP / College Office - waiting + decided in the last 60 days they may see.
// POST { ids, action: ACCEPT | REJECT, remark } -> { decided, failed }: one at a time, each in its own transaction.
// A Functional Unit member's request is decided by the unit head (functional-units/forgot-check-out); the HOD only views it.

const CHECK_IN_ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;
const DECIDER_ROLES = new Set(["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"]);
const DENIED = "You do not have access, or your session has expired. Sign in again to continue.";

function unauthorized(err: unknown) {
  return err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT");
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...CHECK_IN_ROLES, "COLLEGE_OFFICE");
    const db = getAdminDb();
    if (new URL(request.url).searchParams.get("mine") === "1") {
      return NextResponse.json({ days: await findMissedDays(db, session.collegeId, session.uid, nowInIndia().dateISO) });
    }
    if (!DECIDER_ROLES.has(session.role)) return NextResponse.json({ error: DENIED }, { status: 401 });
    const decider = await deciderOf(db, session.collegeId, session);
    return NextResponse.json({ requests: await listForgot(db, session.collegeId, decider) });
  } catch (err) {
    if (unauthorized(err)) return NextResponse.json({ error: DENIED }, { status: 401 });
    console.error("[college/attendance/forgot-check-out GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");
    const db = getAdminDb();
    const body = (await readJsonBody(request)) as { ids?: unknown; action?: unknown; remark?: unknown };
    const input = cleanDecision(body);
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string"))] : [];
    if (ids.length === 0) return NextResponse.json({ error: "Select a request." }, { status: 400 });
    if (ids.length > 50) return NextResponse.json({ error: "Decide at most 50 at a time." }, { status: 400 });

    const decider = await deciderOf(db, session.collegeId, session);
    const userSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
    const roleTag = session.role === "HOD" ? "HOD" : session.role === "COLLEGE_OFFICE" ? "College Office" : session.role === "VICE_PRINCIPAL" ? "Vice Principal" : "Principal";
    const baseName = actingName(session, (userSnap.data() as { name?: string } | undefined)?.name);
    const by = { uid: session.uid, name: baseName ? `${baseName} (${roleTag})` : roleTag };

    const decided: string[] = [];
    const failed: { id: string; error: string; status: number }[] = [];
    for (const id of ids) {
      try {
        await decideForgot(db, session.collegeId, id, by, input, (r) => canDecideForgot(decider, {
          uid: r.uid, role: r.role, department: r.department, officeOnly: r.officeOnly, unitRouted: !!r.unitRoute,
        }));
        decided.push(id);
      } catch (e) {
        if (e instanceof ForgotError) failed.push({ id, error: e.message, status: e.status });
        else throw e;
      }
    }
    if (decided.length === 0 && failed.length === 1) {
      return NextResponse.json({ error: failed[0].error, decided, failed }, { status: failed[0].status });
    }
    return NextResponse.json({ decided, failed });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (unauthorized(err)) return NextResponse.json({ error: DENIED }, { status: 401 });
    console.error("[college/attendance/forgot-check-out POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
