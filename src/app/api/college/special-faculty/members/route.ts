export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { firebaseAuthErrorResponse } from "@/lib/http/firebaseErrors";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { failSportsApi, forbidUnlessCollegeAdmin } from "@/lib/sports/server";
import { createSpecialFacultyMember } from "@/lib/sports/specialFacultyServer";
import type { SpecialDepartment, SpecialFacultyMember } from "@/types";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN");
    const db = getAdminDb();
    const deptId = new URL(request.url).searchParams.get("departmentId");
    const col = db.collection("colleges").doc(session.collegeId).collection("specialFaculty");
    const snap = deptId ? await col.where("departmentId", "==", deptId).get() : await col.orderBy("name").get();
    const members = snap.docs
      .map((d) => ({ ...(d.data() as SpecialFacultyMember), id: d.id }))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    return NextResponse.json({ members });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/members GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const body = (await readJsonBody(request)) as {
      name?: string;
      email?: string;
      password?: string;
      departmentId?: string;
      employeeId?: string;
      mobileNo?: string;
      designation?: string;
    };

    const name = String(body.name ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const departmentId = String(body.departmentId ?? "").trim();

    if (!name || !email || password.length < 8 || !departmentId) {
      return NextResponse.json(
        { error: "Name, email, password (min 8 characters), and special department are required." },
        { status: 400 }
      );
    }

    const db = getAdminDb();
    const deptSnap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("specialDepartments")
      .doc(departmentId)
      .get();
    if (!deptSnap.exists) {
      return NextResponse.json({ error: "Selected special department was not found." }, { status: 404 });
    }
    const dept = { ...(deptSnap.data() as SpecialDepartment), id: deptSnap.id };
    if (!dept.isActive) {
      return NextResponse.json({ error: "Selected special department is inactive." }, { status: 400 });
    }

    const existingEmail = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("specialFaculty")
      .where("email", "==", email)
      .limit(1)
      .get();
    if (!existingEmail.empty) {
      return NextResponse.json({ error: "A special faculty member with this email already exists." }, { status: 409 });
    }

    const member = await createSpecialFacultyMember(db, {
      collegeId: session.collegeId,
      name,
      email,
      password,
      department: dept,
      employeeId: body.employeeId,
      mobileNo: body.mobileNo,
      designation: body.designation,
    });

    return NextResponse.json({ member }, { status: 201 });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists") {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    const authErr = firebaseAuthErrorResponse(err);
    if (authErr) return authErr;
    return failSportsApi(err, "college/special-faculty/members POST");
  }
}

