export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, readJson, requireFeedbackStaff } from "@/lib/subjectFeedback/http";
import { changeForm } from "@/lib/subjectFeedback/server";

// PATCH { action: CLOSE | EXTEND, closesOn } - the person who opened the form, or the Principal / VP.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db, actor } = await requireFeedbackStaff();
    const { id } = await params;
    return NextResponse.json({ form: await changeForm(db, actor, id, await readJson(request)) });
  } catch (err) {
    return failure(err, "college/subject-feedback/forms/[id] PATCH");
  }
}
