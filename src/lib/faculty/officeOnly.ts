import { facultyGroupsOn } from "@/lib/faculty/facultyGroupsSwitch";
import { ADMIN_GROUP_CATEGORIES, COLLEGE_GROUP_CATEGORIES, noAcademicWorkMessage } from "@/lib/faculty/facultyGroup";
import type { Firestore } from "firebase-admin/firestore";
import { cachedValue } from "@/lib/firestore/sharedReads";
import { isReadOnlyFacultyStatus } from "@/lib/auth/readOnlyAccess";
import { istDateKey } from "@/lib/attendance/istTime";
import { markEndedAssignments } from "@/lib/teaching/assignmentSemester";

// Office-Only Faculty: a real faculty member who works only in the office (administration, deputation ...). They keep
// their department, designation and payroll, but take no part in academics: never assigned classes, teaching load,
// adjustments / substitutes / handovers, mentoring, class / timetable in-charge, invigilation, Mid papers, or an HOD /
// Dean Academics / Department Office post; not counted on the HOD's dashboard and faculty attendance. Their attendance
// is their own check-in (or the College Office marks it, manual). Their leave goes to the Principal (the College
// Office is told). Marked / unmarked by the College Office (or Principal / VP) on College Office > Faculty >
// Office-Only Faculty; refused while they still hold academic work (officeOnlyBlockers).
//
// Stored on the faculty record: facultyMembers.officeOnly = { at, byUid, byName, reason } (absent = not office-only)
// + officeOnlyHistory[]. Guards read officeOnlySet (one query, 30 s cached) - write guards are the enforcement,
// pickers only hide.

export interface OfficeOnlyMark { at: string; byUid: string; byName: string; reason: string }
export interface OfficeOnlyHistoryEntry { at: string; byUid: string; byName: string; action: "MARKED" | "UNMARKED"; reason: string }

const col = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("facultyMembers");

/**
 * Every faculty member who takes no academic work - Office-Only, or in the College / Admin faculty group
 * (lib/faculty/facultyGroup.ts): their record ids and login uids.
 */
export function officeOnlySet(db: Firestore, collegeId: string): Promise<{ facultyIds: Set<string>; uids: Set<string> }> {
  return cachedValue(`officeOnly/${collegeId}`, process.env.FIRESTORE_EMULATOR_HOST ? 0 : 30_000, async () => {
    const groupsOn = await facultyGroupsOn(db, collegeId);
    const snaps = await Promise.all([
      col(db, collegeId).where("officeOnly.reason", ">", "").get(),
      ...(groupsOn ? [col(db, collegeId).where("employeeCategory", "in", [...COLLEGE_GROUP_CATEGORIES, ...ADMIN_GROUP_CATEGORIES]).get()] : []),
    ]);
    const facultyIds = new Set<string>();
    const uids = new Set<string>();
    for (const d of snaps.flatMap((s) => s.docs)) {
      facultyIds.add(d.id);
      const u = d.get("userUid");
      if (typeof u === "string" && u) uids.add(u);
    }
    return { facultyIds, uids };
  });
}

/**
 * Faculty - College and Faculty - Admin who belong to the College Office alone: left off every HOD / Principal /
 * Management list, roster, dashboard and report. Only while the college's Faculty groups switch is on (before that they
 * check in and take classes like anyone else), and never a person who holds a post (HOD, Principal ... - `users.role`
 * not PANEL_MEMBER, or any seat). A failed read hides nobody.
 */
