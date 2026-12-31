export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { canMarkStatus, isOfficeOnly, officeOnlyBlockers, type OfficeOnlyHistoryEntry, type OfficeOnlyMark } from "@/lib/faculty/officeOnly";

// Office-Only Faculty (College Office > Faculty > Office-Only Faculty; lib/faculty/officeOnly.ts).
// GET  -> { people: [office-only, with today's attendance], candidates: [active faculty not office-only], cards }
// POST { facultyId, action: "MARK" | "UNMARK", reason, dryRun? }
//   MARK is refused (409 OFFICE_ONLY_BLOCKED + blockers) while they still hold academic work; dryRun = the check only.

const ROLES = ["COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL"] as const;

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

type Fac = { id: string; name?: string; legalName?: string; honorific?: string; department?: string; designation?: string; employeeId?: string; userUid?: string; status?: string; officeOnly?: OfficeOnlyMark; officeOnlyHistory?: OfficeOnlyHistoryEntry[] };

// Records keep the name in `legalName`; `name` is only on old ones.
const nameOf = (f: Fac) => facultyDisplayName(f) || f.name || "";

export async function GET() {
  try {
    const session = await requireCollegeMember(...ROLES);
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const all = (await college.collection("facultyMembers").get()).docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Fac, "id">) }));
    const office = all.filter((f) => isOfficeOnly(f));
    const today = istDateKey(new Date());
    const withLogin = office.filter((f) => f.userUid);
    const [recs, leaves] = await Promise.all([
      withLogin.length ? db.getAll(...withLogin.map((f) => college.collection("attendanceRecords").doc(`${f.userUid}_${today}`))) : Promise.resolve([]),
      Promise.all(withLogin.map((f) => approvedLeavePartOn(db, session.collegeId, f.userUid!, new Date()).catch(() => null))),
    ]);
    const todayBy = new Map(withLogin.map((f, i) => {
      const r = recs[i]?.exists ? (recs[i].data() as { status?: string; checkIn?: string; checkOut?: string; source?: string; lateAfter?: string; permittedCheckInTime?: string }) : null;
      return [f.id, {
        status: r?.status ?? null, checkIn: r?.checkIn ?? null, checkOut: r?.checkOut ?? null, source: r?.source ?? null,
        late: !!r?.checkIn && isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter),
        leave: leaves[i] ?? null,
      }];
    }));
    const people = office.map((f) => ({
      id: f.id, name: nameOf(f), department: f.department ?? "", designation: f.designation ?? "", employeeId: f.employeeId ?? "",
      uid: f.userUid ?? null, mark: f.officeOnly!, history: f.officeOnlyHistory ?? [], today: todayBy.get(f.id) ?? null,
    })).sort((a, b) => a.name.localeCompare(b.name));
    const arrangedPeople = await arrangeFacultyRows(db, session.collegeId, people, (p) => ({ department: p.department, facultyId: p.id }));
    const candidates = all
      .filter((f) => !isOfficeOnly(f) && canMarkStatus(f.status))
      .map((f) => ({ id: f.id, name: nameOf(f), department: f.department ?? "", designation: f.designation ?? "", employeeId: f.employeeId ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const arrangedCandidates = await arrangeFacultyRows(db, session.collegeId, candidates, (c) => ({ department: c.department, facultyId: c.id }));
    const t = people.map((p) => p.today);
    const cards = {
      total: people.length,
      present: t.filter((x) => x?.checkIn || x?.status === "PRESENT" || x?.status === "HALF_DAY").length,
      onLeave: t.filter((x) => x?.leave === "FULL" || x?.status === "ON_LEAVE").length,
      late: t.filter((x) => x?.late).length,
      noLogin: people.filter((p) => !p.uid).length,
    };
    return NextResponse.json({ people: arrangedPeople, candidates: arrangedCandidates, cards: { ...cards, notIn: cards.total - cards.present - cards.onLeave }, today });
  } catch (err) {
    return fail(err, "faculty/office-only GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { facultyId?: unknown; action?: unknown; reason?: unknown; dryRun?: unknown };
    const facultyId = typeof body.facultyId === "string" ? body.facultyId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if (!facultyId) return NextResponse.json({ error: "Select a faculty member." }, { status: 400 });
    if (body.action !== "MARK" && body.action !== "UNMARK") return NextResponse.json({ error: "Choose to mark or unmark." }, { status: 400 });
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const ref = college.collection("facultyMembers").doc(facultyId);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Faculty member not found. The record may have been deleted." }, { status: 404 });
    const f = { id: snap.id, ...(snap.data() as Omit<Fac, "id">) };
    const uid = f.userUid ?? null;
    const name = nameOf(f);

    if (body.action === "MARK") {
      if (isOfficeOnly(f)) return NextResponse.json({ error: `${name} is already Office-Only.` }, { status: 409 });
      if (!canMarkStatus(f.status)) return NextResponse.json({ error: `${name} is resigned, retired or inactive.` }, { status: 409 });
      const blockers = await officeOnlyBlockers(db, session.collegeId, facultyId, uid);
      if (body.dryRun === true) return NextResponse.json({ blockers });
      if (blockers.length) {
        return NextResponse.json({ error: `${name} still has academic work. Ask the HOD to move it first.`, code: "OFFICE_ONLY_BLOCKED", blockers }, { status: 409 });
      }
      if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });
    } else {
      if (!isOfficeOnly(f)) return NextResponse.json({ error: `${name} is not Office-Only.` }, { status: 409 });
      if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });
    }

    const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date().toISOString();
    const entry: OfficeOnlyHistoryEntry = { at: now, byUid: session.uid, byName: actor, action: body.action === "MARK" ? "MARKED" : "UNMARKED", reason };
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref);
      const already = isOfficeOnly(fresh.data() as Fac | undefined);
      if (body.action === "MARK" && already) throw new Error("CHANGED");
      if (body.action === "UNMARK" && !already) throw new Error("CHANGED");
      const history = [...(((fresh.data() as Fac).officeOnlyHistory) ?? []), entry].slice(-50);
      tx.update(ref, {
        officeOnly: body.action === "MARK" ? { at: now, byUid: session.uid, byName: actor, reason } satisfies OfficeOnlyMark : FieldValue.delete(),
        officeOnlyHistory: history,
        updatedAt: new Date(),
      });
    });

    // Someone gave them academic work in the moment between the check and the write: undo and say so.
    if (body.action === "MARK") {
      const late = await officeOnlyBlockers(db, session.collegeId, facultyId, uid);
      if (late.length) {
        await ref.update({ officeOnly: FieldValue.delete(), officeOnlyHistory: FieldValue.arrayRemove(entry), updatedAt: new Date() });
        return NextResponse.json({ error: `${name} was just given academic work. Ask the HOD to move it first.`, code: "OFFICE_ONLY_BLOCKED", blockers: late }, { status: 409 });
      }
    }

    const marked = body.action === "MARK";
    const message = marked
      ? `${name} is now Office-Only (${reason}). They are left out of timetables, adjustments, mentoring, invigilation and Mid papers; their leave goes to the Principal.`
      : `${name} is no longer Office-Only (${reason}). They can be given classes again.`;
    if (uid) await notify(db, session.collegeId, uid, "OFFICE_ONLY_CHANGED", marked ? "Marked Office-Only" : "Office-Only Removed", message, "/panel/profile").catch(() => undefined);
    for (const hod of await getDepartmentHeadUids(db, session.collegeId, f.department ?? "").catch(() => [] as string[])) {
      if (hod !== uid) await notify(db, session.collegeId, hod, "OFFICE_ONLY_CHANGED", marked ? "Faculty Marked Office-Only" : "Office-Only Removed", message, "/hod/faculty").catch(() => undefined);
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: marked ? "FACULTY_OFFICE_ONLY_MARKED" : "FACULTY_OFFICE_ONLY_UNMARKED",
      performedBy: session.uid, performedByName: actor, targetId: facultyId,
      details: { name, department: f.department ?? "", reason },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === "CHANGED") {
      return NextResponse.json({ error: "Someone changed this meanwhile. Reload and try again." }, { status: 409 });
    }
    return fail(err, "faculty/office-only POST");
  }
}
