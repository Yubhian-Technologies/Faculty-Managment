import type { Firestore } from "firebase-admin/firestore";
import type { SessionPayload } from "@/lib/auth/verifySession";
import { actorName } from "@/lib/fees/http";
import { PaymentError, paymentErrorResponse } from "@/lib/payments/server";
import { actingUser as collegeActingUser, failure as baseFailure } from "@/lib/studentPermissions/http";
import type { ActingUser } from "./types";

// Shared plumbing for the event request routes: the same authenticate -> parse -> one service call -> respond helpers
// the permission routes use, plus Accounts. Accounts is a location login, so it names the college with ?collegeId=
// (checked against its location by requirePaymentsManager); every other role works in its own college.
export { pageOptions, readJson } from "@/lib/studentPermissions/http";

/** The acting login with its CURRENT roles. An Accounts login has no college user record, so its name comes from its location profile. */
export async function actingUser(db: Firestore, session: SessionPayload & { collegeId: string }): Promise<ActingUser> {
  if (session.role === "ACCOUNTS" || session.role === "SUPER_ADMIN" || session.role === "MANAGEMENT") {
    return { uid: session.uid, name: (await actorName(db, session)) || session.uid, collegeId: session.collegeId, roles: session.roles?.length ? session.roles : [session.role] };
  }
  return collegeActingUser(db, session);
}

/** One place that turns anything thrown into the right HTTP response - never leaking internals. */
export function failure(err: unknown, tag: string) {
  if (err instanceof PaymentError) return paymentErrorResponse(err, tag);
  return baseFailure(err, tag);
}