export async function officeGroupSet(db: Firestore, collegeId: string): Promise<{ facultyIds: Set<string>; uids: Set<string> }> {
  try {
    return await cachedValue(`officeGroup/${collegeId}`, process.env.FIRESTORE_EMULATOR_HOST || process.env.VITEST ? 0 : 30_000, async () => {
      const facultyIds = new Set<string>();
      const uids = new Set<string>();
      if (!(await facultyGroupsOn(db, collegeId))) return { facultyIds, uids };
      const snaps = await Promise.all([
        col(db, collegeId).where("officeOnly.reason", ">", "").get(),
        col(db, collegeId).where("employeeCategory", "in", [...COLLEGE_GROUP_CATEGORIES, ...ADMIN_GROUP_CATEGORIES]).get(),
      ]);
      const records = new Map(snaps.flatMap((s) => s.docs).map((d) => [d.id, String(d.get("userUid") ?? "")]));
      const logins = [...new Set([...records.values()].filter(Boolean))];
      const users = db.collection("colleges").doc(collegeId).collection("users");
      const posted = new Set<string>();
      for (const d of logins.length ? await db.getAll(...logins.map((u) => users.doc(u))) : []) {
        const role = String(d.get("role") ?? "");
        if ((role && role !== "PANEL_MEMBER") || ((d.get("seatRoles") as string[] | undefined)?.length ?? 0) > 0) posted.add(d.id);
      }
      for (const [facultyId, uid] of records) {
        if (uid && posted.has(uid)) continue;
        facultyIds.add(facultyId);
        if (uid) uids.add(uid);
      }
      return { facultyIds, uids };
    });
  } catch (err) {
    console.error("[officeGroup] lookup failed - not filtering", err);
    return { facultyIds: new Set(), uids: new Set() };
  }
}

/** officeOnlySet for pickers: a failed read hides nobody (the write guards still refuse). */
export async function officeOnlySetOrNone(db: Firestore, collegeId: string): Promise<{ facultyIds: Set<string>; uids: Set<string> }> {
  try { return await officeOnlySet(db, collegeId); } catch (err) {
    console.error("[officeOnly] lookup failed - not filtering", err);
    return { facultyIds: new Set(), uids: new Set() };
  }
}

/** The write guard: null = may be given academic work, else the reason (read live, never cached). */
export async function officeOnlyBlock(db: Firestore, collegeId: string, who: { facultyId?: string | null; uid?: string | null; name?: string }): Promise<string | null> {
  let doc: FirebaseFirestore.DocumentSnapshot | null = null;
  if (who.facultyId) doc = await col(db, collegeId).doc(who.facultyId).get();
  else if (who.uid) doc = (await col(db, collegeId).where("userUid", "==", who.uid).limit(1).get()).docs[0] ?? null;
  if (!doc?.exists) return null;
  const rec = { employeeCategory: doc.get("employeeCategory") as string | undefined, officeOnly: doc.get("officeOnly") as unknown };
  return noAcademicWorkMessage(rec, who.name || String(doc.get("legalName") ?? doc.get("name") ?? ""), await facultyGroupsOn(db, collegeId));
}

export function isOfficeOnly(rec: { officeOnly?: unknown } | null | undefined): boolean {
  return !!(rec?.officeOnly as OfficeOnlyMark | undefined)?.reason;
}

export interface Blocker { kind: string; label: string; detail: string }

/**
 * What still ties this person to academic work - marking them Office-Only is refused until each is moved
 * (current teaching assignments, mentees, class / timetable in-charge, academic posts, open adjustments, invigilation
 * duties to come, Mid paper setter assignments of an open deadline). Read in parallel; all single-field queries.
 */
