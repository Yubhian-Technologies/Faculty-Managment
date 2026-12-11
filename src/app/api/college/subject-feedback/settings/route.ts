export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireFeedbackStaff } from "@/lib/subjectFeedback/http";
import { loadQuestionSet, saveQuestionSet } from "@/lib/subjectFeedback/server";

// The college's feedback questions: GET (any staff who open forms), PUT (Principal / VP / Academics).
export async function GET() {
  try {
    const { db, actor } = await requireFeedbackStaff();
    return NextResponse.json({ settings: await loadQuestionSet(db, actor.collegeId), canEdit: actor.isLeader || actor.roles.includes("ACADEMICS") });
  } catch (err) {
    return failure(err, "college/subject-feedback/settings GET");
  }
}

export async function PUT(request: Request) {
  try {
    const { db, actor } = await requireFeedbackStaff();
    return NextResponse.json({ settings: await saveQuestionSet(db, actor, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/subject-feedback/settings PUT");
  }
}
