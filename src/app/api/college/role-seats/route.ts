export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import { convertLegacyAccounts, createSeat, listRetiredSeats, listSeats, SeatError } from "@/lib/roles/seats";
import { assertCanAssign, requireSeatManager, RND_HEAD_SEAT_ROLE } from "@/lib/roles/seatContext";
import { orderRanksByUid } from "@/lib/faculty/facultyOrder";
import { SEAT_ROLES, normalizeStoredRole } from "@/lib/roles/seatRoles";
import { isNonStaffRole } from "@/lib/roles/removedRoles";

// Role seats for the college - see types/roleSeats.ts. GET returns the seats
// plus the people who can be put in one; POST creates an (empty) seat.
export async function GET(request: Request) {
  try {
    const ctx = await requireSeatManager(request);
    const db = getAdminDb();

    // Existing role logins (HOD, Principal, VP, ...) become seats the first
    // time anyone opens this page - nobody has to click anything. Idempotent,
    // and marked on the college so it only runs once; anything created later
    // is converted by the account-creation hooks.
    const collegeRef = db.collection("colleges").doc(ctx.collegeId);
    const collegeSnap = await collegeRef.get();
    if (!(collegeSnap.data() as { seatsConvertedAt?: unknown } | undefined)?.seatsConvertedAt) {
      await convertLegacyAccounts(db, ctx.collegeId, ctx.actor);
      await collegeRef.set({ seatsConvertedAt: new Date() }, { merge: true });
    }

    const [seats, retiredSeats, usersSnap, deptsSnap] = await Promise.all([
      listSeats(db, ctx.collegeId),
      listRetiredSeats(db, ctx.collegeId),
      db.collection("colleges").doc(ctx.collegeId).collection("users").get(),
      db.collection("colleges").doc(ctx.collegeId).collection("departments").get(),
    ]);

    // Anyone who isn't a student can hold a seat - always by their own personal
    // login, so this is a list of people, not of role accounts.
    const people = usersSnap.docs
      .map((d) => {
        const u = d.data() as { name?: string; email?: string; collegeEmail?: string; role?: string; department?: string; isActive?: boolean };
        return {
          uid: d.id, name: u.name ?? "Unknown", email: u.collegeEmail || u.email || "",
          role: normalizeStoredRole(u.role ?? ""), storedRole: u.role ?? "", department: u.department ?? "", isActive: u.isActive,
        };
      })
      .filter((p) => p.isActive !== false && !isNonStaffRole(p.role))
      .map((p) => ({ uid: p.uid, name: p.name, email: p.email, role: p.role, storedRole: p.storedRole, department: p.department }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // parentDepartmentId travels with the name so the assign dialog can offer a
    // department's sub-departments alongside it - a seat scoped to a parent
    // (e.g. R&D Coordinator - Artificial Intelligence) may be filled from the
    // parent or from any of its children.
    const departments = deptsSnap.docs
      .map((d) => {
        const data = d.data() as { name?: string; parentDepartmentId?: string };
        return { id: d.id, name: data.name ?? "", parentDepartmentId: data.parentDepartmentId };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    // Additive, read-only-access colleges only: lets the Assign picker leave out RESIGNED/RETIRED people
    // (the server refuses them anyway - see lib/roles/seatEligibility.ts). The list itself is unchanged, so
    // an exited current holder can still be found when their seat is vacated.
    const exited = await unavailableFacultyUidsOrNone(db, ctx.collegeId);
    const flagged = exited.size > 0 ? people.map((p) => (exited.has(p.uid) ? { ...p, facultyExited: true } : p)) : people;
    // Additive: where a department's faculty were arranged (Arrange Order on Staff Profiles), each person's position in it, so the
    // Assign dialog can list a department's people in that order. Nothing is reordered here.
    const ranks = await orderRanksByUid(db, ctx.collegeId, flagged);
    const ranked = ranks.size > 0 ? flagged.map((p) => (ranks.has(p.uid) ? { ...p, orderRank: ranks.get(p.uid) } : p)) : flagged;

    // The R&D head sees only the R&D Coordinator seats - the rest of Role Assignments is not theirs.
    const only = <T extends { role: string }>(list: T[]) => (ctx.rndOnly ? list.filter((s) => s.role === RND_HEAD_SEAT_ROLE) : list);
    return NextResponse.json({ seats: only(seats), retiredSeats: only(retiredSeats), people: ranked, departments });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    return handle(err, "GET");
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireSeatManager(request);
    const body = (await readJsonBody(request)) as { role?: string; departmentId?: string; label?: string; roleEmail?: string };
    if (body.role === "ACCOUNTS") {
      return NextResponse.json({ error: "ACCOUNTS seat creation is disabled" }, { status: 400 });
    }
    if (!body.role || !(SEAT_ROLES as string[]).includes(body.role)) {
      return NextResponse.json({ error: "Pick a valid role for the seat" }, { status: 400 });
    }
    assertCanAssign(ctx, body.role);
    const id = await createSeat(getAdminDb(), ctx.collegeId, { ...body, role: body.role }, ctx.actor);
    return NextResponse.json({ id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    return handle(err, "POST");
  }
}

function handle(err: unknown, method: string) {
  if (err instanceof SeatError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[college/role-seats ${method}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
