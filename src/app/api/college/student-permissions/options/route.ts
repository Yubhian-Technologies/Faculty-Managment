export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { isTypeDisabled, resolveLimits } from "@/lib/approvals";
import { actingUser, authenticate, failure } from "@/lib/http/collegeRoute";
import { ANY_PERMISSION_ROLE } from "@/lib/studentPermissions/http";
import { loadStudentByUid } from "@/lib/students/loadStudents";
import { loadPermissionConfig } from "@/lib/studentPermissions/configStore";
import { academicDateWindow, type DateWindow } from "@/lib/studentPermissions/calendarWindow";
import { ALL_CATEGORIES, PERMISSION_GROUPS, categoryTypeKeys } from "@/lib/studentPermissions/categories";
import { mayRequest, resolveProofLater, resolveProofRequired, resolveRequesters } from "@/lib/studentPermissions/rules";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { DEFAULT_LIMITS } from "@/lib/studentPermissions/types";
import { getSectionTimetableData } from "@/lib/students/sectionTimetableData";
import { buildTimetableColumns } from "@/lib/timetable/gridModel";
import type { Section } from "@/types";
import { resolveCurrentSemester, writableSemester } from "@/lib/college/semester";
import { formatStudentClass } from "@/lib/academic/format";
import { afterPeriodsOf } from "@/lib/timetable/afterCollege";

// What the request form should offer: the permission types enabled for the
// requester's department and the limits that apply there. For faculty (who pick
// students from any department) the college-level view is returned and the
// server re-checks per department when the request is created.
//   ?department=CSE   optional, for faculty previewing one department
//   ?classes=<courseId>:<year>,...   only { calendar } for students of those classes (faculty form, edit dialog)
const MAX_CLASSES = 40;

export async function GET(request: Request) {
  try {
    const session = await authenticate(...ANY_PERMISSION_ROLE);
    const db = getAdminDb();
    const classes = new URL(request.url).searchParams.get("classes");
    if (classes !== null) {
      const list = classes.split(",").slice(0, MAX_CLASSES).flatMap((c) => {
        const [courseId, year] = c.split(":");
        return courseId && Number.isInteger(Number(year)) && Number(year) > 0 ? [{ courseId, year: Number(year) }] : [];
      });
      return NextResponse.json({ calendar: list.length ? await academicDateWindow(db, session.collegeId, list) : null });
    }
    const user = await actingUser(db, session);
    const config = await loadPermissionConfig(db, session.collegeId);

    let department = new URL(request.url).searchParams.get("department") ?? "";
    let periods: { number: number; start?: string; end?: string }[] | undefined;
    let calendar: DateWindow | null = null;
    let studentInfo: { name: string; rollNumber: string; department: string; year: number; section: string; classLabel?: string } | undefined;
    if (session.role === "STUDENT") {
      const student = await loadStudentByUid(db, session.collegeId, user.uid);
      if (student) {
        // The dates the form may offer; the server checks them again on submit, so a failed read only loses the hint.
        calendar = await academicDateWindow(db, session.collegeId, [student]).catch(() => null);
        const sec = await findCurrentSectionDoc(db, session.collegeId, student);
        department = (sec?.data() as { department?: string } | undefined)?.department || student.department;
        // The periods the student's class really has (and their times), so the form offers exactly those. Reuses the
        // section timetable's 60-second shared cache, so this is usually no extra read; if it can't be had the form falls back to 1-8.
        let currentSemester: number | null = null;
        if (sec) {
          try {
            const { timing } = await getSectionTimetableData(db, session.collegeId, { id: sec.id, ...sec.data() } as Section & { id: string });
            currentSemester = writableSemester(resolveCurrentSemester(timing));
            if (timing) periods = buildTimetableColumns(timing, { show: afterPeriodsOf(timing).map((a) => a.period) }).flatMap((c) => (c.kind === "period" ? [{ number: c.periodNumber, start: c.startTime, end: c.endTime }] : []));
          } catch { /* optional detail */ }
        }
        studentInfo = {
          name: student.name,
          rollNumber: student.rollNumber,
          department,
          year: student.year,
          section: student.section,
          // "III B.Tech. I-Sem, CSE-A" - the same class label as the student's dashboard.
          classLabel: formatStudentClass({
            year: (sec?.data() as { year?: number } | undefined)?.year ?? student.year,
            courseName: (sec?.data() as { courseName?: string } | undefined)?.courseName ?? student.course,
            semester: currentSemester,
            sectionName: (sec?.data() as { name?: string } | undefined)?.name ?? student.section,
          }),
        };
      }
    }

    const layers = [config.departments?.[department]?.override?.limits, config.college?.limits];
    const proofLaterByCategory = Object.fromEntries(ALL_CATEGORIES.map((c) => [c.id, resolveProofLater(layers, categoryTypeKeys(c))]));
    const proofRequiredByCategory = Object.fromEntries(ALL_CATEGORIES.map((c) => [c.id, proofLaterByCategory[c.id] ? false : resolveProofRequired(layers, categoryTypeKeys(c))]));
    const groups = PERMISSION_GROUPS.map((g) => ({
      id: g.id, label: g.label,
      items: g.items.map((c) => ({ id: c.id, label: c.label, enabled: !isTypeDisabled(config, department, categoryTypeKeys(c)) && mayRequest(resolveRequesters(layers, categoryTypeKeys(c)), user.roles) })),
    })).filter((g) => g.items.some((i) => i.enabled));
    return NextResponse.json({ enabled: config.enabled, department, studentInfo, calendar, periods, groups, limits: resolveLimits(config, DEFAULT_LIMITS, department), proofRequiredByCategory, proofLaterByCategory });
  } catch (err) {
    return failure(err, "college/student-permissions/options GET");
  }
}
