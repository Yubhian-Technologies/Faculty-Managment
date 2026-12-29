export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { designationKey } from "@/lib/designations/config";
import { designationOpenTo } from "@/lib/designations/validate";
import { categorySetOf, cleanEmployeeCategories } from "@/lib/designations/categoryMap";
import type { DesignationCadre, DesignationCategory } from "@/types";

const CATEGORIES: DesignationCategory[] = ["FACULTY", "TECHNICAL", "NON_TECHNICAL"];
const CADRES: DesignationCadre[] = ["PROFESSOR", "ASSOCIATE_PROFESSOR", "ASSISTANT_PROFESSOR"];

// Which roles may ADD/EDIT/DELETE each category. Faculty is Principal/VP-owned;
// Non-Technical Supporting Staff is Principal/VP/College Office-owned.
//
// Technical Supporting Staff was HOD-only, mirroring an earlier ownership
// split (see project_technical_staff_ownership memory). College leadership is
// now allowed here too, so the titles can be curated centrally instead of
// each HOD maintaining their own - the Principal's Settings page carries the
// card alongside Non-Technical. HOD is deliberately KEPT rather than replaced:
// a department that already curates its own list goes on doing so, and this is
// additive, so nothing an HOD could manage before becomes unavailable.
export const MANAGE_ROLES_BY_CATEGORY: Record<DesignationCategory, string[]> = {
  FACULTY: ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"],
  TECHNICAL: ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"],
  NON_TECHNICAL: ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "SUPER_ADMIN"],
};

export function cleanDepartmentNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter(Boolean)));
}

// colleges/{collegeId}/designations - each college's own admin-curated list of
// job titles, same "add it here once, pick it everywhere else" model as
// course-catalog. Nothing hardcoded per college type any more.

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE", "COLLEGE_ADMIN",
      // Read-only - a Faculty (Panel) login needs this to pick a Designation
      // on their own Ratification Records (My Profile > Personal Details);
      // they still can't ADD/EDIT/DELETE catalog entries (see POST above,
      // which is unchanged).
      "PANEL_MEMBER"
    );
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");
    const department = searchParams.get("department")?.trim();

    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection("colleges").doc(session.collegeId).collection("designations");
    if (category) query = query.where("category", "==", category);

    const snap = await query.get();
    const items = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      // `department` = the department picking one (HOD forms): only designations assigned to it. Supporting Staff
      // designations with no department assigned are offered to nobody.
      .filter((d) => !department || designationOpenTo((d as { departmentNames?: string[] }).departmentNames, department, category === "TECHNICAL"))
      .sort((a, b) => ((a as { name?: string }).name ?? "").localeCompare((b as { name?: string }).name ?? ""));

    return NextResponse.json({ items });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[designations GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE");
    const body = (await readJsonBody(request)) as { name?: string; category?: string; cadre?: string; departmentNames?: string[]; employeeCategories?: unknown };

    const name = body.name?.trim();
    const category = body.category as DesignationCategory | undefined;
    if (!name || !category || !CATEGORIES.includes(category)) {
      return NextResponse.json({ error: "name and a valid category are required" }, { status: 400 });
    }
    if (!MANAGE_ROLES_BY_CATEGORY[category].includes(session.role)) {
      return NextResponse.json({ error: "You cannot manage this category's designations" }, { status: 403 });
    }
    const cadre = body.cadre?.trim();
    if (cadre && (category !== "FACULTY" || !CADRES.includes(cadre as DesignationCadre))) {
      return NextResponse.json({ error: "Invalid cadre" }, { status: 400 });
    }

    const departmentNames = cleanDepartmentNames(body.departmentNames);
    if (departmentNames.length && category !== "TECHNICAL") {
      return NextResponse.json({ error: "Only Supporting Staff designations can be limited to departments" }, { status: 400 });
    }
    if (category === "TECHNICAL" && !departmentNames.length) {
      return NextResponse.json({ error: "Select at least one department for this designation." }, { status: 400 });
    }

    // Faculty only: the Employee Categories it is meant for. Empty = every category.
    // Faculty: Regular, Contract ...; Supporting Staff (Technical / Non-Technical): Regular, Voucher. Empty = every category.
    const employeeCategories = body.employeeCategories === undefined ? [] : cleanEmployeeCategories(body.employeeCategories, categorySetOf(category));
    if (employeeCategories === null) return NextResponse.json({ error: "Select valid Employee Categories." }, { status: 400 });

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("designations");

    const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
    const actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? session.email ?? "Unknown";
    const now = new Date();

    // Same atomic check-then-add as course-catalog POST - prevents a
    // double-submit from creating two entries with the same name.
    const ref = coll.doc();
    let duplicateError: string | null = null;
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(coll.where("category", "==", category));
      // designationKey compares display labels, so a legacy code entry
      // ("ASSISTANT_PROFESSOR") and its readable spelling clash.
      const nameKey = designationKey(name);
      const clash = existing.docs.find((d) => designationKey((d.data() as { name?: string }).name) === nameKey);
      if (clash) {
        duplicateError = "A designation with this name already exists";
        return;
      }
      tx.set(ref, {
        collegeId: session.collegeId,
        name,
        category,
        ...(cadre ? { cadre } : {}),
        ...(departmentNames.length ? { departmentNames } : {}),
        ...(employeeCategories.length ? { employeeCategories } : {}),
        isActive: true,
        createdBy: session.uid,
        createdByName: actorName,
        createdAt: now,
        updatedAt: now,
      });
    });
    if (duplicateError) {
      return NextResponse.json({ error: duplicateError }, { status: 409 });
    }

    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[designations POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
