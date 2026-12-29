import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import type { RequestStatus, SearchSpec } from "@/lib/approvals";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import type { StudentRecord } from "@/types";
import { inboxKeys } from "./queries";
import { searchAll, searchAny } from "./paging";
import { hasAnyRole, OVERSIGHT_ROLES } from "./roles";
import { hodOwnership, oversightSpecs } from "./scoping";
import { byGuide, byMentor, byPendingKeys, byRequester, bySection, spec, type PermissionFilter } from "./specs";
import { periodsOn } from "./rules";
import type { ActingUser, PermissionPayload, PermissionRequest } from "./types";
import { store } from "./wiring";

// The "Permissions" tab: the same requests seen from four seats. Each seat is a set of query specs; nothing is loaded for
// the college and narrowed afterwards.
//   OVERSIGHT  HOD (their students), Principal / Vice Principal / College Office (everyone)
//   MENTOR     my mentees' requests (view only)
//   INCHARGE   requests of the classes I am in charge of (view only)
//   FACULTY    requests I raised or am the faculty guide of, or that are (or were assigned to be) waiting for me

export type RegisterSeat = "OVERSIGHT" | "MENTOR" | "INCHARGE" | "FACULTY";
export const REGISTER_SEATS: RegisterSeat[] = ["OVERSIGHT", "MENTOR", "INCHARGE", "FACULTY"];

const col = (db: Firestore, collegeId: string, name: string) => db.collection("colleges").doc(collegeId).collection(name);

interface OwnClass { department: string; name: string; year: number }

async function inchargeClasses(db: Firestore, user: ActingUser): Promise<OwnClass[]> {
  const ids = await getFacultyIdCandidates(db, user.collegeId, user.uid);
  if (ids.length === 0) return [];
  const snap = await col(db, user.collegeId, "sections").where("facultyInchargeUid", "in", ids.slice(0, 30)).get();
  return snap.docs.map((d) => d.data() as OwnClass);
}

export interface RegisterFilter { status?: RequestStatus; studentId?: string }

/** The specs of one seat. `studentId` narrows to one student inside the same query (never afterwards). */
export async function seatSpecs(db: Firestore, user: ActingUser, seat: RegisterSeat, filter: RegisterFilter = {}): Promise<SearchSpec[]> {
  const student: PermissionFilter[] = filter.studentId ? [{ field: "payload.studentIds", op: "array-contains", value: filter.studentId }] : [];
  const status = filter.status;
  if (seat === "OVERSIGHT") {
    if (!hasAnyRole(user.roles, OVERSIGHT_ROLES)) throw new ApprovalError("FORBIDDEN", "You can't view this", 403);
    return oversightSpecs(db, user, student, status);
  }
  // The mentor and class filters are array filters and a query takes only one, so for one student the seat is proven on
  // the student's record first (assertStudentInSeat) and the requests are then queried by student alone.
  if (filter.studentId) {
    await assertStudentInSeat(db, user, seat, filter.studentId);
    return [spec(student, status)];
  }
  if (seat === "MENTOR") return [spec([byMentor(user.uid)], status)];
  if (seat === "INCHARGE") {
    return (await inchargeClasses(db, user)).map((c) => spec([bySection(c.name, c.year), { field: "scope", op: "==", value: c.department }], status));
  }
  const keys = await inboxKeys(db, user);
  return [
    spec([byRequester(user.uid)], status),
    spec([byGuide(user.uid)], status),
    spec([{ field: "payload.delegatedFacultyUid", op: "==", value: user.uid }], status),
    ...(keys.length > 0 ? [spec([byPendingKeys(keys)], status)] : []),
  ];
}

/** A mentor / incharge may only open one of their OWN students; anyone else's id answers as not found. */
async function assertStudentInSeat(db: Firestore, user: ActingUser, seat: RegisterSeat, studentId: string): Promise<void> {
  const s = await loadStudent(db, user.collegeId, studentId);
  if (seat === "MENTOR" && s.mentorUid === user.uid) return;
  if (seat === "INCHARGE" && (await inchargeClasses(db, user)).some((c) => c.department === s.department && c.name === s.section && c.year === s.year)) return;
  throw new ApprovalError("NOT_FOUND", "Student not found", 404);
}

async function loadStudent(db: Firestore, collegeId: string, id: string) {
  const snap = await col(db, collegeId, "students").doc(id).get();
  if (!snap.exists) throw new ApprovalError("NOT_FOUND", "Student not found", 404);
  return { ...(snap.data() as StudentRecord), id: snap.id };
}

export async function registerPage(db: Firestore, user: ActingUser, seat: RegisterSeat, filter: RegisterFilter, opts?: { limit?: number; before?: string }) {
  return searchAny(store(db), user.collegeId, await seatSpecs(db, user, seat, filter), opts);
}

export interface StudentTotals { studentId: string; name: string; rollNumber: string; requests: number; days: number; periods: number; fullDays: number }
export interface RegisterSummary { requests: number; days: number; periods: number; fullDays: number; students: StudentTotals[]; truncated: boolean }

export const SUMMARY_CAP = 500;

/** Days and periods a request covers: a day with "ALL" counts as a full day (its period count depends on the class timetable). */
export function coverageOf(p: PermissionPayload) {
  let periods = 0, fullDays = 0;
  for (const d of p.coverageDates) {
    const x = periodsOn(p, d);
    if (x === "ALL") fullDays++; else periods += x.length;
  }
  return { days: p.coverageDates.length, periods, fullDays };
}

