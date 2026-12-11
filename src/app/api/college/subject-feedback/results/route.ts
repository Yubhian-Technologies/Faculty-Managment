export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireFeedbackStaff, viewOf } from "@/lib/subjectFeedback/http";
import { resultsFor } from "@/lib/subjectFeedback/server";

// GET ?view=mine|department|college[&formId=] - figures per form + subject + section the caller may see. Anonymous
// forms never carry names; they show figures only once enough students answered.
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireFeedbackStaff();
    const sp = new URL(request.url).searchParams;
    return NextResponse.json({ results: await resultsFor(db, actor, viewOf(sp.get("view")), sp.get("formId")) });
  } catch (err) {
    return failure(err, "college/subject-feedback/results GET");
  }
}
