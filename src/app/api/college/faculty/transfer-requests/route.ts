export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { isStuckTransfer } from "@/lib/transferClaim";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { canMarkStatus } from "@/lib/faculty/officeOnly";
import { transferBlockers } from "@/lib/faculty/transfer";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { colleagues, handoverItems, sourceDepartments, type HandoverChoices, type TransferRequest } from "@/lib/faculty/transferRequests";

// HOD transfer requests (lib/faculty/transferRequests.ts).
// GET             -> { faculty, departments, sent, received }
// GET ?facultyId= -> { assignments, counselees, colleagues }
// POST { facultyId, toDepartmentId, reason, handover } -> sends the request to the target department's HOD.

type Fac = { name?: string; legalName?: string; honorific?: string; department?: string; departmentId?: string; userUid?: string; status?: string };

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const { scope, names } = await sourceDepartments(db, session.collegeId, session.uid);
    const facultyId = new URL(request.url).searchParams.get("facultyId");
    if (facultyId) {
      const f = (await college.collection("facultyMembers").doc(facultyId).get()).data() as Fac | undefined;
      if (!f || !names.includes(f.department ?? "")) return NextResponse.json({ error: "Faculty member not found. They may not be in your department." }, { status: 404 });
      const [items, others] = await Promise.all([
        handoverItems(db, session.collegeId, session.uid, facultyId, f.userUid ?? null),
        colleagues(db, session.collegeId, names, facultyId),
      ]);
      return NextResponse.json({ ...items, colleagues: others });
    }

    const [facSnap, deptSnap, reqSnap] = await Promise.all([
      college.collection("facultyMembers").get(),
      college.collection("departments").get(),
      college.collection("facultyTransferRequests").get(),
    ]);
    const faculty = facSnap.docs
      .map((d) => ({ id: d.id, f: d.data() as Fac }))
      .filter(({ f }) => names.includes(f.department ?? "") && canMarkStatus(f.status) && f.userUid !== session.uid)
      .map(({ id, f }) => ({ id, name: facultyDisplayName(f) || f.name || "", department: f.department ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const departments = deptSnap.docs.map((d) => ({ id: d.id, name: String(d.get("name") ?? "") })).filter((d) => d.name).sort((a, b) => a.name.localeCompare(b.name));
    const all = reqSnap.docs
      .map((d) => {
        const r = d.data() as Omit<TransferRequest, "requestedAt"> & { requestedAt?: { toMillis?: () => number } };
        return { ...r, id: d.id, requestedAt: r.requestedAt?.toMillis?.() ?? 0, stuck: isStuckTransfer(d.data()) };
      })
      .sort((a, b) => b.requestedAt - a.requestedAt);
    return NextResponse.json({
      faculty, departments,
      sent: all.filter((r) => names.includes(r.fromDepartment)).slice(0, 50),
      received: all.filter((r) => scope.ownDepartmentNames.includes(r.toDepartment) && r.status !== "CANCELLED").slice(0, 50),
    });
  } catch (err) {
    return fail(err, "faculty/transfer-requests GET");
  }
}

const picks = (v: unknown): Record<string, string> =>
  Object.fromEntries(Object.entries(v && typeof v === "object" ? (v as Record<string, unknown>) : {}).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const body = (await readJsonBody(request)) as { facultyId?: unknown; toDepartmentId?: unknown; reason?: unknown; handover?: Partial<HandoverChoices> };
    const facultyId = typeof body.facultyId === "string" ? body.facultyId.trim() : "";
    const toId = typeof body.toDepartmentId === "string" ? body.toDepartmentId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    if (!facultyId) return NextResponse.json({ error: "Select a faculty member." }, { status: 400 });
    if (!toId) return NextResponse.json({ error: "Select the department to move them to." }, { status: 400 });
    if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const { names } = await sourceDepartments(db, session.collegeId, session.uid);
    const [snap, toSnap] = await Promise.all([college.collection("facultyMembers").doc(facultyId).get(), college.collection("departments").doc(toId).get()]);
    const f = snap.data() as Fac | undefined;
    if (!f || !names.includes(f.department ?? "")) return NextResponse.json({ error: "Faculty member not found. They may not be in your department." }, { status: 404 });
    if (!toSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
    const name = facultyDisplayName(f) || f.name || "";
    const fromDepartment = f.department ?? "";
    const toDepartment = String(toSnap.get("name") ?? "").trim();
    if (!canMarkStatus(f.status)) return NextResponse.json({ error: `${name} is resigned, retired or inactive.` }, { status: 409 });
    if (!toDepartment || toDepartment.toLowerCase() === fromDepartment.toLowerCase()) return NextResponse.json({ error: `${name} is already in ${toDepartment || "that department"}.` }, { status: 409 });

    const blockers = await transferBlockers(db, session.collegeId, f.userUid ?? null, fromDepartment, f.departmentId);
    if (blockers.length) {
      return NextResponse.json({ error: `${name} holds a post in ${fromDepartment} (${blockers.map((b) => b.detail).filter(Boolean).join(", ")}). Change the post in Role Assignments first, then transfer.` }, { status: 409 });
    }
    const heads = await getDepartmentHeadUids(db, session.collegeId, toDepartment);
    if (heads.length === 0) return NextResponse.json({ error: `${toDepartment} has no HOD to accept the transfer. Assign one in Role Assignments first.` }, { status: 409 });
    const open = await college.collection("facultyTransferRequests").where("facultyId", "==", facultyId).get();
    if (open.docs.some((d) => d.get("status") === "PENDING" || d.get("status") === "PROCESSING")) {
      return NextResponse.json({ error: `A transfer request for ${name} is already waiting.` }, { status: 409 });
    }

    // Only work the person really holds, given only to colleagues who can take it.
    const [items, others] = await Promise.all([
      handoverItems(db, session.collegeId, session.uid, facultyId, f.userUid ?? null),
      colleagues(db, session.collegeId, names, facultyId),
    ]);
    const byId = new Map(others.map((c) => [c.id, c]));
    const handover: HandoverChoices = { assignments: {}, counselees: {} };
    const summary: string[] = [];
    for (const kind of ["assignments", "counselees"] as const) {
      const chosen = picks(body.handover?.[kind]);
      for (const item of items[kind]) {
        const to = byId.get(chosen[item.id] ?? "");
        if (chosen[item.id] && (!to || (kind === "counselees" && !to.hasLogin))) {
          return NextResponse.json({ error: `Select an available faculty member of your department for ${item.label}.` }, { status: 400 });
        }
        if (to) handover[kind][item.id] = to.id;
        summary.push(`${kind === "counselees" ? "Counselees" : "Teaching"}: ${item.label} - ${to ? `to ${to.name}` : `stays with ${name}`}`);
      }
    }

    const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const doc: TransferRequest = {
      facultyId, facultyName: name, fromDepartment, toDepartment, toDepartmentId: toId, reason, handover, summary,
      status: "PENDING", requestedBy: session.uid, requestedByName: actor, requestedAt: new Date(),
    };
    const ref = await college.collection("facultyTransferRequests").add(doc);
    for (const uid of heads) {
      await notify(db, session.collegeId, uid, "FACULTY_TRANSFERRED", "Transfer Request", `${actor || "The HOD"} asks to move ${name} from ${fromDepartment} to ${toDepartment}. Accept or reject it.`, "/hod/faculty/transfer").catch(() => undefined);
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: "FACULTY_TRANSFER_REQUESTED", performedBy: session.uid, performedByName: actor, targetId: facultyId,
      details: { name, from: fromDepartment, to: toDepartment, reason, summary },
    });
    return NextResponse.json({ ok: true, id: ref.id });
  } catch (err) {
    return fail(err, "faculty/transfer-requests POST");
  }
}