/** Totals over APPROVED permissions (what actually counts), per student. */
export function summarise(requests: readonly PermissionRequest[], onlyStudent?: string): Omit<RegisterSummary, "truncated"> {
  const byStudent = new Map<string, StudentTotals>();
  const placeOf = new Map<string, { year: number; section: string }>();
  const total = { requests: 0, days: 0, periods: 0, fullDays: 0 };
  for (const r of requests) {
    if (r.status !== "APPROVED") continue;
    const c = coverageOf(r.payload);
    total.requests++; total.days += c.days; total.periods += c.periods; total.fullDays += c.fullDays;
    for (const s of r.payload.students) {
      if (onlyStudent && s.id !== onlyStudent) continue;
      const row = byStudent.get(s.id) ?? { studentId: s.id, name: s.name, rollNumber: s.rollNumber, requests: 0, days: 0, periods: 0, fullDays: 0 };
      row.requests++; row.days += c.days; row.periods += c.periods; row.fullDays += c.fullDays;
      byStudent.set(s.id, row);
      if (!placeOf.has(s.id)) placeOf.set(s.id, { year: s.year, section: s.section });
    }
  }
  return { ...total, students: Array.from(byStudent.values()).sort((a, b) => compareStudentsBySectionThenRoll({ ...a, ...placeOf.get(a.studentId) }, { ...b, ...placeOf.get(b.studentId) })) };
}

/** `truncated` says so when there are more approved requests than the totals cover, so a partial number is never shown as the whole. */
export async function registerSummary(db: Firestore, user: ActingUser, seat: RegisterSeat, filter: Pick<RegisterFilter, "studentId">): Promise<RegisterSummary> {
  const specs = await seatSpecs(db, user, seat, { ...filter, status: "APPROVED" });
  const rows = await searchAll(store(db), user.collegeId, specs, SUMMARY_CAP);
  return { ...summarise(rows, filter.studentId), truncated: rows.length >= SUMMARY_CAP };
}

export interface FoundStudent { id: string; name: string; rollNumber: string; department: string; year: number; section: string; photoUrl?: string; email?: string; mobile?: string }

const toFound = (id: string, s: StudentRecord): FoundStudent => ({
  id, name: s.name, rollNumber: s.rollNumber, department: s.department, year: s.year, section: s.section,
  ...(s.profilePhotoUrl ? { photoUrl: s.profilePhotoUrl } : {}), ...(s.email ? { email: s.email } : {}),
  ...((s as { mobileNo?: string }).mobileNo ? { mobile: (s as { mobileNo?: string }).mobileNo } : {}),
});

/** Regd. No or name prefix, searched only inside the seat's own students (each field its own indexed range query). */
export async function searchStudents(db: Firestore, user: ActingUser, seat: RegisterSeat, q: string): Promise<FoundStudent[]> {
  const text = q.trim();
  if (text.length < 2) return [];
  const students = col(db, user.collegeId, "students");
  const bases: FirebaseFirestore.Query[] = [];
  if (seat === "MENTOR") bases.push(students.where("mentorUid", "==", user.uid));
  else if (seat === "INCHARGE") for (const c of await inchargeClasses(db, user)) bases.push(students.where("department", "==", c.department).where("section", "==", c.name).where("year", "==", c.year));
  else if (seat === "OVERSIGHT") {
    if (!hasAnyRole(user.roles, OVERSIGHT_ROLES)) throw new ApprovalError("FORBIDDEN", "You can't view this", 403);
    if (user.roles.includes("HOD") && !hasAnyRole(user.roles, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"])) {
      const { editable } = await hodOwnership(db, user.collegeId, user.uid, !!user.hodActiveOnly);
      for (let i = 0; i < editable.length; i += 30) bases.push(students.where("department", "in", editable.slice(i, i + 30)));
    } else bases.push(students);
  } else return [];

  const prefix = (field: string, value: string) => bases.map((b) => b.orderBy(field).startAt(value).endAt(`${value}\uf8ff`).limit(10).get());
  const title = text.replace(/\b\w/g, (m) => m.toUpperCase());
  const snaps = await Promise.all([
    ...prefix("rollNumber", text.toUpperCase()),
    ...Array.from(new Set([text, text.toUpperCase(), title])).flatMap((v) => prefix("name", v)),
  ]);
  const found = new Map<string, FoundStudent>();
  for (const snap of snaps) for (const d of snap.docs) found.set(d.id, toFound(d.id, d.data() as StudentRecord));
  return Array.from(found.values()).sort(compareStudentsBySectionThenRoll).slice(0, 20);
}

/** One student's profile card - only when the student is in the seat's own set. */
export async function studentCard(db: Firestore, user: ActingUser, seat: RegisterSeat, studentId: string): Promise<FoundStudent> {
  const s = await loadStudent(db, user.collegeId, studentId);
  if (seat === "OVERSIGHT") {
    if (!hasAnyRole(user.roles, OVERSIGHT_ROLES)) throw new ApprovalError("FORBIDDEN", "You can't view this", 403);
    if (user.roles.includes("HOD") && !hasAnyRole(user.roles, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"])) {
      const { editable } = await hodOwnership(db, user.collegeId, user.uid, !!user.hodActiveOnly);
      if (!editable.includes(s.department) && !editable.includes(s.secondaryDepartment ?? "")) throw new ApprovalError("NOT_FOUND", "Student not found", 404);
    }
  } else if (seat === "FACULTY") {
    throw new ApprovalError("FORBIDDEN", "You can't view this", 403);
  } else {
    await assertStudentInSeat(db, user, seat, studentId);
  }
  return toFound(s.id, s);
}
