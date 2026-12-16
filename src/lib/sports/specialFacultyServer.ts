import type { Firestore } from "firebase-admin/firestore";
import { withAuthUser } from "@/lib/firebase/withAuthUser";
import type { SpecialDepartment, SpecialFacultyMember } from "@/types";

export interface CreateSpecialFacultyInput {
  collegeId: string;
  name: string;
  email: string;
  password: string;
  department: SpecialDepartment;
  employeeId?: string;
  mobileNo?: string;
  designation?: string;
}

/**
 * Provisions a Firebase Auth login (`SPECIAL_FACULTY`) and atomically creates
 * the college's `specialFaculty` doc, `users` doc, and `systemUsers` mapping.
 */
export async function createSpecialFacultyMember(
  db: Firestore,
  input: CreateSpecialFacultyInput
): Promise<SpecialFacultyMember> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const employeeId = input.employeeId?.trim() || "";
  const mobileNo = input.mobileNo?.trim() || "";
  const designation = input.designation?.trim() || "";

  const memberRef = db.collection("colleges").doc(input.collegeId).collection("specialFaculty").doc();
  const now = new Date();

  const uid = await withAuthUser({ email, password: input.password, displayName: name, db }, async (newUid) => {
    const batch = db.batch();
    const docData: Omit<SpecialFacultyMember, "id" | "createdAt" | "updatedAt"> & {
      createdAt: Date;
      updatedAt: Date;
      specialDepartmentId: string;
      specialDepartmentName: string;
    } = {
      collegeId: input.collegeId,
      userUid: newUid,
      name,
      email,
      ...(employeeId ? { employeeId } : {}),
      ...(mobileNo ? { mobileNo } : {}),
      ...(designation ? { designation } : {}),
      departmentId: input.department.id,
      departmentName: input.department.name,
      specialDepartmentId: input.department.id,
      specialDepartmentName: input.department.name,
      status: "ACTIVE",
      createdAt: now,
      updatedAt: now,
    };

    batch.set(memberRef, docData);
    batch.set(db.collection("colleges").doc(input.collegeId).collection("users").doc(newUid), {
      uid: newUid,
      collegeId: input.collegeId,
      name,
      email,
      role: "SPECIAL_FACULTY",
      department: input.department.name,
      specialDepartmentId: input.department.id,
      specialDepartmentName: input.department.name,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    batch.set(db.collection("systemUsers").doc(newUid), {
      uid: newUid,
      role: "SPECIAL_FACULTY",
      collegeId: input.collegeId,
      email,
      name,
    });
    await batch.commit();
    return newUid;
  });

  return {
    id: memberRef.id,
    collegeId: input.collegeId,
    userUid: uid,
    name,
    email,
    ...(employeeId ? { employeeId } : {}),
    ...(mobileNo ? { mobileNo } : {}),
    ...(designation ? { designation } : {}),
    departmentId: input.department.id,
    departmentName: input.department.name,
    status: "ACTIVE",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

