import type { Firestore } from "firebase-admin/firestore";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { scopedSections } from "@/lib/dashboard/hodDashboardServer";
import { officeMayReceive } from "@/lib/departments/officeNotify";
import { yearRoman } from "@/lib/dashboard/hodDashboard";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { approvedLeavePartOn } from "@/lib/leave/leaveStatusToday";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { collegeLateAfter } from "./attendanceTimingsServer";
import { permissionOn } from "./attendancePermissionServer";
import { pastCutOff, periodsNeedingCover, type TeacherPeriod } from "./notCheckedInClasses";
import type { FacultyMember, Section, TeachingAssignment } from "@/types";

// Teachers Not Checked In: who teaches the viewer's classes today, hasn't checked in after the late cut-off, and still
// has a class to come (rules in notCheckedInClasses.ts). Class in-charge = their own sections; HOD = the department's
// sections (the HOD dashboard's scopedSections) plus any they are in charge of. Kept 60 s per viewer.
// A Department Office holder reads as HOD: they get the department only with the Faculty Attendance module.

export interface NotCheckedInTeacher {
  facultyId: string;
  name: string;
  department: string;
  /** A standing Attendance Permission lets them check in until this time today. */
  permittedUntil?: string;
  periods: TeacherPeriod[];
}

export interface NotCheckedInAnswer {
  date: string;
  lateAfter: string;
  ready: boolean; // false before the late cut-off
  teachers: NotCheckedInTeacher[];
}

const cache = new Map<string, { at: number; value: NotCheckedInAnswer }>();
const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

export async function loadNotCheckedInClasses(db: Firestore, collegeId: string, viewer: { uid: string; role: string }, fresh = false): Promise<NotCheckedInAnswer> {
  const live = nowInIndia();
  const key = `${collegeId}|${viewer.uid}|${viewer.role}|${live.dateISO}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = await compute(db, collegeId, viewer, live.dateISO, live.timeHHMM);
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return value;
}

async function compute(db: Firestore, collegeId: string, viewer: { uid: string; role: string }, today: string, now: string): Promise<NotCheckedInAnswer> {
  const lateAfter = await collegeLateAfter(db, collegeId);
  const answer: NotCheckedInAnswer = { date: today, lateAfter, ready: pastCutOff(now, lateAfter), teachers: [] };
  if (!answer.ready) return answer;
  const college = db.collection("colleges").doc(collegeId);

  // The viewer's sections: in charge of (login uid, or the faculty record id in older data) + an HOD's department.
  const myFacultyId = await resolveFacultyMemberId(db, collegeId, viewer.uid);
  const ids = myFacultyId && myFacultyId !== viewer.uid ? [viewer.uid, myFacultyId] : [viewer.uid];
  const departmentWide = viewer.role === "HOD" && (await officeMayReceive(db, collegeId, viewer.uid, "/hod/faculty-attendance"));
  const [inchargeSnap, hodScope] = await Promise.all([
    college.collection("sections").where("facultyInchargeUid", "in", ids).get(),
    departmentWide ? scopedSections(db, collegeId, { kind: "hod", uid: viewer.uid }) : Promise.resolve(null),
  ]);
  const labels = new Map<string, string>();
  for (const d of inchargeSnap.docs) {
    const s = d.data() as Section;
    labels.set(d.id, `${s.department ? `${s.department} ` : ""}${yearRoman(Number(s.year))}-${s.name}`);
  }
  for (const s of hodScope?.sections ?? []) if (!labels.has(s.id)) labels.set(s.id, `${s.department} ${s.label}`);
  if (labels.size === 0) return answer;

  // Everyone with a current assignment in those sections.
  const facultyIds = new Set<string>();
  for (const part of chunk([...labels.keys()], 30)) {
    const snap = await college.collection("teachingAssignments").where("sectionId", "in", part).select("facultyId", "isPast").get();
    for (const d of snap.docs) {
      const a = d.data() as Pick<TeachingAssignment, "facultyId" | "isPast">;
      if (!a.isPast && a.facultyId && a.facultyId !== myFacultyId) facultyIds.add(a.facultyId);
    }
  }
  if (facultyIds.size === 0) return answer;
  const people = (await db.getAll(...[...facultyIds].map((id) => college.collection("facultyMembers").doc(id))))
    .filter((d) => d.exists)
    .map((d) => ({ ...(d.data() as FacultyMember & { userUid?: string }), id: d.id }))
    .filter((f) => f.status !== "RESIGNED" && f.status !== "RETIRED" && !!f.userUid && f.userUid !== viewer.uid);
  if (people.length === 0) return answer;

  // Checked in today = an attendance record for today with a check-in time (record id `${uid}_${YYYY-MM-DD}`).
  const recs = await db.getAll(...people.map((f) => college.collection("attendanceRecords").doc(`${f.userUid}_${today}`)));
  const checkedIn = new Set(recs.filter((r) => r.exists && !!r.get("checkIn")).map((r) => r.id.slice(0, r.id.lastIndexOf("_"))));
  const notIn = people.filter((f) => !checkedIn.has(f.userUid!));

  const timingCache = new Map();
  for (const group of chunk(notIn, 16)) {
    const rows = await Promise.all(group.map(async (f) => {
      const list = await getFacultyPeriodsForDate(db, collegeId, f.id, today, timingCache).catch(() => []);
      const periods: TeacherPeriod[] = list
        .filter((p) => labels.has(p.slot.sectionId ?? "") && !p.unavailableReason)
        .map((p) => ({
          slotId: p.slot.id, periodNumber: p.slot.periodNumber, start: p.startTime ?? "", end: p.endTime ?? "",
          subject: p.slot.subjectName ?? "", sectionId: p.slot.sectionId ?? "", sectionLabel: labels.get(p.slot.sectionId ?? "") ?? "",
        }));
      if (!periods.some((p) => p.end > now)) return null;
      const [leavePart, permission] = await Promise.all([
        approvedLeavePartOn(db, collegeId, f.userUid!).catch(() => null),
        permissionOn(db, collegeId, f.userUid!, today),
      ]);
      const left = periodsNeedingCover({ periods, now, checkedIn: false, leavePart });
      if (left.length === 0) return null;
      const t: NotCheckedInTeacher = { facultyId: f.id, name: facultyDisplayName(f), department: f.department ?? "", periods: left };
      if (permission?.checkInBy) t.permittedUntil = permission.checkInBy;
      return t;
    }));
    for (const r of rows) if (r) answer.teachers.push(r);
  }
  answer.teachers.sort((a, b) => (a.periods[0]?.start ?? "").localeCompare(b.periods[0]?.start ?? "") || a.name.localeCompare(b.name));
  return answer;
}
