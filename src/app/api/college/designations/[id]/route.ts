export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { designationKey } from "@/lib/designations/config";
import { categorySetOf, cleanEmployeeCategories } from "@/lib/designations/categoryMap";
import { MANAGE_ROLES_BY_CATEGORY, NOT_YOUR_DEPARTMENT, OTHER_DEPARTMENTS_DESIGNATION, cleanDepartmentNames, hodDesignationRights } from "@/lib/designations/manage";
import type { DesignationCadre, DesignationCategory } from "@/types";

const CADRES: DesignationCadre[] = ["PROFESSOR", "ASSOCIATE_PROFESSOR", "ASSISTANT_PROFESSOR"];

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { name?: string; isActive?: boolean; cadre?: string | null; departmentNames?: string[]; employeeCategories?: unknown };

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("designations");
    const ref = coll.doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    const existing = snap.data() as { category: DesignationCategory; name: string; departmentNames?: string[] };

    if (!MANAGE_ROLES_BY_CATEGORY[existing.category].includes(session.role)) {
      return NextResponse.json({ error: "You cannot manage this category's designations" }, { status: 403 });
    }
    const hod = await hodDesignationRights(db, session);
    if (hod && !hod.owns(existing.departmentNames)) return NextResponse.json({ error: OTHER_DEPARTMENTS_DESIGNATION }, { status: 403 });

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    const nextName = body.name != null ? body.name.trim() : undefined;
    if (nextName === "") {
      return NextResponse.json({ error: "name cannot be empty" }, { status: 400 });
    }
    if (nextName != null) updates.name = nextName;

    if (body.isActive != null) updates.isActive = body.isActive;

    if (body.cadre !== undefined) {
      if (body.cadre === null || body.cadre === "") {
        updates.cadre = null;
      } else if (existing.category === "FACULTY" && CADRES.includes(body.cadre as DesignationCadre)) {
        updates.cadre = body.cadre;
      } else {
        return NextResponse.json({ error: "Invalid cadre" }, { status: 400 });
      }
    }

    if (body.departmentNames !== undefined) {
      const departmentNames = cleanDepartmentNames(body.departmentNames);
      if (departmentNames.length && existing.category !== "TECHNICAL") {
        return NextResponse.json({ error: "Only Supporting Staff designations can be limited to departments" }, { status: 400 });
      }
      if (existing.category === "TECHNICAL" && !departmentNames.length) {
        return NextResponse.json({ error: "Select at least one department for this designation." }, { status: 400 });
      }
      if (hod && !hod.owns(departmentNames)) return NextResponse.json({ error: NOT_YOUR_DEPARTMENT }, { status: 403 });
      updates.departmentNames = departmentNames;
    }

    // Faculty only: the Employee Categories it is meant for (empty = every category). Changes what Add Faculty
    // offers from now on; no faculty record is touched - `outside` only reports how many existing records hold
    // this designation with a category not in the new list (they keep it).
    let outside = 0;
    if (body.employeeCategories !== undefined) {
      const employeeCategories = cleanEmployeeCategories(body.employeeCategories, categorySetOf(existing.category));
      if (employeeCategories === null) return NextResponse.json({ error: "Select valid Employee Categories." }, { status: 400 });
      updates.employeeCategories = employeeCategories;
      if (employeeCategories.length) {
        // Faculty and Supporting Staff keep the designation as a plain string on their record.
        const holders = await db.collection("colleges").doc(session.collegeId).collection(existing.category === "FACULTY" ? "facultyMembers" : "supportingStaff")
          .where("designation", "==", existing.name).select("employeeCategory").get();
        outside = holders.docs.filter((d) => {
          const c = d.get("employeeCategory") as string | undefined;
          return !!c && !employeeCategories.includes(c as never);
        }).length;
      }
    }

    if (nextName == null) {
      await ref.update(updates);
      return NextResponse.json({ success: true, outside });
    }
    // The name-clash and in-use checks happen with the write, so two renames at once can't both take a name (as POST does).
    let refused: string | null = null;
    await db.runTransaction(async (tx) => {
      refused = null;
      const all = await tx.get(coll.where("category", "==", existing.category));
      const nameKey = designationKey(nextName);
      if (all.docs.some((d) => d.id !== id && designationKey((d.data() as { name?: string }).name) === nameKey)) {
        refused = "A designation with this name already exists";
        return;
      }
      // Faculty / Supporting Staff store this exact string (not a reference), so renaming one in use would orphan them.
      if (nextName !== existing.name) {
        const people = db.collection("colleges").doc(session.collegeId).collection(existing.category === "FACULTY" ? "facultyMembers" : "supportingStaff");
        if (!(await tx.get(people.where("designation", "==", existing.name).limit(1))).empty) {
          refused = "This designation is in use, so it can't be renamed. Add a new designation instead, or deactivate this one.";
          return;
        }
      }
      tx.update(ref, updates);
    });
    if (refused) return NextResponse.json({ error: refused }, { status: 409 });
    return NextResponse.json({ success: true, outside });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[designations/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE");
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("designations").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    const existing = snap.data() as { category: DesignationCategory; name: string; departmentNames?: string[] };

    if (!MANAGE_ROLES_BY_CATEGORY[existing.category].includes(session.role)) {
      return NextResponse.json({ error: "You cannot manage this category's designations" }, { status: 403 });
    }
    const hod = await hodDesignationRights(db, session);
    if (hod && !hod.owns(existing.departmentNames)) return NextResponse.json({ error: OTHER_DEPARTMENTS_DESIGNATION }, { status: 403 });

    // Block deletion while any Faculty/Supporting Staff record currently uses
    // this exact designation name - otherwise those records lose their source
    // of truth.
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const inUseSnap = await (existing.category === "FACULTY"
      ? collegeRef.collection("facultyMembers")
      : collegeRef.collection("supportingStaff")
    ).where("designation", "==", existing.name).limit(1).get();
    if (!inUseSnap.empty) {
      return NextResponse.json(
        { error: "This designation is in use. Deactivate it instead of deleting." },
        { status: 409 }
      );
    }

    await ref.delete();
    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[designations/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
