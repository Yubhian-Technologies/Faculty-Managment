import type { Firestore } from "firebase-admin/firestore";
import { classScopeOf } from "@/lib/college/holidayScope";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { editableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear, ownerDepartmentFor } from "@/lib/departments/hodYear";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { getClassDays } from "@/lib/studentAttendance/classDay";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { storedHosteller } from "@/lib/students/hostellerSync";
import type { StudentRecord } from "@/types";
import type { ApproverDirectory } from "./ports";
import type { GatePassPeriod, StudentView } from "./types";

// Firestore version of the directory: what this module needs to know about students,
// sections, mentors and who heads which department. It calls the shared libraries
// itself and does not import from the Student Permissions module.

// A class's period timings change a few times a year, and every student of the class asks for them on each page poll,
// so a warm server instance keeps them for a few minutes instead of re-reading the timing document (a miss is never kept).
const TIMING_TTL_MS = 5 * 60_000;
const timingCache = new Map<string, { at: number; periods: GatePassPeriod[] }>();

/** Everything except `permittedPeriods`, which reads attendance coverage and so comes from the bridge (wiring.ts). */
export function createDirectory(db: Firestore): Omit<ApproverDirectory, "permittedPeriods"> {
  const college = (c: string) => db.collection("colleges").doc(c);

  return {
    async studentByUid(collegeId, uid) {
      const snap = await college(collegeId).collection("students").where("uid", "==", uid).limit(1).get();
      if (snap.empty) return null;
      const s = snap.docs[0].data() as StudentRecord;
      const hosteller = storedHosteller(s.hosteller); // older records hold "Yes" / "No"
      const view: StudentView = {
        id: snap.docs[0].id, uid, name: s.name, rollNumber: s.rollNumber, department: s.department, year: s.year, section: s.section,
        status: s.status,
        ...(s.profilePhotoUrl ? { photoUrl: s.profilePhotoUrl } : {}),
        ...(s.secondaryDepartment ? { secondaryDepartment: s.secondaryDepartment } : {}),
        ...(s.course ? { courseName: s.course } : {}),
        ...(s.courseId ? { courseId: s.courseId } : {}),
        ...(hosteller !== null ? { hosteller } : {}),
        ...(s.mentorUid ? { mentorUid: s.mentorUid } : {}),
      };
      return view;
    },

    async ownerOfSection(collegeId, student) {
      const sec = await findCurrentSectionDoc(db, collegeId, {
        department: student.department, secondaryDepartment: student.secondaryDepartment, section: student.section, year: student.year, courseId: student.courseId,
      });
      const data = sec?.data() as { department?: string; facultyInchargeUid?: string; courseId?: string } | undefined;
      const inchargeUid = data?.facultyInchargeUid ? await resolveLoginUidForFacultyMember(db, collegeId, data.facultyInchargeUid) : undefined;
      const courseId = data?.courseId || student.courseId;
      return { department: data?.department || student.department, ...(inchargeUid ? { inchargeUid } : {}), ...(courseId ? { courseId } : {}) };
    },

    async hodUidsOf(collegeId, branch, year, courseId) {
      const department = year == null ? branch : await ownerDepartmentFor(db, collegeId, branch, year, courseId);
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

    async heads(collegeId, uid, department, year) {
      // activeOnly:false - an authorisation question about a SPECIFIC department, not "where am I working now".
      return hodOwnsYear(db, collegeId, await getHodDepartmentScope(db, collegeId, uid, { activeOnly: false }), { department, year });
    },

    async editableDepartments(collegeId, uid) {
      // The scope lists own + sub + grouped departments one after another, so a department that is two of those (an HOD who
      // heads a parent AND its sub-department) is named twice. Each name is queried once.
      return Array.from(new Set(editableDepartmentNames(await getHodDepartmentScope(db, collegeId, uid, { activeOnly: false }))));
    },

    async isClassDay(collegeId, date, student) {
      const who = classScopeOf({ year: student.year, department: student.department, secondaryDepartments: student.secondaryDepartment ? [student.secondaryDepartment] : [] });
      return (await getClassDays(db, collegeId, date, date, who)).length > 0;
    },

    async periodTimings(collegeId, courseId, year, opts) {
      if (!courseId) return null;
      const key = `${collegeId}/${courseId}/${year}`;
      const hit = timingCache.get(key);
      if (!opts?.fresh && hit && Date.now() - hit.at < TIMING_TTL_MS) return hit.periods;
      // The course-year's own timing, or the managing department's for a shared first year - the same lookup the timetable uses.
      const timing = await loadEffectiveTiming(db, collegeId, courseId, year);
      if (!timing) return null;
      const list = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
      const periods = list.map((p) => ({ period: p.period, startTime: p.startTime, endTime: p.endTime })).sort((a, b) => a.period - b.period);
      if (periods.length === 0) return null;
      timingCache.set(key, { at: Date.now(), periods });
      return periods;
    },
  };
}
