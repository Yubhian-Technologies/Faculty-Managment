export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireFeedbackStudent } from "@/lib/subjectFeedback/http";
import { studentForms, submitFeedback } from "@/lib/subjectFeedback/server";

// The student's own open feedback forms (GET) and one subject's answers (POST { formId, assignmentId, ratings,
// comment }). The student is always the session's own - never an id from the client.
export async function GET() {
  try {
    const { db, collegeId, uid } = await requireFeedbackStudent();
    return NextResponse.json({ forms: await studentForms(db, collegeId, uid) });
  } catch (err) {
    return failure(err, "college/subject-feedback/student GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, collegeId, uid } = await requireFeedbackStudent();
    return NextResponse.json(await submitFeedback(db, collegeId, uid, await readJson(request)));
  } catch (err) {
    return failure(err, "college/subject-feedback/student POST");
  }
}
