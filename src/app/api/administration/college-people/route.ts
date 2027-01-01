export const dynamic = "force-dynamic";

import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { leadershipPostTitle } from "@/lib/roles/seatRoles";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireLocationMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { createFirebaseUser } from "@/lib/firebase/authRest";
import { assignSeat, createSeat, listSeats, SeatError } from "@/lib/roles/seats";
import { istDateKey } from "@/lib/attendance/istTime";

// The first person in a brand-new college. A college starts empty, and every
// role that runs it (College Admin, Principal, Vice Principal, HODs) is a SEAT
// a person holds (see types/roleSeats.ts) - so before any seat can be filled
// there has to be a person. The location's Administration creates them here
// as College Office staff (their primary role - the seat comes on top) and, in
// the same step, appoints them College Admin - that's the only seat head
// office ever hands out directly. The College Admin takes it from there:
// appointing the Principal, adding departments, faculty and office staff. A
// teaching person has no department yet: the College Admin files them under
// one (and completes their faculty profile) from the Faculty page.
//
// Just a login, nothing more: name/phone/dateOfJoining are optional and
// default below rather than being collected up front - whoever actually
// holds this login can change over time (handed over by sharing the
// credentials, not by a formal seat reassignment), so there's no one fixed
// person's details to ask for at creation time.
export async function POST(request: Request) {
  try {
    const session = await requireLocationMember("ADMINISTRATION");
    const body = (await readJsonBody(request)) as {
      collegeId?: string;
      name?: string;
      collegeEmail?: string;
      password?: string;
      phone?: string;
      dateOfJoining?: string;
      // Seat to put them in straight away. Head office only ever appoints the
      // College Admin directly - everyone else is appointed by the College
      // Admin from Role Assignments. Omit to just create the person.
      seatRole?: "COLLEGE_ADMIN";
    };
    const { collegeId, collegeEmail, password, phone } = body;
    const name = body.name?.trim() || "College Admin";
    const dateOfJoining = body.dateOfJoining?.trim() || istDateKey();
    const primaryRole = "COLLEGE_OFFICE";
    if (body.seatRole && body.seatRole !== "COLLEGE_ADMIN") {
      return NextResponse.json({ error: "Location Administration can only appoint the College Admin - other seats are appointed from within the college" }, { status: 400 });
    }

    if (!collegeId || !collegeEmail?.trim() || !password) {
      return NextResponse.json({ error: "College email and password are required" }, { status: 400 });
    }
    if (Number.isNaN(new Date(dateOfJoining).getTime())) {
      return NextResponse.json({ error: "Invalid dateOfJoining" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeSnap = await db.collection("colleges").doc(collegeId).get();
    if (!collegeSnap.exists) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    if ((collegeSnap.data() as { locationId?: string }).locationId !== session.locationId) {
      return NextResponse.json({ error: "College does not belong to your location" }, { status: 403 });
    }

    // College Admin is a singleton seat (see isSingletonSeatRole) - a college
    // only ever has one. Checked before creating anything, so a college that
    // already has an active College Admin doesn't end up with an orphaned
    // login nobody can appoint (createSeat would refuse the seat anyway, but
    // only after the Firebase Auth account already exists).
    if (body.seatRole === "COLLEGE_ADMIN") {
      const seats = await listSeats(db, collegeId);
      const existing = seats.find((s) => s.isActive !== false && s.role === "COLLEGE_ADMIN" && s.holderUid);
      if (existing) {
        return NextResponse.json(
          { error: `This college already has a College Admin (${existing.holderName}). Hand the seat to someone else from Role Assignments instead.` },
          { status: 409 }
        );
      }
    }

    const email = collegeEmail.trim().toLowerCase();
    const uid = await createFirebaseUser(email, password, name);
    const now = new Date();

    await db.collection("colleges").doc(collegeId).collection("users").doc(uid).set({
      uid, collegeId, name, email, collegeEmail: email,
      ...(phone?.trim() ? { phone: phone.trim() } : {}),
      role: primaryRole, department: "",
      dateOfJoining: new Date(dateOfJoining),
      isActive: true, createdAt: now, updatedAt: now,
    });
    await db.collection("systemUsers").doc(uid).set({ uid, role: primaryRole, collegeId, email, name });

    await writeAuditLogSafe(db, collegeId, { action: "USER_CREATED", performedBy: session.uid, performedByName: "Administration", targetId: uid, details: { email, role: primaryRole, name } });

    // Appoint them: reuse the college's open seat of that kind if there is one
    // (the Principal seat, or a College Admin seat nobody holds), else make it.
    let seatError: string | undefined;
    if (body.seatRole) {
      try {
        const actor = { uid: session.uid, name: "Administration" };
        const seats = await listSeats(db, collegeId);
        // A vacant Registrar / Vice Chancellor post also has role PRINCIPAL; it is not the Principal's seat.
        const open = seats.find((s) => s.isActive !== false && s.role === body.seatRole && !s.holderUid && !leadershipPostTitle(s.label));
        const seatId = open?.id ?? await createSeat(db, collegeId, { role: body.seatRole }, actor);
        await assignSeat(db, collegeId, seatId, { uid }, actor);
      } catch (e) {
        // The login exists either way; they can be appointed from Role Assignments.
        seatError = e instanceof SeatError ? e.message : "Unable to appoint them to the seat";
      }
    }

    return NextResponse.json({ uid, ...(seatError ? { seatError } : {}) }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_LOCATION_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err && typeof err === "object" && "code" in err && (err as { code: string }).code === "auth/email-already-exists") {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    const msg = err instanceof Error ? err.message : String(err);
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    console.error("[administration/college-people POST]", msg);
    return NextResponse.json({ error: msg || "Internal error" }, { status: 500 });
  }
}
