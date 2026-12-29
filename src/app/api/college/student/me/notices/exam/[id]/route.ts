export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { documentErrorResponse } from "@/lib/officialDocuments/http";
import { examCircularsFor } from "@/lib/studentNotices/server";

// One Exam Cell circular shared with the signed-in student. One that is not for them looks like one that does not exist.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("STUDENT", "CLASS_LEADER");
    const circular = (await examCircularsFor(getAdminDb(), session.collegeId, { uid: session.uid })).find((c) => c.id === id);
    if (!circular) return NextResponse.json({ error: "Circular not found. It may have been deleted." }, { status: 404 });
    return NextResponse.json({ circular });
  } catch (err) {
    return documentErrorResponse(err, "student exam circular GET");
  }
}
