export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { failure, requireFeedbackStaff } from "@/lib/subjectFeedback/http";
import { openOptions } from "@/lib/subjectFeedback/server";
import type { FeedbackFormKind } from "@/types/subjectFeedback";

// What the caller may open a form for: ?kind=FACULTY (own subjects) | HOD (department) | COLLEGE (Principal / VP).
export async function GET(request: Request) {
  try {
    const { db, actor } = await requireFeedbackStaff();
    const k = new URL(request.url).searchParams.get("kind");
    const kind: FeedbackFormKind = k === "HOD" || k === "COLLEGE" ? k : "FACULTY";
    return NextResponse.json({ rows: await openOptions(db, actor, kind) });
  } catch (err) {
    return failure(err, "college/subject-feedback/options GET");
  }
}
