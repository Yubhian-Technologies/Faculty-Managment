export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireFeedbackStaff, viewOf } from "@/lib/subjectFeedback/http";
import { formsFor, openForm } from "@/lib/subjectFeedback/server";

// GET ?view=mine|department|college - the forms the caller may see. POST - open a form (HOD / FACULTY / COLLEGE).
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireFeedbackStaff();
    return NextResponse.json({ forms: await formsFor(db, actor, viewOf(new URL(request.url).searchParams.get("view"))) });
  } catch (err) {
    return failure(err, "college/subject-feedback/forms GET");
  }
}

export async function POST(request: Request) {
  try {
    const { db, actor } = await requireFeedbackStaff();
    return NextResponse.json({ form: await openForm(db, actor, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/subject-feedback/forms POST");
  }
}
