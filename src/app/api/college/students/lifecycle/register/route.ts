export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { lifecycleCache } from "@/lib/students/lifecycleServer";
import { registerRow, sortRegister, type RegisterRow } from "@/lib/students/lifecycleRegister";

// The Detained & Discontinued register: every student who is detained (to be placed), repeating after a detention,
// discontinued or reinstated - for the HOD (their own departments, the same rule as the lifecycle actions), the
// College Office and the Principal / VP (whole college). Discontinued rows carry the fee balance still owed.

export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const db = getAdminDb();
    const students = db.collection("colleges").doc(session.collegeId).collection("students");
    const epoch = new Date(0);
    const [byStatus, placed, reinstated] = await Promise.all([
      students.where("status", "in", ["DETAINED", "DISCONTINUED"]).get(),
      students.where("detainedPlacedAt", ">", epoch).get(),
      students.where("reinstatedAt", ">", epoch).get(),
    ]);
    const cache = await lifecycleCache(db, { collegeId: session.collegeId, uid: session.uid, role: session.role, name: "" });
    const seen = new Set<string>();
    const rows: RegisterRow[] = [];
    for (const d of [...byStatus.docs, ...placed.docs, ...reinstated.docs]) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const row = registerRow({ id: d.id, ...d.data() });
      if (!row) continue;
      if (cache.hodCheck && !cache.hodCheck(row.department, row.year)) continue;
      rows.push(row);
    }

    // Fees still owed by discontinued students (every academic year's account).
    const discontinued = rows.filter((r) => r.tab === "DISCONTINUED");
    const owed = new Map<string, number>();
    const fees = db.collection("colleges").doc(session.collegeId).collection("studentFees");
    for (let i = 0; i < discontinued.length; i += 30) {
      const snap = await fees.where("studentId", "in", discontinued.slice(i, i + 30).map((r) => r.id)).get();
      for (const f of snap.docs) {
        const { studentId, balance } = f.data() as { studentId: string; balance?: number };
        if (typeof balance === "number" && balance > 0) owed.set(studentId, (owed.get(studentId) ?? 0) + balance);
      }
    }
    for (const r of discontinued) r.feeBalance = owed.get(r.id) ?? 0;

    return NextResponse.json({
      rows: sortRegister(rows),
      canReinstate: ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"].includes(session.role),
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/lifecycle/register GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
