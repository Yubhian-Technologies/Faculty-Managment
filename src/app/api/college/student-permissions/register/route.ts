export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApprovalError, type RequestStatus } from "@/lib/approvals";
import { actingUser, authenticate, failure, pageOptions } from "@/lib/http/collegeRoute";
import { COLLEGE_VIEW_ROLES, FACULTY_RAISER_ROLES, hodOnlyRoles } from "@/lib/studentPermissions/roles";
import { REGISTER_SEATS, registerPage, registerSummary, searchStudents, studentCard, type FoundStudent, type RegisterSeat } from "@/lib/studentPermissions/register";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";

// The Permissions tab (read only): one page of requests for a seat (?as=OVERSIGHT|MENTOR|INCHARGE|FACULTY), with
// ?summary=1 totals, ?q= student search, ?studentId= one student's card and requests. Students never call this.

const STATUSES = ["PENDING", "APPROVED", "REJECTED", "CANCELLED", "REVOKED"];

export async function GET(request: Request) {
  try {
    const session = await authenticate(...FACULTY_RAISER_ROLES, ...COLLEGE_VIEW_ROLES);
    const db = getAdminDb();
    const url = new URL(request.url);
    // The HOD pages ask `workAs=HOD`: a login that is also Vice Principal / Principal sees only its departments there.
    const acting = await actingUser(db, session);
    const user = url.searchParams.get("workAs") === "HOD" ? { ...acting, roles: hodOnlyRoles(acting.roles), hodActiveOnly: true } : acting;
    const seat = url.searchParams.get("as") as RegisterSeat | null;
    if (!seat || !REGISTER_SEATS.includes(seat)) throw new ApprovalError("INVALID", "Unknown view", 400);

    const q = url.searchParams.get("q");
    // Student Data Visibility: a hidden contact detail is left off the found student / profile card.
    const hidden = await hiddenKeysFor(db, user.collegeId, session.role);
    const shown = (s: FoundStudent): FoundStudent => ({ ...s, ...(hidden?.has("mobileNo") ? { mobile: undefined } : {}), ...(hidden?.has("email") ? { email: undefined } : {}) });
    if (q !== null) return NextResponse.json({ students: (await searchStudents(db, user, seat, q.slice(0, 60))).map(shown) });

    const studentId = url.searchParams.get("studentId") ?? undefined;
    const status = url.searchParams.get("status") ?? undefined;
    if (status && !STATUSES.includes(status)) throw new ApprovalError("INVALID", "Unknown status", 400);
    const student = studentId ? shown(await studentCard(db, user, seat, studentId)) : undefined;
    if (url.searchParams.get("summary") === "1") {
      return NextResponse.json({ student, summary: await registerSummary(db, user, seat, { studentId }) });
    }
    const page = await registerPage(db, user, seat, { studentId, status: status as RequestStatus | undefined }, pageOptions(url));
    return NextResponse.json({ student, requests: page.items, nextBefore: page.nextBefore });
  } catch (err) {
    return failure(err, "college/student-permissions/register GET");
  }
}
