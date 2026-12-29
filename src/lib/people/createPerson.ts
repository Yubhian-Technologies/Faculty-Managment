import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { withAuthUser } from "@/lib/firebase/withAuthUser";
import { releaseEmployeeId, reserveEmployeeId } from "@/lib/firestore/employeeIdKeys";
import { releaseStaffMobile, reserveStaffMobile } from "@/lib/supportingStaff/staffMobile";
import { stampDepartmentIds } from "@/lib/departments/stampIds";
import type { DepartmentIndex } from "@/lib/departments/resolve";

// The one way a faculty / supporting staff member WITH A NEW LOGIN is written, by the single Add and by the import,
// so both get the same protections. Callers validate and build the fields; this does, in order:
//   1. claim the Employee ID (and the staff Mobile No) - a clash never leaves a login behind;
//   2. create the login (withAuthUser: removed again if the write fails, an orphan login of an old run is reused);
//   3. write the login profile, the role mapping and the record in ONE batch;
// and gives the claims back if any step fails.

export interface NewPerson {
  collegeId: string;
  collection: "facultyMembers" | "supportingStaff";
  /** The record to create (the caller picks the id, so a synthetic sign-in address can be built from it). */
  ref: DocumentReference;
  /** Record fields without userUid. */
  record: Record<string, unknown>;
  employeeId?: string;
  /** Supporting staff only: their Mobile No is the sign-in username. */
  staffMobile?: string;
  login: {
    email: string;
    password: string;
    name: string;
    role: "PANEL_MEMBER" | "COLLEGE_STAFF";
    /** Extra users/{uid} fields: department, designation, photo. */
    profile: Record<string, unknown>;
  };
}

export async function createPersonWithLogin(
  db: Firestore,
  departments: DepartmentIndex,
  person: NewPerson,
): Promise<{ id: string; uid: string }> {
  const { collegeId, collection, ref, employeeId, staffMobile, login } = person;
  const owner = { collection, id: ref.id };

  if (staffMobile) await reserveStaffMobile(db, collegeId, staffMobile, ref.id);
  try {
    if (employeeId) await reserveEmployeeId(db, collegeId, employeeId, owner);
    return await withAuthUser({ email: login.email, password: login.password, displayName: login.name, db }, async (uid) => {
      const now = new Date();
      const batch = db.batch();
      batch.set(db.collection("colleges").doc(collegeId).collection("users").doc(uid), {
        uid,
        collegeId,
        name: login.name,
        email: login.email,
        role: login.role,
        ...login.profile,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(ref, stampDepartmentIds({ ...person.record, userUid: uid }, departments));
      batch.set(db.collection("systemUsers").doc(uid), {
        uid, role: login.role, collegeId, email: login.email, name: login.name,
        ...(login.profile.profilePhotoUrl ? { profilePhotoUrl: login.profile.profilePhotoUrl } : {}),
      });
      await batch.commit();
      return { id: ref.id, uid };
    });
  } catch (err) {
    if (employeeId) await releaseEmployeeId(db, collegeId, employeeId, owner);
    if (staffMobile) await releaseStaffMobile(db, collegeId, staffMobile, ref.id);
    throw err;
  }
}
