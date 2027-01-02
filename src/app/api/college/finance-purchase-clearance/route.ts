export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeContext } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import type { Firestore } from "firebase-admin/firestore";
import { notifyRole } from "@/lib/notify";
import { isLibraryDepartment, LIBRARY_DEPARTMENT } from "@/lib/budget/indentRaiser";

async function getUserProfile(db: Firestore, collegeId: string, uid: string): Promise<{ name: string; department: string }> {
  try {
    const snap = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    const data = snap.data() as { name?: string; department?: string } | undefined;
    return { name: data?.name ?? "Unknown", department: data?.department ?? "" };
  } catch {
    return { name: "Unknown", department: "" };
  }
}

function toMillis(value: unknown): number {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return value ? new Date(value as string).getTime() : 0;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeContext(request, "HOD", "LIBRARY", "PRINCIPAL", "VICE_PRINCIPAL", "PURCHASE_DEPT", "FINANCE", "MANAGEMENT", "SUPER_ADMIN");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");

    const db = getAdminDb();
    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("financePurchaseClearance")
      .get();

    let requests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

    // HOD, and Principal/VP (owners of an auto-created emergency request) see
    // only the requests they themselves raised
    if (session.role === "HOD" || session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL") {
      requests = requests.filter((r) => (r as { hodUid?: string }).hodUid === session.uid);
    }
    // The Library: its own budget's requests.
    if (session.role === "LIBRARY") {
      requests = requests.filter((r) => isLibraryDepartment((r as { department?: string }).department));
    }
    if (status) requests = requests.filter((r) => (r as { status?: string }).status === status);
    requests.sort((a, b) => toMillis((b as { createdAt?: unknown }).createdAt) - toMillis((a as { createdAt?: unknown }).createdAt));

    return NextResponse.json({ requests });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/finance-purchase-clearance GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeContext(request, "HOD", "LIBRARY", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as {
      items: string;
      estimatedAmount: number;
      budgetId?: string;
    };

    const { items, estimatedAmount, budgetId } = body;
    if (!items || !estimatedAmount) {
      return NextResponse.json({ error: "items and estimatedAmount are required" }, { status: 400 });
    }

    const db = getAdminDb();
    const profile = await getUserProfile(db, session.collegeId, session.uid);
    const hodName = profile.name;
    const department = session.role === "LIBRARY" ? LIBRARY_DEPARTMENT : profile.department;
    if (!department) {
      return NextResponse.json(
        { error: "Your profile has no department set. Contact your administrator before raising a purchase request." },
        { status: 400 }
      );
    }

    const now = new Date();
    const ref = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("financePurchaseClearance")
      .add({
        collegeId: session.collegeId,
        hodUid: session.uid,
        hodName,
        department,
        items,
        estimatedAmount: Number(estimatedAmount),
        budgetId: budgetId ?? null,
        status: "PENDING_PURCHASE_REVIEW",
        quotations: [],
        history: [],
        createdAt: now,
        updatedAt: now,
      });

    await writeAuditLogSafe(db, session.collegeId, { action: "PURCHASE_CLEARANCE_SUBMITTED", performedBy: session.uid, performedByName: hodName, targetId: ref.id, details: { department, estimatedAmount } });

    await notifyRole(
      db, session.collegeId, "PURCHASE_DEPT",
      "PURCHASE_CLEARANCE_SUBMITTED", "New Purchase Clearance Request",
      `${hodName} raised a purchase clearance request for "${items}" (${department}).`,
      "/purchase/indents"
    );

    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/finance-purchase-clearance POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
