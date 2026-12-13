export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { cachedValue } from "@/lib/firestore/sharedReads";
import { guardError } from "@/lib/midBank/server";
import { examOfPlan, loadPlan, MID_TIMETABLE_VIEWERS, visibleTimetables } from "@/lib/midTimetable/server";

// The published Mid timetables the caller may see (students: their own branch;
// faculty: the branches they teach; HOD: also their departments; Exam Cell,
// Principal, VP: every branch). Read-only.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...MID_TIMETABLE_VIEWERS);
    // Students, faculty and HODs open this from the menu / home on every page load and it changes only when the Exam Cell
    // publishes or moves an exam, so their answer is shared per person for 60 s; the roles that publish read fresh.
    const cacheMs = ["EXAM_CELL", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"].includes(session.role) ? 0 : 60_000;
    const db = getAdminDb();
    const { list, exams, orders } = await cachedValue(`mid-tt-published/${session.collegeId}/${session.uid}/${session.role}`, cacheMs, async () => {
      const list = await visibleTimetables(db, session);
      list.sort((a, b) => b.midNumber - a.midNumber || a.courseName.localeCompare(b.courseName) || a.year - b.year || a.branch.localeCompare(b.branch));
      // Per Mid: what its documents' exam line needs (course code, semester of the year).
      const exams = Object.fromEntries(await Promise.all([...new Map(list.map((t) => [t.planId, t])).values()]
        .map(async (t) => [t.planId, await examOfPlan(db, session.collegeId, t)] as const)));
      // Per Mid: the Exam Cell's branch order (the viewers list branches in it).
      const orders = Object.fromEntries(await Promise.all([...new Set(list.map((t) => t.planId))]
        .map(async (id) => [id, (await loadPlan(db, session.collegeId, id))?.branchOrder ?? []] as const)));
      return { list, exams, orders };
    });
    // ?exists=1: just whether there is one (the sidebar shows Mid Timetable only then).
    if (new URL(request.url).searchParams.get("exists") === "1") return NextResponse.json({ exists: list.length > 0 });
    return NextResponse.json({ timetables: list, exams, orders });
  } catch (err) {
    return guardError(err, "[college/mid-timetables/published GET]");
  }
}
