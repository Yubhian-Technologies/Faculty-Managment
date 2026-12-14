import type { StudentRecord } from "@/types";
import { countStudentsInSection } from "@/lib/students/countStudents";

export interface SectionIdentity {
  department: string;
  sectionName: string;
  year?: number | null;
  // A department can run a same-named section under more than one course
  // (e.g. a B.Tech and an independent M.Tech both with a "PHYSICS-IT-A" -
  // see StudentRecord.courseId's doc-comment) - department+section-name+year
  // alone can't tell those apart. Pass the Section doc's own courseId
  // whenever it has one, or this roster (and every report built on it) can
  // silently mix in the other course's students. Optional only for a legacy
  // section with no courseId yet.
  courseId?: string;
  // When set, narrows the roster to students carrying this exact lab
  // sub-group (see StudentRecord.labBatch), matched case/whitespace-
  // insensitively - used when taking attendance for a split lab period
  // (TimetableSlot.labBatch). A student with no labBatch set at all is
  // excluded, same as one assigned to the other batch - not silently
  // included in every batch's session. Absent for every other caller
  // (theory periods, section-wide reports), which still see the whole roster
  // unfiltered, exactly as before this field existed.
  labBatch?: string;
  // When set (a Counselling period), narrows the roster to the students whose counsellor is this login uid
  // (StudentRecord.mentorUid). Absent for every other caller.
  counsellorUid?: string;
}

function normalizeLabBatch(value: string | undefined | null): string {
  return (value ?? "").trim().toLowerCase();
}

// The one canonical filter for "students belonging to this section" - used
// identically everywhere a section's roster or headcount is needed (Student
// Attendance's roster load, the Faculty/HOD/Principal Attendance Reports'
// section tiles and reports), so a displayed count can never drift from what
// the roster query actually returns. `identity` must come from the Section
// doc's own fields (never a denormalized copy on some other doc, e.g.
// TeachingAssignment.sectionName) - StudentRecord has no sectionId of its
// own (see types/core.ts), so department+section-name+year(+courseId) is the
// real, canonical match, same as api/college/students/route.ts already
// establishes for section rosters.
//
// Two queries, merged and deduped: a shared first-year student stays filed
// under their common department (until promotion) with `secondaryDepartment`
// naming this section's real branch instead (see StudentRecord's own doc
// comment) - matching on `department` alone would leave that student out of
// their own section's roster entirely.
export async function fetchSectionStudents(
  collegeRef: FirebaseFirestore.DocumentReference,
  identity: SectionIdentity,
): Promise<(StudentRecord & { id: string })[]> {
  let primaryQuery: FirebaseFirestore.Query = collegeRef.collection("students")
    .where("department", "==", identity.department)
    .where("section", "==", identity.sectionName);
  let secondaryQuery: FirebaseFirestore.Query = collegeRef.collection("students")
    .where("secondaryDepartment", "==", identity.department)
    .where("section", "==", identity.sectionName);
  if (identity.year != null) {
    primaryQuery = primaryQuery.where("year", "==", identity.year);
    secondaryQuery = secondaryQuery.where("year", "==", identity.year);
  }
  if (identity.courseId) {
    primaryQuery = primaryQuery.where("courseId", "==", identity.courseId);
    secondaryQuery = secondaryQuery.where("courseId", "==", identity.courseId);
  }

  const [primarySnap, secondarySnap] = await Promise.all([primaryQuery.get(), secondaryQuery.get()]);
  const seen = new Set<string>();
  const students: (StudentRecord & { id: string })[] = [];
  for (const d of [...primarySnap.docs, ...secondarySnap.docs]) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    // An alumnus keeps their section/year after graduation; they are not in the class any more.
    if ((d.data() as { status?: string }).status === "GRADUATED") continue;
    students.push({ id: d.id, ...d.data() } as StudentRecord & { id: string });
  }
  if (identity.counsellorUid) return students.filter((s) => s.mentorUid === identity.counsellorUid);
  if (identity.labBatch) {
    const wanted = normalizeLabBatch(identity.labBatch);
    return students.filter((s) => normalizeLabBatch(s.labBatch) === wanted);
  }
  return students;
}

// A headcount, via count() aggregations rather than reading the roster. The
// primary/secondary merge in fetchSectionStudents de-dupes by document id, which
// a count has no ids for - but the union is |primary| + |secondary| - |both|
// (see countStudentsInSection), so the number is exactly what that roster
// query's length would be (same department/section/year/courseId filters), at
// one read per 1,000 index entries instead of one read per student document.
export async function countSectionStudents(
  collegeRef: FirebaseFirestore.DocumentReference,
  identity: SectionIdentity,
): Promise<number> {
  return countStudentsInSection(collegeRef.collection("students"), identity);
}

