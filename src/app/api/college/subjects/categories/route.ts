export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { SUBJECT_CATEGORY_LABELS } from "@/types";

// Returns all distinct categories in use across the college's Subjects,
// unioned with the standard AICTE default categories.
// ?labelsOnly=1 returns just the college's full forms (screens that only need
// to name a category), without reading the subjects.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS", "COLLEGE_OFFICE"
    );

    const db = getAdminDb();
    const labelsOnly = new URL(request.url).searchParams.get("labelsOnly") === "1";
    const snap = labelsOnly
      ? null
      : await db
          .collection("colleges")
          .doc(session.collegeId)
          .collection("subjects")
          .select("category")
          .get();

    const distinct = new Set<string>(
      Object.keys(SUBJECT_CATEGORY_LABELS).filter((c) => c !== "OTHER")
    );

    // Categories the college defined on Academics > Categories (code + full
    // form) are offered too, even before a subject uses them.
    const defined = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("subjectCategories")
      .get();
    const labels: Record<string, string> = {};
    for (const doc of defined.docs) {
      const { code, fullForm } = doc.data() as { code?: string; fullForm?: string };
      if (code && fullForm) {
        distinct.add(code);
        labels[code] = fullForm;
      }
    }

    for (const doc of snap?.docs ?? []) {
      const cat = (doc.data() as { category?: string })?.category?.trim();
      if (cat && cat !== "OTHER") {
        distinct.add(cat);
      }
    }

    return NextResponse.json({ categories: Array.from(distinct), labels });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[subjects/categories GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
