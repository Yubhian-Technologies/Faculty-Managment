import type { Firestore } from "firebase-admin/firestore";
import { classScopeOf } from "@/lib/college/holidayScope";
import { canHodEditDepartment, editableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { getClassDays } from "@/lib/studentAttendance/classDay";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import type { StudentRecord } from "@/types";
import type { ApproverDirectory } from "./ports";
import type { StudentView } from "./types";

// Firestore version of the directory: what this module needs to know about students,
// sections, mentors and who heads which department. It calls the shared libraries
// itself and does not import from the Student Permissions module.

export function createDirectory(db: Firestore): ApproverDirectory {
  const college = (c: string) => db.collection("colleges").doc(c);

  return {
    async studentByUid(collegeId, uid) {
      const snap = await college(collegeId).collection("students").where("uid", "==", uid).limit(1).get();
      if (snap.empty) return null;
      const s = snap.docs[0].data() as StudentRecord;
      const view: StudentView = {
        id: snap.docs[0].id, uid, name: s.name, rollNumber: s.rollNumber, department: s.department, year: s.year, section: s.section,
        status: s.status,
        ...(s.profilePhotoUrl ? { photoUrl: s.profilePhotoUrl } : {}),
        ...(s.secondaryDepartment ? { secondaryDepartment: s.secondaryDepartment } : {}),
        ...(s.course ? { courseName: s.course } : {}),
        ...(s.hosteller !== undefined ? { hosteller: s.hosteller } : {}),
        ...(s.mentorUid ? { mentorUid: s.mentorUid } : {}),
      };
      return view;
    },

    async ownerOfSection(collegeId, student) {
      const sec = await findCurrentSectionDoc(db, collegeId, {
        department: student.department, secondaryDepartment: student.secondaryDepartment, section: student.section, year: student.year,
      });
      const data = sec?.data() as { department?: string; facultyInchargeUid?: string } | undefined;
      const inchargeUid = data?.facultyInchargeUid ? await resolveLoginUidForFacultyMember(db, collegeId, data.facultyInchargeUid) : undefined;
      return { department: data?.department || student.department, ...(inchargeUid ? { inchargeUid } : {}) };
    },

    async hodUidsOf(collegeId, department) {
      const uids = new Set<string>();
      const dept = await college(collegeId).collection("departments").where("name", "==", department).limit(1).get();
      const hodUid = (dept.docs[0]?.data() as { hodUid?: string } | undefined)?.hodUid;
      if (hodUid) uids.add(hodUid);
      // Department Office heads and seat-holders aren't always recorded as hodUid.
      for (const doc of await findUsersByRoles(db, collegeId, ["HOD", "DEPARTMENT_OFFICE"])) {
        const u = doc.data() as { department?: string; departments?: string[] };
        if (u.department === department || u.departments?.includes(department)) uids.add(doc.id);
      }
      return Array.from(uids);
    },

    async heads(collegeId, uid, department) {
      // activeOnly:false - an authorisation question about a SPECIFIC department, not "where am I working now".
      return canHodEditDepartment(await getHodDepartmentScope(db, collegeId, uid, { activeOnly: false }), department);
    },

    async editableDepartments(collegeId, uid) {
      return editableDepartmentNames(await getHodDepartmentScope(db, collegeId, uid, { activeOnly: false }));
    },

    async isClassDay(collegeId, date, student) {
      const who = classScopeOf({ year: student.year, department: student.department, secondaryDepartments: student.secondaryDepartment ? [student.secondaryDepartment] : [] });
      return (await getClassDays(db, collegeId, date, date, who)).length > 0;
    },

    async endTime(collegeId) {
      // The college's End Time (Settings > Attendance Timings), read directly: this module never imports attendance code.
      const t = (await college(collegeId).collection("settings").doc("attendanceTimings").get()).data() as { endTime?: string } | undefined;
      return t?.endTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(t.endTime) ? t.endTime : null;
    },
  };
}
