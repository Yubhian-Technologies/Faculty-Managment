export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError, type RequestStatus } from "@/lib/approvals";
import { actingUser, authenticate, failure, pageOptions } from "@/lib/studentPermissions/http";
import { COLLEGE_VIEW_ROLES, FACULTY_RAISER_ROLES } from "@/lib/studentPermissions/roles";
import { REGISTER_SEATS, registerPage, registerSummary, searchStudents, studentCard, type RegisterSeat } from "@/lib/studentPermissions/register";

// The Permissions tab (read only): one page of requests for a seat (?as=OVERSIGHT|MENTOR|INCHARGE|FACULTY), with
// ?summary=1 totals, ?q= student search, ?studentId= one student's card and requests. Students never call this.

const STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "REVOKED"];

export async function GET(request: Request) {
  try {
    const session = await authenticate(...FACULTY_RAISER_ROLES, ...COLLEGE_VIEW_ROLES);
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const url = new URL(request.url);
    const seat = url.searchParams.get("as") as RegisterSeat | null;
    if (!seat || !REGISTER_SEATS.includes(seat)) throw new ApprovalError("INVALID", "Unknown view", 400);

    const q = url.searchParams.get("q");
    if (q !== null) return NextResponse.json({ students: await searchStudents(db, user, seat, q.slice(0, 60)) });

    const studentId = url.searchParams.get("studentId") ?? undefined;
    const status = url.searchParams.get("status") ?? undefined;
    if (status && !STATUSES.includes(status)) throw new ApprovalError("INVALID", "Unknown status", 400);
    const student = studentId ? await studentCard(db, user, seat, studentId) : undefined;
    if (url.searchParams.get("summary") === "1") {
      return NextResponse.json({ student, summary: await registerSummary(db, user, seat, { studentId }) });
    }
    const page = await registerPage(db, user, seat, { studentId, status: status as RequestStatus | undefined }, pageOptions(url));
    return NextResponse.json({ student, requests: page.items, nextBefore: page.nextBefore });
  } catch (err) {
    return failure(err, "college/student-permissions/register GET");
  }
}
