export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { batchNotify } from "@/lib/notify";
import { istDateKey } from "@/lib/attendance/istTime";
import { SUSPENDED_COLLECTION, SUSPENDED_MODE_LABELS, type SuspendedDay, type SuspendedMode } from "@/lib/attendance/suspendedDay";
import { loadSuspendedDays } from "@/lib/attendance/suspendedDayServer";
import { loadSuspensionOptions } from "@/lib/attendance/suspendedDayOptions";
import { dmy } from "@/lib/utils";

// Class-work-suspended days (lib/attendance/suspendedDay.ts). Principal / VP (College Admin) and College Office.
const EDITORS = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAST = "Only today or a later date can be changed.";

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const isDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

function failure(err: unknown, where: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return bad("You do not have access, or your session has expired. Sign in again to continue.", 401);
  }
  if (err instanceof Error && err.message === "CHANGED") return bad("This date was changed by someone else. Reload the page and try again.", 409);
  console.error(`[${where}]`, err);
  return bad("Unable to complete the request. Try again; if it continues, contact the administrator.", 500);
}

export async function GET() {
  try {
    const session = await requireCollegeMember(...EDITORS);
    const db = getAdminDb();
    const today = istDateKey(new Date());
    const [days, options] = await Promise.all([loadSuspendedDays(db, session.collegeId), loadSuspensionOptions(db, session.collegeId, today)]);
    return NextResponse.json({ today, days: days.sort((a, b) => b.date.localeCompare(a.date)), ...options });
  } catch (err) {
    return failure(err, "college/classwork-suspended GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITORS);
    const body = (await readJsonBody(request)) as { date?: unknown; reason?: unknown; people?: unknown; version?: unknown };
    const today = istDateKey(new Date());
    if (!isDate(body.date)) return bad("Select the date.");
    if (body.date < today) return bad(PAST);
    const date = body.date;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 3 || reason.length > 120) return bad("Enter a reason of 3 to 120 characters.");
    const asked = body.people;
    if (!asked || typeof asked !== "object" || Array.isArray(asked)) return bad("Select the faculty and supporting staff.");

    const db = getAdminDb();
    const { people: eligible } = await loadSuspensionOptions(db, session.collegeId, today);
    const known = new Set(eligible.map((p) => p.uid));
    const people: Record<string, SuspendedMode> = {};
    for (const [uid, mode] of Object.entries(asked as Record<string, unknown>)) {
      if (mode !== "MUST" && mode !== "MAY") return bad("Select Must Come or May Come for each person.");
      if (known.has(uid)) people[uid] = mode;
    }
    if (Object.keys(people).length === 0) return bad("Select at least one faculty member or supporting staff member.");

    const actor = await actorOf(db, session.collegeId, session.uid, session.email).catch(() => ({ name: "Unknown" }));
    const ref = db.collection("colleges").doc(session.collegeId).collection(SUSPENDED_COLLECTION).doc(date);
    const before = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const old = snap.exists ? (snap.data() as SuspendedDay) : null;
      if ((old?.version ?? 0) !== Number(body.version ?? 0)) throw new Error("CHANGED");
      tx.set(ref, { date, reason, people, version: (old?.version ?? 0) + 1, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor.name });
      return old;
    });

    await writeAuditLogSafe(db, session.collegeId, {
      action: "CLASSWORK_SUSPENDED_SAVED", performedBy: session.uid, performedByName: actor.name, targetId: date,
      details: { date, reason, mustCome: Object.values(people).filter((m) => m === "MUST").length, mayCome: Object.values(people).filter((m) => m === "MAY").length },
    });
    // Only people who are new on the date, or whose rule changed, are told.
    for (const mode of ["MUST", "MAY"] as const) {
      const uids = Object.keys(people).filter((uid) => people[uid] === mode && before?.people?.[uid] !== mode);
      const rule = mode === "MUST" ? "Check in and check out that day, at any time." : "You may check in and check out that day at any time.";
      await batchNotify(db, session.collegeId, uids, "CLASSWORK_SUSPENDED_DAY", `Class Work Suspended: ${dmy(date)}`, `${reason}. ${SUSPENDED_MODE_LABELS[mode]}: ${rule}`)
        .catch((e) => console.error("[college/classwork-suspended] notify", e));
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/classwork-suspended PUT");
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireCollegeMember(...EDITORS);
    const date = new URL(request.url).searchParams.get("date");
    if (!isDate(date)) return bad("Select the date.");
    if (date < istDateKey(new Date())) return bad(PAST);
    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection(SUSPENDED_COLLECTION).doc(date);
    if (!(await ref.get()).exists) return bad("Date not found. It may have been deleted.", 404);
    await ref.delete();
    const actor = await actorOf(db, session.collegeId, session.uid, session.email).catch(() => ({ name: "Unknown" }));
    await writeAuditLogSafe(db, session.collegeId, { action: "CLASSWORK_SUSPENDED_REMOVED", performedBy: session.uid, performedByName: actor.name, targetId: date, details: { date } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err, "college/classwork-suspended DELETE");
  }
}
