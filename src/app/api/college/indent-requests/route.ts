export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeContext, requireCollegeMember } from "@/lib/auth/verifySession";
import { resolveHodDepartments, resolveUserProfile } from "@/lib/budget/departmentScope";
import { isIndentVisibleToRole } from "@/lib/budget/indentVisibility";
import { notifyRole } from "@/lib/notify";
import {
  indentItemsTotal,
  type IndentItem,
  type IndentRequest,
  type IndentRequestType,
  type IndentStatus,
} from "@/types";
import { formatCurrency } from "@/lib/utils";

function cleanItems(raw: unknown): IndentItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const item = entry as Partial<IndentItem>;
      return {
        id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
        description: String(item.description ?? "").trim(),
        quantity: Number(item.quantity) || 0,
        estimatedUnitPrice: Number(item.estimatedUnitPrice) || 0,
      };
    })
    .filter((i) => i.description.length > 0);
}

function toMillis(v: unknown): number {
  if (v && typeof (v as { toMillis?: () => number }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  if (v && typeof (v as { _seconds?: number })._seconds === "number") {
    return (v as { _seconds: number })._seconds * 1000;
  }
  return v ? new Date(v as string).getTime() : 0;
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireCollegeContext(
      request,
      "HOD",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "PURCHASE_DEPT",
      "FINANCE",
      "MANAGEMENT",
      "SUPER_ADMIN"
    );
    const db = getAdminDb();

    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("indentRequests")
      .get();

    let requests = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as IndentRequest);

    const { searchParams } = new URL(request.url);
    const statusParam = searchParams.get("status");
    const typeParam = searchParams.get("requestType");

    if (session.role === "HOD") {
      const hodDepts = await resolveHodDepartments(db, session.collegeId, session.uid);
      requests = requests.filter(
        (r) => r.hodUid === session.uid || hodDepts.includes(r.department)
      );
    } else {
      requests = requests.filter((r) => isIndentVisibleToRole(r, session.role));
    }

    if (statusParam) {
      const allowed = new Set(statusParam.split(",").map((s) => s.trim()).filter(Boolean));
      requests = requests.filter((r) => allowed.has(r.status));
    }

    if (typeParam) {
      requests = requests.filter((r) => r.requestType === typeParam);
    }

    requests.sort((a, b) => toMillis(b.updatedAt ?? b.createdAt) - toMillis(a.updatedAt ?? a.createdAt));

    return NextResponse.json({ requests }, { status: 200 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests GET]", err);
    return NextResponse.json({ error: "Failed to load indent requests" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireCollegeMember("HOD");
    const db = getAdminDb();

    const body = (await request.json().catch(() => ({}))) as {
      title?: string;
      category?: string;
      requestType?: string;
      items?: unknown;
    };

    const title = String(body.title ?? "").trim();
    const category = String(body.category ?? "").trim();
    const requestType = body.requestType as IndentRequestType;
    const items = cleanItems(body.items);

    if (!title || !category) {
      return NextResponse.json({ error: "Title and category are required." }, { status: 400 });
    }
    if (requestType !== "GOODS" && requestType !== "NON_GOODS") {
      return NextResponse.json({ error: "Request type must be GOODS or NON_GOODS." }, { status: 400 });
    }
    if (items.length === 0) {
      return NextResponse.json({ error: "Add at least one item with a description." }, { status: 400 });
    }
    if (items.some((i) => i.quantity <= 0 || i.estimatedUnitPrice < 0)) {
      return NextResponse.json(
        { error: "Every item needs a quantity greater than 0 and non-negative unit price." },
        { status: 400 }
      );
    }

    const [profile, hodDepts] = await Promise.all([
      resolveUserProfile(db, session.collegeId, session.uid),
      resolveHodDepartments(db, session.collegeId, session.uid),
    ]);
    const department = hodDepts[0] || profile.department;
    if (!department) {
      return NextResponse.json({ error: "No department assigned to this HOD account." }, { status: 400 });
    }

    const now = new Date();
    const initialStatus: IndentStatus = "PENDING_PRINCIPAL_VERIFICATION";

    const docData = {
      collegeId: session.collegeId,
      hodUid: session.uid,
      hodName: profile.name,
      department,
      title,
      category,
      requestType,
      items,
      status: initialStatus,
      quotations: [],
      history: [
        {
          action: initialStatus,
          byRole: "HOD",
          byUid: session.uid,
          byName: profile.name,
          at: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const ref = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("indentRequests")
      .add(docData);

    const totalStr = formatCurrency(indentItemsTotal(items));
    const link = `/principal/indents/${ref.id}`;
    const msg = `${profile.name} (${department}) raised a ${requestType === "GOODS" ? "Goods" : "Non-Goods"} indent "${title}" (${totalStr}) for review.`;

    await Promise.all([
      notifyRole(db, session.collegeId, "PRINCIPAL", "INDENT_SUBMITTED", "New Indent for Verification", msg, link),
      notifyRole(db, session.collegeId, "VICE_PRINCIPAL", "INDENT_SUBMITTED", "New Indent for Verification", msg, link),
    ]);

    return NextResponse.json({ id: ref.id, request: { id: ref.id, ...docData } }, { status: 201 });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("[indent-requests POST]", err);
    return NextResponse.json({ error: "Failed to submit indent request" }, { status: 500 });
  }
}
