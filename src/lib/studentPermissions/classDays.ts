import type { Firestore } from "firebase-admin/firestore";
import { loadClassCalendar, noClassReason } from "@/lib/studentAttendance/classDay";
import type { StudentRecord } from "@/types";
import { enumerateDates } from "./rules";

type Covered = Pick<StudentRecord, "year" | "department" | "secondaryDepartment" | "courseId">;

/**
 * The days of a request on which at least one of its students has class. A holiday given to some years / branches, and a
 * Mid exam day, closes only the classes it is meant for. `sectionDepartment` is the department their section sits in.
 */
export async function requestClassDays(db: Firestore, collegeId: string, from: string, to: string, students: readonly Covered[], sectionDepartment: string): Promise<string[]> {
  const calendar = await loadClassCalendar(db, collegeId, from, to);
  const classes = students.map((s) => ({
    year: s.year, courseId: s.courseId,
    departments: [s.department, s.secondaryDepartment ?? "", sectionDepartment].filter(Boolean),
  }));
  return enumerateDates(from, to).filter((dateISO) => classes.some((who) => noClassReason({ dateISO, ...calendar, who }) === null));
}
