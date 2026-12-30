export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorName } from "@/lib/fees/http";
import { failure } from "@/lib/bugReports/http";
import { feedbackSchema, needsFeedback } from "@/lib/bugReports/rules";
import { FEEDBACK_RATING_LABELS, REPORTER_ROLES, type BugReport } from "@/lib/bugReports/types";

const COL = "bugReports";
const NOT_FOUND = { error: "Report not found. It may have been deleted." };

type Params = { params: Promise<{ id: string }> };

// The person who raised a report answers its resolution: fixed or not, a rating (1-5) and a comment. Once per
// resolution. "Not fixed" reopens the report (In Progress) so the Super Admin picks it up again.
export async function POST(request: Request, { params }: Params) {
  try {
    const session = await requireRole(...REPORTER_ROLES);
    const { id } = await params;
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid request body" }, { status: 400 }); }
    const parsed = feedbackSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the feedback." }, { status: 400 });
    const { fixed, rating, comment } = parsed.data;

    const db = getAdminDb();
    const name = (await actorName(db, session)) || session.email || session.uid;
    const ref = db.collection(COL).doc(id);
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { error: NOT_FOUND, code: 404 } as const;
      const current = { id: snap.id, ...snap.data() } as BugReport;
      if (current.reporterUid !== session.uid) return { error: NOT_FOUND, code: 404 } as const;
      if (!needsFeedback(current)) {
        return { error: { error: current.feedback ? "You have already given feedback on this resolution." : "Feedback can be given once the report is resolved." }, code: 409 } as const;
      }
      const now = new Date().toISOString();
      const summary = `${fixed ? "Fixed" : "Not fixed"} · ${rating}/5 (${FEEDBACK_RATING_LABELS[rating]})${comment ? ` · ${comment}` : ""}`;
      const next: BugReport = {
        ...current,
        feedback: { fixed, rating, ...(comment ? { comment } : {}), at: now },
        updatedAt: now,
        history: [
          ...current.history,
          { action: "FEEDBACK", at: now, byUid: session.uid, byName: name, remark: summary },
          ...(fixed ? [] : [{ action: "IN_PROGRESS" as const, at: now, byUid: session.uid, byName: name, remark: "Reopened: the problem is not fixed." }]),
        ],
        ...(fixed ? {} : { status: "IN_PROGRESS" as const }),
      };
      if (!fixed) delete next.resolvedAt;
      const { id: _drop, ...doc } = next;
      void _drop;
      tx.set(ref, doc);
      return { report: next } as const;
    });
    if ("error" in result) return NextResponse.json(result.error, { status: result.code });
    return NextResponse.json({ report: result.report });
  } catch (err) {
    return failure(err, "bug-reports/[id]/feedback POST");
  }
}