type FormerStudent = StudentRecord & { id: string; formerMember: true };

// Students who have left this section (detained and taken out, placed with a junior batch, discontinued), found by the
// section they were in when it happened; `accept` decides which of them belong to the caller's list.
export async function loadFormerMembers(
  collegeRef: FirebaseFirestore.DocumentReference,
  identity: SectionIdentity,
  have: Set<string>,
  accept: (id: string, data: Record<string, unknown>) => boolean,
): Promise<FormerStudent[]> {
  const students = collegeRef.collection("students");
  const [detained, discontinued] = await Promise.all([
    students.where("detainedFromSection", "==", identity.sectionName).get(),
    students.where("discontinuedFrom.section", "==", identity.sectionName).get(),
  ]);
  const former: FormerStudent[] = [];
  for (const d of [...detained.docs, ...discontinued.docs]) {
    if (have.has(d.id)) continue;
    const s = d.data() as StudentRecord & {
      detainedFromYear?: number; detainedFromDepartment?: string; detainedFromCourseId?: string | null;
      discontinuedFrom?: { department?: string; year?: number; courseId?: string | null };
    };
    if (!accept(d.id, s as unknown as Record<string, unknown>)) continue;
    const from = s.discontinuedFrom?.department
      ? { department: s.discontinuedFrom.department, year: s.discontinuedFrom.year, courseId: s.discontinuedFrom.courseId }
      : { department: s.detainedFromDepartment, year: s.detainedFromYear, courseId: s.detainedFromCourseId };
    if (from.department && from.department !== identity.department) continue;
    if (identity.year != null && from.year != null && from.year !== identity.year) continue;
    if (identity.courseId && from.courseId && from.courseId !== identity.courseId) continue;
    have.add(d.id);
    former.push({ ...s, id: d.id, formerMember: true });
  }
  return former;
}

// REPORTS ONLY (never marking attendance, assignments or marks): the section's roster plus students who have since
// left it, so their earlier attendance still shows in the section's history. A former member is added only when one of
// `sessions` lists them, so a report for a period after they left carries no empty row for them. Their entries stop on
// the day they left the section, so nothing after that counts against them. Present-day rosters keep using
// fetchSectionStudents.
export async function fetchSectionStudentsWithFormer(
  collegeRef: FirebaseFirestore.DocumentReference,
  identity: SectionIdentity,
  sessions: { entries?: { studentId: string }[] }[],
): Promise<(StudentRecord & { id: string; formerMember?: boolean })[]> {
  const current = await fetchSectionStudents(collegeRef, identity);
  const listed = new Set<string>();
  for (const s of sessions) for (const e of s.entries ?? []) listed.add(e.studentId);
  const have = new Set(current.map((s) => s.id));
  if (![...listed].some((id) => !have.has(id))) return current;
  return [...current, ...(await loadFormerMembers(collegeRef, identity, have, (id) => listed.has(id)))];
}

const istDay = (v: unknown): string => {
  const d = v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate() : v instanceof Date ? v : null;
  return d && !Number.isNaN(d.getTime()) ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10) : "";
};

/** The day a former member stopped being in their section ("YYYY-MM-DD", IST): the earliest of leaving it, being placed elsewhere or being discontinued. "" = unknown. */
export function leftSectionOn(s: Record<string, unknown>): string {
  return [s.detainedOutAt, s.detainedPlacedAt, s.discontinuedAt].map(istDay).filter(Boolean).sort()[0] ?? "";
}

// The section's roster AS IT WAS on `date`: today's roster plus students who were still in the section that day and
// left it later. For backfilling or correcting a PAST day's attendance - never for today's marking.
export async function fetchSectionStudentsOn(
  collegeRef: FirebaseFirestore.DocumentReference,
  identity: SectionIdentity,
  date: string,
): Promise<(StudentRecord & { id: string; formerMember?: boolean })[]> {
  const current = await fetchSectionStudents(collegeRef, identity);
  // A lab-batch roster is by the batch they were set in, which leaving the section cleared.
  if (identity.labBatch || identity.counsellorUid) return current;
  const have = new Set(current.map((s) => s.id));
  const former = await loadFormerMembers(collegeRef, identity, have, (_id, data) => {
    const left = leftSectionOn(data);
    return !!left && left > date;
  });
  return [...current, ...former];
}
