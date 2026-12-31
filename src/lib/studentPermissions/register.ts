import { compareStudentsBySectionThenRoll } from "@/lib/students/listOrder";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import type { RequestStatus, SearchSpec } from "@/lib/approvals";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { canHodEditDepartmentYear } from "@/lib/departments/managedBranches";
import { editableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { loadYearRules } from "@/lib/departments/yearOwnership";
import type { StudentRecord } from "@/types";
import { searchAll, searchAny } from "./paging";
import { hasAnyRole, OVERSIGHT_ROLES } from "./roles";
import { oversightSpecs } from "./scoping";
import { byGuide, byMentor, byRequester, bySection, spec, type PermissionFilter } from "./specs";
import { pendingSpecs } from "./queries";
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

// A shared first-year student is filed under the common department, with the branch as `secondaryDepartment`; their section
// can sit under either. Every "is this student mine" question looks at both.
const departmentsOfStudent = (s: StudentRecord) => [s.department, s.secondaryDepartment].filter((d): d is string => !!d);
const inClass = (s: StudentRecord, c: OwnClass) => departmentsOfStudent(s).includes(c.department) && c.name === s.section && c.year === s.year;

/** An HOD who oversees students as an HOD only (not also as Principal / Vice Principal / College Office). */
const hodOnly = (roles: readonly string[]) => roles.includes("HOD") && !hasAnyRole(roles, ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"]);

/**
 * The students an HOD answers for. A department they manage is theirs for the shared year only, so the department name
 * alone is not enough: the student's YEAR has to be theirs as well (the same rule the request lists use).
 */
async function hodStudents(db: Firestore, user: ActingUser) {
  const [scope, rules] = await Promise.all([getHodDepartmentScope(db, user.collegeId, user.uid, { activeOnly: !!user.hodActiveOnly }), loadYearRules(db, user.collegeId)]);
  return {
    departments: editableDepartmentNames(scope),
    answersFor: (s: StudentRecord) => departmentsOfStudent(s).some((d) => canHodEditDepartmentYear(scope, rules.departments, d, s.year, rules.catalogOf(s.courseId))),
  };
}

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
    if (!hasAnyRole(user.roles, OVERSIGHT_ROLES)) throw new ApprovalError("FORBIDDEN", "Unable to view these permissions. You do not have access to them.", 403);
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
  return [
    spec([byRequester(user.uid)], status),
    spec([byGuide(user.uid)], status),
    spec([{ field: "payload.delegatedFacultyUid", op: "==", value: user.uid }], status),
    // Only a pending request has a pendingKey, so any other status filter has nothing to add here.
    ...(!status || status === "PENDING" ? await pendingSpecs(db, user) : []),
  ];
}

/**
 * Whether the register shows `req` to `user` as the mentor or class incharge (view only). `canView` asks the names saved on
 * the request, so someone who has taken over the mentee or the class since is only found here.
 */
export async function answersForRequest(db: Firestore, user: ActingUser, req: PermissionRequest): Promise<boolean> {
  const ids = req.payload.students.map((s) => s.id);
  const [snaps, classes] = await Promise.all([
    ids.length ? db.getAll(...ids.map((id) => col(db, user.collegeId, "students").doc(id))) : Promise.resolve([]),
    inchargeClasses(db, user),
  ]);
  if (classes.some((c) => req.scope === c.department && req.payload.students.some((s) => s.section === c.name && s.year === c.year))) return true;
  return snaps.some((snap) => {
    const s = snap.data() as StudentRecord | undefined;
    return !!s && (s.mentorUid === user.uid || classes.some((c) => inClass(s, c)));
  });
}

/** A mentor / incharge may only open one of their OWN students; anyone else's id answers as not found. */
async function assertStudentInSeat(db: Firestore, user: ActingUser, seat: RegisterSeat, studentId: string): Promise<void> {
  const s = await loadStudent(db, user.collegeId, studentId);
  if (seat === "MENTOR" && s.mentorUid === user.uid) return;
  if (seat === "INCHARGE" && (await inchargeClasses(db, user)).some((c) => inClass(s, c))) return;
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
    // A rejected proof keeps the request APPROVED, but its attendance was given back: it counts for nothing.
    if (r.status !== "APPROVED" || r.payload.afterProof?.status === "REJECTED") continue;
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

/** A query that needs a composite index not deployed yet finds nothing, rather than breaking the whole search. */
async function docsOf(q: FirebaseFirestore.Query): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  try { return (await q.get()).docs; } catch (err) {
    if ((err as { code?: number }).code !== 9) throw err;
    console.warn("[studentPermissions] student search needs a composite index - deploy firestore.indexes.json.");
    return [];
  }
}

/** Regd. No or name prefix, searched only inside the seat's own students (each field its own indexed range query). */
export async function searchStudents(db: Firestore, user: ActingUser, seat: RegisterSeat, q: string): Promise<FoundStudent[]> {
  const text = q.trim();
  if (text.length < 2) return [];
  const students = col(db, user.collegeId, "students");
  const bases: FirebaseFirestore.Query[] = [];
  // Shared-year students of an incharge's class, read as a class and matched here (a class is small, and no new index is needed).
  const rosters: FirebaseFirestore.Query[] = [];
  let answersFor: (s: StudentRecord) => boolean = () => true;
  let perQuery = 10;
  if (seat === "MENTOR") bases.push(students.where("mentorUid", "==", user.uid));
  else if (seat === "INCHARGE") {
    for (const c of await inchargeClasses(db, user)) {
      bases.push(students.where("department", "==", c.department).where("section", "==", c.name).where("year", "==", c.year));
      rosters.push(students.where("secondaryDepartment", "==", c.department).where("section", "==", c.name).where("year", "==", c.year));
    }
  } else if (seat === "OVERSIGHT") {
    if (!hasAnyRole(user.roles, OVERSIGHT_ROLES)) throw new ApprovalError("FORBIDDEN", "Unable to view these permissions. You do not have access to them.", 403);
    if (hodOnly(user.roles)) {
      const mine = await hodStudents(db, user);
      answersFor = mine.answersFor;
      perQuery = 50; // the year check below drops rows, so read more than are shown
      for (let i = 0; i < mine.departments.length; i += 30) {
        const names = mine.departments.slice(i, i + 30);
        bases.push(students.where("department", "in", names), students.where("secondaryDepartment", "in", names));
      }
    } else bases.push(students);
  } else return [];

  const roll = text.toUpperCase();
  const title = text.replace(/\b\w/g, (m) => m.toUpperCase());
  const names = Array.from(new Set([text, roll, title]));
  const prefix = (field: string, value: string) => bases.map((b) => docsOf(b.orderBy(field).startAt(value).endAt(`${value}\uf8ff`).limit(perQuery)));
  const [hits, classes] = await Promise.all([
    Promise.all([...prefix("rollNumber", roll), ...names.flatMap((v) => prefix("name", v))]),
    Promise.all(rosters.map(docsOf)),
  ]);
  const matches = (s: StudentRecord) => (s.rollNumber ?? "").startsWith(roll) || names.some((v) => (s.name ?? "").startsWith(v));
  const found = new Map<string, FoundStudent>();
  const add = (d: FirebaseFirestore.QueryDocumentSnapshot, keep: (s: StudentRecord) => boolean) => {
    const s = d.data() as StudentRecord;
    if (keep(s) && answersFor(s)) found.set(d.id, toFound(d.id, s));
  };
  for (const docs of hits) for (const d of docs) add(d, () => true);
  for (const docs of classes) for (const d of docs) add(d, matches);
  return Array.from(found.values()).sort(compareStudentsBySectionThenRoll).slice(0, 20);
}

/** One student's profile card - only when the student is in the seat's own set. */
export async function studentCard(db: Firestore, user: ActingUser, seat: RegisterSeat, studentId: string): Promise<FoundStudent> {
  const s = await loadStudent(db, user.collegeId, studentId);
  if (seat === "OVERSIGHT") {
    if (!hasAnyRole(user.roles, OVERSIGHT_ROLES)) throw new ApprovalError("FORBIDDEN", "Unable to view these permissions. You do not have access to them.", 403);
    if (hodOnly(user.roles) && !(await hodStudents(db, user)).answersFor(s)) throw new ApprovalError("NOT_FOUND", "Student not found", 404);
  } else if (seat === "FACULTY") {
    throw new ApprovalError("FORBIDDEN", "Unable to view these permissions. You do not have access to them.", 403);
  } else {
    await assertStudentInSeat(db, user, seat, studentId);
  }
  return toFound(s.id, s);
}
