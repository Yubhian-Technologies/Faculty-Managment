export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";
import { verifyPassword } from "@/lib/firebase/authRest";
import { checkRateLimit, clientIp } from "@/lib/security/rateLimit";
import { MAX_EMPLOYEE_ID_LENGTH, findFacultyLoginUid } from "@/lib/faculty/loginLookup";
import { findStaffLoginByEmployeeId, findStaffLoginByMobile } from "@/lib/supportingStaff/staffMobile";
import { mobileFromIdentifier } from "@/lib/supportingStaff/staffLoginIdentity";

// Faculty sign in with Employee ID + the same password as their email login. Supporting Staff sign in the same way
// with their MOBILE NO (unique across all staff - staffMobile.ts) or their Employee ID; a staff login may have no
// real email at all (staffLoginIdentity.ts).
// The password is checked HERE and a custom token is returned, so the faculty's
// email is never sent to the (unauthenticated) caller. Every failure that could
// reveal whether an ID exists (unknown ID, no login, wrong password) is the same
// generic 401. Public endpoint: rate limited per address and per ID, like
// resolve-student-login.
const IP_LIMIT = 30;
const KEY_LIMIT = 10;
const WINDOW_MS = 60_000;

const INVALID = () =>
  NextResponse.json({ error: "Invalid username or password. Try again." }, { status: 401 });

function tooMany(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: "Too many attempts - wait a minute and try again" },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}

export async function POST(request: Request) {
  try {
    const ip = checkRateLimit(`employee-login:ip:${clientIp(request)}`, IP_LIMIT, WINDOW_MS);
    if (!ip.allowed) return tooMany(ip.retryAfterSeconds);

    let body: { employeeId?: unknown; password?: unknown };
    try {
      body = (await readJsonBody(request)) as { employeeId?: unknown; password?: unknown };
    } catch {
      return NextResponse.json({ error: "The request is not valid. Reload the page and try again." }, { status: 400 });
    }
    const employeeId = typeof body?.employeeId === "string" ? body.employeeId.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!employeeId || !password) {
      return NextResponse.json({ error: "Username and password are required" }, { status: 400 });
    }
    if (employeeId.length > MAX_EMPLOYEE_ID_LENGTH || password.length > 256) {
      return NextResponse.json({ error: "The request is not valid. Reload the page and try again." }, { status: 400 });
    }

    // A number typed two ways ("+91 98765 43210", "9876543210") is one key.
    const perKey = checkRateLimit(`employee-login:key:${mobileFromIdentifier(employeeId) || employeeId.toLowerCase()}`, KEY_LIMIT, WINDOW_MS);
    if (!perKey.allowed) return tooMany(perKey.retryAfterSeconds);

    // A mobile-shaped identifier is a staff Mobile No first; anything else (or no staff with that number) an Employee
    // ID - faculty first (unique everywhere), then supporting staff.
    const db = getAdminDb();
    const mobile = mobileFromIdentifier(employeeId);
    const uid =
      (mobile ? (await findStaffLoginByMobile(db, mobile))?.uid : null) ??
      (await findFacultyLoginUid(db, employeeId)) ??
      (await findStaffLoginByEmployeeId(db, employeeId))?.uid ??
      null;
    if (!uid) return INVALID();

    const adminAuth = await getAdminAuth();
    const email = (await adminAuth.getUser(uid).catch(() => null))?.email;
    if (!email) return INVALID();

    const result = await verifyPassword(email, password);
    if (result === "USER_DISABLED") {
      return NextResponse.json(
        { error: "This account has been disabled. Contact your administrator." },
        { status: 403 }
      );
    }
    if (result !== "ok") return INVALID();

    return NextResponse.json({ customToken: await adminAuth.createCustomToken(uid) });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    console.error("[auth/employee-login POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
