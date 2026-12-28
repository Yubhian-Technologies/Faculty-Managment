// What every HOD-enabled leave route shares: who may call, and how an error is answered.

import { NextResponse } from "next/server";
import { badBodyResponse } from "@/lib/http/readJsonBody";

export const STAFF_ROLES = [
  "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
  "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
  "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
  "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT",
] as const;

export function leaveRouteError(err: unknown, where: string) {
  const badBody = badBodyResponse(err);
  if (badBody) return badBody;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${where}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}
