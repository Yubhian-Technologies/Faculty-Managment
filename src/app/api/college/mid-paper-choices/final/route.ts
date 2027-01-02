export const dynamic = "force-dynamic";

import { hodSeesYear } from "@/lib/departments/hodYear";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { istDateKey } from "@/lib/attendance/istTime";
import { guardError, loadSubject, midBankRefs } from "@/lib/midBank/server";
import { loadPlan } from "@/lib/midTimetable/server";
import { openCol, openDocId } from "@/lib/exams/midMarksEntryServer";
import { midPaperBranch, partOfBranch } from "@/lib/subjects/parts";
import type { MidPaperFinal } from "@/types";

// The finalized (printed) question paper of one exam (?choiceId), for entering marks against it:
//  - faculty with a marks batch of that subject in that branch, and the branch's HOD - once the Exam Cell has opened
//    that subject's marks entry for this Mid (midMarksOpen/{planId}__{subjectId}; it opens only after the exam);
//  - Principal / VP / Exam Cell any time.
// Never with the answer key (MCQ / fill-in answers are left out) except for the Exam Cell.

const PAPER_NOT_OPEN = "Unable to show the question paper. It opens when the Exam Cell opens marks entry for this subject.";

const OVERSEERS = ["EXAM_CELL", "SUPER_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL"];

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", ...OVERSEERS);
    const choiceId = new URL(request.url).searchParams.get("choiceId") ?? "";
    if (!choiceId) return NextResponse.json({ error: "choiceId is required" }, { status: 400 });
    const db = getAdminDb();
    const college = midBankRefs(db, session.collegeId).college;
    const snap = await college.collection("midPaperChoices").doc(choiceId).get();
    const c = snap.data() as { subjectId: string; branch: string; date: string; final?: MidPaperFinal } | undefined;
    if (!c?.final) return NextResponse.json({ error: "This question paper isn't finalized yet" }, { status: 404 });

    if (!OVERSEERS.includes(session.role)) {
      if (c.date > istDateKey()) return NextResponse.json({ error: PAPER_NOT_OPEN, code: "PAPER_NOT_OPEN" }, { status: 403 });
      const planId = (c as { planId?: string }).planId ?? "";
      const entry = planId ? (await openCol(db, session.collegeId).doc(openDocId(planId, c.subjectId)).get()).data() as { open?: boolean } | undefined : undefined;
      if (entry?.open !== true) return NextResponse.json({ error: PAPER_NOT_OPEN, code: "PAPER_NOT_OPEN" }, { status: 403 });
      let allowed = false;
      // A part's paper (subject taught in parts) is written by sections of several branches: its department's HOD, and
      // faculty with a marks batch of a section that wrote that part in this Mid.
      const subject = await loadSubject(db, session.collegeId, c.subjectId);
      const part = partOfBranch(subject, c.branch);
      const plan = part ? await loadPlan(db, session.collegeId, (c as { planId?: string }).planId ?? "") : null;
      if (session.role === "HOD") {
        const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
        const planId = (c as { planId?: string }).planId;
        const exam = plan ?? (planId ? await loadPlan(db, session.collegeId, planId) : null);
        allowed = await hodSeesYear(db, session.collegeId, scope, { department: part ? part.departmentName : c.branch, year: exam?.year, courseId: exam?.courseIds?.[0] });
      }
      if (!allowed) {
        const facultyId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
        const mine = await college.collection("internalExamMarks").where("subjectId", "==", c.subjectId).where("facultyId", "==", facultyId).get();
        allowed = mine.docs.some((d) => (part && plan
          ? midPaperBranch(subject, String(d.get("sectionId") ?? ""), String(d.get("department") ?? ""), plan.midNumber) === c.branch
          : d.get("department") === c.branch));
      }
      if (!allowed) return NextResponse.json({ error: "Only faculty entering marks for this subject in this branch can view it" }, { status: 403 });
    }
    const withKey = session.role === "EXAM_CELL" || session.role === "SUPER_ADMIN";
    const final: MidPaperFinal = withKey ? c.final : {
      ...c.final,
      questions: c.final.questions.map((q) => { const { answer: _a, ...rest } = q; void _a; return rest; }),
    };
    return NextResponse.json({ final });
  } catch (err) {
    return guardError(err, "[college/mid-paper-choices/final GET]");
  }
}
