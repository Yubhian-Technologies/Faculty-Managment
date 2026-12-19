export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { examFeeCell } from "@/lib/examFees/http";
import { batchesCol } from "@/lib/examResults/store";
import type { ExamResultBatch, Section } from "@/types";

// What the notification form offers: ?courseIds=a,b&year= -> the branches with sections of that year;
// ?courseKey=&semester= -> the published exams that can be revalued.
export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const { collegeId } = await examFeeCell(db, await requireCollegeMember("EXAM_CELL"));
    const q = new URL(request.url).searchParams;
    const courseIds = new Set((q.get("courseIds") ?? "").split(",").filter(Boolean));
    const year = Number(q.get("year"));
    const courseKey = q.get("courseKey") ?? "";
    const semester = Number(q.get("semester"));

    const branches = new Set<string>();
    if (courseIds.size && year) {
      const snap = await db.collection("colleges").doc(collegeId).collection("sections").where("year", "==", year).get();
      for (const d of snap.docs) {
        const s = d.data() as Section;
        if (!courseIds.has(s.courseId)) continue;
        // A shared first year files its sections under one department and names the core branches.
        for (const b of s.secondaryDepartments?.length ? s.secondaryDepartments : [s.department]) if (b) branches.add(b);
      }
    }
    const exams = new Map<string, { examType: string; examHeld: string }>();
    if (courseKey && semester) {
      const snap = await batchesCol(db, collegeId).where("courseKey", "==", courseKey).where("semester", "==", semester).get();
      for (const d of snap.docs) {
        const b = d.data() as ExamResultBatch;
        if (b.status === "PUBLISHED" && b.examType !== "REVALUATION") exams.set(`${b.examType}|${b.examHeld}`, { examType: b.examType, examHeld: b.examHeld });
      }
    }
    return NextResponse.json({ branches: [...branches].sort(), exams: [...exams.values()].sort((a, b) => b.examHeld.localeCompare(a.examHeld)) });
  } catch (err) {
    return paymentErrorResponse(err, "[college/exam-fees/options GET]");
  }
}
