export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { failSportsApi, forbidUnlessCollegeAdmin, locationDoc, resolveCollegeSummary } from "@/lib/sports/server";
import type { SpecialDepartment, SpecialFacultyMember } from "@/types";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      name?: string;
      mobileNo?: string;
      employeeId?: string;
      designation?: string;
      departmentId?: string;
      status?: "ACTIVE" | "INACTIVE";
    };

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("specialFaculty").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Special faculty member not found." }, { status: 404 });
    }
    const current = { ...(snap.data() as SpecialFacultyMember), id: snap.id };

    let departmentId = current.departmentId;
    let departmentName = current.departmentName;
    if (body.departmentId && body.departmentId !== current.departmentId) {
      const deptSnap = await db
        .collection("colleges")
        .doc(session.collegeId)
        .collection("specialDepartments")
        .doc(body.departmentId)
        .get();
      if (!deptSnap.exists) {
        return NextResponse.json({ error: "Selected special department not found." }, { status: 404 });
      }
      const dept = deptSnap.data() as SpecialDepartment;
      departmentId = deptSnap.id;
      departmentName = dept.name;
    }

    const name = body.name !== undefined ? String(body.name).trim() : current.name;
    if (!name) return NextResponse.json({ error: "Name cannot be empty." }, { status: 400 });

    const mobileNo = body.mobileNo !== undefined ? String(body.mobileNo).trim() : current.mobileNo ?? "";
    const employeeId = body.employeeId !== undefined ? String(body.employeeId).trim() : current.employeeId ?? "";
    const designation = body.designation !== undefined ? String(body.designation).trim() : current.designation ?? "";
    const status = body.status === "ACTIVE" || body.status === "INACTIVE" ? body.status : current.status;
    const now = new Date();

    const batch = db.batch();
    batch.update(ref, {
      name,
      mobileNo,
      employeeId,
      designation,
      departmentId,
      departmentName,
      specialDepartmentId: departmentId,
      specialDepartmentName: departmentName,
      status,
      updatedAt: now,
    });

    if (current.userUid) {
      batch.set(
        db.collection("colleges").doc(session.collegeId).collection("users").doc(current.userUid),
        {
          name,
          department: departmentName,
          specialDepartmentId: departmentId,
          specialDepartmentName: departmentName,
          isActive: status === "ACTIVE",
          updatedAt: now,
        },
        { merge: true }
      );
      batch.set(db.collection("systemUsers").doc(current.userUid), { name }, { merge: true });
    }

    await batch.commit();
    return NextResponse.json({
      member: { ...current, name, mobileNo, employeeId, designation, departmentId, departmentName, status },
    });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/members/[id] PATCH");
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const { id } = await params;
    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("specialFaculty").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Special faculty member not found." }, { status: 404 });
    }
    const current = snap.data() as SpecialFacultyMember;
    const now = new Date();

    const batch = db.batch();
    batch.delete(ref);
    if (current.userUid) {
      batch.set(
        db.collection("colleges").doc(session.collegeId).collection("users").doc(current.userUid),
        { isActive: false, updatedAt: now },
        { merge: true }
      );
    }

    // Remove any active coach assignments in this college's location.
    const college = await resolveCollegeSummary(db, session.collegeId);
    if (college?.locationId) {
      const assignSnap = await locationDoc(db, college.locationId)
        .collection("sportsCoachAssignments")
        .where("collegeId", "==", session.collegeId)
        .where("facultyId", "==", id)
        .get();
      for (const doc of assignSnap.docs) {
        batch.delete(doc.ref);
      }
    }

    await batch.commit();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/members/[id] DELETE");
  }
}