export async function officeOnlyBlockers(db: Firestore, collegeId: string, facultyId: string, uid: string | null): Promise<Blocker[]> {
  const college = db.collection("colleges").doc(collegeId);
  const today = istDateKey(new Date());
  const none = Promise.resolve(null);
  const [assignments, mentees, incharge, ttIncharge, user, adjustments, duties, setters] = await Promise.all([
    college.collection("teachingAssignments").where("facultyId", "==", facultyId).get(),
    uid ? college.collection("students").where("mentorUid", "==", uid).select("name", "rollNumber", "status").get() : none,
    uid ? college.collection("sections").where("facultyInchargeUid", "==", uid).select("name", "department").get() : none,
    uid ? college.collection("timetableIncharges").where("uid", "==", uid).get() : none,
    uid ? college.collection("users").doc(uid).get() : none,
    college.collection("classAdjustments").where("facultyIds", "array-contains", facultyId).get(),
    college.collection("invigilationDuties").where("facultyId", "==", facultyId).get(),
    college.collection("midBankAssignments").where("facultyIds", "array-contains", facultyId).get(),
  ]);
  // A setter assignment counts only while its deadline is open (today or later).
  const deadlineIds = [...new Set((setters.docs ?? []).map((d) => String(d.get("deadlineId") ?? "")).filter(Boolean))];
  const deadlines = deadlineIds.length ? await db.getAll(...deadlineIds.map((id) => college.collection("midBankDeadlines").doc(id))) : [];
  const openDeadline = new Set(deadlines.filter((d) => d.exists && String(d.get("deadline") ?? "") >= today).map((d) => d.id));
  const out: Blocker[] = [];
  // Only CURRENT assignments hold them (a finished semester's are history - lib/teaching/assignmentSemester.ts).
  const current = await markEndedAssignments(db, collegeId, assignments.docs.map((d) => ({ ...(d.data() as { isPast?: boolean; timetableSemester?: number | null; courseId?: string; year?: number | null; subjectName?: string; sectionName?: string; department?: string }) })));
  for (const a of current) {
    if (a.isPast || a.semesterEnded) continue;
    out.push({ kind: "TEACHING", label: "Teaching assignment", detail: [a.subjectName, a.department, a.sectionName].filter(Boolean).join(" · ") });
  }
  for (const d of mentees?.docs ?? []) {
    const s = d.data() as { name?: string; rollNumber?: string; status?: string };
    if (s.status === "DISCONTINUED" || s.status === "GRADUATED") continue;
    out.push({ kind: "MENTEE", label: "Counsellor of", detail: `${s.name ?? ""} ${s.rollNumber ? `(${s.rollNumber})` : ""}`.trim() });
  }
  for (const d of incharge?.docs ?? []) out.push({ kind: "INCHARGE", label: "Class in-charge", detail: [d.get("department"), d.get("name")].filter(Boolean).join(" ") });
  for (const d of ttIncharge?.docs ?? []) out.push({ kind: "TT_INCHARGE", label: "Timetable in-charge", detail: [d.get("courseName"), d.get("departmentName"), `Year ${d.get("year") ?? ""}`].filter(Boolean).join(" · ") });
  const seatRoles = ((user?.data() as { seatRoles?: string[] } | undefined)?.seatRoles ?? []);
  for (const r of seatRoles.filter((x) => ACADEMIC_SEAT_ROLES.includes(x))) {
    out.push({ kind: "POST", label: ACADEMIC_POST_LABEL[r] ?? r, detail: String((user?.data() as { department?: string } | undefined)?.department ?? "") });
  }
  for (const d of adjustments.docs) {
    const a = d.data() as { date?: string; status?: string };
    if ((a.status === "PENDING" || a.status === "ACCEPTED") && (a.date ?? "") >= today) {
      out.push({ kind: "ADJUSTMENT", label: "Class adjustment", detail: `${a.date ?? ""} (${a.status === "PENDING" ? "waiting" : "in force"})` });
    }
  }
  for (const d of duties.docs) {
    const x = d.data() as { date?: string; status?: string };
    const date = x.date ?? "";
    if (["DRAFT", "PUBLISHED", "ACKNOWLEDGED"].includes(x.status ?? "") && date >= today) {
      out.push({ kind: "INVIGILATION", label: "Invigilation duty", detail: date });
    }
  }
  for (const d of setters.docs) {
    if (!openDeadline.has(String(d.get("deadlineId") ?? ""))) continue;
    out.push({ kind: "SETTER", label: "Mid paper setter", detail: [d.get("subjectName"), d.get("branch")].filter(Boolean).join(" · ") });
  }
  return out;
}

/** Posts an Office-Only person may not hold (office posts - Exam Cell, Library ... - are fine). */
export const ACADEMIC_SEAT_ROLES = ["HOD", "ACADEMICS", "DEPARTMENT_OFFICE"];
const ACADEMIC_POST_LABEL: Record<string, string> = { HOD: "HOD", ACADEMICS: "Dean Academics", DEPARTMENT_OFFICE: "Department Office" };

export function canMarkStatus(status: unknown): boolean {
  return !isReadOnlyFacultyStatus(status);
}
