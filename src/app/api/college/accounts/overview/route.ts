export const dynamic = "force-dynamic";
export const maxDuration = 120;

import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { paymentErrorResponse } from "@/lib/payments/server";
import { accountsOverview } from "@/lib/fees/accountsOverview";

// Accounts > Dashboard (lib/fees/accountsOverview.ts): every college of the Accounts login's location (Super Admin:
// every college) - fees, this month's payroll, event requests waiting for Accounts, online payments needing
// attention. Read only. GET ?fresh=1 skips the 5-minute cache.
export async function GET(request: Request) {
  try {
    const session = await requireRole("ACCOUNTS", "SUPER_ADMIN");
    const db = getAdminDb();
    const col = db.collection("colleges");
    const docs = session.role === "SUPER_ADMIN" ? (await col.get()).docs
      : session.locationId ? (await col.where("locationId", "==", session.locationId).get()).docs : [];
    const colleges = docs.map((d) => ({ id: d.id, name: String((d.data() as { name?: string }).name ?? d.id) })).sort((a, b) => a.name.localeCompare(b.name));
    const fresh = new URL(request.url).searchParams.get("fresh") === "1";
    return NextResponse.json(await accountsOverview(db, session, colleges, fresh));
  } catch (err) {
    return paymentErrorResponse(err, "[college/accounts/overview GET]");
  }
}
