export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { StudentPostWrite } from "@/lib/records/postWrite";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { rollNumberUpperOf } from "@/lib/students/loginDefaults";
import { classifyHosteller, isUpdatable, storedHosteller, type HostellerOutcome, type HostellerRow } from "@/lib/students/hostellerSync";

const MAX_CHECK_ROWS = 2000;
const MAX_APPLY_ROWS = 100;
const RUN_ID = /^[A-Za-z0-9_-]{8,64}$/;

interface RowResult {
  rowNumber: number;
  roll: string;
  outcome: HostellerOutcome;
  answer: boolean | null; // what the file says
  db: boolean | null; //     what the record says
  studentId?: string;
  name?: string;
  classLabel?: string;
}

async function resolve(db: Firestore, collegeId: string, rows: HostellerRow[]): Promise<RowResult[]> {
  const students = db.collection("colleges").doc(collegeId).collection("students");
  const byRoll = new Map<string, { id: string; hosteller: unknown; name: string; classLabel: string }[]>();
  const rolls = Array.from(new Set(rows.map((r) => rollNumberUpperOf(r.roll)).filter(Boolean)));
  for (let i = 0; i < rolls.length; i += 30) {
    const snap = await students.where("rollNumberUpper", "in", rolls.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const x = d.data();
      const key = String(x.rollNumberUpper);
      const classLabel = [x.department, x.year ? `Year ${x.year}` : "", x.section].filter(Boolean).join(" · ");
      byRoll.set(key, [...(byRoll.get(key) ?? []), { id: d.id, hosteller: x.hosteller, name: String(x.name ?? ""), classLabel }]);
    }
  }
  const seen = new Set<string>();
  return rows.map((r) => {
    const matches = byRoll.get(rollNumberUpperOf(r.roll)) ?? [];
    const c = classifyHosteller(r, matches, seen);
    const m = c.studentId ? matches.find((x) => x.id === c.studentId) : undefined;
    return { rowNumber: r.rowNumber, roll: r.roll.trim(), ...c, name: m?.name, classLabel: m?.classLabel };
  });
}

function readRows(raw: unknown, max: number): HostellerRow[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return "The file has no rows";
  if (raw.length > max) return `That is ${raw.length} rows - at most ${max} can be sent at once`;
  return raw.map((r, i) => {
    const x = (r ?? {}) as { rowNumber?: unknown; roll?: unknown; answer?: unknown };
    return {
      rowNumber: typeof x.rowNumber === "number" && Number.isFinite(x.rowNumber) ? x.rowNumber : i + 2,
      roll: x.roll == null ? "" : String(x.roll).slice(0, 40),
      answer: x.answer == null ? "" : String(x.answer).slice(0, 40),
    };
  });
}

/** Hosteller decides who may hold a gate pass. */
async function afterHostellerWrite(db: FirebaseFirestore.Firestore, collegeId: string) {
  const effects = new StudentPostWrite();
  effects.gatePasses(collegeId, "all");
  await effects.run(db);
}

// College Office > Students > Import > Hosteller Check.
//   action "check": compares each row's Regd. No + Yes/No with the student record. Writes nothing.
//   action "apply": re-checks on fresh data and sets `hosteller` only where the record is empty or says the opposite.
// Each changed student is ONE transaction: re-read, re-judge, write the field + a backup row (old / new) together.
// Only `hosteller` is ever written.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE");

    let body: { action?: unknown; rows?: unknown; runId?: unknown; fileName?: unknown };
    try {
      body = (await readJsonBody(request)) as typeof body;
    } catch (err) {
      return badBodyResponse(err) ?? NextResponse.json({ error: "The request is not valid. Reload the page and try again." }, { status: 400 });
    }

    const db = getAdminDb();
    const isApply = body.action === "apply";
    const rows = readRows(body.rows, isApply ? MAX_APPLY_ROWS : MAX_CHECK_ROWS);
    if (typeof rows === "string") return NextResponse.json({ error: rows }, { status: 400 });

    const results = await resolve(db, session.collegeId, rows);
    if (!isApply) return NextResponse.json({ results, maxRows: MAX_CHECK_ROWS });

    if (typeof body.runId !== "string" || !RUN_ID.test(body.runId)) return NextResponse.json({ error: "Invalid run id" }, { status: 400 });
    const runId = body.runId;
    const fileName = typeof body.fileName === "string" ? body.fileName.slice(0, 200) : "";
    const actor = await actorOf(db, session.collegeId, session.uid, session.email);
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    let updated = 0;
    const failed: { rowNumber: number; roll: string; error: string }[] = [];
    for (const r of results.filter((x) => isUpdatable(x.outcome) && x.studentId && x.answer !== null)) {
      const studentRef = collegeRef.collection("students").doc(r.studentId!);
      const backupRef = collegeRef.collection("studentBulkUpdates").doc(runId).collection("rows").doc(r.studentId!);
      try {
        const changed = await db.runTransaction(async (tx) => {
          const snap = await tx.get(studentRef);
          if (!snap.exists) throw new Error("That student no longer exists");
          const before = storedHosteller(snap.get("hosteller"));
          if (before === r.answer) return false; // someone already set it
          tx.update(studentRef, { hosteller: r.answer, updatedAt: new Date() });
          tx.set(backupRef, {
            studentId: snap.id, fileRow: r.rowNumber, rollNumber: r.roll, studentName: r.name ?? "",
            before: { hosteller: before }, after: { hosteller: r.answer }, appliedAt: new Date(),
          });
          return true;
        });
        if (!changed) continue;
        updated++;
        await writeAuditLogSafe(db, session.collegeId, {
          action: "STUDENT_DETAILS_UPDATED",
          performedBy: session.uid,
          performedByName: actor.name,
          targetId: r.studentId!,
          details: { name: r.name, rollNumber: r.roll, via: "Hosteller Check", runId, fileRow: r.rowNumber, fields: ["hosteller"] },
        });
      } catch (err) {
        failed.push({ rowNumber: r.rowNumber, roll: r.roll, error: err instanceof Error ? err.message : "Unable to update this student" });
      }
    }

    try {
      await collegeRef.collection("studentBulkUpdates").doc(runId).set(
        { collegeId: session.collegeId, performedBy: session.uid, performedByName: actor.name, fileName, fields: ["hosteller"], via: "Hosteller Check", updatedAt: new Date() },
        { merge: true }
      );
    } catch (err) {
      console.error("[students/hosteller-sync] run record", err);
    }
    if (updated > 0) await afterHostellerWrite(db, session.collegeId); // Hosteller decides who may hold a gate pass
    return NextResponse.json({ updated, failed });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[students/hosteller-sync]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
